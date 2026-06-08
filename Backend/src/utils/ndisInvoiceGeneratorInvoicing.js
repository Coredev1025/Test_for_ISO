import Item from '../models/Item.js';
import {
  NDIS_MASTERPLAN_ATTR,
  NDIS_SERVICEPLAN_ATTR,
  extractAllRefIds,
  extractRefId,
  formatLabelValue,
  getParticipantDisplayName,
  isUuidLike,
} from './ndisServiceRecords.js';

export async function bulkFetchReferenceItemsFromDB(workspaceId, boardId, itemIds) {
  if (!itemIds || itemIds.length === 0) return new Map();

  const uniqueIds = [...new Set(itemIds.filter(Boolean).map((id) => String(id)))];
  if (uniqueIds.length === 0) return new Map();

  const sameBoard = await Item.find({
    workspaceId: workspaceId.toString(),
    boardId: boardId.toString(),
    itemId: { $in: uniqueIds },
  }).lean();

  const map = new Map(sameBoard.map((i) => [i.itemId, i]));

  const missing = uniqueIds.filter((id) => !map.has(id));
  if (missing.length > 0) {
    const crossBoard = await Item.find({
      workspaceId: workspaceId.toString(),
      itemId: { $in: missing },
    }).lean();
    for (const i of crossBoard) {
      if (!map.has(i.itemId)) map.set(i.itemId, i);
    }
  }

  return map;
}

function resolveRefDisplayName(refId, refItemsMap) {
  const refItem = refItemsMap.get(refId);
  if (!refItem?.data) return '';
  const candidates = [
    'Cancellation Reason',
    'Cancellation reason',
    'Reason',
    'Name',
    'Definition',
    'Full Name/Preferred Name',
    'Preferred Name',
  ];
  for (const key of candidates) {
    const label = formatLabelValue(refItem.data[key]).trim();
    if (label && !isUuidLike(label)) return label;
  }
  return '';
}

function resolveValueToNames(value, refItemsMap) {
  if (!value) return '';
  const ids = extractAllRefIds(value).filter(isUuidLike);
  if (ids.length > 0) {
    const names = ids.map((id) => resolveRefDisplayName(id, refItemsMap)).filter(Boolean);
    if (names.length > 0) return names.join(', ');
  }
  return formatLabelValue(value).trim();
}

export function getParticipantProfileFields(participantProfileItem) {
  const data = participantProfileItem?.data || {};
  const get = (k) => formatLabelValue(data?.[k]).trim();
  return {
    displayName: getParticipantDisplayName(participantProfileItem),
    billingContact: get('Billing Contact'),
    billingAddress: get('Billing Address'),
    firstName: get('First Name'),
    lastName: get('Last Name'),
    fullName: get('Full Name/Preferred Name'),
    email: get('Email'),
    address: get('Address'),
    suburb: get('Suburb'),
    state: get('State'),
    postcode: get('Postcode'),
    updatedAt: participantProfileItem?.updatedAt,
  };
}

function collectRefIdsFromMasterItems(masterItems) {
  const servicePlanIds = new Set();
  const participantProfileIds = new Set();
  const cancellationTypeIds = new Set();
  const allowancesRefIds = new Set();
  const nonFaceToFaceRefIds = new Set();

  for (const item of masterItems) {
    const spId = extractRefId(item?.data?.[NDIS_MASTERPLAN_ATTR.SERVICE_PLAN]);
    if (spId && isUuidLike(spId)) servicePlanIds.add(spId);

    const ppId = extractRefId(item?.data?.[NDIS_MASTERPLAN_ATTR.PARTICIPANT_PROFILE]);
    if (ppId && isUuidLike(ppId)) participantProfileIds.add(ppId);

    const ctId = extractRefId(item?.data?.['Cancellation Type']);
    if (ctId && isUuidLike(ctId)) cancellationTypeIds.add(ctId);

    extractAllRefIds(item?.data?.[NDIS_MASTERPLAN_ATTR.ALLOWANCES_TYPE])
      .filter(isUuidLike)
      .forEach((id) => allowancesRefIds.add(id));

    extractAllRefIds(item?.data?.[NDIS_MASTERPLAN_ATTR.NON_FACE_TO_FACE_SUPPORTS])
      .filter(isUuidLike)
      .forEach((id) => nonFaceToFaceRefIds.add(id));
  }

  return { servicePlanIds, participantProfileIds, cancellationTypeIds, allowancesRefIds, nonFaceToFaceRefIds };
}

async function fetchSupportItemsIntoMap(workspaceId, boardId, servicePlanIds, refItemsMap) {
  const supportItemIds = new Set();
  for (const spId of servicePlanIds) {
    const spItem = refItemsMap.get(spId);
    if (!spItem) continue;
    const dsId = extractRefId(spItem?.data?.[NDIS_SERVICEPLAN_ATTR.ITEM_DIRECT_SUPPORT]);
    const ptId = extractRefId(spItem?.data?.[NDIS_SERVICEPLAN_ATTR.ITEM_PROVIDER_TRAVEL_NON_LABOUR]);
    const abtId = extractRefId(spItem?.data?.[NDIS_SERVICEPLAN_ATTR.ITEM_ACTIVITY_TRANSPORT]);
    const cccId = extractRefId(spItem?.data?.[NDIS_SERVICEPLAN_ATTR.ITEM_CENTRE_CAPITAL]);
    [dsId, ptId, abtId, cccId].forEach((id) => {
      if (id && isUuidLike(id)) supportItemIds.add(id);
    });
  }
  if (supportItemIds.size > 0) {
    const supportMap = await bulkFetchReferenceItemsFromDB(workspaceId, boardId, [...supportItemIds]);
    for (const [k, v] of supportMap) refItemsMap.set(k, v);
  }
}

export async function getNdisInvoiceGeneratorContextFromMasterItems({
  workspaceId,
  boardId,
  masterItemIds,
}) {
  const ids = [...new Set((masterItemIds || []).filter(Boolean).map((id) => String(id)))];
  if (ids.length === 0) {
    throw new Error('No items provided for invoice generation.');
  }

  const masterItems = await Item.find({
    workspaceId: workspaceId.toString(),
    boardId: boardId.toString(),
    itemId: { $in: ids },
  }).lean();

  const found = new Set(masterItems.map((i) => i.itemId));
  const missing = ids.filter((id) => !found.has(id));
  if (missing.length > 0) {
    throw new Error(`Some items were not found: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? '...' : ''}`);
  }

  const notApproved = masterItems.filter((item) => {
    const approval = formatLabelValue(item?.data?.[NDIS_MASTERPLAN_ATTR.TIMESHEET_APPROVAL]).trim().toLowerCase();
    return approval !== 'approved';
  });
  if (notApproved.length > 0) {
    throw new Error(`Some items are not Timesheet Approved and cannot be invoiced (${notApproved.length}).`);
  }

  const { servicePlanIds, participantProfileIds, cancellationTypeIds, allowancesRefIds, nonFaceToFaceRefIds } =
    collectRefIdsFromMasterItems(masterItems);

  const refItemsMap = await bulkFetchReferenceItemsFromDB(workspaceId, boardId, [
    ...servicePlanIds,
    ...participantProfileIds,
    ...cancellationTypeIds,
    ...allowancesRefIds,
    ...nonFaceToFaceRefIds,
  ]);

  await fetchSupportItemsIntoMap(workspaceId, boardId, servicePlanIds, refItemsMap);

  const normalizedMasterItems = masterItems.map((item) => {
    const allowancesResolved = resolveValueToNames(item?.data?.[NDIS_MASTERPLAN_ATTR.ALLOWANCES_TYPE], refItemsMap);
    const nf2fResolved = resolveValueToNames(item?.data?.[NDIS_MASTERPLAN_ATTR.NON_FACE_TO_FACE_SUPPORTS], refItemsMap);
    if (!allowancesResolved && !nf2fResolved) return item;
    return {
      ...item,
      data: {
        ...(item.data || {}),
        [NDIS_MASTERPLAN_ATTR.ALLOWANCES_TYPE]:
          allowancesResolved || (item?.data?.[NDIS_MASTERPLAN_ATTR.ALLOWANCES_TYPE] ?? ''),
        [NDIS_MASTERPLAN_ATTR.NON_FACE_TO_FACE_SUPPORTS]:
          nf2fResolved || (item?.data?.[NDIS_MASTERPLAN_ATTR.NON_FACE_TO_FACE_SUPPORTS] ?? ''),
      },
    };
  });

  const uniqueParticipants = [...participantProfileIds];
  if (uniqueParticipants.length !== 1) {
    throw new Error('Please select items for one participant only (multiple participant profiles detected).');
  }
  const participantProfileItem = refItemsMap.get(uniqueParticipants[0]);
  if (!participantProfileItem) {
    throw new Error('Participant Profile information is required but was not found.');
  }

  return {
    masterItems: normalizedMasterItems,
    refItemsMap,
    participantProfileItem,
  };
}
