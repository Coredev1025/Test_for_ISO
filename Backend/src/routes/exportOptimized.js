import express from 'express';
import { authenticateToken } from '../middleware/auth.js';
import Item from '../models/Item.js';
import InvoiceNumber from '../models/InvoiceNumber.js';
import { info, error, warn } from '../utils/logger.js';
import { fetchBudgetItems, fetchServiceItems } from '../services/monthlyStatementData.js';
import {
    applySaHInvoiceInitialFilters,
    applySaHInvoicePostNameFilters,
} from '../utils/exportOptimizedSaHProcessedFilters.js';
import { bulkFetchExportReferenceItems } from '../utils/exportOptimizedBulkFetch.js';
import { getExportFolderIds } from '../utils/exportOptimizedFolderIds.js';
import { buildSaHInvoiceCsvRowFromProcessedItem } from '../utils/exportOptimizedSaHInvoiceRowTransform.js';
import { runNdisInvoiceCsvExport } from '../utils/exportOptimizedNdisInvoiceCsvPipeline.js';

const router = express.Router();

const ATTRIBUTE_NAMES = {
    SCHEDULED_START: 'Scheduled Shift Start Date & Time',
    ACTUAL_START: 'Actual Shift Start Date & Time',
    ACTUAL_END: 'Actual Shift End Date & Time',
    PARTICIPANT_FULL_NAME: 'Participant Full Name',
    PARTICIPANT_PROFILE: 'Participant Profile',
    SERVICE_PLAN: 'Service Plan',
    SERVICE_PLAN_ID: 'Service Plan ID',
    UNIT: 'Unit',
    QUANTITY: 'Quantity',
    UNIT_PRICE: 'Unit Price ($)',
    TOTAL_AMOUNT: 'Total Amount ($)',
    GOV_SUBSIDY: 'Government Subsidy ($)',
    PARTICIPANT_CONTRIBUTION: 'Participant Contribution ($)',
    ADDITIONAL_NOTES: 'Additional Notes',
    TRANSACTION_STATUS: 'Transaction Status',
    FUNDING_SOURCE: 'Funding Source',
    PAYMENT_STATUS: 'Payment Status',
    DELIVERED_BY: 'Delivered by',
    MY_AGED_CARE_ID: 'My Aged Care ID Number',
    MY_AGED_CARE_ID_ALT: 'My Aged Care ID',
    FULL_NAME: 'Full Name/Preferred Name',
    ITEM_OR_WRAPAROUND: 'Item or Wraparound',
    ITEM_DESCRIPTION_CODE: 'Item Description Code',
    ITEM_DESCRIPTION: 'Item Description',
    WRAPAROUND_DESCRIPTION_CODE: 'Wraparound Description Code',
    WRAPAROUND_DESCRIPTION: 'Wraparound Description',
    HEALTH_PROFESSIONAL_TYPE_CODE: 'Health Professional Type Code',
    HEALTH_PROFESSIONAL_TYPE_OTHER: 'Health Professional Type Other',
    SERVICE_ID_ITEM_ID: 'Service ID /  Item ID',
    ASSOCIATED_PROVIDER: 'Associated Provider (If Applicable)',
    COMMITTED_AT_HM: 'Committed AT-HM for Delivery'
};

const parseNumber = (value) => {
    if (value === null || value === undefined) return 0;
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (typeof value === 'string') {
        const normalized = value.replace(/[^0-9.-]/g, '');
        const parsed = parseFloat(normalized);
        return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
};

const parseDate = (value) => {
    if (value === null || value === undefined || value === '') return null;
    if (value instanceof Date) {
        return isNaN(value.getTime()) ? null : value;
    }
    if (typeof value === 'string' || typeof value === 'number') {
        const date = new Date(value);
        return isNaN(date.getTime()) ? null : date;
    }
    return null;
};

const isUuidLike = (value) =>
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

const getReferenceDisplayName = (refItem) => {
    if (!refItem?.data) return '';
    const keys = ['Funding Stream', 'Definition', 'Full Name/Preferred Name', 'Name'];
    for (const key of keys) {
        const val = refItem.data[key];
        if (!val) continue;
        if (typeof val === 'object' && val.name) return String(val.name);
        return String(val);
    }
    return '';
};

const resolveReferenceValue = (value, refMap) => {
    if (!value) return '';
    if (Array.isArray(value)) {
        return value.map(v => resolveReferenceValue(v, refMap)).filter(Boolean).join(', ');
    }
    if (typeof value === 'object') {
        if (value.name) return value.name;
        if (value.id) return resolveReferenceValue(value.id, refMap);
        return value.toString ? value.toString() : '';
    }
    const valueStr = String(value);
    if (isUuidLike(valueStr) && refMap?.has(valueStr)) {
        return getReferenceDisplayName(refMap.get(valueStr)) || valueStr;
    }
    return valueStr;
};

const formatStatus = (value) => {
    if (!value) return undefined;
    if (Array.isArray(value) && value.length > 0) {
        return value.map(item => {
            if (typeof item === 'object' && item.name) return item.name;
            return String(item);
        }).filter(Boolean).join(', ');
    }
    if (typeof value === 'object' && value.name) return value.name;
    if (typeof value === 'string') return value;
    return String(value);
};

// Match items.js: use Actual End for date filter only when status is "Delivered - To be claimed and invoiced."
const TRANSACTION_STATUS_USE_ACTUAL_END = 'Delivered - To be claimed and invoiced.';
const normalizeString = (value) => {
    let t = (value || '').toString().trim().toLowerCase();
    while (t.endsWith('.')) t = t.slice(0, -1);
    return t;
};

const getValue = (item, attributeName) => {
    if (!item?.data) return null;
    return item.data[attributeName] ?? null;
};

const extractRefId = (value) => {
    if (!value) return null;
    if (Array.isArray(value) && value.length > 0) {
        const first = value[0];
        if (typeof first === 'object' && first.id) return first.id.toString();
        if (typeof first === 'string') return first;
        return first?.toString();
    }
    if (typeof value === 'object' && value.id) return value.id.toString();
    if (typeof value === 'string') return value;
    return value?.toString();
};

const extractAllRefIds = (value) => {
    if (!value) return [];
    if (Array.isArray(value)) {
        return value.map(v => {
            if (typeof v === 'object' && v.id) return v.id.toString();
            if (typeof v === 'string') return v;
            return v?.toString();
        }).filter(Boolean);
    }
    if (typeof value === 'object' && value.id) return [value.id.toString()];
    if (typeof value === 'string') return [value];
    return value ? [value.toString()] : [];
};

const REF_ATTR = {
    // Participant Profile attributes
    PROFILE_FULL_NAME: 'Full Name/Preferred Name',
    PROFILE_PREFERRED_NAME: 'Preferred Name',
    PROFILE_MY_AGED_CARE_ID: 'My Aged Care ID Number',
    PROFILE_MY_AGED_CARE_ID_ALT: 'My Aged Care ID',

    // Service Plan attributes
    SERVICE_PLAN_ID: 'Service Plan ID',
    SERVICE_ID_ITEM_ID: 'Service ID/  Item ID',
    SERVICE_ID_ITEM_ID_ALT: 'Service ID/Item ID',

    // Funding Source attributes
    FS_NAME: 'Funding Stream',
    FS_DEFINITION: 'Definition'
};

const getValueMulti = (item, attributeNames) => {
    if (!item?.data) return null;
    const names = Array.isArray(attributeNames) ? attributeNames : [attributeNames];
    for (const name of names) {
        if (item.data[name] !== undefined && item.data[name] !== null) {
            return item.data[name];
        }
    }
    return null;
};

const getParticipantNameFromProfile = (profileItem) => {
    if (!profileItem) return null;
    const name = getValueMulti(profileItem, [
        REF_ATTR.PROFILE_PREFERRED_NAME,
        REF_ATTR.PROFILE_FULL_NAME,
        'Full Name',
        'Preferred Name',
        'Name'
    ]);
    if (!name) return null;
    if (typeof name === 'object' && name !== null) {
        return name.name ? String(name.name) : String(name);
    }
    return String(name);
};

const getMyAgedCareIdFromProfile = (profileItem) => {
    if (!profileItem) return null;
    const id = getValueMulti(profileItem, [
        REF_ATTR.PROFILE_MY_AGED_CARE_ID,
        REF_ATTR.PROFILE_MY_AGED_CARE_ID_ALT
    ]);
    if (!id) return null;
    return String(id);
};

/**
 * Service plan column labels that point at referenced category rows (used for chained lookups).
 */
const SERVICE_PLAN_CATEGORY_REF_ATTRS = [
    'Home Support (HS)',
    'Assistive Technology (AT) - Short Term',
    'Assistive Technology (AT) - Ongoing',
    'Home Modification (HM)',
    'Health Professional',
];

const SERVICE_PLAN_NESTED_REF_ATTRS = [...SERVICE_PLAN_CATEGORY_REF_ATTRS, 'Wraparound'];

function normalizeServiceIdentifierString(serviceId) {
    if (!serviceId) return null;
    let idStr = String(serviceId);
    if (idStr.includes('/')) {
        idStr = idStr.split('/')[0].trim();
    }
    return idStr;
}

function buildCodeDescPairFromItem(item, codeAttrs, descAttrs) {
    const code = getValueMulti(item, codeAttrs);
    const desc = getValueMulti(item, descAttrs);
    if (!code && !desc) return null;
    return { code: code || '', description: desc || '' };
}

function stripHealthProfessionalOtherSuffix(typeOther) {
    if (!typeOther) return typeOther;
    const s = String(typeOther);
    return s.includes(' - Other') ? s.split(' - Other')[0] : typeOther;
}

function readHealthProfessionalFields(item, typeCodeAttrs, typeOtherAttrs) {
    let typeCode = getValueMulti(item, typeCodeAttrs) || '';
    let typeOther = getValueMulti(item, typeOtherAttrs) || '';
    if (typeOther) {
        typeOther = stripHealthProfessionalOtherSuffix(typeOther);
    }
    return { typeCode, typeOther };
}

const getServiceFromServicePlan = (servicePlanItem) => {
    if (!servicePlanItem) return null;
    const servicePlanIdValue = getValueMulti(servicePlanItem, [
        REF_ATTR.SERVICE_PLAN_ID,
        ATTRIBUTE_NAMES.SERVICE_PLAN_ID
    ]);
    if (!servicePlanIdValue) return null;

    const servicePlanIdStr = String(servicePlanIdValue).trim();
    if (servicePlanIdStr.includes('-')) {
        const parts = servicePlanIdStr.split('-');
        return parts.length >= 2 ? parts.slice(1).join('-').trim() : servicePlanIdStr;
    }
    return servicePlanIdStr;
};

const getServiceIdentifierFromServicePlan = (servicePlanItem, refItemsMap) => {
    if (!servicePlanItem) return null;

    const idAttrs = [
        REF_ATTR.SERVICE_ID_ITEM_ID,
        REF_ATTR.SERVICE_ID_ITEM_ID_ALT,
        ATTRIBUTE_NAMES.SERVICE_ID_ITEM_ID,
        'Service ID /  Item ID',
        'Service ID/Item ID',
    ];

    const directId = normalizeServiceIdentifierString(getValueMulti(servicePlanItem, idAttrs));
    if (directId) return directId;

    if (!refItemsMap) return null;

    for (const refAttr of SERVICE_PLAN_CATEGORY_REF_ATTRS) {
        const refId = extractRefId(getValue(servicePlanItem, refAttr));
        if (!refId) continue;
        const refItem = refItemsMap.get(refId);
        if (!refItem) continue;
        const fromRef = normalizeServiceIdentifierString(getValueMulti(refItem, idAttrs));
        if (fromRef) return fromRef;
    }

    return null;
};

const getItemDescriptionFromServicePlan = (servicePlanItem, refItemsMap) => {
    if (!servicePlanItem) return { code: '', description: '' };

    const codeAttrs = [
        ATTRIBUTE_NAMES.ITEM_DESCRIPTION_CODE,
        'Item ID',
        'Item Description Code',
    ];
    const descAttrs = [
        ATTRIBUTE_NAMES.ITEM_DESCRIPTION,
        'Item',
        'Item Description',
    ];

    const direct = buildCodeDescPairFromItem(servicePlanItem, codeAttrs, descAttrs);
    if (direct) return direct;

    if (!refItemsMap) return { code: '', description: '' };

    for (const refAttr of SERVICE_PLAN_CATEGORY_REF_ATTRS) {
        const refId = extractRefId(getValue(servicePlanItem, refAttr));
        if (!refId) continue;
        const refItem = refItemsMap.get(refId);
        if (!refItem) continue;
        const fromRef = buildCodeDescPairFromItem(refItem, codeAttrs, descAttrs);
        if (fromRef) return fromRef;
    }

    return { code: '', description: '' };
};

const getWraparoundDescriptionFromServicePlan = (servicePlanItem, refItemsMap) => {
    if (!servicePlanItem) return { code: '', description: '' };

    const codeAttrs = [
        ATTRIBUTE_NAMES.WRAPAROUND_DESCRIPTION_CODE,
        'Wraparound Item ID',
        'Wraparound Description Code'
    ];
    const descAttrs = [
        ATTRIBUTE_NAMES.WRAPAROUND_DESCRIPTION,
        'Wraparound Description'
    ];

    const directCode = getValueMulti(servicePlanItem, codeAttrs);
    const directDesc = getValueMulti(servicePlanItem, descAttrs);

    if (directCode || directDesc) {
        return {
            code: directCode || '',
            description: directDesc || ''
        };
    }

    if (refItemsMap) {
        const wraparoundRefValue = getValue(servicePlanItem, 'Wraparound');
        const wraparoundRefId = extractRefId(wraparoundRefValue);

        if (wraparoundRefId) {
            const wraparoundItem = refItemsMap.get(wraparoundRefId);
            if (wraparoundItem) {
                const refCode = getValueMulti(wraparoundItem, codeAttrs);
                const refDesc = getValueMulti(wraparoundItem, descAttrs);
                return {
                    code: refCode || '',
                    description: refDesc || ''
                };
            }
        }
    }

    return { code: '', description: '' };
};

const getHealthProfessionalFromServicePlan = (servicePlanItem, refItemsMap) => {
    if (!servicePlanItem) return { typeCode: '', typeOther: '' };

    const typeCodeAttrs = [
        ATTRIBUTE_NAMES.HEALTH_PROFESSIONAL_TYPE_CODE,
        'Health Professional Type Code',
    ];
    const typeOtherAttrs = [
        ATTRIBUTE_NAMES.HEALTH_PROFESSIONAL_TYPE_OTHER,
        'Health Professional Type',
    ];

    const direct = readHealthProfessionalFields(servicePlanItem, typeCodeAttrs, typeOtherAttrs);
    if (direct.typeCode || direct.typeOther) {
        return direct;
    }

    if (!refItemsMap) return { typeCode: '', typeOther: '' };

    const healthProfRefId = extractRefId(getValue(servicePlanItem, 'Health Professional'));
    if (!healthProfRefId) return { typeCode: '', typeOther: '' };

    const healthProfItem = refItemsMap.get(healthProfRefId);
    if (!healthProfItem) return { typeCode: '', typeOther: '' };

    return readHealthProfessionalFields(healthProfItem, typeCodeAttrs, typeOtherAttrs);
};

const stripEmojiFromFundingSource = (str) => (str || '').replace(/[\u{1F300}-\u{1F9FF}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, '').trim();

const getFundingSourceNameFromItem = (fsItem) => {
    if (!fsItem) return null;
    const name = getValueMulti(fsItem, [
        REF_ATTR.FS_NAME,
        REF_ATTR.FS_TITLE,
        REF_ATTR.FS_FUNDING_SOURCE_NAME,
        REF_ATTR.FS_FULL_NAME,
        ATTRIBUTE_NAMES.FULL_NAME
    ]);
    if (!name) return null;

    let raw;
    if (typeof name === 'object' && name !== null) {
        raw = name.name ? String(name.name).trim() : String(name).trim();
    } else {
        raw = String(name).trim();
    }
    return stripEmojiFromFundingSource(raw) || null;
};

function mapLeanItemsToProcessedSaHExportRows(allItems) {
    return allItems.map((item) => {
        const scheduledStart = getValue(item, ATTRIBUTE_NAMES.SCHEDULED_START);
        const actualEnd = getValue(item, ATTRIBUTE_NAMES.ACTUAL_END);
        const transactionStatusValue = getValue(item, ATTRIBUTE_NAMES.TRANSACTION_STATUS);
        const paymentStatusValue = getValue(item, ATTRIBUTE_NAMES.PAYMENT_STATUS);

        return {
            item,
            scheduledStartDate: parseDate(scheduledStart),
            actualEndDate: parseDate(actualEnd),
            participantName: '',
            totalAmountNum: parseNumber(getValue(item, ATTRIBUTE_NAMES.TOTAL_AMOUNT)),
            govSubsidyNum: parseNumber(getValue(item, ATTRIBUTE_NAMES.GOV_SUBSIDY)),
            participantContributionNum: parseNumber(getValue(item, ATTRIBUTE_NAMES.PARTICIPANT_CONTRIBUTION)),
            transactionStatus: formatStatus(transactionStatusValue),
            paymentStatus: formatStatus(paymentStatusValue),
            servicePlanId: extractRefId(getValue(item, ATTRIBUTE_NAMES.SERVICE_PLAN)),
            participantProfileId: extractRefId(getValue(item, ATTRIBUTE_NAMES.PARTICIPANT_PROFILE)),
            fundingSourceIds: extractAllRefIds(getValue(item, ATTRIBUTE_NAMES.FUNDING_SOURCE)),
        };
    });
}

function compareSaHExportRowsBySortField(a, b, selectedSortField, sortMultiplier) {
    const aVal = a[selectedSortField];
    const bVal = b[selectedSortField];
    if (aVal === null && bVal === null) return 0;
    if (aVal === null) return 1;
    if (bVal === null) return -1;
    const aTime = aVal instanceof Date ? aVal.getTime() : aVal;
    const bTime = bVal instanceof Date ? bVal.getTime() : bVal;
    return (aTime < bTime ? -1 : aTime > bTime ? 1 : 0) * sortMultiplier;
}

function collectSaHExportReferenceIdSets(processedItems) {
    const servicePlanIds = new Set();
    const participantProfileIds = new Set();
    const fundingSourceIds = new Set();

    for (const p of processedItems) {
        if (p.servicePlanId) servicePlanIds.add(p.servicePlanId);
        if (p.participantProfileId) participantProfileIds.add(p.participantProfileId);
        for (const fsId of p.fundingSourceIds) {
            if (fsId) fundingSourceIds.add(fsId);
        }
    }
    return { servicePlanIds, participantProfileIds, fundingSourceIds };
}

function populateParticipantNamesOnSaHExportRows(processedItems, refItemsMap) {
    for (const p of processedItems) {
        const fallbackName = String(getValue(p.item, ATTRIBUTE_NAMES.PARTICIPANT_FULL_NAME) || '');
        if (!p.participantProfileId) {
            p.participantName = fallbackName;
            continue;
        }
        const participantProfileItem = refItemsMap.get(p.participantProfileId);
        const profileName = getParticipantNameFromProfile(participantProfileItem);
        p.participantName = profileName || fallbackName;
    }
}

async function mergeNestedServicePlanRefItems(workspaceId, boardId, servicePlanIds, refItemsMap) {
    const nestedRefIds = new Set();
    for (const servicePlanId of servicePlanIds) {
        const servicePlanItem = refItemsMap.get(servicePlanId);
        if (!servicePlanItem?.data) continue;
        for (const refAttr of SERVICE_PLAN_NESTED_REF_ATTRS) {
            const refValue = getValue(servicePlanItem, refAttr);
            for (const id of extractAllRefIds(refValue)) {
                if (id) nestedRefIds.add(id);
            }
        }
    }
    if (nestedRefIds.size === 0) return;

    const nestedRefItemsMap = await bulkFetchExportReferenceItems(workspaceId, boardId, [...nestedRefIds]);
    for (const [key, value] of nestedRefItemsMap) {
        refItemsMap.set(key, value);
    }
}

/**
 * @openapi
 * /api/export/{workspaceId}/{boardId}/invoice-csv:
 *   get:
 *     tags: [Export]
 *     summary: Export invoice line items as CSV
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *       - { in: query, name: participant, schema: { type: string } }
 *       - { in: query, name: startDate, schema: { type: string, format: date } }
 *       - { in: query, name: endDate, schema: { type: string, format: date } }
 *       - { in: query, name: serviceDeliveryStart, schema: { type: string, format: date } }
 *       - { in: query, name: serviceDeliveryEnd, schema: { type: string, format: date } }
 *       - { in: query, name: transactionStatus, schema: { type: string } }
 *       - { in: query, name: paymentStatus, schema: { type: string } }
 *       - { in: query, name: fundingSource, schema: { type: string } }
 *       - { in: query, name: sortBy, schema: { type: string, default: scheduledServiceDate } }
 *       - { in: query, name: sortOrder, schema: { type: string, enum: [asc, desc], default: asc } }
 *       - { in: query, name: limit, schema: { type: string, default: all } }
 *     responses:
 *       200:
 *         description: CSV export
 *         content:
 *           text/csv:
 *             schema: { type: string }
 *       400: { description: WorkspaceId and boardId are required }
 *       500: { description: Server error }
 */
router.get('/:workspaceId/:boardId/invoice-csv', authenticateToken, async (req, res) => {
    const startTime = Date.now();
    try {
        const { workspaceId, boardId } = req.params;
        const {
            participant = '',
            startDate,
            endDate,
            serviceDeliveryStart,
            serviceDeliveryEnd,
            transactionStatus: transactionStatusFilter = '',
            paymentStatus: paymentStatusFilter = '',
            sortBy = 'scheduledServiceDate',
            sortOrder = 'asc',
            limit = 'all',
            fundingSource: fundingSourceFilter = ''
        } = req.query;

        if (!workspaceId || !boardId) {
            return res.status(400).json({ message: 'WorkspaceId and boardId are required' });
        }

        info('Export-Service', 'Starting optimized CSV export (DB only)', {
            workspaceId, boardId, participant
        }, req ?? null);

        const folderIds = await getExportFolderIds('Master Plan,Shift Planning and Reporting', workspaceId, boardId);
        const baseQuery = { workspaceId, boardId };
        if (folderIds.length > 0) {
            baseQuery.folderId = { $in: folderIds };
        }

        const allItems = await Item.find(baseQuery).lean();

        info('Export-Service', 'Fetched items from database', {
            count: allItems.length
        }, req ?? null);

        let processedItems = mapLeanItemsToProcessedSaHExportRows(allItems);

        processedItems = applySaHInvoiceInitialFilters(processedItems, {
            startDate,
            endDate,
            serviceDeliveryStart,
            serviceDeliveryEnd,
            transactionStatusFilter,
            paymentStatusFilter,
        });

        let totals = processedItems.reduce((acc, p) => ({
            totalAmount: acc.totalAmount + p.totalAmountNum,
            totalGovSubsidy: acc.totalGovSubsidy + p.govSubsidyNum,
            totalParticipantContribution: acc.totalParticipantContribution + p.participantContributionNum,
            total: acc.total + 1
        }), { totalAmount: 0, totalGovSubsidy: 0, totalParticipantContribution: 0, total: 0 });

        const sortFieldMap = {
            scheduledServiceDate: 'scheduledStartDate',
            serviceDeliveryDate: 'actualEndDate'
        };
        const selectedSortField = sortFieldMap[sortBy] || 'scheduledStartDate';
        const sortMultiplier = sortOrder === 'desc' ? -1 : 1;

        processedItems.sort((a, b) => compareSaHExportRowsBySortField(a, b, selectedSortField, sortMultiplier));

        const { servicePlanIds, participantProfileIds, fundingSourceIds } = collectSaHExportReferenceIdSets(processedItems);

        info('Export-Service', 'Bulk fetching reference data from DB', {
            servicePlans: servicePlanIds.size,
            participantProfiles: participantProfileIds.size,
            fundingSources: fundingSourceIds.size
        }, req ?? null);

        const allRefIds = [...servicePlanIds, ...participantProfileIds, ...fundingSourceIds];
        const refItemsMap = await bulkFetchExportReferenceItems(workspaceId, boardId, allRefIds);

        populateParticipantNamesOnSaHExportRows(processedItems, refItemsMap);

        processedItems = applySaHInvoicePostNameFilters(processedItems, {
            participant,
            fundingSourceFilter,
            refItemsMap,
            getFundingSourceNameFromItem,
        });

        // Recalculate totals after participant and funding source filtering
        totals = processedItems.reduce((acc, p) => ({
            totalAmount: acc.totalAmount + p.totalAmountNum,
            totalGovSubsidy: acc.totalGovSubsidy + p.govSubsidyNum,
            totalParticipantContribution: acc.totalParticipantContribution + p.participantContributionNum,
            total: acc.total + 1
        }), { totalAmount: 0, totalGovSubsidy: 0, totalParticipantContribution: 0, total: 0 });

        await mergeNestedServicePlanRefItems(workspaceId, boardId, servicePlanIds, refItemsMap);

        const itemIdsForInvoice = processedItems.map(p => p.item.itemId);
        const invoiceNumbers = await InvoiceNumber.find({
            workspaceId,
            boardId,
            itemId: { $in: itemIdsForInvoice }
        }).lean();
        const invoiceNumberMap = new Map(invoiceNumbers.map(inv => [inv.itemId, inv.invoiceNumber]));

        const sahRowHelpers = {
            getValue,
            ATTRIBUTE_NAMES,
            parseNumber,
            formatStatus,
            getServiceFromServicePlan,
            getServiceIdentifierFromServicePlan,
            getItemDescriptionFromServicePlan,
            getWraparoundDescriptionFromServicePlan,
            getHealthProfessionalFromServicePlan,
            getMyAgedCareIdFromProfile,
            getFundingSourceNameFromItem,
        };
        const transformedItems = processedItems.map((p) =>
            buildSaHInvoiceCsvRowFromProcessedItem(p, invoiceNumberMap, refItemsMap, sahRowHelpers)
        );

        const duration = Date.now() - startTime;
        info('Export-Service', 'Completed optimized CSV export (DB only)', {
            workspaceId,
            boardId,
            itemCount: transformedItems.length,
            durationMs: duration
        }, req ?? null);

        res.status(200).json({
            items: transformedItems,
            total: totals.total,
            totalAmount: totals.totalAmount,
            totalGovSubsidy: totals.totalGovSubsidy,
            totalParticipantContribution: totals.totalParticipantContribution,
            exportDurationMs: duration
        });
    } catch (err) {
        error('Export-Service', 'Failed to export invoice CSV', { err }, req);
        res.status(500).json({ message: 'Server error', error: err.message });
    }
});

/**
 * @openapi
 * /api/export/{workspaceId}/{boardId}/invoice-csv-ndis:
 *   get:
 *     tags: [Export]
 *     summary: Export NDIS invoice data
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *       - { in: query, name: participant, schema: { type: string } }
 *       - { in: query, name: startDate, schema: { type: string, format: date } }
 *       - { in: query, name: endDate, schema: { type: string, format: date } }
 *     responses:
 *       200: { description: NDIS invoice export result }
 *       400: { description: WorkspaceId and boardId are required }
 *       500: { description: Server error }
 */
router.get('/:workspaceId/:boardId/invoice-csv-ndis', authenticateToken, async (req, res) => {
    const result = await runNdisInvoiceCsvExport(req);
    if (result.err) {
        error('Export-Service', 'Failed to export NDIS invoice CSV', { err: result.err }, req);
    }
    res.status(result.status).json(result.json);
});

/**
 * @openapi
 * /api/export/{workspaceId}/{boardId}/monthly-statement-csv:
 *   get:
 *     tags: [Export]
 *     summary: Export monthly statement as CSV
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *       - { in: query, name: participant, schema: { type: string } }
 *       - { in: query, name: startDate, schema: { type: string, format: date } }
 *       - { in: query, name: endDate, schema: { type: string, format: date } }
 *       - { in: query, name: month, schema: { type: string } }
 *       - { in: query, name: year, schema: { type: string } }
 *       - { in: query, name: type, schema: { type: string, default: service } }
 *       - { in: query, name: categoryCode, schema: { type: string } }
 *       - { in: query, name: serviceTransactionStatus, schema: { type: string } }
 *       - { in: query, name: serviceFundingSource, schema: { type: string } }
 *     responses:
 *       200:
 *         description: CSV export
 *         content:
 *           text/csv:
 *             schema: { type: string }
 *       400: { description: WorkspaceId and boardId are required }
 *       500: { description: Server error }
 */
router.get('/:workspaceId/:boardId/monthly-statement-csv', authenticateToken, async (req, res) => {
    const startTime = Date.now();
    try {
        const { workspaceId, boardId } = req.params;
        const {
            participant = '',
            startDate,
            endDate,
            month,
            year,
            type = 'service',
            categoryCode,
            serviceTransactionStatus: serviceTransactionStatusFilter = '',
            serviceFundingSource: serviceFundingSourceFilter = ''
        } = req.query;

        if (!workspaceId || !boardId) {
            return res.status(400).json({ message: 'WorkspaceId and boardId are required' });
        }

        info('Export-Service', 'Starting monthly statement CSV export (DB only)', {
            workspaceId, boardId, participant, type
        }, req ?? null);

        let items;
        if (type === 'budget') {
            items = await fetchBudgetItems(workspaceId, boardId, {
                participant, month, year, categoryCode
            });
        } else {
            items = await fetchServiceItems(workspaceId, boardId, {
                participant, startDate, endDate,
                transactionStatusFilter: serviceTransactionStatusFilter,
                fundingSourceFilter: serviceFundingSourceFilter
            });
        }

        const duration = Date.now() - startTime;
        info('Export-Service', `Completed ${type} CSV export (DB only)`, {
            itemCount: items.length, durationMs: duration
        }, req ?? null);

        res.status(200).json({
            items,
            total: items.length,
            exportDurationMs: duration
        });
    } catch (err) {
        error('Export-Service', 'Failed to export monthly statement CSV', { err }, req);
        res.status(500).json({ message: 'Server error', error: err.message });
    }
});

export default router;
