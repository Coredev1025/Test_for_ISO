import Item from '../models/Item.js';
import InvoiceNumber from '../models/InvoiceNumber.js';
import Business from '../models/Business.js';
import { info, warn } from './logger.js';
import { bulkFetchExportReferenceItems } from './exportOptimizedBulkFetch.js';
import { getExportFolderIds } from './exportOptimizedFolderIds.js';
import {
    buildNdisMasterPlanServiceRows,
    NDIS_MASTERPLAN_ATTR,
    NDIS_SERVICEPLAN_ATTR,
    extractRefId as extractNdisRefId,
    extractAllRefIds as extractNdisAllRefIds,
    formatLabelValue as formatNdisLabelValue,
    getValueMulti as getNdisValueMulti,
    formatDdMmYyyy,
    formatDurationHhhMm,
    sanitizeDigits,
    getParticipantDisplayName as getNdisParticipantDisplayName,
    getParticipantNdisNumber,
    mapCancellationReasonCode,
    resolveNdisClaimType,
    isUuidLike as isUuidLikeNdis,
} from './ndisServiceRecords.js';

function sanitizeClaimReference(value) {
    if (!value) return '';
    const raw = String(value);
    const cleaned = raw.replace(/\s+/g, '_').replace(/[^A-Za-z0-9/_-]/g, '');
    return cleaned.slice(0, 50);
}

function formatNdisCsvNumber(value, decimals = 2) {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n)) return '';
    const fixed = n.toFixed(decimals);
    return fixed.replace(/\.00$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
}

function createResolveRefName(refItemsMap) {
    return (refId) => {
        const refItem = refItemsMap.get(refId);
        if (!refItem?.data) return '';
        const candidates = [
            'Cancellation Reason',
            'Service Delivery Mode',
            'Name',
            'Definition',
            'Full Name/Preferred Name',
            'Preferred Name'
        ];
        for (const key of candidates) {
            const v = refItem.data[key];
            const label = formatNdisLabelValue(v).trim();
            if (label && !isUuidLikeNdis(label)) return label;
        }
        return '';
    };
}

function trimOuterCsvDoubleQuotes(raw) {
    let t = String(raw || '').trim();
    if (t.startsWith('"')) t = t.slice(1);
    while (t.endsWith('"')) t = t.slice(0, -1);
    return t;
}

function normalizeHoursForCsvNdis(raw, formatDurationHhhMmFn) {
    const s = trimOuterCsvDoubleQuotes(raw);
    if (!s) return '';

    if (s.length > 20) return formatDurationHhhMmFn(s, 'hours');
    const strictTimeMatch = s.match(/^(\d{1,10}):(\d{1,2})(?::\d{1,2}(?:\.\d{1,10})?)?$/);
    if (strictTimeMatch) {
        const h = Number(strictTimeMatch[1]);
        const m = Number(strictTimeMatch[2]);
        if (Number.isFinite(h) && Number.isFinite(m) && m >= 0 && m < 60) {
            return `${h}:${String(m).padStart(2, '0')}`;
        }
    }

    return formatDurationHhhMmFn(s, 'hours');
}

function computeNdisQuantityAndHoursForRow(r, formatCsvNumber, formatDurationHhhMmFn, normalizeHoursForCsv) {
    let quantity = '';
    let hours = '';

    const unitStr = (r.unit || '').toString();
    const isHourUnit = unitStr.toLowerCase().includes('hour');
    const code = String(r.code || '');

    if (code === 'direct_support_time') {
        hours = formatDurationHhhMmFn(r.quantity, 'hours');
    } else if (code === 'centre_capital_costs') {
        hours = formatDurationHhhMmFn(r.quantity, 'hours');
    } else if (code === 'labour_travel_time') {
        hours = formatDurationHhhMmFn(r.quantity, 'minutes');
    } else if (code === 'non_face_to_face') {
        hours = formatDurationHhhMmFn(r.quantity, 'hours');
    } else if (code.startsWith('canc_') && isHourUnit) {
        hours = formatDurationHhhMmFn(r.quantity, 'hours');
    } else {
        quantity = formatCsvNumber(r.quantity);
    }

    if (hours) {
        hours = normalizeHoursForCsv(hours);
    }
    return { quantity, hours };
}

function collectRefIdSetsFromMasterItems(masterItems) {
    const servicePlanIds = new Set();
    const participantProfileIds = new Set();
    const cancellationTypeIds = new Set();
    const serviceDeliveryModeIds = new Set();
    const cancellationReasonIds = new Set();
    const allowancesRefIds = new Set();
    const nonFaceToFaceRefIds = new Set();

    for (const item of masterItems) {
        const spId = extractNdisRefId(item?.data?.[NDIS_MASTERPLAN_ATTR.SERVICE_PLAN]);
        if (spId && isUuidLikeNdis(spId)) servicePlanIds.add(spId);

        const ppId = extractNdisRefId(item?.data?.[NDIS_MASTERPLAN_ATTR.PARTICIPANT_PROFILE]);
        if (ppId && isUuidLikeNdis(ppId)) participantProfileIds.add(ppId);

        const ctId = extractNdisRefId(item?.data?.['Cancellation Type']);
        if (ctId && isUuidLikeNdis(ctId)) cancellationTypeIds.add(ctId);

        const modeIds = extractNdisAllRefIds(item?.data?.[NDIS_MASTERPLAN_ATTR.SERVICE_DELIVERY_MODE]).filter(isUuidLikeNdis);
        modeIds.forEach(id => serviceDeliveryModeIds.add(id));

        const crIds = extractNdisAllRefIds(item?.data?.[NDIS_MASTERPLAN_ATTR.CANCELLATION_REASON]).filter(isUuidLikeNdis);
        crIds.forEach(id => cancellationReasonIds.add(id));

        const allowanceIds = extractNdisAllRefIds(item?.data?.[NDIS_MASTERPLAN_ATTR.ALLOWANCES_TYPE]).filter(isUuidLikeNdis);
        allowanceIds.forEach(id => allowancesRefIds.add(id));

        const nf2fIds = extractNdisAllRefIds(item?.data?.[NDIS_MASTERPLAN_ATTR.NON_FACE_TO_FACE_SUPPORTS]).filter(isUuidLikeNdis);
        nf2fIds.forEach(id => nonFaceToFaceRefIds.add(id));
    }

    return {
        servicePlanIds,
        participantProfileIds,
        cancellationTypeIds,
        serviceDeliveryModeIds,
        cancellationReasonIds,
        allowancesRefIds,
        nonFaceToFaceRefIds,
    };
}

async function mergeSupportCatalogueIntoRefMap(workspaceId, boardId, servicePlanIds, refItemsMap) {
    const supportItemIds = new Set();
    for (const spId of servicePlanIds) {
        const spItem = refItemsMap.get(spId);
        if (!spItem?.data) continue;
        const dsId = extractNdisRefId(spItem.data[NDIS_SERVICEPLAN_ATTR.ITEM_DIRECT_SUPPORT]);
        const ptId = extractNdisRefId(spItem.data[NDIS_SERVICEPLAN_ATTR.ITEM_PROVIDER_TRAVEL_NON_LABOUR]);
        const abtId = extractNdisRefId(spItem.data[NDIS_SERVICEPLAN_ATTR.ITEM_ACTIVITY_TRANSPORT]);
        const cccId = extractNdisRefId(spItem.data[NDIS_SERVICEPLAN_ATTR.ITEM_CENTRE_CAPITAL]);
        [dsId, ptId, abtId, cccId].forEach(id => {
            if (id && isUuidLikeNdis(id)) supportItemIds.add(id);
        });
    }
    if (supportItemIds.size === 0) return;
    const supportMap = await bulkFetchExportReferenceItems(workspaceId, boardId, [...supportItemIds]);
    for (const [k, v] of supportMap) {
        refItemsMap.set(k, v);
    }
}

function filterApprovedMasterPlans(allMasterItems) {
    return allMasterItems.filter(item => {
        const approval = item?.data?.[NDIS_MASTERPLAN_ATTR.TIMESHEET_APPROVAL];
        return formatNdisLabelValue(approval).trim().toLowerCase() === 'approved';
    });
}

function detectJobStatusFieldNames(masterItems) {
    const defaults = [NDIS_MASTERPLAN_ATTR.JOB_STATUS, 'Job status', 'JobStatus'];
    for (const item of masterItems) {
        const keys = Object.keys(item?.data || {});
        if (keys.includes('Shift Status')) {
            return ['Shift Status', 'ShiftStatus'];
        }
    }
    return defaults;
}

function filterByParticipantName(masterItems, participant, refItemsMap) {
    if (!participant || participant === 'all') return masterItems;
    const needle = String(participant).toLowerCase();
    return masterItems.filter((item) => {
        const ppId = extractNdisRefId(item?.data?.[NDIS_MASTERPLAN_ATTR.PARTICIPANT_PROFILE]);
        const profileItem = ppId ? refItemsMap.get(ppId) : null;
        const name = getNdisParticipantDisplayName(profileItem) ||
            (item?.data?.[NDIS_MASTERPLAN_ATTR.PARTICIPANT_FULL_NAME]
                ? String(item.data[NDIS_MASTERPLAN_ATTR.PARTICIPANT_FULL_NAME])
                : '');
        return String(name || '').toLowerCase().includes(needle);
    });
}

function filterByPaymentStatus(masterItems, paymentStatusFilter) {
    if (!paymentStatusFilter || paymentStatusFilter === 'all') return masterItems;
    return masterItems.filter(item => {
        const ps = formatNdisLabelValue(
            getNdisValueMulti(item, [NDIS_MASTERPLAN_ATTR.PAYMENT_STATUS, 'Payment status', 'PaymentStatus'])
        ).trim();
        return ps === paymentStatusFilter;
    });
}

function filterByJobStatus(masterItems, jobStatusFilter, statusFieldAttributeNames) {
    if (!jobStatusFilter || jobStatusFilter === 'all') return masterItems;
    const desired = String(jobStatusFilter).trim().toLowerCase();
    return masterItems.filter(item => {
        const js = formatNdisLabelValue(getNdisValueMulti(item, statusFieldAttributeNames)).trim().toLowerCase();
        return js === desired;
    });
}

function parseOptionalDate(value) {
    return value ? new Date(value) : null;
}

function masterItemPassesDateWindow(item, startDateObj, endDateObj, serviceDeliveryStartObj, serviceDeliveryEndObj) {
    const scheduledStartRaw = item?.data?.[NDIS_MASTERPLAN_ATTR.SCHEDULED_START];
    const actualStartRaw = item?.data?.[NDIS_MASTERPLAN_ATTR.ACTUAL_START] ?? item?.data?.['Actual Shift Start Date & Time'];
    const scheduledStartDate = scheduledStartRaw ? new Date(scheduledStartRaw) : null;
    const actualStartDate = actualStartRaw ? new Date(actualStartRaw) : null;

    if (startDateObj && (!scheduledStartDate || isNaN(scheduledStartDate.getTime()) || scheduledStartDate < startDateObj)) {
        return false;
    }
    if (endDateObj && (!scheduledStartDate || isNaN(scheduledStartDate.getTime()) || scheduledStartDate > endDateObj)) {
        return false;
    }

    if (serviceDeliveryStartObj && (!actualStartDate || isNaN(actualStartDate.getTime()) || actualStartDate < serviceDeliveryStartObj)) {
        return false;
    }
    if (serviceDeliveryEndObj && (!actualStartDate || isNaN(actualStartDate.getTime()) || actualStartDate > serviceDeliveryEndObj)) {
        return false;
    }

    return true;
}

function filterByDateQuery(masterItems, { startDate, endDate, serviceDeliveryStart, serviceDeliveryEnd }) {
    const startDateObj = parseOptionalDate(startDate);
    const endDateObj = parseOptionalDate(endDate);
    const serviceDeliveryStartObj = parseOptionalDate(serviceDeliveryStart);
    const serviceDeliveryEndObj = parseOptionalDate(serviceDeliveryEnd);

    return masterItems.filter(item => masterItemPassesDateWindow(
        item,
        startDateObj,
        endDateObj,
        serviceDeliveryStartObj,
        serviceDeliveryEndObj
    ));
}

function getSortDateForMasterItem(item, sortBy) {
    const scheduledStartRaw = item?.data?.[NDIS_MASTERPLAN_ATTR.SCHEDULED_START];
    const actualStartRaw = item?.data?.[NDIS_MASTERPLAN_ATTR.ACTUAL_START] ?? item?.data?.['Actual Shift Start Date & Time'];
    if (sortBy === 'serviceDeliveryDate') {
        const d = actualStartRaw ? new Date(actualStartRaw) : null;
        return d && !isNaN(d.getTime()) ? d : null;
    }
    const d = scheduledStartRaw ? new Date(scheduledStartRaw) : null;
    return d && !isNaN(d.getTime()) ? d : null;
}

function sortMasterItemsInPlace(masterItems, sortBy, sortOrder) {
    const selectedSortOrder = sortOrder === 'desc' ? -1 : 1;
    masterItems.sort((a, b) => {
        const aD = getSortDateForMasterItem(a, sortBy);
        const bD = getSortDateForMasterItem(b, sortBy);
        const aNull = !aD;
        const bNull = !bD;
        if (aNull && bNull) return 0;
        if (aNull) return 1;
        if (bNull) return -1;
        if (aD.getTime() < bD.getTime()) return -1 * selectedSortOrder;
        if (aD.getTime() > bD.getTime()) return 1 * selectedSortOrder;
        return 0;
    });
}

function partitionItemsMissingNdisNumber(masterItems, refItemsMap) {
    const missingNdis = [];
    for (const item of masterItems) {
        const ppId = extractNdisRefId(item?.data?.[NDIS_MASTERPLAN_ATTR.PARTICIPANT_PROFILE]);
        const profileItem = ppId ? refItemsMap.get(ppId) : null;
        const ndisNumber = getParticipantNdisNumber(profileItem);
        if (!ndisNumber || ndisNumber === '0') {
            const participantName = getNdisParticipantDisplayName(profileItem) ||
                (item?.data?.[NDIS_MASTERPLAN_ATTR.PARTICIPANT_FULL_NAME]
                    ? String(item.data[NDIS_MASTERPLAN_ATTR.PARTICIPANT_FULL_NAME]).trim()
                    : '');
            missingNdis.push({ itemId: item.itemId, participant: participantName || '' });
        }
    }
    if (missingNdis.length === 0) {
        return { masterItems, missingNdis };
    }
    const invalidIds = new Set(missingNdis.map(m => m.itemId));
    return {
        masterItems: masterItems.filter(i => !invalidIds.has(i.itemId)),
        missingNdis,
    };
}

function buildSupportCatalogue(servicePlanItem, refItemsMap) {
    if (!servicePlanItem?.data) return {};
    const dsId = extractNdisRefId(servicePlanItem.data[NDIS_SERVICEPLAN_ATTR.ITEM_DIRECT_SUPPORT]);
    const ptId = extractNdisRefId(servicePlanItem.data[NDIS_SERVICEPLAN_ATTR.ITEM_PROVIDER_TRAVEL_NON_LABOUR]);
    const abtId = extractNdisRefId(servicePlanItem.data[NDIS_SERVICEPLAN_ATTR.ITEM_ACTIVITY_TRANSPORT]);
    const cccId = extractNdisRefId(servicePlanItem.data[NDIS_SERVICEPLAN_ATTR.ITEM_CENTRE_CAPITAL]);
    return {
        directSupport: dsId ? refItemsMap.get(dsId) : null,
        providerTravelNonLabour: ptId ? refItemsMap.get(ptId) : null,
        activityTransport: abtId ? refItemsMap.get(abtId) : null,
        centreCapital: cccId ? refItemsMap.get(cccId) : null,
    };
}

function resolveMultiRefFieldToLabel(value, resolveRefName) {
    const ids = extractNdisAllRefIds(value).filter(isUuidLikeNdis);
    if (ids.length > 0) {
        const names = ids.map(id => resolveRefName(id)).filter(Boolean);
        if (names.length > 0) return names.join(', ');
    }
    return formatNdisLabelValue(value).trim();
}

function cloneItemWithResolvedMultiFields(item, resolvedAllowances, resolvedNf2f, resolvedServiceDeliveryMode) {
    if (!resolvedAllowances && !resolvedNf2f && !resolvedServiceDeliveryMode) {
        return item;
    }
    return {
        ...item,
        data: {
            ...(item.data || {}),
            [NDIS_MASTERPLAN_ATTR.ALLOWANCES_TYPE]: resolvedAllowances || (item?.data?.[NDIS_MASTERPLAN_ATTR.ALLOWANCES_TYPE] ?? ''),
            [NDIS_MASTERPLAN_ATTR.NON_FACE_TO_FACE_SUPPORTS]: resolvedNf2f || (item?.data?.[NDIS_MASTERPLAN_ATTR.NON_FACE_TO_FACE_SUPPORTS] ?? ''),
            [NDIS_MASTERPLAN_ATTR.SERVICE_DELIVERY_MODE]: resolvedServiceDeliveryMode || (item?.data?.[NDIS_MASTERPLAN_ATTR.SERVICE_DELIVERY_MODE] ?? ''),
        }
    };
}

function resolveCancellationReasonCodeForItem(cancellationReasonValue, resolveRefName) {
    const crIds = extractNdisAllRefIds(cancellationReasonValue).filter(isUuidLikeNdis);
    let cancellationReasonLabel = '';
    if (crIds.length > 0) {
        cancellationReasonLabel = crIds.map(id => resolveRefName(id)).filter(Boolean).join(', ');
    }
    if (!cancellationReasonLabel) {
        cancellationReasonLabel = formatNdisLabelValue(cancellationReasonValue).trim();
    }
    return mapCancellationReasonCode(cancellationReasonLabel);
}

function pushDebugRawRowLog({
    debugLogsEnabled, workspaceId, boardId, itemId, item, participantName, claimReference,
    resolvedServiceDeliveryMode, resolvedAllowances, resolvedNf2f, req,
}) {
    if (!debugLogsEnabled) return;
    info('Export-Service', 'NDIS export raw DB values', {
        workspaceId,
        boardId,
        itemId,
        raw: {
            jobStatus: item?.data?.[NDIS_MASTERPLAN_ATTR.JOB_STATUS] ?? null,
            paymentStatus: item?.data?.[NDIS_MASTERPLAN_ATTR.PAYMENT_STATUS] ?? null,
            serviceDeliveryMode: item?.data?.[NDIS_MASTERPLAN_ATTR.SERVICE_DELIVERY_MODE] ?? null,
            cancellationReason: item?.data?.[NDIS_MASTERPLAN_ATTR.CANCELLATION_REASON] ?? null,
            allowancesType: item?.data?.[NDIS_MASTERPLAN_ATTR.ALLOWANCES_TYPE] ?? null,
            nonFaceToFaceSupports: item?.data?.[NDIS_MASTERPLAN_ATTR.NON_FACE_TO_FACE_SUPPORTS] ?? null,
            actualStart: item?.data?.[NDIS_MASTERPLAN_ATTR.ACTUAL_START] ?? item?.data?.['Actual Shift Start Date & Time'] ?? null,
            actualEnd: item?.data?.[NDIS_MASTERPLAN_ATTR.ACTUAL_END] ?? item?.data?.['Actual Shift End Date & Time'] ?? null,
        },
        resolved: {
            participantName,
            claimReference,
            serviceDeliveryMode: resolvedServiceDeliveryMode,
            allowancesType: resolvedAllowances,
            nonFaceToFaceSupports: resolvedNf2f,
        }
    }, req ?? null);
}

function pushDebugComputedRowLog({
    debugLogsEnabled, workspaceId, boardId, itemId, r, claimType, quantity, hours, cancellationReasonCode, req,
}) {
    if (!debugLogsEnabled) return;
    info('Export-Service', 'NDIS export computed row values', {
        workspaceId,
        boardId,
        itemId,
        rowCode: r.code || '',
        supportNumber: r.supportNumber || '',
        unit: r.unit || '',
        quantityRaw: r.quantity,
        baseClaimType: r.claimType || '',
        finalClaimType: claimType,
        quantityCsv: quantity,
        hoursCsv: hours,
        unitPriceCsv: formatNdisCsvNumber(r.unitPrice, 2),
        cancellationReasonCode: claimType === 'CANC' ? cancellationReasonCode : '',
    }, req ?? null);
}

function appendClaimRowsForMasterItem({
    item,
    refItemsMap,
    invoiceNumberMap,
    registrationNumber,
    abn,
    resolveRefName,
    claimRows,
    debugLogsEnabled,
    workspaceId,
    boardId,
    req,
}) {
    const itemId = item.itemId;
    const ppId = extractNdisRefId(item?.data?.[NDIS_MASTERPLAN_ATTR.PARTICIPANT_PROFILE]);
    const spId = extractNdisRefId(item?.data?.[NDIS_MASTERPLAN_ATTR.SERVICE_PLAN]);
    const ctId = extractNdisRefId(item?.data?.['Cancellation Type']);

    const participantProfileItem = ppId ? refItemsMap.get(ppId) : null;
    const servicePlanItem = spId ? refItemsMap.get(spId) : null;
    const cancellationTypeItem = ctId ? refItemsMap.get(ctId) : null;

    const participantName =
        getNdisParticipantDisplayName(participantProfileItem) ||
        (item?.data?.[NDIS_MASTERPLAN_ATTR.PARTICIPANT_FULL_NAME]
            ? String(item.data[NDIS_MASTERPLAN_ATTR.PARTICIPANT_FULL_NAME]).trim()
            : '');

    const supportCatalogue = buildSupportCatalogue(servicePlanItem, refItemsMap);

    const claimReference =
        invoiceNumberMap.get(itemId) ||
        formatNdisLabelValue(item?.data?.['Generated NDIS Invoice Number']).trim() ||
        '';

    const resolvedAllowances = resolveMultiRefFieldToLabel(item?.data?.[NDIS_MASTERPLAN_ATTR.ALLOWANCES_TYPE], resolveRefName);
    const resolvedNf2f = resolveMultiRefFieldToLabel(item?.data?.[NDIS_MASTERPLAN_ATTR.NON_FACE_TO_FACE_SUPPORTS], resolveRefName);
    const resolvedServiceDeliveryMode = resolveMultiRefFieldToLabel(
        item?.data?.[NDIS_MASTERPLAN_ATTR.SERVICE_DELIVERY_MODE],
        resolveRefName
    );

    const itemForRows = cloneItemWithResolvedMultiFields(item, resolvedAllowances, resolvedNf2f, resolvedServiceDeliveryMode);

    pushDebugRawRowLog({
        debugLogsEnabled,
        workspaceId,
        boardId,
        itemId,
        item,
        participantName,
        claimReference,
        resolvedServiceDeliveryMode,
        resolvedAllowances,
        resolvedNf2f,
        req,
    });

    const rows = buildNdisMasterPlanServiceRows({
        masterPlanItem: itemForRows,
        participantName,
        participantProfileItem,
        servicePlanItem,
        supportCatalogue,
        cancellationTypeItem,
        invoiceNumber: claimReference,
        invoicePdfLink: null,
    });

    const cancellationReasonCode = resolveCancellationReasonCodeForItem(
        item?.data?.[NDIS_MASTERPLAN_ATTR.CANCELLATION_REASON],
        resolveRefName
    );

    const actualStartRaw = item?.data?.[NDIS_MASTERPLAN_ATTR.ACTUAL_START] ?? item?.data?.['Actual Shift Start Date & Time'];
    const actualEndRaw = item?.data?.[NDIS_MASTERPLAN_ATTR.ACTUAL_END] ?? item?.data?.['Actual Shift End Date & Time'];
    const scheduledStartRaw = item?.data?.[NDIS_MASTERPLAN_ATTR.SCHEDULED_START];
    const scheduledEndRaw = item?.data?.[NDIS_MASTERPLAN_ATTR.SCHEDULED_END];

    const supportDeliveredFrom = formatDdMmYyyy(actualStartRaw || scheduledStartRaw);
    const supportDeliveredTo = formatDdMmYyyy(actualEndRaw || scheduledEndRaw);

    const ndisNumber = getParticipantNdisNumber(participantProfileItem);
    const claimReferenceCsv = sanitizeClaimReference(claimReference);
    const normalizeHours = (raw) => normalizeHoursForCsvNdis(raw, formatDurationHhhMm);

    for (const r of rows) {
        const claimType = resolveNdisClaimType(
            r.claimType,
            itemForRows?.data?.[NDIS_MASTERPLAN_ATTR.SERVICE_DELIVERY_MODE],
            r.code
        );

        const { quantity, hours } = computeNdisQuantityAndHoursForRow(
            r,
            formatNdisCsvNumber,
            formatDurationHhhMm,
            normalizeHours
        );

        pushDebugComputedRowLog({
            debugLogsEnabled,
            workspaceId,
            boardId,
            itemId,
            r,
            claimType,
            quantity,
            hours,
            cancellationReasonCode,
            req,
        });

        const unitPrice = formatNdisCsvNumber(r.unitPrice, 2);
        const gstCode = 'P2';

        claimRows.push({
            RegistrationNumber: registrationNumber,
            NDISNumber: ndisNumber,
            SupportDeliveredFrom: supportDeliveredFrom,
            SupportDeliveredTo: supportDeliveredTo,
            SupportNumber: r.supportNumber || '',
            ClaimReference: claimReferenceCsv,
            Quantity: quantity,
            Hours: hours,
            UnitPrice: unitPrice,
            GSTCode: gstCode,
            ClaimType: claimType,
            CancellationReason: claimType === 'CANC' ? cancellationReasonCode : '',
            'ABN of Support Provider': abn,
        });
    }
}

async function loadNdisInvoiceNumberMap(workspaceId, boardId, masterItems) {
    const itemIdsForInvoice = masterItems.map(i => i.itemId);
    const invoiceNumbers = await InvoiceNumber.find({
        workspaceId,
        boardId,
        itemId: { $in: itemIdsForInvoice },
        type: 'PDF',
    }).lean();
    return new Map(invoiceNumbers.map(inv => [inv.itemId, inv.invoiceNumber || '']));
}

/**
 * NDIS invoice CSV export (DB-backed). Returns HTTP payload shape for the route handler.
 */
export async function runNdisInvoiceCsvExport(req) {
    const startTime = Date.now();
    try {
        const { workspaceId, boardId } = req.params;
        const {
            participant = '',
            startDate,
            endDate,
            serviceDeliveryStart,
            serviceDeliveryEnd,
            paymentStatus: paymentStatusFilter = '',
            jobStatus: jobStatusFilter = '',
            sortBy = 'scheduledServiceDate',
            sortOrder = 'asc',
            limit = 'all',
        } = req.query;

        const debugLogsEnabled =
            String(req.query.debugLogs || '').toLowerCase() === 'true' ||
            String(process.env.NDIS_EXPORT_DEBUG || '').toLowerCase() === 'true';

        if (!workspaceId || !boardId) {
            return { status: 400, json: { message: 'WorkspaceId and boardId are required' } };
        }

        const business = await Business.findOne({ workspaceId: workspaceId.toString() })
            .select('abn companyRegistrationId')
            .lean();

        const registrationNumber = sanitizeDigits(business?.companyRegistrationId || '', 30);
        const abn = sanitizeDigits(business?.abn || '', 20);
        if (!registrationNumber) {
            return {
                status: 400,
                json: {
                    message: 'Company Registration ID is required to export NDIS claims. Please set it in ISO+ Portal → Business Configuration (it is stored in the Business profile record in MongoDB).'
                }
            };
        }
        if (!abn) {
            return {
                status: 400,
                json: {
                    message: 'ABN is required to export NDIS claims. Please set it in ISO+ Portal → Business Configuration (it is stored as Business.abn in MongoDB).'
                }
            };
        }

        const folderIds = await getExportFolderIds('Master Plan,Shift Planning and Reporting', workspaceId, boardId);
        const baseQuery = { workspaceId, boardId };
        if (folderIds && folderIds.length > 0) {
            baseQuery.folderId = { $in: folderIds };
        }

        const allMasterItems = await Item.find(baseQuery).lean();

        let masterItems = filterApprovedMasterPlans(allMasterItems);

        const refIdSets = collectRefIdSetsFromMasterItems(masterItems);
        const refItemsMap = await bulkFetchExportReferenceItems(workspaceId, boardId, [
            ...refIdSets.servicePlanIds,
            ...refIdSets.participantProfileIds,
            ...refIdSets.cancellationTypeIds,
            ...refIdSets.serviceDeliveryModeIds,
            ...refIdSets.cancellationReasonIds,
            ...refIdSets.allowancesRefIds,
            ...refIdSets.nonFaceToFaceRefIds,
        ]);

        await mergeSupportCatalogueIntoRefMap(workspaceId, boardId, refIdSets.servicePlanIds, refItemsMap);

        const invoiceNumberMap = await loadNdisInvoiceNumberMap(workspaceId, boardId, masterItems);

        const statusFieldAttributeNames = detectJobStatusFieldNames(masterItems);

        masterItems = filterByParticipantName(masterItems, participant, refItemsMap);
        masterItems = filterByPaymentStatus(masterItems, paymentStatusFilter);
        masterItems = filterByJobStatus(masterItems, jobStatusFilter, statusFieldAttributeNames);
        masterItems = filterByDateQuery(masterItems, {
            startDate,
            endDate,
            serviceDeliveryStart,
            serviceDeliveryEnd,
        });

        sortMasterItemsInPlace(masterItems, sortBy, sortOrder);

        const resolveRefName = createResolveRefName(refItemsMap);

        const partition = partitionItemsMissingNdisNumber(masterItems, refItemsMap);
        masterItems = partition.masterItems;
        const { missingNdis } = partition;

        if (missingNdis.length > 0) {
            warn('Export-Service', 'Skipping items with missing NDIS number during export', {
                workspaceId,
                boardId,
                skipped: missingNdis.length
            }, req ?? null);
        }

        const claimRows = [];
        for (const item of masterItems) {
            appendClaimRowsForMasterItem({
                item,
                refItemsMap,
                invoiceNumberMap,
                registrationNumber,
                abn,
                resolveRefName,
                claimRows,
                debugLogsEnabled,
                workspaceId,
                boardId,
                req,
            });
        }

        let finalRows = claimRows;
        if (String(limit).toLowerCase() !== 'all') {
            const parsed = parseInt(limit, 10);
            if (!isNaN(parsed) && parsed > 0) {
                finalRows = claimRows.slice(0, parsed);
            }
        }

        const duration = Date.now() - startTime;
        info('Export-Service', 'Completed NDIS invoice CSV export (DB only)', {
            workspaceId,
            boardId,
            rowCount: finalRows.length,
            durationMs: duration,
        }, req ?? null);

        return {
            status: 200,
            json: {
                items: finalRows,
                total: finalRows.length,
                skippedCount: missingNdis.length,
                skipped: missingNdis.slice(0, 50),
                exportDurationMs: duration,
            }
        };
    } catch (err) {
        return {
            status: 500,
            json: { message: 'Server error', error: err.message },
            err,
        };
    }
}
