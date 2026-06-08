function monthlyStmtCreateFundingStreamValueReader(fsItem, getValueFromFlatData) {
    return (attrName) => {
        const value = getValueFromFlatData(fsItem, attrName);
        if (!value) return null;
        if (attrName.includes('Date') && value) {
            return value.toString();
        }
        if (typeof value === 'number') return value;
        if (typeof value === 'string' && value.includes('$')) {
            return parseFloat(value.replace(/[^0-9.-]/g, '')) || 0;
        }
        return parseFloat(value) || 0;
    };
}

function monthlyStmtClassifyFundingStreamKey(fsNameLower) {
    if (fsNameLower.includes('home support') || fsNameLower.includes('hs')) return 'HOME_SUPPORT';
    if (fsNameLower.includes('restorative care')) return 'RESTORATIVE';
    if (fsNameLower.includes('end-of-life') || fsNameLower.includes('end of life')) return 'END_OF_LIFE';
    if (fsNameLower.includes('assistive') && fsNameLower.includes('short')) return 'AT_SHORT';
    if (fsNameLower.includes('assistive') && fsNameLower.includes('ongoing')) return 'AT_ONGOING';
    if (fsNameLower.includes('modification')) return 'HOME_MOD';
    return null;
}

function monthlyStmtApplyFundingStreamToBudgetData(budgetData, streamKey, getValue, ATTRIBUTE_NAMES, REF_ATTRIBUTE_NAMES) {
    if (streamKey === 'HOME_SUPPORT') {
        budgetData.homeSupport = {
            totalAvailableBudget: getValue('Total Available Budget for Home Support ($)') ||
                getValue('Remaining Home Support Balance as at the End of the Month ($)') || 0,
            remainingBalance: getValue('Remaining Home Support Balance as at the End of the Month ($)') || 0,
            fundingEndDate: getValue('Funding End Date') || null,
            availableFundStart: getValue(ATTRIBUTE_NAMES.AVAILABLE_FUND_START) || 0,
            quarterlyAdjustment: getValue(ATTRIBUTE_NAMES.QUARTERLY_ADJUSTMENT) || 0,
            primarySupplementAmount: getValue(ATTRIBUTE_NAMES.PRIMARY_SUPPLEMENT_AMOUNT) || 0,
            carryoverFunding: getValue(ATTRIBUTE_NAMES.CARRYOVER_FUNDING) || 0,
            unspentReturned: getValue(ATTRIBUTE_NAMES.UNSPENT_BUDGET_RETURNED) || 0,
            commonwealthUnspent: getValue(ATTRIBUTE_NAMES.COMMONWEALTH_UNSPENT_FUNDS) || 0,
            providerUnspent: getValue(ATTRIBUTE_NAMES.PROVIDER_UNSPENT_FUNDS) || 0,
            participantUnspent: getValue(ATTRIBUTE_NAMES.PARTICIPANT_UNSPENT_FUNDS) || 0,
            previousMonthSpending: getValue(ATTRIBUTE_NAMES.PREVIOUS_MONTH_SPENDING) || 0,
            fundAmount: getValue(ATTRIBUTE_NAMES.FUND_AMOUNT) || 0
        };
        return;
    }
    if (streamKey === 'RESTORATIVE') {
        budgetData.restorativeCare = {
            totalAvailableBudget: getValue('Total Available Budget for Restorative Care ($)') || 0,
            remainingBalance: getValue(REF_ATTRIBUTE_NAMES.REMAINING_RESTORATIVE_END_OF_MONTH) || 0,
            fundingEndDate: getValue('Funding End Date') || null
        };
        return;
    }
    if (streamKey === 'END_OF_LIFE') {
        budgetData.endOfLife = {
            totalAvailableBudget: getValue('Total Available Budget for End-of-Life Care ($)') || 0,
            remainingBalance: getValue(REF_ATTRIBUTE_NAMES.REMAINING_END_OF_LIFE_END_OF_MONTH) || 0,
            fundingEndDate: getValue('Funding End Date') || null
        };
        return;
    }
    if (streamKey === 'AT_SHORT') {
        budgetData.assistiveTechShortTerm = {
            totalAvailableBudget: getValue('Total Available Budget for Assistive Technology - Short-term ($)') || 0,
            remainingBalance: getValue('Remaining AT - Short-term Balance for Allocation Period ($)') || 0,
            fundingEndDate: getValue('Funding End Date') || null,
            committedFunds: getValue('Committed AT Short-term Funds - to be delivered ($-)') || 0
        };
        return;
    }
    if (streamKey === 'AT_ONGOING') {
        budgetData.assistiveTechOngoing = {
            totalAvailableBudget: getValue('Total Available Budget for Assistive Technology - Ongoing ($)') || 0,
            remainingBalance: getValue('Remaining AT - Ongoing Balance for Allocation Period ($)') || 0,
            fundingEndDate: getValue('Funding End Date') || null,
            committedFunds: getValue('Committed AT Ongoing Funds - to be delivered ($-)') || 0
        };
        return;
    }
    if (streamKey === 'HOME_MOD') {
        budgetData.homeModification = {
            totalAvailableBudget: getValue('Total Available Budget for Home Modification ($)') || 0,
            remainingBalance: getValue('Remaining HM Balance for Allocation Period ($)') || 0,
            fundingEndDate: getValue('Funding End Date') || null,
            committedFunds: getValue('Committed HM Funds - to be delivered ($-)') || 0
        };
    }
}

export async function monthlyStmtLoadBudgetDataFromParticipantFundingStreams({
    participantProfileId,
    workspaceId,
    boardId,
    Item,
    getValueFromFlatData,
    ATTRIBUTE_NAMES,
    REF_ATTRIBUTE_NAMES,
    extractAllRefIds,
    bulkFetchReferenceItemsFromDB,
    getFundingSourceNameFromItem,
    warn,
    req
}) {
    const participantProfileItem = await Item.findOne({
        workspaceId,
        boardId,
        itemId: participantProfileId
    }).lean();

    if (!participantProfileItem?.data) return null;

    const fundingSourceValue = getValueFromFlatData(participantProfileItem, ATTRIBUTE_NAMES.FUNDING_SOURCE);
    const fundingSourceIds = extractAllRefIds(fundingSourceValue);
    if (fundingSourceIds.length === 0) return null;

    const fundingStreamItemsMap = await bulkFetchReferenceItemsFromDB(workspaceId, boardId, fundingSourceIds);

    const budgetDataFromProfile = {
        homeSupport: null,
        restorativeCare: null,
        endOfLife: null,
        assistiveTechShortTerm: null,
        assistiveTechOngoing: null,
        homeModification: null
    };

    for (let i = 0; i < fundingSourceIds.length; i++) {
        const fsId = fundingSourceIds[i];
        const fsItem = fundingStreamItemsMap.get(fsId);
        if (!fsItem?.data) continue;

        const fsName = getFundingSourceNameFromItem(fsItem);
        if (!fsName) continue;

        const getValue = monthlyStmtCreateFundingStreamValueReader(fsItem, getValueFromFlatData);
        const streamKey = monthlyStmtClassifyFundingStreamKey(fsName.toLowerCase());
        if (!streamKey) continue;

        monthlyStmtApplyFundingStreamToBudgetData(
            budgetDataFromProfile,
            streamKey,
            getValue,
            ATTRIBUTE_NAMES,
            REF_ATTRIBUTE_NAMES
        );
    }

    return budgetDataFromProfile;
}
