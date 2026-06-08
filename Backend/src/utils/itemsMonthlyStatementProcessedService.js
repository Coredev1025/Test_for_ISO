/** First-pass processing for monthly-statement services table (participant, dates, funding text). */

export function buildMonthlyStatementProcessedServiceRow(item, p) {
    const {
        getValueFromItem,
        ATTRIBUTE_NAMES,
        TRANSACTION_STATUS_USE_ACTUAL_END,
        formatStatusLabel,
        parseDate,
        normalizeString,
        extractRefId,
        extractAllRefIds,
        serviceProfilesMap,
        fundingSourceRefMap,
        getParticipantNameFromProfile,
        getFundingSourceNameFromItem,
        parseNumber,
    } = p;

    const scheduledStart = getValueFromItem(item, ATTRIBUTE_NAMES.SCHEDULED_START);
    const actualEnd = getValueFromItem(item, ATTRIBUTE_NAMES.ACTUAL_END);
    const participantProfileValue = getValueFromItem(item, ATTRIBUTE_NAMES.PARTICIPANT_PROFILE);
    const transactionStatusRaw = getValueFromItem(item, ATTRIBUTE_NAMES.TRANSACTION_STATUS);
    const transactionStatusFormatted = formatStatusLabel(transactionStatusRaw);
    const useActualEndForFilter = normalizeString(transactionStatusFormatted)
        === normalizeString(TRANSACTION_STATUS_USE_ACTUAL_END);
    const scheduledStartDate = parseDate(scheduledStart);
    const actualEndDate = parseDate(actualEnd);
    const filterDate = useActualEndForFilter ? actualEndDate : scheduledStartDate;

    let participantName = '';
    const participantId = extractRefId(participantProfileValue);
    if (participantId) {
        const participantProfileItem = serviceProfilesMap.get(participantId);
        if (participantProfileItem) {
            participantName = getParticipantNameFromProfile(participantProfileItem) || '';
        }
    }
    if (!participantName) {
        participantName = getValueFromItem(item, ATTRIBUTE_NAMES.PARTICIPANT_FULL_NAME) || '';
    }

    let fundingSourceResolved = '';
    const fundingSourceValue = getValueFromItem(item, ATTRIBUTE_NAMES.FUNDING_SOURCE);
    const fsIds = extractAllRefIds(fundingSourceValue);
    const fundingSourceNames = [];
    for (let i = 0; i < fsIds.length; i++) {
        const fsId = fsIds[i];
        const fsItem = fundingSourceRefMap.get(fsId);
        const fsName = getFundingSourceNameFromItem(fsItem);
        if (fsName) fundingSourceNames.push(fsName);
    }
    fundingSourceResolved = fundingSourceNames.join(', ');

    return {
        item,
        scheduledStartDate,
        actualEndDate,
        filterDate,
        participantName: String(participantName),
        participantProfileValue,
        transactionStatusFormatted: transactionStatusFormatted || '',
        fundingSourceResolved: fundingSourceResolved || '',
        totalAmountNum: parseNumber(getValueFromItem(item, ATTRIBUTE_NAMES.TOTAL_AMOUNT)),
        govSubsidyNum: parseNumber(getValueFromItem(item, ATTRIBUTE_NAMES.GOV_SUBSIDY)),
        participantContributionNum: parseNumber(getValueFromItem(item, ATTRIBUTE_NAMES.PARTICIPANT_CONTRIBUTION)),
        quantityNum: parseNumber(getValueFromItem(item, ATTRIBUTE_NAMES.QUANTITY)),
        unitValue: getValueFromItem(item, ATTRIBUTE_NAMES.UNIT) || '',
    };
}

export function mapAllMonthlyStatementProcessedServiceRows(allServiceItems, p) {
    const out = [];
    for (let i = 0; i < allServiceItems.length; i++) {
        out.push(buildMonthlyStatementProcessedServiceRow(allServiceItems[i], p));
    }
    return out;
}
