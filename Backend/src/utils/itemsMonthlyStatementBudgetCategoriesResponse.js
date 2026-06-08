export function monthlyStmtGetQuarterMonthRange(monthNum) {
    const numericMonth = parseInt(monthNum, 10) || 1;
    if (numericMonth >= 1 && numericMonth <= 3) return { start: 'January', end: 'March' };
    if (numericMonth >= 4 && numericMonth <= 6) return { start: 'April', end: 'June' };
    if (numericMonth >= 7 && numericMonth <= 9) return { start: 'July', end: 'September' };
    return { start: 'October', end: 'December' };
}

function monthlyStmtFundingEndForConfig(config, budgetAggregate, profileData, defaultFundingEndDate) {
    const useDynamicFundingEndDate = ['ATS', 'ATO', 'HMB'].includes(config.code);
    return useDynamicFundingEndDate
        ? (budgetAggregate.fundingEndDate || null)
        : (budgetAggregate.fundingEndDate || profileData.fundingEndDate || defaultFundingEndDate);
}

function monthlyStmtRemainingAllocationSlice(config, budgetAggregate, profileData) {
    if (!['ATS', 'ATO', 'HMB'].includes(config.code)) return undefined;
    return (
        budgetAggregate.remainingBalanceAllocationPeriod ??
        budgetAggregate.remainingBudget ??
        profileData.remainingBalance ??
        0
    );
}

function monthlyStmtRemainingEndOfMonthSlice(config, budgetAggregate) {
    if (!['ATS', 'ATO', 'HMB'].includes(config.code)) return undefined;
    return budgetAggregate.remainingBalanceEndOfMonth ?? 0;
}

function monthlyStmtHsqQuarterLabels(config, quarterMonths) {
    if (config.code !== 'HSQ') {
        return { quarterStartMonth: undefined, quarterEndMonth: undefined };
    }
    return {
        quarterStartMonth: quarterMonths.start,
        quarterEndMonth: quarterMonths.end
    };
}

function monthlyStmtDupAggOrProfile(primary, fallback) {
    const a = primary;
    if (a != null && a !== '') return a;
    if (fallback != null && fallback !== '') return fallback;
    return 0;
}

function monthlyStmtMergedAdditionalApproved(aggregate, profileData) {
    const agg = aggregate.additionalAmountApproved;
    if (agg != null && agg !== '') return agg;
    const pro = profileData.additionalAmountApproved;
    if (pro != null && pro !== '') return pro;
    return 0;
}

function monthlyStmtBudgetCategoryDisplayName(config, quarterMonths, yearStr) {
    if (config.code !== 'HSQ') return config.folderName;
    return `Home Support Quarterly Budget ${quarterMonths.start} ~ ${quarterMonths.end} ${yearStr}`;
}

function monthlyStmtHscmRowSlice(configCode, aggregate) {
    if (configCode !== 'HSCM') return {};
    return {
        hscmTotalAllocatedTime: aggregate.hscmTotalAllocatedTime || 0,
        hscmTotalReceivedAmount: aggregate.hscmTotalReceivedAmount || 0,
        hscmTotalAllocatedAmount: aggregate.hscmTotalAllocatedAmount || 0,
        hscmItemCount: aggregate.hscmItemCount || 0
    };
}

export function monthlyStmtComposeBudgetCategoryRow(pieces) {
    const {
        config,
        profileData,
        budgetAggregate,
        quarterMonths,
        yearStr,
        defaultFundingEndDate
    } = pieces;

    const allocationPeriod =
        monthlyStmtRemainingAllocationSlice(config, budgetAggregate, profileData);

    const endOfMonthRemaining =
        monthlyStmtRemainingEndOfMonthSlice(config, budgetAggregate);

    const quarterLabels = monthlyStmtHsqQuarterLabels(config, quarterMonths);

    const row = {
        name: monthlyStmtBudgetCategoryDisplayName(config, quarterMonths, yearStr),
        code: config.code,
        availableFunds:
            monthlyStmtDupAggOrProfile(budgetAggregate.availableFunds, profileData.totalAvailableBudget),
        remainingBudget:
            monthlyStmtDupAggOrProfile(budgetAggregate.remainingBudget, profileData.remainingBalance),
        ...(allocationPeriod !== undefined && { remainingBalanceAllocationPeriod: allocationPeriod }),
        ...(endOfMonthRemaining !== undefined && {
            remainingBalanceEndOfMonth: endOfMonthRemaining
        }),
        fundingEndDate:
            monthlyStmtFundingEndForConfig(config, budgetAggregate, profileData, defaultFundingEndDate),
        committedFunds:
            monthlyStmtDupAggOrProfile(budgetAggregate.committedFunds, profileData.committedFunds),
        serviceDeliveredAmount: budgetAggregate.serviceDeliveredAmount || 0,
        serviceDeliveredAmountRaw: budgetAggregate.serviceDeliveredAmountRaw || 0,
        govSubsidyAmount: budgetAggregate.govSubsidyAmount || 0,
        participantContributionAmount: budgetAggregate.participantContributionAmount || 0,
        adjustmentAmount: budgetAggregate.adjustmentAmount || 0,
        serviceCount: budgetAggregate.serviceCount || 0,
        quarterStartMonth: quarterLabels.quarterStartMonth,
        quarterEndMonth: quarterLabels.quarterEndMonth,
        availableBalanceRangeLabel: budgetAggregate.availableBalanceRangeLabel || undefined,
        expenditurePeriodLabel: budgetAggregate.expenditurePeriodLabel || undefined,
        availableFundStart:
            monthlyStmtDupAggOrProfile(
                budgetAggregate.availableFundStart,
                profileData.availableFundStart
            ),
        quarterlyAdjustment:
            monthlyStmtDupAggOrProfile(
                budgetAggregate.quarterlyAdjustment,
                profileData.quarterlyAdjustment
            ),
        primarySupplementAmount:
            monthlyStmtDupAggOrProfile(
                budgetAggregate.primarySupplementAmount,
                profileData.primarySupplementAmount
            ),
        carryoverFunding:
            monthlyStmtDupAggOrProfile(
                budgetAggregate.carryoverFunding,
                profileData.carryoverFunding
            ),
        unspentReturned:
            monthlyStmtDupAggOrProfile(budgetAggregate.unspentReturned, profileData.unspentReturned),
        commonwealthUnspent:
            monthlyStmtDupAggOrProfile(
                budgetAggregate.commonwealthUnspent,
                profileData.commonwealthUnspent
            ),
        providerUnspent:
            monthlyStmtDupAggOrProfile(budgetAggregate.providerUnspent, profileData.providerUnspent),
        participantUnspent:
            monthlyStmtDupAggOrProfile(
                budgetAggregate.participantUnspent,
                profileData.participantUnspent
            ),
        previousMonthSpending:
            monthlyStmtDupAggOrProfile(
                budgetAggregate.previousMonthSpending,
                profileData.previousMonthSpending
            ),
        fundAmount:
            monthlyStmtDupAggOrProfile(budgetAggregate.fundAmount, profileData.fundAmount),
        additionalAmountApproved: monthlyStmtMergedAdditionalApproved(budgetAggregate, profileData),
        shouldDisplay: Boolean(budgetAggregate.shouldDisplay),
        ...monthlyStmtHscmRowSlice(config.code, budgetAggregate),
        deliveredAmount: budgetAggregate.serviceDeliveredAmount || 0,
        totalAvailableBudget:
            monthlyStmtDupAggOrProfile(budgetAggregate.availableFunds, profileData.totalAvailableBudget)
    };

    return row;
}

export function monthlyStmtBuildBudgetCategoryResponseRows(params) {
    const {
        BUDGET_CATEGORY_CONFIG,
        budgetDataFromProfile,
        budgetCategoryAggregates,
        createBudgetAggregate,
        quarterMonths,
        yearStr,
        defaultFundingEndDate
    } = params;

    const rows = [];
    for (let i = 0; i < BUDGET_CATEGORY_CONFIG.length; i++) {
        const config = BUDGET_CATEGORY_CONFIG[i];
        const profileData = budgetDataFromProfile?.[config.profileKey] || {};
        const budgetAggregate = budgetCategoryAggregates[config.code] || createBudgetAggregate();

        rows.push(
            monthlyStmtComposeBudgetCategoryRow({
                config,
                profileData,
                budgetAggregate,
                quarterMonths,
                yearStr,
                defaultFundingEndDate
            })
        );
    }

    return rows;
}
