export function monthlyStmtBudgetStdPreferredPreviousMonthSpending(
    categoryCode,
    previousMonthSpendingSameQuarter,
    previousMonthSpendingAllocatedPeriod
) {
    if (
        categoryCode === 'ATS' ||
        categoryCode === 'ATO' ||
        categoryCode === 'HMB' ||
        categoryCode === 'RCP' ||
        categoryCode === 'EOL'
    ) {
        return previousMonthSpendingAllocatedPeriod;
    }
    return previousMonthSpendingSameQuarter;
}

export function monthlyStmtBudgetStdPickTotalRefs(categoryCode, REF_ATTRIBUTE_NAMES) {
    if (categoryCode === 'RCP') {
        return [
            REF_ATTRIBUTE_NAMES.TOTAL_BUDGET_RESTORATIVE,
            REF_ATTRIBUTE_NAMES.TOTAL_FUND_RESTORATIVE
        ];
    }
    if (categoryCode === 'EOL') {
        return [
            REF_ATTRIBUTE_NAMES.TOTAL_BUDGET_END_OF_LIFE,
            REF_ATTRIBUTE_NAMES.TOTAL_FUND_END_OF_LIFE
        ];
    }
    if (categoryCode === 'ATS') {
        return [
            REF_ATTRIBUTE_NAMES.TOTAL_BUDGET_AT_SHORT_TERM,
            REF_ATTRIBUTE_NAMES.TOTAL_FUND_AT_SHORT_TERM
        ];
    }
    if (categoryCode === 'ATO') {
        return [
            REF_ATTRIBUTE_NAMES.TOTAL_BUDGET_AT_ONGOING,
            REF_ATTRIBUTE_NAMES.TOTAL_FUND_AT_ONGOING
        ];
    }
    if (categoryCode === 'HMB') {
        return [
            REF_ATTRIBUTE_NAMES.TOTAL_BUDGET_HOME_MOD,
            REF_ATTRIBUTE_NAMES.TOTAL_FUND_HM
        ];
    }
    return null;
}

export function monthlyStmtBudgetStdSumHsqComponents(totals) {
    return (
        totals.availableFundStart +
        totals.quarterlyAdjustment +
        totals.primarySupplementAmount +
        totals.carryoverFunding +
        totals.commonwealthUnspent +
        totals.providerUnspent +
        totals.participantUnspent +
        totals.previousMonthSpending +
        totals.unspentReturned
    );
}

export function monthlyStmtBudgetStdApplyNonHsqTotalChain({
    item,
    categoryCode,
    getNumberFromItem,
    ATTRIBUTE_NAMES,
    REF_ATTRIBUTE_NAMES,
    totals,
    totalAvailableBudget: startVal
}) {
    let totalAvailableBudget = startVal;
    const totalAttrs = monthlyStmtBudgetStdPickTotalRefs(categoryCode, REF_ATTRIBUTE_NAMES);
    if (totalAttrs && totalAttrs.length) {
        totalAvailableBudget = getNumberFromItem(item, totalAttrs) || 0;
    }

    const prevAllocForFallback =
        getNumberFromItem(item, ATTRIBUTE_NAMES.PREVIOUS_MONTH_SPENDING_ALLOCATED_PERIOD) || 0;

    if (!totalAvailableBudget && (categoryCode === 'RCP' || categoryCode === 'EOL')) {
        totalAvailableBudget =
            totals.availableFundStart + totals.primarySupplementAmount + prevAllocForFallback;
    }
    if (!totalAvailableBudget && categoryCode === 'ATS') {
        totalAvailableBudget =
            totals.availableFundStart +
            totals.primarySupplementAmount +
            totals.additionalAmountApproved +
            prevAllocForFallback;
    }
    if (!totalAvailableBudget && (categoryCode === 'ATO' || categoryCode === 'HMB')) {
        totalAvailableBudget =
            totals.availableFundStart + totals.primarySupplementAmount + prevAllocForFallback;
    }
    if (!totalAvailableBudget && totals.availableFundStart) {
        totalAvailableBudget = totals.availableFundStart;
    }
    return totalAvailableBudget;
}

export function monthlyStmtBudgetStdResolveTotalAvailableBudget({
    item,
    categoryCode,
    getNumberFromItem,
    ATTRIBUTE_NAMES,
    REF_ATTRIBUTE_NAMES,
    totals
}) {
    const { totalAvailableBudgetHomeSupport } = totals;

    let totalAvailableBudget = totalAvailableBudgetHomeSupport;
    if (!totalAvailableBudget && categoryCode === 'HSQ') {
        totalAvailableBudget = monthlyStmtBudgetStdSumHsqComponents(totals);
    }

    if (!totalAvailableBudget && categoryCode !== 'HSQ') {
        totalAvailableBudget = monthlyStmtBudgetStdApplyNonHsqTotalChain({
            item,
            categoryCode,
            getNumberFromItem,
            ATTRIBUTE_NAMES,
            REF_ATTRIBUTE_NAMES,
            totals,
            totalAvailableBudget: 0
        });
    }

    return totalAvailableBudget;
}

export function monthlyStmtBudgetStdDeliveredRaw({
    item,
    categoryCode,
    getNumberFromItem,
    ATTRIBUTE_NAMES
}) {
    if (categoryCode === 'ATS') {
        return getNumberFromItem(item, ATTRIBUTE_NAMES.AT_SHORT_TERM_DELIVERED);
    }
    if (categoryCode === 'ATO') {
        return getNumberFromItem(item, ATTRIBUTE_NAMES.AT_ONGOING_DELIVERED);
    }
    if (categoryCode === 'HMB') {
        return getNumberFromItem(item, ATTRIBUTE_NAMES.HOME_MODIFICATION_DELIVERED);
    }
    if (categoryCode === 'RCP') {
        return getNumberFromItem(item, ATTRIBUTE_NAMES.RESTORATIVE_CARE_DELIVERED);
    }
    if (categoryCode === 'EOL') {
        return getNumberFromItem(item, ATTRIBUTE_NAMES.END_OF_LIFE_DELIVERED);
    }
    return getNumberFromItem(item, ATTRIBUTE_NAMES.HOME_SUPPORT_DELIVERED);
}

export function monthlyStmtBudgetStdCommittedFunds({
    categoryCode,
    getNumberFromItem,
    item,
    ATTRIBUTE_NAMES
}) {
    const committedATShort = getNumberFromItem(item, ATTRIBUTE_NAMES.COMMITTED_AT_SHORT_TERM);
    const committedATOngoing = getNumberFromItem(item, ATTRIBUTE_NAMES.COMMITTED_AT_ONGOING);
    const committedHM = getNumberFromItem(item, ATTRIBUTE_NAMES.COMMITTED_HOME_MODIFICATION);

    if (categoryCode === 'ATS') return committedATShort;
    if (categoryCode === 'ATO') return committedATOngoing;
    if (categoryCode === 'HMB') return committedHM;
    return 0;
}

function monthlyStmtBudgetStdPickRemainingEomAttr(categoryCode, ATTRIBUTE_NAMES, REF_ATTRIBUTE_NAMES) {
    if (categoryCode === 'HSQ') return ATTRIBUTE_NAMES.REMAINING_HOME_SUPPORT_BALANCE;
    if (categoryCode === 'ATS') return REF_ATTRIBUTE_NAMES.REMAINING_AT_SHORT_TERM_END_OF_MONTH;
    if (categoryCode === 'ATO') return REF_ATTRIBUTE_NAMES.REMAINING_AT_ONGOING_END_OF_MONTH;
    if (categoryCode === 'HMB') return REF_ATTRIBUTE_NAMES.REMAINING_HM_END_OF_MONTH;
    if (categoryCode === 'RCP' || categoryCode === 'EOL') return null;
    return ATTRIBUTE_NAMES.REMAINING_HOME_SUPPORT_BALANCE;
}

function monthlyStmtBudgetStdReadRemainingEomRawValue({
    item,
    categoryCode,
    remainingEndOfMonthAttr,
    getValueFromItemMulti,
    REF_ATTRIBUTE_NAMES
}) {
    if (remainingEndOfMonthAttr) {
        return getValueFromItemMulti(item, remainingEndOfMonthAttr);
    }
    if (categoryCode !== 'RCP' && categoryCode !== 'EOL') return null;
    const attr = categoryCode === 'RCP'
        ? REF_ATTRIBUTE_NAMES.REMAINING_RESTORATIVE_END_OF_MONTH
        : REF_ATTRIBUTE_NAMES.REMAINING_END_OF_LIFE_END_OF_MONTH;
    return getValueFromItemMulti(item, attr);
}

function monthlyStmtBudgetStdResolveAllocationSlice({
    item,
    categoryCode,
    remainingBalanceEndOfMonth,
    committedFunds,
    getValueFromItemMulti,
    parseNumberValue,
    REF_ATTRIBUTE_NAMES
}) {
    const allocationAttr =
        categoryCode === 'ATS' ? REF_ATTRIBUTE_NAMES.REMAINING_AT_SHORT_TERM
            : categoryCode === 'ATO' ? REF_ATTRIBUTE_NAMES.REMAINING_AT_ONGOING
                : REF_ATTRIBUTE_NAMES.REMAINING_HOME_MOD;
    const allocationRaw = getValueFromItemMulti(item, allocationAttr);
    return allocationRaw !== null && allocationRaw !== undefined
        ? Math.max(0, parseNumberValue(allocationRaw))
        : Math.max(0, remainingBalanceEndOfMonth + committedFunds);
}

export function monthlyStmtBudgetStdRemainingShapes({
    item,
    categoryCode,
    getValueFromItemMulti,
    parseNumberValue,
    totalAvailableBudget,
    deliveredAmountRaw,
    adjustmentAmount,
    committedFunds,
    ATTRIBUTE_NAMES,
    REF_ATTRIBUTE_NAMES
}) {
    const remainingEndOfMonthAttr = monthlyStmtBudgetStdPickRemainingEomAttr(
        categoryCode,
        ATTRIBUTE_NAMES,
        REF_ATTRIBUTE_NAMES
    );

    const remainingBalanceEndOfMonthRaw = monthlyStmtBudgetStdReadRemainingEomRawValue({
        item,
        categoryCode,
        remainingEndOfMonthAttr,
        getValueFromItemMulti,
        REF_ATTRIBUTE_NAMES
    });

    const remainingBalanceEndOfMonth =
        remainingBalanceEndOfMonthRaw !== null && remainingBalanceEndOfMonthRaw !== undefined
            ? Math.max(0, parseNumberValue(remainingBalanceEndOfMonthRaw))
            : Math.max(0, totalAvailableBudget + deliveredAmountRaw + adjustmentAmount);

    let remainingBalanceAllocationPeriod = null;
    if (categoryCode === 'ATS' || categoryCode === 'ATO' || categoryCode === 'HMB') {
        remainingBalanceAllocationPeriod = monthlyStmtBudgetStdResolveAllocationSlice({
            item,
            categoryCode,
            remainingBalanceEndOfMonth,
            committedFunds,
            getValueFromItemMulti,
            parseNumberValue,
            REF_ATTRIBUTE_NAMES
        });
    }

    const athmb = categoryCode === 'ATS' || categoryCode === 'ATO' || categoryCode === 'HMB';
    const effectiveRemainingBalance = athmb ? remainingBalanceAllocationPeriod : remainingBalanceEndOfMonth;

    return {
        remainingBalanceEndOfMonth,
        remainingBalanceAllocationPeriod,
        effectiveRemainingBalance
    };
}

export function monthlyStmtBudgetBuildStandardTransformedBody({
    item,
    categoryCode,
    folderName,
    participantProfileIdValue,
    participantName,
    monthLabel,
    yearLabel,
    quarterLabel,
    fundingStartDate,
    fundingEndDate,
    totalsBlock,
    totalAvailableBudget,
    deliveredAmountRaw,
    adjustmentAmount,
    primarySupplementLabel,
    fundClassification,
    fundAmount,
    additionalAmountApproved,
    fund,
    committedFunds,
    remainingBalances,
    ATTRIBUTE_NAMES,
    getFirstReferenceId
}) {
    return {
        id: item.itemId,
        categoryCode,
        folderName,
        participantName,
        participantProfileId: participantProfileIdValue ? participantProfileIdValue.toString() : null,
        month: monthLabel,
        year: yearLabel,
        quarter: quarterLabel,
        fundingStartDate,
        fundingEndDate,
        totalAvailableBudget,
        availableFundStart: totalsBlock.availableFundStart,
        quarterlyAdjustment: totalsBlock.quarterlyAdjustment,
        primarySupplementAmount: totalsBlock.primarySupplementAmount,
        carryoverFunding: totalsBlock.carryoverFunding,
        unspentReturned: totalsBlock.unspentReturned,
        commonwealthUnspent: totalsBlock.commonwealthUnspent,
        providerUnspent: totalsBlock.providerUnspent,
        participantUnspent: totalsBlock.participantUnspent,
        previousMonthSpending: totalsBlock.previousMonthSpending,
        deliveredAmount: deliveredAmountRaw || 0,
        deliveredAmountRaw,
        adjustmentAmount,
        remainingBalance: remainingBalances.effectiveRemainingBalance,
        remainingBalanceEndOfMonth: remainingBalances.remainingBalanceEndOfMonth,
        ...(remainingBalances.remainingBalanceAllocationPeriod !== null && {
            remainingBalanceAllocationPeriod: remainingBalances.remainingBalanceAllocationPeriod
        }),
        primarySupplementLabel,
        fundClassification,
        fundAmount,
        additionalAmountApproved,
        fund,
        committedFunds,
        fundingStreamId: getFirstReferenceId(item, ATTRIBUTE_NAMES.FUNDING_STREAM),
        rawData: item.data || {}
    };
}

export function monthlyStmtHscmReadableTransactionType(transactionTypeValue) {
    if (!transactionTypeValue) return '';
    if (typeof transactionTypeValue === 'object' && transactionTypeValue.name) {
        return transactionTypeValue.name;
    }
    if (typeof transactionTypeValue === 'string') return transactionTypeValue;
    return transactionTypeValue.toString ? transactionTypeValue.toString() : '';
}

export function monthlyStmtBudgetBuildCareManagementRow({
    item,
    folderName,
    resolveParticipantName,
    getFirstReferenceId,
    getValueFromItemMulti,
    getNumberFromItem,
    getMonthLabelFromDate,
    getYearFromDate,
    ATTRIBUTE_NAMES
}) {
    const participantProfileIdValue = getFirstReferenceId(item, 'Associated Participant');
    const participantName = resolveParticipantName(participantProfileIdValue);
    const dateValue = getValueFromItemMulti(item, 'Date');
    const transactionTypeValue = getValueFromItemMulti(item, 'Transaction Type');
    const receivedAmount = getNumberFromItem(item, 'Received Amount ($)');
    const allocatedTime = getNumberFromItem(item, [ATTRIBUTE_NAMES.ALLOCATED_TIME, 'Allocated Time (Hr.)']);
    const allocatedAmount = getNumberFromItem(item, 'Allocated Amount ($-)');
    const currentBalanceValue = getNumberFromItem(item, 'Net Movement ($)');
    const currentBalance = Number.isFinite(currentBalanceValue) && currentBalanceValue !== 0
        ? currentBalanceValue
        : (receivedAmount || 0) + (allocatedAmount || 0);

    const transactionType = monthlyStmtHscmReadableTransactionType(transactionTypeValue);

    return {
        id: item.itemId,
        categoryCode: 'HSCM',
        folderName: folderName || 'Home Support Care Management Budget',
        participantName,
        participantProfileId: participantProfileIdValue ? participantProfileIdValue.toString() : null,
        month: getMonthLabelFromDate(dateValue),
        year: getYearFromDate(dateValue),
        quarter: '',
        fundingStartDate: null,
        fundingEndDate: null,
        totalAvailableBudget: receivedAmount || 0,
        availableFundStart: receivedAmount || 0,
        quarterlyAdjustment: 0,
        primarySupplementAmount: 0,
        carryoverFunding: 0,
        unspentReturned: 0,
        commonwealthUnspent: 0,
        providerUnspent: 0,
        participantUnspent: 0,
        previousMonthSpending: 0,
        deliveredAmount: allocatedAmount || 0,
        deliveredAmountRaw: allocatedAmount,
        adjustmentAmount: 0,
        remainingBalance: Math.max(0, currentBalance),
        fundClassification: 'Care Management',
        fundAmount: 0,
        fund: '',
        committedFunds: 0,
        fundingStreamId: null,
        hscmDate: dateValue || null,
        hscmTransactionType: transactionType,
        hscmReceivedAmount: receivedAmount || 0,
        hscmAllocatedTime: allocatedTime || 0,
        hscmAllocatedAmount: allocatedAmount || 0,
        hscmCurrentBalance: currentBalance || 0,
        rawData: item.data || {}
    };
}
