import InvoiceNumber from '../models/InvoiceNumber.js';
import Item from '../models/Item.js';
import {
    buildNdisMasterPlanServiceRows,
    formatLabelValue as formatNdisLabelValue,
    NDIS_MASTERPLAN_ATTR,
    NDIS_SERVICEPLAN_ATTR,
    extractRefId as extractNdisRefId,
    extractAllRefIds as extractNdisAllRefIds,
    parseNumberValue as parseNdisNumber,
    getValueMulti as getNdisValueMulti,
    getParticipantDisplayName as getNdisParticipantDisplayName,
} from './ndisServiceRecords.js';
import { bulkFetchReferenceItemsFromDB } from './itemsBulkReferenceFetch.js';
import { getFolderIds } from './itemsFolderIds.js';
import { parseInvoiceListPagination } from './itemsPagination.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const NdisUuidLike = (value) => typeof value === 'string' && UUID_RE.test(value);

export function ndisApprovedMasterItems(allItems) {
    return allItems.filter((item) => {
        const approval = item?.data?.[NDIS_MASTERPLAN_ATTR.TIMESHEET_APPROVAL];
        return formatNdisLabelValue(approval).trim().toLowerCase() === 'approved';
    });
}

export function ndisCollectRefIdSets(masterItems) {
    const servicePlanIds = new Set();
    const participantProfileIds = new Set();
    const cancellationTypeIds = new Set();
    const allowancesRefIds = new Set();
    const nonFaceToFaceRefIds = new Set();

    for (const item of masterItems) {
        const spId = extractNdisRefId(item?.data?.[NDIS_MASTERPLAN_ATTR.SERVICE_PLAN]);
        if (spId && NdisUuidLike(spId)) servicePlanIds.add(spId);

        const ppId = extractNdisRefId(item?.data?.[NDIS_MASTERPLAN_ATTR.PARTICIPANT_PROFILE]);
        if (ppId && NdisUuidLike(ppId)) participantProfileIds.add(ppId);

        const ctId = extractNdisRefId(item?.data?.['Cancellation Type']);
        if (ctId && NdisUuidLike(ctId)) cancellationTypeIds.add(ctId);

        extractNdisAllRefIds(item?.data?.[NDIS_MASTERPLAN_ATTR.ALLOWANCES_TYPE])
            .filter(NdisUuidLike)
            .forEach((id) => allowancesRefIds.add(id));

        extractNdisAllRefIds(item?.data?.[NDIS_MASTERPLAN_ATTR.NON_FACE_TO_FACE_SUPPORTS])
            .filter(NdisUuidLike)
            .forEach((id) => nonFaceToFaceRefIds.add(id));
    }

    return { servicePlanIds, participantProfileIds, cancellationTypeIds, allowancesRefIds, nonFaceToFaceRefIds };
}

export async function ndisMergeSupportCatalogue(workspaceId, boardId, servicePlanIds, refItemsMap) {
    const supportItemIds = new Set();
    for (const spId of servicePlanIds) {
        const spItem = refItemsMap.get(spId);
        if (!spItem) continue;
        const dsId = extractNdisRefId(spItem?.data?.[NDIS_SERVICEPLAN_ATTR.ITEM_DIRECT_SUPPORT]);
        const ptId = extractNdisRefId(spItem?.data?.[NDIS_SERVICEPLAN_ATTR.ITEM_PROVIDER_TRAVEL_NON_LABOUR]);
        const abtId = extractNdisRefId(spItem?.data?.[NDIS_SERVICEPLAN_ATTR.ITEM_ACTIVITY_TRANSPORT]);
        const cccId = extractNdisRefId(spItem?.data?.[NDIS_SERVICEPLAN_ATTR.ITEM_CENTRE_CAPITAL]);
        [dsId, ptId, abtId, cccId].forEach((id) => {
            if (id && NdisUuidLike(id)) supportItemIds.add(id);
        });
    }
    if (supportItemIds.size === 0) return refItemsMap;
    const supportMap = await bulkFetchReferenceItemsFromDB(workspaceId, boardId, [...supportItemIds]);
    for (const [k, v] of supportMap) {
        refItemsMap.set(k, v);
    }
    return refItemsMap;
}

export function ndisDetectShiftOrJobStatusField(masterItems) {
    let statusFieldLabel = 'Job Status';
    for (const item of masterItems) {
        const keys = Object.keys(item?.data || {});
        if (keys.includes('Shift Status')) {
            statusFieldLabel = 'Shift Status';
            break;
        }
    }
    const statusFieldAttributeNames = statusFieldLabel === 'Shift Status'
        ? ['Shift Status', 'ShiftStatus']
        : [NDIS_MASTERPLAN_ATTR.JOB_STATUS, 'Job status', 'JobStatus'];
    return { statusFieldLabel, statusFieldAttributeNames };
}

export function ndisParticipantNameFilter(masterItems, participant, refItemsMap) {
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

export function ndisPaymentStatusFilter(masterItems, paymentStatusFilter) {
    if (!paymentStatusFilter || paymentStatusFilter === 'all') return masterItems;
    return masterItems.filter((item) => {
        const ps = formatNdisLabelValue(
            getNdisValueMulti(item, [NDIS_MASTERPLAN_ATTR.PAYMENT_STATUS, 'Payment status', 'PaymentStatus'])
        ).trim();
        return ps === paymentStatusFilter;
    });
}

export function ndisJobStatusFilter(masterItems, jobStatusFilter, statusFieldAttributeNames) {
    if (!jobStatusFilter || jobStatusFilter === 'all') return masterItems;
    const desired = String(jobStatusFilter).trim().toLowerCase();
    return masterItems.filter((item) => {
        const js = formatNdisLabelValue(getNdisValueMulti(item, statusFieldAttributeNames)).trim().toLowerCase();
        return js === desired;
    });
}

export function ndisInvoicePresenceFilter(masterItems, status, invoiceNumberMap) {
    if (!status || status === 'all') return masterItems;
    return masterItems.filter((item) => {
        const invNo = invoiceNumberMap.get(item.itemId);
        const derived = invNo ? 'invoiced' : 'pending';
        return derived === status;
    });
}

export function ndisCombinedDatePredicate({
    startDateObj,
    endDateObj,
    serviceDeliveryStartObj,
    serviceDeliveryEndObj,
}) {
    return (item) => {
        const scheduledStartRaw = item?.data?.[NDIS_MASTERPLAN_ATTR.SCHEDULED_START];
        const actualStartRaw = item?.data?.[NDIS_MASTERPLAN_ATTR.ACTUAL_START] ?? item?.data?.['Actual Shift Start Date & Time'];
        const scheduledStartDate = scheduledStartRaw ? new Date(scheduledStartRaw) : null;
        const actualStartDate = actualStartRaw ? new Date(actualStartRaw) : null;

        if (startDateObj && (!scheduledStartDate || Number.isNaN(scheduledStartDate.getTime()) || scheduledStartDate < startDateObj)) return false;
        if (endDateObj && (!scheduledStartDate || Number.isNaN(scheduledStartDate.getTime()) || scheduledStartDate > endDateObj)) return false;

        if (serviceDeliveryStartObj && (!actualStartDate || Number.isNaN(actualStartDate.getTime()) || actualStartDate < serviceDeliveryStartObj)) return false;
        if (serviceDeliveryEndObj && (!actualStartDate || Number.isNaN(actualStartDate.getTime()) || actualStartDate > serviceDeliveryEndObj)) return false;

        return true;
    };
}

export function ndisExpandResolvedFieldMap(item, resolveValueToNames) {
    const resolvedAllowances = resolveValueToNames(item?.data?.[NDIS_MASTERPLAN_ATTR.ALLOWANCES_TYPE]);
    const resolvedNf2f = resolveValueToNames(item?.data?.[NDIS_MASTERPLAN_ATTR.NON_FACE_TO_FACE_SUPPORTS]);
    const resolvedServiceDeliveryMode = resolveValueToNames(item?.data?.[NDIS_MASTERPLAN_ATTR.SERVICE_DELIVERY_MODE]);
    const hasOverrides = !!(resolvedAllowances || resolvedNf2f || resolvedServiceDeliveryMode);
    if (!hasOverrides) return item;
    return {
        ...item,
        data: {
            ...(item.data || {}),
            [NDIS_MASTERPLAN_ATTR.ALLOWANCES_TYPE]:
                resolvedAllowances || (item?.data?.[NDIS_MASTERPLAN_ATTR.ALLOWANCES_TYPE] ?? ''),
            [NDIS_MASTERPLAN_ATTR.NON_FACE_TO_FACE_SUPPORTS]:
                resolvedNf2f || (item?.data?.[NDIS_MASTERPLAN_ATTR.NON_FACE_TO_FACE_SUPPORTS] ?? ''),
            [NDIS_MASTERPLAN_ATTR.SERVICE_DELIVERY_MODE]:
                resolvedServiceDeliveryMode || (item?.data?.[NDIS_MASTERPLAN_ATTR.SERVICE_DELIVERY_MODE] ?? ''),
        },
    };
}

export function buildNdisResolveValueToNames(refItemsMap) {
    const resolveRefDisplayName = (refId) => {
        const refItem = refItemsMap.get(refId);
        if (!refItem?.data) return '';
        const candidates = ['Service Delivery Mode', 'Name', 'Definition', 'Full Name/Preferred Name', 'Preferred Name'];
        for (const key of candidates) {
            const v = refItem.data[key];
            if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
        }
        return '';
    };
    return (value) => {
        if (!value) return '';
        const ids = extractNdisAllRefIds(value).filter(NdisUuidLike);
        if (ids.length > 0) {
            const names = ids.map(resolveRefDisplayName).filter(Boolean);
            if (names.length > 0) return names.join(', ');
        }
        return formatNdisLabelValue(value).trim();
    };
}

export function ndisParticipantDisplayForRow(item, refItemsMap) {
    const ppId = extractNdisRefId(item?.data?.[NDIS_MASTERPLAN_ATTR.PARTICIPANT_PROFILE]);
    const participantProfileItem = ppId ? refItemsMap.get(ppId) : null;
    return getNdisParticipantDisplayName(participantProfileItem) ||
        (item?.data?.[NDIS_MASTERPLAN_ATTR.PARTICIPANT_FULL_NAME]
            ? String(item.data[NDIS_MASTERPLAN_ATTR.PARTICIPANT_FULL_NAME]).trim()
            : '');
}

export function ndisSupportCatalogueForRow(servicePlanItem, refItemsMap) {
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

export function ndisExpandedRowsTotals(expandedRows) {
    let invoiced = 0;
    let pending = 0;
    let totalAmount = 0;
    for (const r of expandedRows) {
        if (r.status === 'invoiced') invoiced += 1;
        else pending += 1;
        totalAmount += parseNdisNumber(r.totalAmount);
    }
    return { invoiced, pending, totalAmount };
}

function ndisRawScheduledStart(masterItem) {
    return masterItem?.data?.[NDIS_MASTERPLAN_ATTR.SCHEDULED_START];
}

function ndisRawActualStart(masterItem) {
    return masterItem?.data?.[NDIS_MASTERPLAN_ATTR.ACTUAL_START] ?? masterItem?.data?.['Actual Shift Start Date & Time'];
}

function ndisParsedSortComparableDate(masterItem, sortBy) {
    const raw = sortBy === 'serviceDeliveryDate' ? ndisRawActualStart(masterItem) : ndisRawScheduledStart(masterItem);
    const d = raw ? new Date(raw) : null;
    if (!d || Number.isNaN(d.getTime())) return null;
    return d;
}

function ndisCompareTwoSortDates(aDate, bDate, sortMultiplier) {
    const aMs = aDate ? aDate.getTime() : null;
    const bMs = bDate ? bDate.getTime() : null;
    if (aMs == null && bMs == null) return 0;
    if (aMs == null) return 1;
    if (bMs == null) return -1;
    if (aMs < bMs) return -sortMultiplier;
    if (aMs > bMs) return sortMultiplier;
    return 0;
}

export function ndisSortMasterItems(masterItems, sortBy, sortOrder) {
    const sortMultiplier = sortOrder === 'desc' ? -1 : 1;
    masterItems.sort((a, b) =>
        ndisCompareTwoSortDates(
            ndisParsedSortComparableDate(a, sortBy),
            ndisParsedSortComparableDate(b, sortBy),
            sortMultiplier
        ));
}

/** Build expanded NDIS service rows for all master-plan items (post-filter, post-sort). */
export function ndisBuildExpandedRows(masterItems, refItemsMap, resolveValueToNames, invoiceNumberMap, invoiceFileUrlMap) {
    const expandedRows = [];
    for (const item of masterItems) {
        const itemForRows = ndisExpandResolvedFieldMap(item, resolveValueToNames);
        const spId = extractNdisRefId(item?.data?.[NDIS_MASTERPLAN_ATTR.SERVICE_PLAN]);
        const ctId = extractNdisRefId(item?.data?.['Cancellation Type']);
        const servicePlanItem = spId ? refItemsMap.get(spId) : null;
        const cancellationTypeItem = ctId ? refItemsMap.get(ctId) : null;
        const ppIdRow = extractNdisRefId(item?.data?.[NDIS_MASTERPLAN_ATTR.PARTICIPANT_PROFILE]);
        const participantProfileItem = ppIdRow ? refItemsMap.get(ppIdRow) : null;
        const participantName = ndisParticipantDisplayForRow(item, refItemsMap);
        const supportCatalogue = ndisSupportCatalogueForRow(servicePlanItem, refItemsMap);
        const rows = buildNdisMasterPlanServiceRows({
            masterPlanItem: itemForRows,
            participantName,
            participantProfileItem,
            servicePlanItem,
            supportCatalogue,
            cancellationTypeItem,
            invoiceNumber: invoiceNumberMap.get(item.itemId),
            invoicePdfLink: invoiceFileUrlMap.get(item.itemId),
        });
        expandedRows.push(...rows);
    }
    return expandedRows;
}

/** NDIS invoice-generator ancillary lists (participant names, payment status options). */
export async function fetchNdisApprovedParticipantDistinctNames(workspaceId, boardId) {
    const baseQuery = { workspaceId, boardId };
    const folderIds = await getFolderIds('Master Plan,Shift Planning and Reporting', workspaceId, boardId);
    if (folderIds?.length > 0) {
        baseQuery.folderId = { $in: folderIds };
    }
    const allItems = await Item.find(baseQuery).lean();
    const approvedItems = ndisApprovedMasterItems(allItems);

    const participantProfileIds = new Set();
    for (const item of approvedItems) {
        const ppId = extractNdisRefId(item?.data?.[NDIS_MASTERPLAN_ATTR.PARTICIPANT_PROFILE]);
        if (ppId && NdisUuidLike(ppId)) participantProfileIds.add(ppId);
    }

    const refItemsMap = await bulkFetchReferenceItemsFromDB(workspaceId, boardId, [...participantProfileIds]);
    const ppAttr = NDIS_MASTERPLAN_ATTR.PARTICIPANT_FULL_NAME;

    const names = new Set();
    for (const item of approvedItems) {
        const ppId = extractNdisRefId(item?.data?.[NDIS_MASTERPLAN_ATTR.PARTICIPANT_PROFILE]);
        const profileItem = ppId ? refItemsMap.get(ppId) : null;
        const name =
            getNdisParticipantDisplayName(profileItem) ||
            (item?.data?.[ppAttr] ? String(item.data[ppAttr]).trim() : '');
        if (name) names.add(name);
    }

    return [...names].sort((a, b) => a.localeCompare(b));
}

export async function fetchNdisApprovedDistinctPaymentStatuses(workspaceId, boardId) {
    const baseQuery = { workspaceId, boardId };
    const folderIds = await getFolderIds('Master Plan,Shift Planning and Reporting', workspaceId, boardId);
    if (folderIds?.length > 0) {
        baseQuery.folderId = { $in: folderIds };
    }
    const allItems = await Item.find(baseQuery).lean();
    const approvedItems = ndisApprovedMasterItems(allItems);

    const statuses = new Set();
    for (const item of approvedItems) {
        const raw = getNdisValueMulti(item, [NDIS_MASTERPLAN_ATTR.PAYMENT_STATUS, 'Payment status', 'PaymentStatus']);
        const value = formatNdisLabelValue(raw).trim();
        if (value) statuses.add(value);
    }

    return [...statuses].sort((a, b) => a.localeCompare(b));
}

/** Full NDIS invoice generator payload */
export async function buildInvoiceGeneratorNdisPayload(workspaceId, boardId, query) {
    const {
        participant = '',
        startDate,
        endDate,
        serviceDeliveryStart,
        serviceDeliveryEnd,
        paymentStatus: paymentStatusFilter = '',
        jobStatus: jobStatusFilter = '',
        status = 'all',
        page = 1,
        limit: limitParam,
        sortBy = 'scheduledServiceDate',
        sortOrder = 'asc',
    } = query;

    const { skip, limitNumber, applyPagination } = parseInvoiceListPagination(limitParam, page);

    const baseQuery = { workspaceId, boardId };
    const folderIds = await getFolderIds('Master Plan,Shift Planning and Reporting', workspaceId, boardId);
    if (folderIds?.length > 0) {
        baseQuery.folderId = { $in: folderIds };
    }

    const allItems = await Item.find(baseQuery).lean();
    let masterItems = ndisApprovedMasterItems(allItems);

    const refSets = ndisCollectRefIdSets(masterItems);
    let refItemsMap = await bulkFetchReferenceItemsFromDB(workspaceId, boardId, [
        ...refSets.servicePlanIds,
        ...refSets.participantProfileIds,
        ...refSets.cancellationTypeIds,
        ...refSets.allowancesRefIds,
        ...refSets.nonFaceToFaceRefIds,
    ]);

    refItemsMap = await ndisMergeSupportCatalogue(workspaceId, boardId, refSets.servicePlanIds, refItemsMap);

    const itemIdsForInvoice = masterItems.map((i) => i.itemId);
    const invoiceNumbers = await InvoiceNumber.find({
        workspaceId,
        boardId,
        itemId: { $in: itemIdsForInvoice },
        type: 'PDF',
    }).lean();
    const invoiceNumberMap = new Map(invoiceNumbers.map((inv) => [inv.itemId, inv.invoiceNumber]));
    const invoiceFileUrlMap = new Map(invoiceNumbers.map((inv) => [inv.itemId, inv.pdfLink || null]));

    const resolveValueToNames = buildNdisResolveValueToNames(refItemsMap);
    const { statusFieldLabel, statusFieldAttributeNames } = ndisDetectShiftOrJobStatusField(masterItems);

    masterItems = ndisParticipantNameFilter(masterItems, participant, refItemsMap);
    masterItems = ndisPaymentStatusFilter(masterItems, paymentStatusFilter);
    masterItems = ndisJobStatusFilter(masterItems, jobStatusFilter, statusFieldAttributeNames);
    masterItems = ndisInvoicePresenceFilter(masterItems, status, invoiceNumberMap);

    const startDateObj = startDate ? new Date(startDate) : null;
    const endDateObj = endDate ? new Date(endDate) : null;
    const serviceDeliveryStartObj = serviceDeliveryStart ? new Date(serviceDeliveryStart) : null;
    const serviceDeliveryEndObj = serviceDeliveryEnd ? new Date(serviceDeliveryEnd) : null;
    masterItems = masterItems.filter(ndisCombinedDatePredicate({
        startDateObj,
        endDateObj,
        serviceDeliveryStartObj,
        serviceDeliveryEndObj,
    }));

    ndisSortMasterItems(masterItems, sortBy, sortOrder);

    const expandedRows = ndisBuildExpandedRows(
        masterItems,
        refItemsMap,
        resolveValueToNames,
        invoiceNumberMap,
        invoiceFileUrlMap
    );

    const { invoiced, pending, totalAmount } = ndisExpandedRowsTotals(expandedRows);
    const total = expandedRows.length;
    const items = applyPagination && limitNumber ? expandedRows.slice(skip, skip + limitNumber) : expandedRows;

    return {
        items,
        total,
        invoiced,
        pending,
        totalAmount,
        totalGovSubsidy: 0,
        totalParticipantContribution: 0,
        statusFieldLabel,
    };
}
