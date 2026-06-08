export function monthlyStmtGetAttributeFromItem(item, attributeName) {
    if (!item.data) return null;
    return item.data[attributeName] ?? null;
}

/** Parse query/body date strings; rejects invalid dates. */
export function monthlyStmtParseDateParam(value) {
    if (value === null || value === undefined || value === '') return null;
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
    if (typeof value === 'string' || typeof value === 'number') {
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? null : date;
    }
    return null;
}

/** Loose numeric parse for spreadsheet-style cell strings. */
export function monthlyStmtParseNumberLoose(value) {
    if (value === null || value === undefined) return 0;
    if (typeof value === 'number') return value;
    if (typeof value === 'string') {
        const match = value.match(/-?\d+(?:\.\d+)?/);
        return match ? parseFloat(match[0]) : 0;
    }
    return 0;
}

export function monthlyStmtExtractProfileDisplayString(value) {
    if (value === null || value === undefined) {
        return '';
    }
    if (typeof value === 'object' && value.name) {
        return value.name;
    }
    return value.toString ? value.toString() : '';
}

/**
 * Cursor / dashboard style: optional numeric limit + page only when limit is sent.
 *
 * @param {unknown} limitParam - raw query param
 * @param {unknown} pageParam - raw query param
 * @param {number} defaultWhenInvalid - used when limit is present but unparsable or non-positive
 * @returns {{ hasLimit: boolean, limitNumber: number|null, pageNumber: number }}
 */
export function monthlyStmtResolvePaginationParams(limitParam, pageParam, defaultWhenInvalid) {
    const hasLimit = limitParam !== undefined && limitParam !== null && limitParam !== '';
    let limitNumber = hasLimit ? parseInt(limitParam, 10) : null;
    if (hasLimit && (Number.isNaN(limitNumber) || limitNumber <= 0)) {
        limitNumber = defaultWhenInvalid;
    }
    let pageNumber = 1;
    if (hasLimit) {
        const p = parseInt(pageParam, 10);
        pageNumber = Number.isFinite(p) && p > 0 ? p : 1;
    }
    return { hasLimit, limitNumber, pageNumber };
}

export function monthlyStmtParticipantProfileValuesFromMaps(
    participantProfileId,
    msRefItemsMap,
    budgetProfilesMap
) {
    if (!participantProfileId) return null;
    let participantProfileValues = msRefItemsMap.get(participantProfileId);
    if (!participantProfileValues) {
        participantProfileValues = budgetProfilesMap.get(participantProfileId);
    }
    return participantProfileValues ?? null;
}

export function monthlyStmtParseMonthNumAndYearStr(month, year) {
    let monthNum = parseInt(month, 10);
    if (!Number.isFinite(monthNum)) monthNum = 1;
    let yearStr = year;
    if (yearStr == null || yearStr === '') {
        yearStr = new Date().getFullYear().toString();
    } else {
        yearStr = yearStr.toString();
    }
    return { monthNum, yearStr };
}

export function monthlyStmtPickProviderIdForMsResponse(businessProfile, providerIdFromProfile) {
    const companyReg =
        businessProfile && businessProfile.companyRegistrationId
            ? businessProfile.companyRegistrationId
            : null;
    if (companyReg != null && companyReg !== '') return companyReg;
    return providerIdFromProfile;
}

export function monthlyStmtMonthLabelForResponse(targetMonthLabel, monthLabelLookup, normalizedMonth) {
    let monthLabelForResponse = targetMonthLabel;
    if (!monthLabelForResponse && normalizedMonth) {
        monthLabelForResponse = monthLabelLookup[normalizedMonth];
    }
    if (!monthLabelForResponse) monthLabelForResponse = normalizedMonth;
    if (!monthLabelForResponse) monthLabelForResponse = '';
    return monthLabelForResponse;
}

export function monthlyStmtMonthNumberForResponse(normalizedMonth, month) {
    let monthNumberForResponse = normalizedMonth;
    if (!monthNumberForResponse && typeof month === 'string') monthNumberForResponse = month;
    return monthNumberForResponse;
}

export function monthlyStmtParticipantNameForResponse(participantFullName, participant) {
    let participantNameForResponse = participantFullName;
    if (!participantNameForResponse && typeof participant === 'string') {
        participantNameForResponse = participant;
    }
    return participantNameForResponse;
}

/** Lowercase trim used for participant / month matching in monthly statement filters. */
export function monthlyStmtNormalizeComparableString(value) {
    let t = (value || '').toString().trim().toLowerCase();
    while (t.endsWith('.')) t = t.slice(0, -1);
    return t;
}

/**
 * Participant + date filters, distinct picklists (pre exact filters), exact funding/status, then sort.
 *
 * @param {Array} processedServiceItems - output of mapAllMonthlyStatementProcessedServiceRows
 * @param {object} opts
 */
export function monthlyStmtRunnerPipelineProcessedServicesBeforePaging(
    processedServiceItems,
    {
        participant,
        startDate,
        endDate,
        fundingSourceFilter,
        serviceTransactionStatusFilter,
        serviceSortBy,
        serviceSortOrder,
        compareMonthlyStatementProcessedServiceRows
    }
) {
    let filteredServiceItems = processedServiceItems;
    filteredServiceItems = monthlyStmtFilterProcessedParticipantRows(filteredServiceItems, participant);
    filteredServiceItems = monthlyStmtFilterProcessedByMinDate(filteredServiceItems, startDate);
    filteredServiceItems = monthlyStmtFilterProcessedByMaxDate(filteredServiceItems, endDate);

    const distinctTransactionStatuses = monthlyStmtSortedDistinctStringsFromRows(
        filteredServiceItems,
        'transactionStatusFormatted'
    );
    const distinctFundingSources = monthlyStmtSortedDistinctStringsFromRows(
        filteredServiceItems,
        'fundingSourceResolved'
    );

    filteredServiceItems = monthlyStmtFilterProcessedByFundingSourceExact(
        filteredServiceItems,
        fundingSourceFilter
    );

    filteredServiceItems = monthlyStmtFilterProcessedByTransactionStatusExact(
        filteredServiceItems,
        serviceTransactionStatusFilter
    );

    filteredServiceItems.sort((a, b) =>
        compareMonthlyStatementProcessedServiceRows(a, b, serviceSortBy, serviceSortOrder)
    );

    return {
        filteredServiceItems,
        distinctTransactionStatuses,
        distinctFundingSources,
        serviceTotal: filteredServiceItems.length
    };
}

function monthlyStmtPickFirstNonEmptyString(...candidates) {
    for (let i = 0; i < candidates.length; i++) {
        const s = candidates[i];
        if (s != null && s !== '') return s;
    }
    return '';
}

export function monthlyStmtMergeFolderMappings(folders, BUDGET_CATEGORY_CONFIG) {
    const folderIdToName = new Map();
    const folderIdToCode = {};
    const budgetFolderConfig = [...BUDGET_CATEGORY_CONFIG];

    for (let fi = 0; fi < folders.length; fi++) {
        const folderElement = folders[fi];
        if (!folderElement?.id) continue;
        const folderName = folderElement.name || '';
        folderIdToName.set(folderElement.id, folderName);

        const normalized = folderName.toLowerCase();
        for (let ci = 0; ci < budgetFolderConfig.length; ci++) {
            const cfg = budgetFolderConfig[ci];
            if (normalized.includes(cfg.folderName.toLowerCase())) {
                folderIdToCode[folderElement.id] = cfg.code;
                break;
            }
        }
    }

    return { folderIdToName, folderIdToCode, budgetFolderConfig };
}

export function monthlyStmtBuildFolderIdsForQueryFn(folders) {
    return async (folderName) => {
        if (!folders || folders.length === 0) return [];
        const folderNames = folderName.toLowerCase().split(',').map(name => name.trim()).filter(Boolean);
        if (folderNames.length === 0) return [];
        const out = [];
        for (let i = 0; i < folders.length; i++) {
            const folderElement = folders[i];
            const folderNameLower = (folderElement.name || '').toLowerCase();
            let hit = false;
            for (let j = 0; j < folderNames.length; j++) {
                if (folderNameLower.includes(folderNames[j])) {
                    hit = true;
                    break;
                }
            }
            if (hit) out.push(folderElement.id);
        }
        return out;
    };
}

export function monthlyStmtFilterTransformedBudgetItem(item, filt) {
    const {
        normalizedParticipant,
        participant,
        isIdLikeFn,
        normalizeStringFn,
        year,
        targetMonthLabel
    } = filt;

    let matchesParticipant = true;
    if (normalizedParticipant) {
        matchesParticipant =
            isIdLikeFn(participant)
                ? item.participantProfileId === participant
                : normalizeStringFn(item.participantName) === normalizedParticipant;
    }

    let matchesYear = true;
    if (year) {
        matchesYear = normalizeStringFn(item.year) === normalizeStringFn(year);
    }

    let matchesMonth = true;
    if (targetMonthLabel) {
        matchesMonth = normalizeStringFn(item.month) === normalizeStringFn(targetMonthLabel);
    }

    return matchesParticipant && matchesYear && matchesMonth;
}

export function monthlyStmtBudgetCategoryOrderIndex(code, BUDGET_CATEGORY_ORDER) {
    const normalizedCode = (code || 'HSQ').toString();
    const idx = BUDGET_CATEGORY_ORDER.indexOf(normalizedCode);
    return idx === -1 ? BUDGET_CATEGORY_ORDER.length : idx;
}

export function monthlyStmtCompareTransformedBudgetRows(a, b, BUDGET_CATEGORY_ORDER) {
    const ia = monthlyStmtBudgetCategoryOrderIndex(a.categoryCode, BUDGET_CATEGORY_ORDER);
    const ib = monthlyStmtBudgetCategoryOrderIndex(b.categoryCode, BUDGET_CATEGORY_ORDER);
    const orderDiff = ia - ib;
    if (orderDiff !== 0) return orderDiff;
    return (a.folderName || '').localeCompare(b.folderName || '');
}

export function monthlyStmtGroupBudgetItemsByFolderName(filteredBudgetItems) {
    const acc = {};
    for (let i = 0; i < filteredBudgetItems.length; i++) {
        const item = filteredBudgetItems[i];
        const folderName = item.folderName || 'Uncategorized';
        if (!acc[folderName]) acc[folderName] = [];
        acc[folderName].push(item);
    }
    return acc;
}

export function monthlyStmtPaginateGroupedFolderBudgetItems(groupedBudgetItems, options) {
    const { hasBudgetLimit, budgetLimitNumber, budgetPageNumber } = options;
    const paginatedGroupedBudgetItems = {};
    const keys = Object.keys(groupedBudgetItems);
    for (let ki = 0; ki < keys.length; ki++) {
        const folderName = keys[ki];
        const itemsInGroup = groupedBudgetItems[folderName];
        const totalItems = itemsInGroup.length;
        let paginatedItems = itemsInGroup;
        if (hasBudgetLimit && budgetLimitNumber) {
            paginatedItems = itemsInGroup.slice(
                (budgetPageNumber - 1) * budgetLimitNumber,
                budgetPageNumber * budgetLimitNumber
            );
        }
        paginatedGroupedBudgetItems[folderName] = {
            items: paginatedItems,
            total: totalItems,
            page: budgetPageNumber,
            limit: budgetLimitNumber || totalItems
        };
    }
    return paginatedGroupedBudgetItems;
}

function monthlyStmtParticipantProfileHaystackMatches(needleLc, hayIncludes, v) {
    if (!v) return false;
    if (typeof v === 'string') return hayIncludes(v);
    if (Array.isArray(v)) {
        for (let j = 0; j < v.length; j++) {
            if (hayIncludes(v[j])) return true;
        }
        return false;
    }
    if (typeof v === 'object' && v.id) return hayIncludes(v.id);
    return false;
}

export function monthlyStmtFilterProcessedParticipantRows(processedServiceItems, participant) {
    if (!participant || participant === 'all') return processedServiceItems;
    const needle = String(participant).toLowerCase();
    const hayIncludes = (val) => String(val ?? '').toLowerCase().includes(needle);

    const out = [];
    for (let i = 0; i < processedServiceItems.length; i++) {
        const p = processedServiceItems[i];
        if (hayIncludes(p.participantName)) {
            out.push(p);
            continue;
        }
        if (monthlyStmtParticipantProfileHaystackMatches(needle, hayIncludes, p.participantProfileValue)) {
            out.push(p);
        }
    }
    return out;
}

export function monthlyStmtFilterProcessedByMinDate(items, minDateRaw) {
    if (!minDateRaw) return items;
    const startDateObj = new Date(minDateRaw);
    const out = [];
    for (let i = 0; i < items.length; i++) {
        const p = items[i];
        if (p.filterDate && p.filterDate >= startDateObj) out.push(p);
    }
    return out;
}

export function monthlyStmtFilterProcessedByMaxDate(items, maxDateRaw) {
    if (!maxDateRaw) return items;
    const endDateObj = new Date(maxDateRaw);
    const out = [];
    for (let i = 0; i < items.length; i++) {
        const p = items[i];
        if (p.filterDate && p.filterDate <= endDateObj) out.push(p);
    }
    return out;
}

export function monthlyStmtSortedDistinctStringsFromRows(items, field) {
    const set = new Set();
    for (let i = 0; i < items.length; i++) {
        const val = items[i][field];
        if (val) set.add(val);
    }
    return [...set].sort((a, b) => String(a).localeCompare(String(b)));
}

export function monthlyStmtFilterProcessedByFundingSourceExact(items, fundingSourceFilter) {
    if (!fundingSourceFilter || fundingSourceFilter === 'all') return items;
    const fsFilterValue = String(fundingSourceFilter).trim();
    const out = [];
    for (let i = 0; i < items.length; i++) {
        const p = items[i];
        if (p.fundingSourceResolved && p.fundingSourceResolved === fsFilterValue) out.push(p);
    }
    return out;
}

export function monthlyStmtFilterProcessedByTransactionStatusExact(items, serviceTransactionStatusFilter) {
    const raw = serviceTransactionStatusFilter;
    const s = raw == null ? '' : String(raw).trim().toLowerCase();
    if (s === '' || s === 'all') return items;
    const filterValue = String(raw).trim();
    const out = [];
    for (let i = 0; i < items.length; i++) {
        const p = items[i];
        if (p.transactionStatusFormatted && p.transactionStatusFormatted === filterValue) {
            out.push(p);
        }
    }
    return out;
}

export function monthlyStmtCollectPaginatedServiceRefIds(serviceItems, ATTRIBUTE_NAMES, extractRefId, extractAllRefIds) {
    const msServicePlanIds = new Set();
    const msParticipantProfileIds = new Set();
    const msFundingSourceIds = new Set();
    const msAssociatedProviderIds = new Set();

    for (let si = 0; si < serviceItems.length; si++) {
        const item = serviceItems[si];

        const spId = extractRefId(monthlyStmtGetAttributeFromItem(item, ATTRIBUTE_NAMES.SERVICE_PLAN));
        if (spId) msServicePlanIds.add(spId);

        const ppId = extractRefId(monthlyStmtGetAttributeFromItem(item, ATTRIBUTE_NAMES.PARTICIPANT_PROFILE));
        if (ppId) msParticipantProfileIds.add(ppId);

        const fundingSourceValue = monthlyStmtGetAttributeFromItem(item, ATTRIBUTE_NAMES.FUNDING_SOURCE);
        const fsIds = extractAllRefIds(fundingSourceValue);
        for (let fj = 0; fj < fsIds.length; fj++) {
            msFundingSourceIds.add(fsIds[fj]);
        }

        const apId = extractRefId(monthlyStmtGetAttributeFromItem(item, ATTRIBUTE_NAMES.ASSOCIATED_PROVIDER));
        if (apId) msAssociatedProviderIds.add(apId);
    }

    return { msServicePlanIds, msParticipantProfileIds, msFundingSourceIds, msAssociatedProviderIds };
}

export function monthlyStmtCollectServiceAndFundingRefIdsEarly(allServiceItems, getValueFromItem, ATTRIBUTE_NAMES, extractRefId, extractAllRefIds) {
    const serviceParticipantProfileIds = new Set();
    const serviceFundingSourceIds = new Set();

    for (let i = 0; i < allServiceItems.length; i++) {
        const item = allServiceItems[i];

        const participantProfileValue = getValueFromItem(item, ATTRIBUTE_NAMES.PARTICIPANT_PROFILE);
        const ppId = extractRefId(participantProfileValue);
        if (ppId) serviceParticipantProfileIds.add(ppId);

        const fundingSourceValue = getValueFromItem(item, ATTRIBUTE_NAMES.FUNDING_SOURCE);
        const fsIds = extractAllRefIds(fundingSourceValue);
        for (let fj = 0; fj < fsIds.length; fj++) {
            serviceFundingSourceIds.add(fsIds[fj]);
        }
    }

    return { serviceParticipantProfileIds, serviceFundingSourceIds };
}

export function monthlyStmtCollectBudgetParticipantPrefetchIds(allBudgetItems, getFirstReferenceId, extractRefId, ATTRIBUTE_NAMES) {
    const budgetParticipantProfileIds = new Set();
    for (let i = 0; i < allBudgetItems.length; i++) {
        const item = allBudgetItems[i];
        const participantProfileId = getFirstReferenceId(item, ATTRIBUTE_NAMES.PARTICIPANT_PROFILE);
        if (participantProfileId) {
            const id = extractRefId(participantProfileId);
            if (id) budgetParticipantProfileIds.add(id);
        }
        const associatedParticipantId = getFirstReferenceId(item, 'Associated Participant');
        if (associatedParticipantId) {
            const id = extractRefId(associatedParticipantId);
            if (id) budgetParticipantProfileIds.add(id);
        }
    }
    return budgetParticipantProfileIds;
}

export function monthlyStmtCollectPrimarySupplementRefIds(allBudgetItems, getValueFromItemMulti, extractAllRefIds, isUuidLike) {
    const primarySupplementRefIds = new Set();
    for (let i = 0; i < allBudgetItems.length; i++) {
        const item = allBudgetItems[i];
        const primarySupplementValue = getValueFromItemMulti(item, 'Primary Supplement');
        const refIds = extractAllRefIds(primarySupplementValue).filter(isUuidLike);
        for (let r = 0; r < refIds.length; r++) {
            primarySupplementRefIds.add(refIds[r]);
        }
    }
    return primarySupplementRefIds;
}

function monthlyStmtFirstParticipantProfileIdFromRows(rows, getId) {
    for (let i = 0; i < rows.length; i++) {
        const id = getId(rows[i]);
        if (id) return id;
    }
    return null;
}

function monthlyStmtFirstRawServiceItemWithParticipantProfile(allServiceItems, ATTRIBUTE_NAMES) {
    for (let ri = 0; ri < allServiceItems.length; ri++) {
        const rawItem = allServiceItems[ri];
        if (rawItem?.data?.[ATTRIBUTE_NAMES.PARTICIPANT_PROFILE]) return rawItem;
    }
    return null;
}

function monthlyStmtParticipantProfileIdStringFromRawValue(profileValue) {
    if (Array.isArray(profileValue) && profileValue.length > 0) return profileValue[0].toString();
    if (profileValue) return profileValue.toString();
    return null;
}

export function monthlyStmtResolveParticipantProfileIdPreferBudget({
    filteredBudgetItems,
    transformedServiceItems,
    allServiceItems,
    ATTRIBUTE_NAMES
}) {
    let participantProfileId = monthlyStmtFirstParticipantProfileIdFromRows(
        filteredBudgetItems,
        (row) => row.participantProfileId
    );
    if (!participantProfileId && transformedServiceItems) {
        participantProfileId = monthlyStmtFirstParticipantProfileIdFromRows(
            transformedServiceItems,
            (row) => row.participantProfileId
        );
    }
    if (participantProfileId || !allServiceItems) return participantProfileId;

    const rawServiceWithProfile = monthlyStmtFirstRawServiceItemWithParticipantProfile(
        allServiceItems,
        ATTRIBUTE_NAMES
    );
    if (!rawServiceWithProfile) return participantProfileId;

    const fromRaw = monthlyStmtParticipantProfileIdStringFromRawValue(
        rawServiceWithProfile.data[ATTRIBUTE_NAMES.PARTICIPANT_PROFILE]
    );
    return fromRaw !== null ? fromRaw : participantProfileId;
}

export function monthlyStmtPartitionEarlyRefMaps(serviceProfilesAndFsMap, serviceParticipantProfileIds, serviceFundingSourceIds) {
    const serviceProfilesMap = new Map();
    const fundingSourceRefMap = new Map();
    for (const [key, value] of serviceProfilesAndFsMap) {
        if (serviceParticipantProfileIds.has(key)) serviceProfilesMap.set(key, value);
        if (serviceFundingSourceIds.has(key)) fundingSourceRefMap.set(key, value);
    }
    return { serviceProfilesMap, fundingSourceRefMap };
}

export function monthlyStmtFormatStatusLabelForProcessedRow(value) {
    if (!value) return '';
    if (Array.isArray(value) && value.length > 0) {
        return value.map((v) => (typeof v === 'object' && v && v.name ? v.name : String(v))).filter(Boolean).join(', ');
    }
    if (typeof value === 'object' && value !== null && value.name) return value.name;
    return String(value);
}

function monthlyStmtParticipantStateLabelFromFlatValue(stateValue) {
    if (!stateValue) return '';
    if (typeof stateValue === 'object' && stateValue.name) return stateValue.name;
    if (typeof stateValue === 'string') return stateValue;
    if (Array.isArray(stateValue) && stateValue.length > 0) {
        const first = stateValue[0];
        return typeof first === 'object' && first.name ? first.name : String(first);
    }
    return '';
}

export function monthlyStmtResolveParticipantDemographics(
    participantProfileValues,
    ATTRIBUTE_NAMES,
    getValueFromFlatData,
    extractProfileStringFn,
    fallbackParticipantLabel
) {
    let participantFullName = typeof fallbackParticipantLabel === 'string' ? fallbackParticipantLabel : '';
    let participantAddress = '';
    let participantSuburb = '';
    let participantState = '';
    let participantPostcode = '';
    let myAgedCareIdNumber = '';
    let providerIdFromProfile = '';

    if (!participantProfileValues) {
        return {
            participantFullName,
            participantAddress,
            participantSuburb,
            participantState,
            participantPostcode,
            myAgedCareIdNumber,
            providerIdFromProfile
        };
    }

    const getProfileValue = (attributeName) => {
        const value = getValueFromFlatData(participantProfileValues, attributeName);
        if (!value) return '';
        return extractProfileStringFn(value);
    };

    participantFullName = monthlyStmtPickFirstNonEmptyString(
        getProfileValue(ATTRIBUTE_NAMES.FULL_NAME),
        getProfileValue(ATTRIBUTE_NAMES.PARTICIPANT_FULL_NAME),
        participantFullName
    );

    participantAddress = monthlyStmtPickFirstNonEmptyString(
        getProfileValue(ATTRIBUTE_NAMES.ADDRESS),
        participantAddress
    );
    participantSuburb = monthlyStmtPickFirstNonEmptyString(
        getProfileValue(ATTRIBUTE_NAMES.SUBURB),
        participantSuburb
    );

    const stateValue = getValueFromFlatData(participantProfileValues, ATTRIBUTE_NAMES.STATE);
    participantState = monthlyStmtPickFirstNonEmptyString(
        monthlyStmtParticipantStateLabelFromFlatValue(stateValue),
        participantState
    );

    participantPostcode = monthlyStmtPickFirstNonEmptyString(
        getProfileValue(ATTRIBUTE_NAMES.POSTCODE),
        getProfileValue(ATTRIBUTE_NAMES.POST_CODE),
        participantPostcode
    );

    myAgedCareIdNumber = monthlyStmtPickFirstNonEmptyString(
        getProfileValue(ATTRIBUTE_NAMES.MY_AGED_CARE_ID),
        getProfileValue(ATTRIBUTE_NAMES.MY_AGED_CARE_ID_ALT),
        myAgedCareIdNumber
    );

    providerIdFromProfile = monthlyStmtPickFirstNonEmptyString(
        getProfileValue(ATTRIBUTE_NAMES.PROVIDER_ID),
        providerIdFromProfile
    );

    return {
        participantFullName,
        participantAddress,
        participantSuburb,
        participantState,
        participantPostcode,
        myAgedCareIdNumber,
        providerIdFromProfile
    };
}
