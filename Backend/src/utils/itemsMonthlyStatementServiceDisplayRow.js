function monthlyStmtServiceFormatStatusJoinArray(value) {
    let out = '';
    for (let i = 0; i < value.length; i++) {
        const item = value[i];
        const chunk = typeof item === 'object' && item.name ? item.name : String(item);
        if (chunk) {
            if (out) out += ', ';
            out += chunk;
        }
    }
    return out;
}

function monthlyStmtServiceFormatStatus(value) {
    if (!value) return undefined;
    if (Array.isArray(value) && value.length > 0) {
        return monthlyStmtServiceFormatStatusJoinArray(value);
    }
    if (typeof value === 'object' && value.name) return value.name;
    if (typeof value === 'string') return value;
    return String(value);
}

function monthlyStmtPrimarySupplementOrUnspentHcp(name) {
    const n = (name || '').toLowerCase();
    return (
        n.includes('primary supplement') ||
        n.includes('unspent home care package') ||
        n.includes('unspent hcp')
    );
}

function monthlyStmtResolveAssociatedProvider({
    ATTRIBUTE_NAMES,
    msRefItemsMap,
    extractRefId,
    getValueFromFlatData,
    getValue
}) {
    const apRefId = extractRefId(getValue(ATTRIBUTE_NAMES.ASSOCIATED_PROVIDER));
    const providerRefItem = apRefId ? msRefItemsMap.get(apRefId) : null;
    const businessIndividual = providerRefItem
        ? getValueFromFlatData(providerRefItem, 'Business/Individual')
        : null;
    if (businessIndividual == null || businessIndividual === '') {
        return apRefId || undefined;
    }
    if (typeof businessIndividual === 'object' && businessIndividual.name) {
        return businessIndividual.name;
    }
    return String(businessIndividual);
}

function monthlyStmtResolveServiceProvider(deps, getValue, deliveredByName) {
    const { ATTRIBUTE_NAMES, msRefItemsMap, extractRefId, getValueFromFlatData, businessProfile } = deps;

    if (!deliveredByName || typeof deliveredByName !== 'string') {
        return undefined;
    }
    const deliveredByLower = deliveredByName.toLowerCase();
    if (deliveredByLower.includes('company workforce')) {
        return businessProfile?.name || undefined;
    }
    if (!deliveredByLower.includes('associated')) {
        return undefined;
    }
    return monthlyStmtResolveAssociatedProvider({
        ATTRIBUTE_NAMES,
        msRefItemsMap,
        extractRefId,
        getValueFromFlatData,
        getValue
    });
}

function monthlyStmtBuildFundingSourceJoined({
    ATTRIBUTE_NAMES,
    extractAllRefIds,
    msRefItemsMap,
    getFundingSourceNameFromItem,
    stripEmojiFromFundingSource,
    serviceCategory,
    fundingSourceData
}) {
    if (!fundingSourceData) return undefined;
    const fsIds = extractAllRefIds(fundingSourceData);
    const fundingSourceNames = [];
    for (let fi = 0; fi < fsIds.length; fi++) {
        const fsId = fsIds[fi];
        const fsItem = msRefItemsMap.get(fsId);
        let fsName = getFundingSourceNameFromItem(fsItem);
        if (!fsName) continue;
        if (serviceCategory && monthlyStmtPrimarySupplementOrUnspentHcp(fsName)) {
            fsName = `${fsName} - ${stripEmojiFromFundingSource(serviceCategory)}`;
        }
        fundingSourceNames.push(fsName);
    }
    return fundingSourceNames.length > 0 ? fundingSourceNames.join(', ') : undefined;
}

function monthlyStmtParseDeliveredByName(deliveredByRaw) {
    if (deliveredByRaw == null) return null;
    if (typeof deliveredByRaw === 'object') {
        return deliveredByRaw.name || deliveredByRaw.toString();
    }
    return String(deliveredByRaw);
}

function monthlyStmtReadAllocatedTime(allocatedTimeValue) {
    if (allocatedTimeValue === null || allocatedTimeValue === undefined) return undefined;
    if (typeof allocatedTimeValue === 'number') return allocatedTimeValue;
    return Number(allocatedTimeValue) || 0;
}

function monthlyStmtReadCommittedAtHm(committedAtHm) {
    if (committedAtHm === null || committedAtHm === undefined) return undefined;
    if (typeof committedAtHm === 'number') return committedAtHm;
    return Number(committedAtHm) || 0;
}

function monthlyStmtBuildServiceCategoryLabel(servicePlanItem, getValueFromFlatData, ATTRIBUTE_NAMES) {
    if (!servicePlanItem) return '';
    const serviceCategoryRaw = getValueFromFlatData(servicePlanItem, [
        'Service Category',
        ATTRIBUTE_NAMES.SERVICE_CATEGORY
    ]);
    if (!serviceCategoryRaw) return '';
    if (typeof serviceCategoryRaw === 'object' && serviceCategoryRaw.name) {
        return serviceCategoryRaw.name;
    }
    return String(serviceCategoryRaw).trim();
}

function monthlyStmtTransformOneServiceDisplayRow(item, deps) {
    const {
        workspaceId,
        boardId,
        ATTRIBUTE_NAMES,
        extractRefId,
        extractAllRefIds,
        getCachedMSService,
        setCachedMSService,
        msRefItemsMap,
        getParticipantNameFromProfile,
        getServiceFromServicePlan,
        getFundingSourceNameFromItem,
        stripEmojiFromFundingSource,
        getValueFromFlatData,
        businessProfile
    } = deps;

    const itemId = item.itemId;
    const itemUpdatedAt = item.updatedAt || item.createdAt;

    const cachedData = getCachedMSService(workspaceId, boardId, itemId, itemUpdatedAt);
    if (cachedData) return cachedData;

    const getValue = (attributeName) => {
        if (!item.data) return null;
        return item.data[attributeName] ?? null;
    };

    let participantName = getValue(ATTRIBUTE_NAMES.PARTICIPANT_FULL_NAME) || '';
    const participantProfileValue = getValue(ATTRIBUTE_NAMES.PARTICIPANT_PROFILE);
    const participantProfileId = extractRefId(participantProfileValue);

    if (participantProfileId) {
        const participantProfileItem = msRefItemsMap.get(participantProfileId);
        const profileName = getParticipantNameFromProfile(participantProfileItem);
        if (profileName) participantName = profileName;
    }

    const servicePlanId = getValue(ATTRIBUTE_NAMES.SERVICE_PLAN);
    const servicePlanRefId = extractRefId(servicePlanId);
    const servicePlanItem = servicePlanRefId ? msRefItemsMap.get(servicePlanRefId) : null;
    const service = getServiceFromServicePlan(servicePlanItem);

    const deliveredByName = monthlyStmtParseDeliveredByName(getValue(ATTRIBUTE_NAMES.DELIVERED_BY));

    const providerDeps = {
        ATTRIBUTE_NAMES,
        msRefItemsMap,
        extractRefId,
        getValueFromFlatData,
        businessProfile
    };
    const serviceProvider = monthlyStmtResolveServiceProvider(providerDeps, getValue, deliveredByName);

    const scheduledStart = getValue(ATTRIBUTE_NAMES.SCHEDULED_START) || null;
    const actualEnd = getValue(ATTRIBUTE_NAMES.ACTUAL_END) || null;

    const transactionStatus = monthlyStmtServiceFormatStatus(getValue(ATTRIBUTE_NAMES.TRANSACTION_STATUS));
    const committedAtHmForDelivery = monthlyStmtReadCommittedAtHm(getValue(ATTRIBUTE_NAMES.COMMITTED_AT_HM));
    const unit = getValue(ATTRIBUTE_NAMES.UNIT) || 'Hour';
    const quantity = Number(getValue(ATTRIBUTE_NAMES.QUANTITY)) || 0;
    const unitPrice = Number(getValue(ATTRIBUTE_NAMES.UNIT_PRICE)) || 0;
    const totalAmount = Number(getValue(ATTRIBUTE_NAMES.TOTAL_AMOUNT)) || 0;
    const govSubsidy = Number(getValue(ATTRIBUTE_NAMES.GOV_SUBSIDY)) || 0;
    const participantContribution = Number(getValue(ATTRIBUTE_NAMES.PARTICIPANT_CONTRIBUTION)) || 0;

    const serviceCategory = monthlyStmtBuildServiceCategoryLabel(
        servicePlanItem,
        getValueFromFlatData,
        ATTRIBUTE_NAMES
    );

    const fundingSource = monthlyStmtBuildFundingSourceJoined({
        ATTRIBUTE_NAMES,
        extractAllRefIds,
        msRefItemsMap,
        getFundingSourceNameFromItem,
        stripEmojiFromFundingSource,
        serviceCategory,
        fundingSourceData: getValue(ATTRIBUTE_NAMES.FUNDING_SOURCE)
    });

    const notes = getValue(ATTRIBUTE_NAMES.ADDITIONAL_NOTES) || '';
    const allocatedTime = monthlyStmtReadAllocatedTime(getValue(ATTRIBUTE_NAMES.ALLOCATED_TIME));

    const transformedData = {
        participant: participantName,
        service,
        serviceProvider,
        deliveredBy: deliveredByName,
        scheduledStart,
        scheduledServiceDate: scheduledStart || null,
        scheduledShiftStart: scheduledStart,
        scheduledShiftStartDateTime: scheduledStart,
        actualEnd,
        actualShiftEndDateTime: actualEnd,
        serviceDeliveryDate: actualEnd || null,
        transactionStatus,
        committedAtHmForDelivery,
        unit,
        quantity,
        unitPrice,
        totalAmount,
        govSubsidy,
        participantContribution,
        fundingSource,
        notes,
        allocatedTime
    };

    setCachedMSService(workspaceId, boardId, itemId, transformedData);
    return transformedData;
}

export function monthlyStmtCreateServiceDisplayRowTransformer(deps) {
    return (item) => monthlyStmtTransformOneServiceDisplayRow(item, deps);
}

export function monthlyStmtMapPaginatedServiceItems(serviceItems, rowTransformer) {
    const out = [];
    for (let i = 0; i < serviceItems.length; i++) {
        out.push(rowTransformer(serviceItems[i]));
    }
    return out;
}
