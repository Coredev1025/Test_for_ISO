import InvoiceNumber from '../models/InvoiceNumber.js';
import Item from '../models/Item.js';
import {
    filterInvoiceGeneratorByDateAndParticipant,
    filterInvoiceGeneratorByPaymentStatus,
    filterInvoiceGeneratorByTransactionStatus,
    sortInvoiceGeneratorProcessedItems,
} from './itemsInvoiceGeneratorFilters.js';
import { bulkFetchReferenceItemsFromDB } from './itemsBulkReferenceFetch.js';
import { getFolderIds } from './itemsFolderIds.js';
import { parseInvoiceListPagination } from './itemsPagination.js';

const SAH_NESTED_SERVICE_REF_ATTRS = [
    'Home Support (HS)',
    'Assistive Technology (AT) - Short Term',
    'Assistive Technology (AT) - Ongoing',
    'Home Modification (HM)',
    'Health Professional',
    'Wraparound',
];

function saHGetValueFromItem(item, attributeName) {
    if (!item?.data) return null;
    return item.data[attributeName] ?? null;
}

function saHParseNumber(value) {
    if (value === null || value === undefined) return 0;
    if (typeof value === 'number') return value;
    if (typeof value === 'string') {
        const match = value.match(/-?\d+(?:\.\d+)?/);
        return match ? parseFloat(match[0]) : 0;
    }
    return 0;
}

function saHParseDate(value) {
    if (value === null || value === undefined || value === '') return null;
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
    if (typeof value === 'string' || typeof value === 'number') {
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? null : date;
    }
    return null;
}

function saHGetLabelNames(item, attributeName) {
    if (!item.data) return [];
    const statusData = item.data[attributeName];
    if (!statusData) return [];
    if (Array.isArray(statusData) && statusData.length > 0) {
        return statusData.map((el) => {
            if (typeof el === 'object' && el.name) return el.name;
            return String(el);
        });
    }
    if (typeof statusData === 'object' && statusData.name) return [statusData.name];
    if (typeof statusData === 'string') return [statusData];
    return [String(statusData)];
}

function saHGetRawStatusData(item, attributeName) {
    if (!item.data) return null;
    return item.data[attributeName] ?? null;
}

async function saHBuildSingleProcessedItem(item, ctx) {
    const { ATTRIBUTE_NAMES, REF_ATTRIBUTE_NAMES } = ctx;
    const scheduledStart = saHGetValueFromItem(item, ATTRIBUTE_NAMES.SCHEDULED_START);
    const actualEnd = saHGetValueFromItem(item, ATTRIBUTE_NAMES.ACTUAL_END);
    const participantIds = saHGetValueFromItem(item, ATTRIBUTE_NAMES.PARTICIPANT_PROFILE) || '';
    const participantId = participantIds.length > 0 ? participantIds[0] : '';
    let participantName = '';
    if (participantId) {
        const participantProfileItem = await Item.findOne({ itemId: participantId }).lean();
        participantName = saHGetValueFromItem(participantProfileItem, REF_ATTRIBUTE_NAMES.PROFILE_FULL_NAME);
    }
    return {
        item,
        scheduledStartDate: saHParseDate(scheduledStart),
        actualEndDate: saHParseDate(actualEnd),
        participantName: String(participantName),
        totalAmountNum: saHParseNumber(saHGetValueFromItem(item, ATTRIBUTE_NAMES.TOTAL_AMOUNT)),
        govSubsidyNum: saHParseNumber(saHGetValueFromItem(item, ATTRIBUTE_NAMES.GOV_SUBSIDY)),
        participantContributionNum: saHParseNumber(saHGetValueFromItem(item, ATTRIBUTE_NAMES.PARTICIPANT_CONTRIBUTION)),
        transactionStatusNames: saHGetLabelNames(item, ATTRIBUTE_NAMES.TRANSACTION_STATUS),
        paymentStatusNames: saHGetLabelNames(item, ATTRIBUTE_NAMES.PAYMENT_STATUS || 'Payment Status'),
        transactionStatusRaw: saHGetRawStatusData(item, ATTRIBUTE_NAMES.TRANSACTION_STATUS),
        paymentStatusRaw: saHGetRawStatusData(item, ATTRIBUTE_NAMES.PAYMENT_STATUS || 'Payment Status'),
    };
}

function saHCollectRefIdsFromPageItems(pageItems, ATTRIBUTE_NAMES, extractRefId, extractAllRefIds) {
    const servicePlanIds = new Set();
    const participantProfileIds = new Set();
    const fundingSourceIds = new Set();
    for (const processedItem of pageItems) {
        const item = processedItem.item;
        const getValue = (attributeName) => saHGetValueFromItem(item, attributeName);
        const spId = extractRefId(getValue(ATTRIBUTE_NAMES.SERVICE_PLAN));
        if (spId) servicePlanIds.add(spId);
        const ppId = extractRefId(getValue(ATTRIBUTE_NAMES.PARTICIPANT_PROFILE));
        if (ppId) participantProfileIds.add(ppId);
        const fsIds = extractAllRefIds(getValue(ATTRIBUTE_NAMES.FUNDING_SOURCE));
        fsIds.forEach((id) => fundingSourceIds.add(id));
    }
    return { servicePlanIds, participantProfileIds, fundingSourceIds };
}

/** Merges nested service-plan refs into `refItemsMap`; returns count of nested ids fetched. */
async function saHMergeNestedRefsFromPlans(
    workspaceId,
    boardId,
    servicePlanIds,
    refItemsMap,
    getValueFromFlatData,
    extractAllRefIds,
) {
    const nestedRefIds = new Set();
    for (const servicePlanId of servicePlanIds) {
        const servicePlanItem = refItemsMap.get(servicePlanId);
        if (!(servicePlanItem && servicePlanItem.data)) continue;
        for (const refAttr of SAH_NESTED_SERVICE_REF_ATTRS) {
            const refValue = getValueFromFlatData(servicePlanItem, refAttr);
            extractAllRefIds(refValue).forEach((id) => nestedRefIds.add(id));
        }
    }
    const nestedRefs = nestedRefIds.size;
    if (nestedRefs === 0) return 0;
    const nestedRefItemsMap = await bulkFetchReferenceItemsFromDB(workspaceId, boardId, [...nestedRefIds]);
    for (const [key, value] of nestedRefItemsMap) {
        refItemsMap.set(key, value);
    }
    return nestedRefs;
}

function formatSaHStatusLabel(value) {
    if (!value) return undefined;
    if (Array.isArray(value) && value.length > 0) {
        return value
            .map((el) => (typeof el === 'object' && el.name ? el.name : String(el)))
            .filter(Boolean)
            .join(', ');
    }
    if (typeof value === 'object' && value.name) return value.name;
    if (typeof value === 'string') return value;
    return String(value);
}

function prescribedItemToYN(prescribedItem) {
    return prescribedItem === true || prescribedItem === 'true' || prescribedItem === 'Y' ? 'Y' : 'N';
}

function itemFirstPaymentToDisplay(raw) {
    if (typeof raw === 'boolean') return raw ? 'True' : 'False';
    if (typeof raw === 'string') {
        const normalized = raw.trim().toLowerCase();
        return ['true', 'y', 'yes'].includes(normalized) ? 'True' : 'False';
    }
    if (raw !== undefined && raw !== null) {
        return String(raw).trim().toLowerCase() === 'y' ? 'True' : 'False';
    }
    return 'False';
}

function itemPurchasedMethodToLoanedOrPurchased(itemPurchasedMethod) {
    if (!itemPurchasedMethod) return undefined;
    const methodName =
        typeof itemPurchasedMethod === 'object' ? itemPurchasedMethod.name || '' : String(itemPurchasedMethod || '');
    if (!methodName) return undefined;
    return methodName.toLowerCase().trim().includes('loan') ? 'LOANED' : 'PURCHASED';
}

function localeAuDdMmYyyy(raw) {
    if (!raw) return null;
    const date = new Date(raw);
    return Number.isNaN(date.getTime())
        ? null
        : date.toLocaleString('en-AU', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function joinedFundingSources(fundingSourceData, refItemsMap, extractAllRefIds, getFundingSourceNameFromItem) {
    if (!fundingSourceData) return undefined;
    const names = [];
    for (const fsId of extractAllRefIds(fundingSourceData)) {
        const fsName = getFundingSourceNameFromItem(refItemsMap.get(fsId));
        if (fsName) names.push(fsName);
    }
    return names.length > 0 ? names.join(', ') : undefined;
}

function saHFlattenLenderName(ifLoanedLenderName) {
    if (!ifLoanedLenderName) return '';
    return typeof ifLoanedLenderName === 'object'
        ? ifLoanedLenderName.name || ''
        : String(ifLoanedLenderName);
}

function saHLoanFieldsForPurchaseMethod(getValue, itemPurchasedMethodString) {
    const ifLoanedLenderNameString = saHFlattenLenderName(getValue('If Loaned, Lender Name'));
    const ifLoanedLenderInvoiceNo = getValue('If Loaned, Lender Invoice No.') || '';
    if (itemPurchasedMethodString !== 'LOANED') {
        return { loanedByOrganisationName: '', loanedByInvoiceNumber: '' };
    }
    return {
        loanedByOrganisationName: ifLoanedLenderNameString || '',
        loanedByInvoiceNumber: ifLoanedLenderInvoiceNo || '',
    };
}

/** Returns service-plan–derived CSV/table fields when `servicePlanItem` exists. */
function saHDerivativesFromServicePlan(servicePlanItem, refItemsMap, g) {
    if (!servicePlanItem) {
        return {
            service: undefined,
            serviceIdentifier: undefined,
            itemDescriptionCode: '',
            itemDescription: '',
            wraparoundDescriptionCode: '',
            wraparoundDescription: '',
            healthProfessionalTypeCode: '',
            healthProfessionalTypeOther: '',
        };
    }
    const service = g.getServiceFromServicePlan(servicePlanItem);
    const serviceIdentifier = g.getServiceIdentifierFromServicePlan(servicePlanItem, refItemsMap);
    const itemDesc = g.getItemDescriptionFromServicePlan(servicePlanItem, refItemsMap);
    const wraparound = g.getWraparoundDescriptionFromServicePlan(servicePlanItem, refItemsMap);
    const healthProf = g.getHealthProfessionalFromServicePlan(servicePlanItem, refItemsMap);
    return {
        service,
        serviceIdentifier,
        itemDescriptionCode: itemDesc.code,
        itemDescription: itemDesc.description,
        wraparoundDescriptionCode: wraparound.code,
        wraparoundDescription: wraparound.description,
        healthProfessionalTypeCode: healthProf.typeCode,
        healthProfessionalTypeOther: healthProf.typeOther,
    };
}

function saHCareRecipientIdFromParticipantRef(getValue, ATTRIBUTE_NAMES, extractRefId, refItemsMap, getMyAgedCareIdFromProfile) {
    const participantProfileRefId = extractRefId(getValue(ATTRIBUTE_NAMES.PARTICIPANT_PROFILE));
    const participantProfileItem = participantProfileRefId ? refItemsMap.get(participantProfileRefId) : null;
    if (!participantProfileItem) return undefined;
    return getMyAgedCareIdFromProfile(participantProfileItem);
}

function saHMergedCachedInvoiceRow(cachedData, itemId, invoiceNumberMap, invoiceFileUrlMap) {
    return {
        ...cachedData,
        invoiceNumber: invoiceNumberMap.get(itemId) || cachedData.invoiceNumber,
        fileUrl: invoiceFileUrlMap.get(itemId) || cachedData.fileUrl,
    };
}

function saHWrapAroundAndItemFlags(unit, service) {
    const normalizedUnit = typeof unit === 'string' ? unit.toLowerCase() : '';
    const serviceLabel = service || '';
    return {
        serviceLabel,
        isItemUnit: normalizedUnit === 'item',
        isWraparound: serviceLabel.toLowerCase().includes('wraparound'),
    };
}

function saHItemOrWraparoundLabel(isItemUnit, isWraparound) {
    if (isItemUnit) return 'Item';
    if (isWraparound) return 'Wraparound';
    return '';
}

function saHGatedText(active, primary) {
    return active ? (primary || '') : '';
}

function saHFreshTransformedInvoiceRecord(processedItem, rowDeps) {
    const {
        ATTRIBUTE_NAMES,
        extractRefId,
        extractAllRefIds,
        refItemsMap,
        invoiceNumberMap,
        invoiceFileUrlMap,
        getFundingSourceNameFromItem,
        servicePlanFns,
        getMyAgedCareIdFromProfile,
    } = rowDeps;

    const item = processedItem.item;
    const itemId = item.itemId;
    const getValue = (attributeName) => saHGetValueFromItem(item, attributeName);

    const scheduledStart = getValue(ATTRIBUTE_NAMES.SCHEDULED_START) || null;
    const unit = getValue(ATTRIBUTE_NAMES.UNIT) || '';
    const quantity = Number(getValue(ATTRIBUTE_NAMES.QUANTITY)) || 0;
    const unitPrice = Number(getValue(ATTRIBUTE_NAMES.UNIT_PRICE)) || 0;
    const totalAmount = Number(getValue(ATTRIBUTE_NAMES.TOTAL_AMOUNT)) || 0;
    const govSubsidy = Number(getValue(ATTRIBUTE_NAMES.GOV_SUBSIDY)) || 0;
    const participantContribution = Number(getValue(ATTRIBUTE_NAMES.PARTICIPANT_CONTRIBUTION)) || 0;
    const notes = getValue(ATTRIBUTE_NAMES.ADDITIONAL_NOTES) || '';

    const servicePlanRefId = extractRefId(getValue(ATTRIBUTE_NAMES.SERVICE_PLAN));
    const servicePlanItem = servicePlanRefId ? refItemsMap.get(servicePlanRefId) : null;

    const {
        service,
        serviceIdentifier,
        itemDescriptionCode,
        itemDescription,
        wraparoundDescriptionCode,
        wraparoundDescription,
        healthProfessionalTypeCode,
        healthProfessionalTypeOther,
    } = saHDerivativesFromServicePlan(servicePlanItem, refItemsMap, servicePlanFns);

    const careRecipientIdentifier = saHCareRecipientIdFromParticipantRef(
        getValue,
        ATTRIBUTE_NAMES,
        extractRefId,
        refItemsMap,
        getMyAgedCareIdFromProfile,
    );

    const prescribedItemValue = prescribedItemToYN(getValue('Prescribed Item'));
    const itemFirstPaymentValue = itemFirstPaymentToDisplay(getValue('Item First Payment'));
    const itemPurchasedMethodString = itemPurchasedMethodToLoanedOrPurchased(formatSaHStatusLabel(getValue('Item Purchased Method')));
    const { loanedByOrganisationName, loanedByInvoiceNumber } = saHLoanFieldsForPurchaseMethod(getValue, itemPurchasedMethodString);

    const actualEnd = getValue(ATTRIBUTE_NAMES.ACTUAL_END) || null;
    const scheduledServiceDate = localeAuDdMmYyyy(scheduledStart);
    const serviceDeliveryDate = localeAuDdMmYyyy(actualEnd);

    const deliveredBy = formatSaHStatusLabel(getValue(ATTRIBUTE_NAMES.DELIVERED_BY));
    const deliveredByThirdParty = deliveredBy && deliveredBy.includes('Associated') ? 'True' : 'False';

    const fundingSource = joinedFundingSources(getValue(ATTRIBUTE_NAMES.FUNDING_SOURCE), refItemsMap, extractAllRefIds, getFundingSourceNameFromItem);

    const { serviceLabel, isItemUnit, isWraparound } = saHWrapAroundAndItemFlags(unit, service);
    const paymentStatusFormatted = formatSaHStatusLabel(getValue(ATTRIBUTE_NAMES.PAYMENT_STATUS) || getValue('Payment Status'));
    const transactionStatusFormatted = formatSaHStatusLabel(getValue(ATTRIBUTE_NAMES.TRANSACTION_STATUS));

    return {
        id: item.itemId,
        paymentStatus: paymentStatusFormatted,
        participant: processedItem?.participantName || '',
        service: serviceLabel,
        scheduledServiceDate,
        serviceDeliveryDate,
        unit,
        quantity,
        unitPrice,
        totalAmount,
        govSubsidy,
        participantContribution,
        fundingSource,
        transactionStatus: transactionStatusFormatted,
        notes,
        fileUrl: invoiceFileUrlMap.get(itemId) || null,
        invoiceNumber: invoiceNumberMap.get(itemId),
        careRecipientIdentifier,
        serviceIdentifier,
        deliveredByThirdParty,
        itemOrWraparound: saHItemOrWraparoundLabel(isItemUnit, isWraparound),
        itemDescriptionCode: saHGatedText(isItemUnit, itemDescriptionCode),
        itemDescription: saHGatedText(isItemUnit, itemDescription),
        wraparoundDescriptionCode: saHGatedText(isWraparound, wraparoundDescriptionCode),
        wraparoundDescription: saHGatedText(isWraparound, wraparoundDescription),
        prescribedItem: prescribedItemValue,
        itemPurchasedMethod: itemPurchasedMethodString,
        loanedByOrganisationName,
        loanedByInvoiceNumber,
        healthProfessionalTypeCode,
        healthProfessionalTypeOther,
        itemFirstPayment: itemFirstPaymentValue,
    };
}

/** Row transform for invoice-generator SaH (cached path + bulk maps included). */
export function createSaHInvoiceRowTransformer(ctx) {
    const {
        workspaceId,
        boardId,
        ATTRIBUTE_NAMES,
        extractRefId,
        extractAllRefIds,
        refItemsMap,
        invoiceNumberMap,
        invoiceFileUrlMap,
        getCachedTransform,
        setCachedTransform,
        getServiceFromServicePlan,
        getServiceIdentifierFromServicePlan,
        getItemDescriptionFromServicePlan,
        getWraparoundDescriptionFromServicePlan,
        getHealthProfessionalFromServicePlan,
        getMyAgedCareIdFromProfile,
        getFundingSourceNameFromItem,
    } = ctx;

    const rowDeps = {
        ATTRIBUTE_NAMES,
        extractRefId,
        extractAllRefIds,
        refItemsMap,
        invoiceNumberMap,
        invoiceFileUrlMap,
        getFundingSourceNameFromItem,
        getMyAgedCareIdFromProfile,
        servicePlanFns: {
            getServiceFromServicePlan,
            getServiceIdentifierFromServicePlan,
            getItemDescriptionFromServicePlan,
            getWraparoundDescriptionFromServicePlan,
            getHealthProfessionalFromServicePlan,
        },
    };

    return (processedItem) => {
        const item = processedItem.item;
        const itemId = item.itemId;
        const itemUpdatedAt = item.updatedAt || item.createdAt;
        const cachedData = getCachedTransform(workspaceId, boardId, itemId, itemUpdatedAt);
        if (cachedData) {
            return saHMergedCachedInvoiceRow(cachedData, itemId, invoiceNumberMap, invoiceFileUrlMap);
        }
        const transformedData = saHFreshTransformedInvoiceRecord(processedItem, rowDeps);
        setCachedTransform(workspaceId, boardId, item.itemId, transformedData);
        return transformedData;
    };
}

async function fetchSaHLeanItems(workspaceId, boardId) {
    const baseQuery = { workspaceId, boardId };
    const folderIds = await getFolderIds('Master Plan,Shift Planning and Reporting', workspaceId, boardId);
    if (folderIds?.length > 0) baseQuery.folderId = { $in: folderIds };
    return Item.find(baseQuery).lean();
}

/** Full SaH invoice-generator JSON payload ({ items, totals… }). */
export async function executeSaHInvoiceGeneratorRequest(svc, query) {
    const {
        workspaceId,
        boardId,
        ATTRIBUTE_NAMES,
        extractRefId,
        extractAllRefIds,
        getValueFromFlatData,
        getServiceFromServicePlan,
        getServiceIdentifierFromServicePlan,
        getItemDescriptionFromServicePlan,
        getWraparoundDescriptionFromServicePlan,
        getHealthProfessionalFromServicePlan,
        getMyAgedCareIdFromProfile,
        getFundingSourceNameFromItem,
        getCachedTransform,
        setCachedTransform,
        info,
        req,
    } = svc;

    const {
        participant = '',
        startDate,
        endDate,
        serviceDeliveryStart,
        serviceDeliveryEnd,
        transactionStatus: transactionStatusFilter = '',
        paymentStatus: paymentStatusFilter = '',
        page = 1,
        limit: limitParam,
        sortBy = 'scheduledServiceDate',
        sortOrder = 'asc',
    } = query;

    const { skip, limitNumber, applyPagination } = parseInvoiceListPagination(limitParam, page);

    let allItems;
    try {
        allItems = await fetchSaHLeanItems(workspaceId, boardId);
    } catch (dbErr) {
        throw Object.assign(new Error(dbErr.message), { code: 'DB_FETCH_ITEMS', dbErr });
    }

    const processedItems = await Promise.all(allItems.map((item) => saHBuildSingleProcessedItem(item, svc)));

    let filteredItems = filterInvoiceGeneratorByDateAndParticipant(processedItems, {
        startDate,
        endDate,
        serviceDeliveryStart,
        serviceDeliveryEnd,
        participant,
    });
    filteredItems = filterInvoiceGeneratorByTransactionStatus(filteredItems, transactionStatusFilter);
    filteredItems = filterInvoiceGeneratorByPaymentStatus(filteredItems, paymentStatusFilter);

    const totalsData = {
        totalAmount: 0,
        totalGovSubsidy: 0,
        totalParticipantContribution: 0,
        total: 0,
    };
    for (const p of filteredItems) {
        totalsData.totalAmount += p.totalAmountNum;
        totalsData.totalGovSubsidy += p.govSubsidyNum;
        totalsData.totalParticipantContribution += p.participantContributionNum;
        totalsData.total++;
    }

    sortInvoiceGeneratorProcessedItems(filteredItems, sortBy, sortOrder);

    const pageSlice = applyPagination && limitNumber ? filteredItems.slice(skip, skip + limitNumber) : filteredItems;

    const refs = saHCollectRefIdsFromPageItems(pageSlice, ATTRIBUTE_NAMES, extractRefId, extractAllRefIds);
    const allRefIds = [...refs.servicePlanIds, ...refs.participantProfileIds, ...refs.fundingSourceIds];
    let refItemsMap = await bulkFetchReferenceItemsFromDB(workspaceId, boardId, allRefIds);
    const nestedRefs = await saHMergeNestedRefsFromPlans(workspaceId, boardId, refs.servicePlanIds, refItemsMap, getValueFromFlatData, extractAllRefIds);

    info(
        'Items-Service',
        'Bulk fetched reference items from DB (invoice-generator)',
        {
            servicePlans: refs.servicePlanIds.size,
            participantProfiles: refs.participantProfileIds.size,
            fundingSources: refs.fundingSourceIds.size,
            nestedRefs,
            totalFound: refItemsMap.size,
        },
        req ?? null,
    );

    const itemIdsForInvoice = pageSlice.map((p) => p.item.itemId);
    const invoiceNumbers = await InvoiceNumber.find({
        workspaceId,
        boardId,
        itemId: { $in: itemIdsForInvoice },
        type: 'PDF',
    }).lean();
    const invoiceNumberMap = new Map(invoiceNumbers.map((inv) => [inv.itemId, inv.invoiceNumber]));
    const invoiceFileUrlMap = new Map(invoiceNumbers.map((inv) => [inv.itemId, inv.pdfLink || null]));

    const transformRow = createSaHInvoiceRowTransformer({
        workspaceId,
        boardId,
        ATTRIBUTE_NAMES,
        extractRefId,
        extractAllRefIds,
        refItemsMap,
        invoiceNumberMap,
        invoiceFileUrlMap,
        getCachedTransform,
        setCachedTransform,
        getServiceFromServicePlan,
        getServiceIdentifierFromServicePlan,
        getItemDescriptionFromServicePlan,
        getWraparoundDescriptionFromServicePlan,
        getHealthProfessionalFromServicePlan,
        getMyAgedCareIdFromProfile,
        getFundingSourceNameFromItem,
    });

    const transformedItems = pageSlice.map(transformRow);

    return {
        items: transformedItems,
        total: totalsData.total || 0,
        totalAmount: totalsData.totalAmount || 0,
        totalGovSubsidy: totalsData.totalGovSubsidy || 0,
        totalParticipantContribution: totalsData.totalParticipantContribution || 0,
    };
}
