function monthlyStmtMakeFundingStreamGetter(getValueFromFlatData, fsItem) {
    return (attrName) => {
        const value = getValueFromFlatData(fsItem, attrName);
        if (!value) return null;
        if (attrName.includes('Date')) {
            return value.toString();
        }
        if (typeof value === 'number') return value;
        if (typeof value === 'string' && value.includes('$')) {
            return parseFloat(value.replace(/[^0-9.-]/g, '')) || 0;
        }
        return parseFloat(value) || 0;
    };
}

function monthlyStmtAssignHomeSupportProfileSlot(budgetDataFromProfile, getValue, ATTRIBUTE_NAMES) {
    budgetDataFromProfile.homeSupport = {
        totalAvailableBudget:
            getValue('Total Available Budget for Home Support ($)') ||
            getValue('Remaining Home Support Balance as at the End of the Month ($)') ||
            0,
        remainingBalance:
            getValue('Remaining Home Support Balance as at the End of the Month ($)') || 0,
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
}

function monthlyStmtAssignRestorativeProfileSlot(budgetDataFromProfile, getValue, REF_ATTRIBUTE_NAMES) {
    budgetDataFromProfile.restorativeCare = {
        totalAvailableBudget: getValue('Total Available Budget for Restorative Care ($)') || 0,
        remainingBalance: getValue(REF_ATTRIBUTE_NAMES.REMAINING_RESTORATIVE_END_OF_MONTH) || 0,
        fundingEndDate: getValue('Funding End Date') || null
    };
}

function monthlyStmtAssignEndOfLifeProfileSlot(budgetDataFromProfile, getValue, REF_ATTRIBUTE_NAMES) {
    budgetDataFromProfile.endOfLife = {
        totalAvailableBudget: getValue('Total Available Budget for End-of-Life Care ($)') || 0,
        remainingBalance: getValue(REF_ATTRIBUTE_NAMES.REMAINING_END_OF_LIFE_END_OF_MONTH) || 0,
        fundingEndDate: getValue('Funding End Date') || null
    };
}

function monthlyStmtAssignAssistiveShortProfileSlot(budgetDataFromProfile, getValue) {
    budgetDataFromProfile.assistiveTechShortTerm = {
        totalAvailableBudget:
            getValue('Total Available Budget for Assistive Technology - Short-term ($)') || 0,
        remainingBalance:
            getValue('Remaining AT - Short-term Balance for Allocation Period ($)') || 0,
        fundingEndDate: getValue('Funding End Date') || null,
        committedFunds: getValue('Committed AT Short-term Funds - to be delivered ($-)') || 0
    };
}

function monthlyStmtAssignAssistiveOngoingProfileSlot(budgetDataFromProfile, getValue) {
    budgetDataFromProfile.assistiveTechOngoing = {
        totalAvailableBudget:
            getValue('Total Available Budget for Assistive Technology - Ongoing ($)') || 0,
        remainingBalance:
            getValue('Remaining AT - Ongoing Balance for Allocation Period ($)') || 0,
        fundingEndDate: getValue('Funding End Date') || null,
        committedFunds: getValue('Committed AT Ongoing Funds - to be delivered ($-)') || 0
    };
}

function monthlyStmtAssignHomeModProfileSlot(budgetDataFromProfile, getValue) {
    budgetDataFromProfile.homeModification = {
        totalAvailableBudget:
            getValue('Total Available Budget for Home Modification ($)') || 0,
        remainingBalance: getValue('Remaining HM Balance for Allocation Period ($)') || 0,
        fundingEndDate: getValue('Funding End Date') || null,
        committedFunds: getValue('Committed HM Funds - to be delivered ($-)') || 0
    };
}

export function monthlyStmtDispatchProfileFundingStreamPatch(
    budgetDataFromProfile,
    fsNameLower,
    getValue,
    ATTRIBUTE_NAMES,
    REF_ATTRIBUTE_NAMES
) {
    if (fsNameLower.includes('home support') || fsNameLower.includes('hs')) {
        monthlyStmtAssignHomeSupportProfileSlot(budgetDataFromProfile, getValue, ATTRIBUTE_NAMES);
        return;
    }
    if (fsNameLower.includes('restorative care')) {
        monthlyStmtAssignRestorativeProfileSlot(budgetDataFromProfile, getValue, REF_ATTRIBUTE_NAMES);
        return;
    }
    if (fsNameLower.includes('end-of-life') || fsNameLower.includes('end of life')) {
        monthlyStmtAssignEndOfLifeProfileSlot(budgetDataFromProfile, getValue, REF_ATTRIBUTE_NAMES);
        return;
    }
    if (fsNameLower.includes('assistive') && fsNameLower.includes('short')) {
        monthlyStmtAssignAssistiveShortProfileSlot(budgetDataFromProfile, getValue);
        return;
    }
    if (fsNameLower.includes('assistive') && fsNameLower.includes('ongoing')) {
        monthlyStmtAssignAssistiveOngoingProfileSlot(budgetDataFromProfile, getValue);
        return;
    }
    if (!fsNameLower.includes('modification')) return;
    monthlyStmtAssignHomeModProfileSlot(budgetDataFromProfile, getValue);
}

export async function monthlyStmtLoadParticipantProfileBudgetData(deps) {
    const {
        participantProfileId,
        workspaceId,
        boardId,
        Item,
        getValueFromFlatData,
        extractAllRefIds,
        bulkFetchReferenceItemsFromDB,
        getFundingSourceNameFromItem,
        ATTRIBUTE_NAMES,
        REF_ATTRIBUTE_NAMES,
        warn,
        req
    } = deps;

    try {
        const participantProfileItem = await Item.findOne({
            workspaceId,
            boardId,
            itemId: participantProfileId
        }).lean();

        if (!participantProfileItem || !participantProfileItem.data) {
            return null;
        }

        const fundingSourceValue = getValueFromFlatData(participantProfileItem, ATTRIBUTE_NAMES.FUNDING_SOURCE);
        const fundingSourceIds = extractAllRefIds(fundingSourceValue);

        if (fundingSourceIds.length === 0) {
            return null;
        }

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
            if (!fsItem || !fsItem.data) continue;

            const fsName = getFundingSourceNameFromItem(fsItem);
            if (!fsName) continue;

            const getValue = monthlyStmtMakeFundingStreamGetter(getValueFromFlatData, fsItem);
            monthlyStmtDispatchProfileFundingStreamPatch(
                budgetDataFromProfile,
                fsName.toLowerCase(),
                getValue,
                ATTRIBUTE_NAMES,
                REF_ATTRIBUTE_NAMES
            );
        }

        return budgetDataFromProfile;
    } catch (err) {
        warn('Items-Service', 'Failed to fetch budget data from profile', {
            message: err.message,
            participantProfileId
        }, req ?? null);
        return null;
    }
}
