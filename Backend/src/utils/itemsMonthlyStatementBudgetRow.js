import {
    monthlyStmtBudgetBuildCareManagementRow,
    monthlyStmtBudgetBuildStandardTransformedBody,
    monthlyStmtBudgetStdCommittedFunds,
    monthlyStmtBudgetStdDeliveredRaw,
    monthlyStmtBudgetStdPreferredPreviousMonthSpending,
    monthlyStmtBudgetStdRemainingShapes,
    monthlyStmtBudgetStdResolveTotalAvailableBudget
} from './itemsMonthlyStatementBudgetStdPieces.js';

export function monthlyStmtCreateBudgetPrefetchFields(ATTRIBUTE_NAMES, isUuidLike, getReferenceDisplayName) {
    const helpers = createMonthlyStmtBudgetHelpers(ATTRIBUTE_NAMES, isUuidLike, getReferenceDisplayName);
    const { getFirstReferenceId, getValueFromItemMulti } = helpers;
    return { getFirstReferenceId, getValueFromItemMulti };
}

function createMonthlyStmtBudgetHelpers(ATTRIBUTE_NAMES, isUuidLike, getReferenceDisplayName) {
    const parseNumberValue = (rawValue) => {
        if (rawValue === null || rawValue === undefined) return 0;
        if (Array.isArray(rawValue) && rawValue.length > 0) return parseNumberValue(rawValue[0]);
        if (typeof rawValue === 'number') return Number.isFinite(rawValue) ? rawValue : 0;
        if (typeof rawValue !== 'string') return 0;

        let s = rawValue.trim();
        if (!s) return 0;

        s = s.replace(/[\u2212\u2012\u2013\u2014]/g, '-');

        let negative = false;
        const openParen = s.indexOf('(');
        if (openParen !== -1 && s.indexOf(')', openParen + 1) !== -1) {
            negative = true;
            s = s.replace(/[()]/g, '');
        }
        if (/-\s*$/.test(s)) {
            negative = true;
            s = s.replace(/-\s*$/, '');
        }

        const cleaned = s.replace(/[^0-9.+-]/g, '');
        const parsed = parseFloat(cleaned);
        if (!Number.isFinite(parsed)) return 0;

        if (negative && parsed > 0) return -Math.abs(parsed);
        return parsed;
    };

    const normalizeAttributeNames = (attributeName) => {
        if (Array.isArray(attributeName)) {
            return attributeName
                .filter((name) => typeof name === 'string' && name.trim() !== '');
        }
        if (typeof attributeName === 'string' && attributeName.trim() !== '') {
            return [attributeName];
        }
        return [];
    };

    const getValueFromItemMulti = (item, attributeNames) => {
        const candidateNames = normalizeAttributeNames(attributeNames);
        if (!item?.data || candidateNames.length === 0) {
            return null;
        }
        for (const name of candidateNames) {
            const value = item.data[name];
            if (value !== undefined && value !== null) {
                return value;
            }
        }
        return null;
    };

    const getNumberFromItem = (item, attributeName) => {
        const value = getValueFromItemMulti(item, attributeName);
        return parseNumberValue(value);
    };

    const getLabelFromItem = (item, attributeName) => {
        const data = getValueFromItemMulti(item, attributeName);
        if (!data) {
            return null;
        }
        if (Array.isArray(data) && data.length > 0) {
            const first = data[0];
            if (typeof first === 'object' && first.name) {
                return first.name;
            }
            return String(first);
        }
        if (typeof data === 'object' && data.name) {
            return data.name;
        }
        if (typeof data === 'string') {
            return data;
        }
        return null;
    };

    const getDateFromItem = (item, attributeName) => {
        const data = getValueFromItemMulti(item, attributeName);
        if (!data) {
            return null;
        }
        if (typeof data === 'string') {
            return data;
        }
        return null;
    };

    const getTextFromItem = (item, attributeName) => {
        const data = getValueFromItemMulti(item, attributeName);
        if (data === null || data === undefined) {
            return '';
        }
        if (typeof data === 'string') {
            return data;
        }
        if (Array.isArray(data) && data.length > 0) {
            return data[0]?.toString() || '';
        }
        return data.toString ? data.toString() : '';
    };

    const getFirstReferenceId = (item, attributeName) => {
        const data = getValueFromItemMulti(item, attributeName);
        if (Array.isArray(data) && data.length > 0) {
            return data[0];
        }
        if (typeof data === 'string') {
            return data;
        }
        return null;
    };

    const resolveReferenceValue = (value, refMap) => {
        if (!value) return '';
        if (Array.isArray(value)) {
            return value.map(v => resolveReferenceValue(v, refMap)).filter(Boolean).join(', ');
        }
        if (typeof value === 'object') {
            if (value.name) return value.name;
            if (value.id) return resolveReferenceValue(value.id, refMap);
            return value.toString ? value.toString() : '';
        }
        const valueStr = String(value);
        if (isUuidLike(valueStr) && refMap?.has(valueStr)) {
            return getReferenceDisplayName(refMap.get(valueStr)) || valueStr;
        }
        return valueStr;
    };

    return {
        parseNumberValue,
        normalizeAttributeNames,
        getValueFromItemMulti,
        getNumberFromItem,
        getLabelFromItem,
        getDateFromItem,
        getTextFromItem,
        getFirstReferenceId,
        resolveReferenceValue
    };
}

export function monthlyStmtCreateBudgetRowTransformer(deps) {
    const {
        workspaceId,
        boardId,
        folderIdToName,
        folderIdToCode,
        budgetProfilesMap,
        primarySupplementMap,
        ATTRIBUTE_NAMES,
        REF_ATTRIBUTE_NAMES,
        BUDGET_CATEGORY_CONFIG,
        extractRefId,
        getValueFromFlatData,
        getParticipantNameFromProfile,
        getCachedMSBudget,
        setCachedMSBudget,
        isUuidLike,
        getReferenceDisplayName
    } = deps;

    const {
        parseNumberValue,
        getValueFromItemMulti,
        getNumberFromItem,
        getLabelFromItem,
        getDateFromItem,
        getTextFromItem,
        getFirstReferenceId,
        resolveReferenceValue
    } = createMonthlyStmtBudgetHelpers(ATTRIBUTE_NAMES, isUuidLike, getReferenceDisplayName);

    const resolveParticipantName = (participantProfileIdValue) => {
        if (!participantProfileIdValue) {
            return '';
        }
        const profileIdStr = extractRefId(participantProfileIdValue);
        if (!profileIdStr) return '';

        const participantProfile = budgetProfilesMap.get(profileIdStr);
        const name = getParticipantNameFromProfile(participantProfile);
        return name || '';
    };

    const determineCategoryCodeForBudget = (item) => {
        if (item?.folderId && folderIdToCode[item.folderId]) {
            return folderIdToCode[item.folderId];
        }

        const fundingStreamValue = getValueFromFlatData(item, ATTRIBUTE_NAMES.FUNDING_STREAM);
        if (fundingStreamValue) {
        }

        return 'HSQ';
    };

    const getMonthLabelFromDate = (dateValue) => {
        if (!dateValue) return '';
        const date = new Date(dateValue);
        if (isNaN(date.getTime())) return '';
        const monthLabelLookupLocal = [
            'January', 'February', 'March', 'April', 'May', 'June',
            'July', 'August', 'September', 'October', 'November', 'December'
        ];
        return monthLabelLookupLocal[date.getMonth()] || '';
    };

    const getYearFromDate = (dateValue) => {
        if (!dateValue) return '';
        const date = new Date(dateValue);
        if (isNaN(date.getTime())) return '';
        return date.getFullYear().toString();
    };

    const transformBudgetItem = (item) => {
        const itemId = item.itemId;
        const itemUpdatedAt = item.updatedAt || item.createdAt;

        const cachedData = getCachedMSBudget(workspaceId, boardId, itemId, itemUpdatedAt);
        if (cachedData) {
            return cachedData;
        }

        const categoryCode = determineCategoryCodeForBudget(item);
        const folderName =
            folderIdToName.get(item.folderId) ||
            BUDGET_CATEGORY_CONFIG.find((cfg) => cfg.code === categoryCode)?.folderName ||
            '';

        const careFolderLower = folderName.toLowerCase();
        if (careFolderLower.includes('home support care management budget')) {
            const transformedCare = monthlyStmtBudgetBuildCareManagementRow({
                item,
                folderName,
                resolveParticipantName,
                getFirstReferenceId,
                getValueFromItemMulti,
                getNumberFromItem,
                getMonthLabelFromDate,
                getYearFromDate,
                ATTRIBUTE_NAMES
            });
            setCachedMSBudget(workspaceId, boardId, itemId, transformedCare);
            return transformedCare;
        }

        const participantProfileIdValue = getFirstReferenceId(item, ATTRIBUTE_NAMES.PARTICIPANT_PROFILE);
        const participantName = resolveParticipantName(participantProfileIdValue);

        const monthLabel = getLabelFromItem(item, ATTRIBUTE_NAMES.MONTH_LABEL);
        const yearLabel = getLabelFromItem(item, ATTRIBUTE_NAMES.YEAR_LABEL);
        const quarterLabel = getLabelFromItem(item, ATTRIBUTE_NAMES.FY_QUARTER);

        const fundingStartDate = getDateFromItem(item, ATTRIBUTE_NAMES.FUNDING_START_DATE);
        const fundingEndDate = getDateFromItem(item, ATTRIBUTE_NAMES.FUNDING_END_DATE);

        const availableFundStart = getNumberFromItem(item, ATTRIBUTE_NAMES.AVAILABLE_FUND_START);
        const quarterlyAdjustment = getNumberFromItem(item, ATTRIBUTE_NAMES.QUARTERLY_ADJUSTMENT);
        const primarySupplementAmount = getNumberFromItem(item, ATTRIBUTE_NAMES.PRIMARY_SUPPLEMENT_AMOUNT);
        const additionalAmountApproved = getNumberFromItem(item, ATTRIBUTE_NAMES.ADDITIONAL_AMOUNT_APPROVED_AT);
        const carryoverFunding = getNumberFromItem(item, ATTRIBUTE_NAMES.CARRYOVER_FUNDING);
        const unspentReturned = getNumberFromItem(item, ATTRIBUTE_NAMES.UNSPENT_BUDGET_RETURNED);
        const commonwealthUnspent = getNumberFromItem(item, ATTRIBUTE_NAMES.COMMONWEALTH_UNSPENT_FUNDS);
        const providerUnspent = getNumberFromItem(item, ATTRIBUTE_NAMES.PROVIDER_UNSPENT_FUNDS);
        const participantUnspent = getNumberFromItem(item, ATTRIBUTE_NAMES.PARTICIPANT_UNSPENT_FUNDS);
        const previousMonthSpendingSameQuarter = getNumberFromItem(item, ATTRIBUTE_NAMES.PREVIOUS_MONTH_SPENDING);
        const previousMonthSpendingAllocatedPeriod = getNumberFromItem(
            item,
            ATTRIBUTE_NAMES.PREVIOUS_MONTH_SPENDING_ALLOCATED_PERIOD
        );
        const previousMonthSpending = monthlyStmtBudgetStdPreferredPreviousMonthSpending(
            categoryCode,
            previousMonthSpendingSameQuarter,
            previousMonthSpendingAllocatedPeriod
        );

        const totalAvailableBudgetHomeSupport =
            getNumberFromItem(item, ATTRIBUTE_NAMES.TOTAL_AVAILABLE_HOME_SUPPORT);
        const totalAvailableBudget = monthlyStmtBudgetStdResolveTotalAvailableBudget({
            item,
            categoryCode,
            getNumberFromItem,
            ATTRIBUTE_NAMES,
            REF_ATTRIBUTE_NAMES,
            totals: {
                totalAvailableBudgetHomeSupport,
                availableFundStart,
                quarterlyAdjustment,
                primarySupplementAmount,
                carryoverFunding,
                commonwealthUnspent,
                providerUnspent,
                participantUnspent,
                previousMonthSpending,
                unspentReturned,
                additionalAmountApproved
            }
        });

        const deliveredAmountRaw = monthlyStmtBudgetStdDeliveredRaw({
            item,
            categoryCode,
            getNumberFromItem,
            ATTRIBUTE_NAMES
        });

        const adjustmentAmount = getNumberFromItem(item, ATTRIBUTE_NAMES.HOME_SUPPORT_ADJUSTMENTS);
        const primarySupplementValue = getValueFromItemMulti(item, 'Primary Supplement');
        const primarySupplementLabel = resolveReferenceValue(primarySupplementValue, primarySupplementMap);
        const fundClassification = getLabelFromItem(item, ATTRIBUTE_NAMES.FUND_CLASSIFICATION);
        const fundAmount = getNumberFromItem(item, ATTRIBUTE_NAMES.FUND_AMOUNT);
        const fund = getTextFromItem(item, ATTRIBUTE_NAMES.FUND_TEXT);

        const committedFunds = monthlyStmtBudgetStdCommittedFunds({
            categoryCode,
            getNumberFromItem,
            item,
            ATTRIBUTE_NAMES
        });

        const remainingBalances = monthlyStmtBudgetStdRemainingShapes({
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
        });

        const totalsBlock = {
            availableFundStart,
            quarterlyAdjustment,
            primarySupplementAmount,
            carryoverFunding,
            unspentReturned,
            commonwealthUnspent,
            providerUnspent,
            participantUnspent,
            previousMonthSpending
        };

        const transformedData = monthlyStmtBudgetBuildStandardTransformedBody({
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
        });

        setCachedMSBudget(workspaceId, boardId, itemId, transformedData);

        return transformedData;
    };

    return transformBudgetItem;
}

export function monthlyStmtMapBudgetRows(allBudgetItems, transformBudgetItem) {
    const out = [];
    for (let i = 0; i < allBudgetItems.length; i++) {
        out.push(transformBudgetItem(allBudgetItems[i]));
    }
    return out;
}
