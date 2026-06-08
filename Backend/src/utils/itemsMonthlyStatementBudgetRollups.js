export function monthlyStmtCreateBudgetAggregate() {
    return {
        availableFunds: 0,
        remainingBudget: 0,
        remainingBalanceAllocationPeriod: 0,
        remainingBalanceEndOfMonth: 0,
        serviceDeliveredAmount: 0,
        serviceDeliveredAmountRaw: 0,
        adjustmentAmount: 0,
        govSubsidyAmount: 0,
        participantContributionAmount: 0,
        committedFunds: 0,
        serviceCount: 0,
        fundingStartDate: null,
        fundingEndDate: null,
        months: new Set(),
        availableFundStart: 0,
        quarterlyAdjustment: 0,
        primarySupplementAmount: 0,
        carryoverFunding: 0,
        unspentReturned: 0,
        commonwealthUnspent: 0,
        providerUnspent: 0,
        participantUnspent: 0,
        previousMonthSpending: 0,
        fundAmount: 0,
        additionalAmountApproved: 0,
        shouldDisplay: false,
        hscmTotalAllocatedTime: 0,
        hscmTotalReceivedAmount: 0,
        hscmTotalAllocatedAmount: 0,
        hscmItemCount: 0
    };
}

export function monthlyStmtFoldServiceSummaryTotals(filteredServiceItems) {
    let totalServices = 0;
    let totalHours = 0;
    let totalAmount = 0;
    let govSubsidy = 0;
    let participantContribution = 0;
    for (let i = 0; i < filteredServiceItems.length; i++) {
        const p = filteredServiceItems[i];
        const quantity = Number(p.quantityNum);
        const q = Number.isFinite(quantity) ? quantity : 0;
        const amt = Number(p.totalAmountNum);
        const amtN = Number.isFinite(amt) ? amt : 0;
        const gov = Number(p.govSubsidyNum);
        const govN = Number.isFinite(gov) ? gov : 0;
        const pc = Number(p.participantContributionNum);
        const pcN = Number.isFinite(pc) ? pc : 0;
        const unit = (p.unitValue || '').toString().toLowerCase();
        const hours = unit.includes('hour') ? q : 0;
        totalServices += 1;
        totalHours += hours;
        totalAmount += amtN;
        govSubsidy += govN;
        participantContribution += pcN;
    }
    return {
        totalServices,
        totalHours,
        totalAmount,
        govSubsidy,
        participantContribution
    };
}

function monthlyStmtNormalizeHaystackContribution(value) {
    if (Array.isArray(value)) {
        let s = '';
        for (let i = 0; i < value.length; i++) {
            if (i > 0) s += ' ';
            s += String(value[i] || '').toLowerCase();
        }
        return s;
    }
    return (value || '').toString().toLowerCase();
}

export function monthlyStmtInferBudgetCategoryCodeFromFunding(haystack) {
    if (haystack.includes('restorative care')) return 'RCP';
    if (haystack.includes('end-of-life') || haystack.includes('end of life')) return 'EOL';
    if (haystack.includes('assistive') && haystack.includes('short')) return 'ATS';
    if (haystack.includes('assistive') && haystack.includes('ongoing')) return 'ATO';
    if (haystack.includes('modification')) return 'HMB';
    if (haystack.includes('home support') || haystack.includes('hsq')) return 'HSQ';
    return 'HSQ';
}

export function monthlyStmtAccumulateServiceRollupsIntoBudgetCategories({
    filteredServiceItems,
    budgetCategoryAggregates,
    createBudgetAggregate,
    ATTRIBUTE_NAMES,
    getValueFromItem
}) {
    for (let i = 0; i < filteredServiceItems.length; i++) {
        const p = filteredServiceItems[i];
        const fundingSourceValue = getValueFromItem(p.item, ATTRIBUTE_NAMES.FUNDING_SOURCE);
        const notesRaw = getValueFromItem(p.item, ATTRIBUTE_NAMES.ADDITIONAL_NOTES);
        const notesValue = notesRaw == null ? '' : notesRaw;
        const fundingSourceStr = monthlyStmtNormalizeHaystackContribution(fundingSourceValue);
        const notesStr = monthlyStmtNormalizeHaystackContribution(notesValue);
        const haystack = `${fundingSourceStr} ${notesStr}`;
        const code = monthlyStmtInferBudgetCategoryCodeFromFunding(haystack);

        if (!budgetCategoryAggregates[code]) {
            budgetCategoryAggregates[code] = createBudgetAggregate();
        }
        const aggregate = budgetCategoryAggregates[code];
        monthlyStmtBudgetAggAddNumber(aggregate, 'govSubsidyAmount', p.govSubsidyNum);
        monthlyStmtBudgetAggAddNumber(
            aggregate,
            'participantContributionAmount',
            p.participantContributionNum
        );
        aggregate.serviceCount += 1;
    }
}

function monthlyStmtBudgetMergeAthcmRemainingSlices(aggregate, code, item) {
    if (code !== 'ATS' && code !== 'ATO' && code !== 'HMB') return;
    let allocSource = item.remainingBalanceAllocationPeriod;
    if (allocSource == null) allocSource = item.remainingBalance;
    monthlyStmtBudgetAggAddNumber(
        aggregate,
        'remainingBalanceAllocationPeriod',
        allocSource
    );
    monthlyStmtBudgetAggAddNumber(
        aggregate,
        'remainingBalanceEndOfMonth',
        item.remainingBalanceEndOfMonth
    );
}

function monthlyStmtBudgetAggAddNumber(aggregate, field, raw) {
    const n = Number(raw);
    aggregate[field] += Number.isFinite(n) ? n : 0;
}

function monthlyStmtBudgetMergeNumericTotals(aggregate, item) {
    monthlyStmtBudgetAggAddNumber(aggregate, 'availableFunds', item.totalAvailableBudget);
    monthlyStmtBudgetAggAddNumber(aggregate, 'remainingBudget', item.remainingBalance);
    monthlyStmtBudgetAggAddNumber(aggregate, 'serviceDeliveredAmount', item.deliveredAmount);
    monthlyStmtBudgetAggAddNumber(aggregate, 'serviceDeliveredAmountRaw', item.deliveredAmountRaw);
    monthlyStmtBudgetAggAddNumber(aggregate, 'adjustmentAmount', item.adjustmentAmount);
    monthlyStmtBudgetAggAddNumber(aggregate, 'govSubsidyAmount', item.govSubsidyAmount);
    monthlyStmtBudgetAggAddNumber(
        aggregate,
        'participantContributionAmount',
        item.participantContributionAmount
    );
    monthlyStmtBudgetAggAddNumber(aggregate, 'committedFunds', item.committedFunds);
    monthlyStmtBudgetAggAddNumber(aggregate, 'availableFundStart', item.availableFundStart);
    monthlyStmtBudgetAggAddNumber(aggregate, 'quarterlyAdjustment', item.quarterlyAdjustment);
    monthlyStmtBudgetAggAddNumber(
        aggregate,
        'primarySupplementAmount',
        item.primarySupplementAmount
    );
    monthlyStmtBudgetAggAddNumber(aggregate, 'carryoverFunding', item.carryoverFunding);
    monthlyStmtBudgetAggAddNumber(aggregate, 'unspentReturned', item.unspentReturned);
    monthlyStmtBudgetAggAddNumber(
        aggregate,
        'commonwealthUnspent',
        item.commonwealthUnspent
    );
    monthlyStmtBudgetAggAddNumber(aggregate, 'providerUnspent', item.providerUnspent);
    monthlyStmtBudgetAggAddNumber(
        aggregate,
        'participantUnspent',
        item.participantUnspent
    );
    monthlyStmtBudgetAggAddNumber(
        aggregate,
        'previousMonthSpending',
        item.previousMonthSpending
    );
    monthlyStmtBudgetAggAddNumber(aggregate, 'fundAmount', item.fundAmount);
    monthlyStmtBudgetAggAddNumber(
        aggregate,
        'additionalAmountApproved',
        item.additionalAmountApproved
    );
}

function monthlyStmtBudgetMergeHscmRow(aggregate, code, item) {
    if (code !== 'HSCM') return;
    monthlyStmtBudgetAggAddNumber(
        aggregate,
        'hscmTotalAllocatedTime',
        item.hscmAllocatedTime
    );
    monthlyStmtBudgetAggAddNumber(
        aggregate,
        'hscmTotalReceivedAmount',
        item.hscmReceivedAmount
    );
    monthlyStmtBudgetAggAddNumber(
        aggregate,
        'hscmTotalAllocatedAmount',
        item.hscmAllocatedAmount
    );
    aggregate.hscmItemCount += 1;
}

function monthlyStmtBudgetMergeFundingWindow(aggregate, item) {
    if (item.fundingStartDate) {
        if (!aggregate.fundingStartDate ||
            new Date(item.fundingStartDate) < new Date(aggregate.fundingStartDate)) {
            aggregate.fundingStartDate = item.fundingStartDate;
        }
    }
    if (item.fundingEndDate) {
        if (!aggregate.fundingEndDate ||
            new Date(item.fundingEndDate) > new Date(aggregate.fundingEndDate)) {
            aggregate.fundingEndDate = item.fundingEndDate;
        }
    }
}

function monthlyStmtBudgetMergeMonthLabel(aggregate, item) {
    const monthLabel = item.month
        ? (item.year ? `${item.month} ${item.year}` : item.month)
        : (item.year || null);
    if (monthLabel) {
        aggregate.months.add(monthLabel);
    }
}

export function monthlyStmtMergeBudgetRollupsFromFilteredBudgetRows({
    filteredBudgetItems,
    budgetCategoryAggregates,
    createBudgetAggregate
}) {
    for (let i = 0; i < filteredBudgetItems.length; i++) {
        const item = filteredBudgetItems[i];
        const code = item.categoryCode || 'HSQ';
        if (!budgetCategoryAggregates[code]) {
            budgetCategoryAggregates[code] = createBudgetAggregate();
        }
        const aggregate = budgetCategoryAggregates[code];
        monthlyStmtBudgetMergeNumericTotals(aggregate, item);
        monthlyStmtBudgetMergeAthcmRemainingSlices(aggregate, code, item);
        monthlyStmtBudgetMergeHscmRow(aggregate, code, item);
        monthlyStmtBudgetMergeFundingWindow(aggregate, item);
        monthlyStmtBudgetMergeMonthLabel(aggregate, item);
    }
}

export function monthlyStmtFinalizeBudgetCategoryAggregates(budgetCategoryAggregates) {
    const values = Object.values(budgetCategoryAggregates);
    for (let i = 0; i < values.length; i++) {
        const aggregate = values[i];
        if (aggregate.months && aggregate.months.size > 0) {
            aggregate.expenditurePeriodLabel = Array.from(aggregate.months).join(', ');
        }
        if (aggregate.fundingStartDate || aggregate.fundingEndDate) {
            const parts = [aggregate.fundingStartDate, aggregate.fundingEndDate].filter(Boolean);
            aggregate.availableBalanceRangeLabel = parts.join(' - ');
        }
        const visibilityFields = [
            aggregate.availableFunds,
            aggregate.remainingBudget,
            aggregate.serviceDeliveredAmount,
            aggregate.adjustmentAmount,
            aggregate.committedFunds,
            aggregate.previousMonthSpending,
            aggregate.fundAmount,
            aggregate.hscmTotalAllocatedTime,
            aggregate.hscmTotalReceivedAmount,
            aggregate.hscmTotalAllocatedAmount,
            aggregate.hscmItemCount
        ];
        let should = false;
        for (let v = 0; v < visibilityFields.length; v++) {
            const num = Number(visibilityFields[v]);
            const amt = Number.isFinite(num) ? num : 0;
            if (Math.abs(amt) > 0.009) {
                should = true;
                break;
            }
        }
        aggregate.shouldDisplay = should;
        delete aggregate.months;
    }
}
