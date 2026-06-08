import Item from '../models/Item.js';
import Business from '../models/Business.js';
import { getFolder } from '../services/isoplus.js';
import {
    monthlyStmtCreateBudgetPrefetchFields,
    monthlyStmtCreateBudgetRowTransformer,
    monthlyStmtMapBudgetRows
} from './itemsMonthlyStatementBudgetRow.js';
import {
    monthlyStmtCreateBudgetAggregate,
    monthlyStmtFoldServiceSummaryTotals,
    monthlyStmtAccumulateServiceRollupsIntoBudgetCategories,
    monthlyStmtMergeBudgetRollupsFromFilteredBudgetRows,
    monthlyStmtFinalizeBudgetCategoryAggregates
} from './itemsMonthlyStatementBudgetRollups.js';
import {
    monthlyStmtCreateServiceDisplayRowTransformer,
    monthlyStmtMapPaginatedServiceItems
} from './itemsMonthlyStatementServiceDisplayRow.js';
import {
    monthlyStmtGetQuarterMonthRange,
    monthlyStmtBuildBudgetCategoryResponseRows
} from './itemsMonthlyStatementBudgetCategoriesResponse.js';
import { monthlyStmtLoadParticipantProfileBudgetData } from './itemsMonthlyStatementParticipantProfileBudget.js';
import {
    monthlyStmtMergeFolderMappings,
    monthlyStmtBuildFolderIdsForQueryFn,
    monthlyStmtFilterTransformedBudgetItem,
    monthlyStmtCompareTransformedBudgetRows,
    monthlyStmtCollectPaginatedServiceRefIds,
    monthlyStmtCollectServiceAndFundingRefIdsEarly,
    monthlyStmtCollectBudgetParticipantPrefetchIds,
    monthlyStmtCollectPrimarySupplementRefIds,
    monthlyStmtResolveParticipantProfileIdPreferBudget,
    monthlyStmtPartitionEarlyRefMaps,
    monthlyStmtFormatStatusLabelForProcessedRow,
    monthlyStmtResolveParticipantDemographics,
    monthlyStmtGetAttributeFromItem,
    monthlyStmtParseDateParam,
    monthlyStmtParseNumberLoose,
    monthlyStmtExtractProfileDisplayString,
    monthlyStmtResolvePaginationParams,
    monthlyStmtParticipantProfileValuesFromMaps,
    monthlyStmtParseMonthNumAndYearStr,
    monthlyStmtPickProviderIdForMsResponse,
    monthlyStmtMonthLabelForResponse,
    monthlyStmtMonthNumberForResponse,
    monthlyStmtParticipantNameForResponse,
    monthlyStmtNormalizeComparableString,
    monthlyStmtRunnerPipelineProcessedServicesBeforePaging,
    monthlyStmtGroupBudgetItemsByFolderName,
    monthlyStmtPaginateGroupedFolderBudgetItems
} from './itemsMonthlyStatementRunnerHelpers.js';

async function monthlyStmtRunnerBudgetItemsLeanOrNull(Item, budgetBaseQuery, req, res, error, workspaceId, boardId) {
    try {
        return await Item.find(budgetBaseQuery).lean();
    } catch (dbErr) {
        error('Items-Service', 'Database query error for budget items', {
            message: dbErr.message,
            stack: dbErr.stack,
            workspaceId,
            boardId
        }, req ?? null);
        res.status(500).json({
            message: 'Error fetching budget items for monthly statement',
            error: dbErr.message
        });
        return null;
    }
}

async function monthlyStmtRunnerServiceItemsLeanOrNull(Item, serviceBaseQuery, req, res, error, workspaceId, boardId) {
    try {
        return await Item.find(serviceBaseQuery).lean();
    } catch (dbErr) {
        error('Items-Service', 'Database query error for service items', {
            message: dbErr.message,
            stack: dbErr.stack,
            workspaceId,
            boardId
        }, req ?? null);
        res.status(500).json({
            message: 'Error fetching service items for monthly statement',
            error: dbErr.message
        });
        return null;
    }
}

/**
 * Loads budget-folder items, prefetch maps, transforms, filters by participant/month/year,
 * sorts, paginates by folder groups.
 *
 * On DB failure, sends HTTP 500 and returns null.
 *
 * @returns {Promise<object|null>}
 */
async function monthlyStmtRunnerLoadBudgetSection({
    Item,
    req,
    res,
    workspaceId,
    boardId,
    ATTRIBUTE_NAMES,
    REF_ATTRIBUTE_NAMES,
    BUDGET_CATEGORY_CONFIG,
    BUDGET_CATEGORY_ORDER,
    error,
    info,
    bulkFetchReferenceItemsFromDB,
    extractRefId,
    extractAllRefIds,
    getValueFromFlatData,
    getParticipantNameFromProfile,
    getCachedMSBudget,
    setCachedMSBudget,
    isUuidLike,
    getReferenceDisplayName,
    getFolderIdsForQuery,
    folderIdToName,
    folderIdToCode,
    participant,
    year,
    budgetPage,
    budgetLimitParam,
    normalizeString,
    isIdLike,
    normalizedParticipant,
    targetMonthLabel
}) {
    const budgetFolderNames = [
        'Home Support Quarterly Budget',
        'Restorative Care Pathway Budget',
        'End-of-Life Pathway Budget',
        'Assistive Technology - Short-term Budget',
        'Assistive Technology - Ongoing Budget',
        'Home Modification Budget',
        'Home Support Care Management Budget'
    ].join(',');

    const budgetFolderIds = await getFolderIdsForQuery(budgetFolderNames);
    const budgetBaseQuery = { workspaceId, boardId };
    if (budgetFolderIds && budgetFolderIds.length > 0) {
        budgetBaseQuery.folderId = { $in: budgetFolderIds };
    }

    const allBudgetItems = await monthlyStmtRunnerBudgetItemsLeanOrNull(
        Item,
        budgetBaseQuery,
        req,
        res,
        error,
        workspaceId,
        boardId
    );
    if (!allBudgetItems) return null;

    const budgetPrefetchFields = monthlyStmtCreateBudgetPrefetchFields(
        ATTRIBUTE_NAMES,
        isUuidLike,
        getReferenceDisplayName
    );
    const { getFirstReferenceId, getValueFromItemMulti } = budgetPrefetchFields;

    const budgetParticipantProfileIds = monthlyStmtCollectBudgetParticipantPrefetchIds(
        allBudgetItems,
        getFirstReferenceId,
        extractRefId,
        ATTRIBUTE_NAMES
    );

    const budgetProfilesMap = await bulkFetchReferenceItemsFromDB(
        workspaceId,
        boardId,
        [...budgetParticipantProfileIds]
    );

    const primarySupplementRefIds = monthlyStmtCollectPrimarySupplementRefIds(
        allBudgetItems,
        getValueFromItemMulti,
        extractAllRefIds,
        isUuidLike
    );

    const primarySupplementMap =
        primarySupplementRefIds.size > 0
            ? await bulkFetchReferenceItemsFromDB(workspaceId, boardId, [...primarySupplementRefIds])
            : new Map();

    info('Items-Service', 'Bulk fetched participant profiles from DB (monthly-statement budget)', {
        profileIds: budgetParticipantProfileIds.size,
        foundProfiles: budgetProfilesMap.size
    }, req ?? null);

    const transformBudgetItem = monthlyStmtCreateBudgetRowTransformer({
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
    });

    const transformedAllBudgetItems = monthlyStmtMapBudgetRows(allBudgetItems, transformBudgetItem);

    const filteredBudgetItems = [];
    const budgetFiltPayload = {
        normalizedParticipant,
        participant,
        isIdLikeFn: isIdLike,
        normalizeStringFn: normalizeString,
        year,
        targetMonthLabel
    };
    for (let bi = 0; bi < transformedAllBudgetItems.length; bi++) {
        const item = transformedAllBudgetItems[bi];
        if (monthlyStmtFilterTransformedBudgetItem(item, budgetFiltPayload)) {
            filteredBudgetItems.push(item);
        }
    }

    filteredBudgetItems.sort((a, b) =>
        monthlyStmtCompareTransformedBudgetRows(a, b, BUDGET_CATEGORY_ORDER)
    );

    const budgetPag = monthlyStmtResolvePaginationParams(budgetLimitParam, budgetPage, 10);
    const groupedBudgetItems = monthlyStmtGroupBudgetItemsByFolderName(filteredBudgetItems);

    const paginatedGroupedBudgetItems = monthlyStmtPaginateGroupedFolderBudgetItems(
        groupedBudgetItems,
        {
            hasBudgetLimit: budgetPag.hasLimit,
            budgetLimitNumber: budgetPag.limitNumber,
            budgetPageNumber: budgetPag.pageNumber
        }
    );

    const budgetTotal = filteredBudgetItems.length;

    return {
        allBudgetItems,
        filteredBudgetItems,
        paginatedGroupedBudgetItems,
        budgetProfilesMap,
        budgetTotal,
        budgetPageNumber: budgetPag.pageNumber,
        budgetLimitNumber: budgetPag.limitNumber
    };
}

/**
 * Loads service-folder items, resolution maps, processed rows, filters, sort, pagination, display transforms.
 *
 * On DB failure, sends HTTP 500 and returns null.
 *
 * @returns {Promise<object|null>}
 */
async function monthlyStmtRunnerLoadServiceSection({
    Item,
    req,
    res,
    workspaceId,
    boardId,
    ATTRIBUTE_NAMES,
    TRANSACTION_STATUS_USE_ACTUAL_END,
    error,
    info,
    bulkFetchReferenceItemsFromDB,
    extractRefId,
    extractAllRefIds,
    getParticipantNameFromProfile,
    getFundingSourceNameFromItem,
    stripEmojiFromFundingSource,
    getValueFromFlatData,
    getCachedMSService,
    setCachedMSService,
    getServiceFromServicePlan,
    getFolderIdsForQuery,
    mapAllMonthlyStatementProcessedServiceRows,
    compareMonthlyStatementProcessedServiceRows,
    businessProfile,
    participant,
    startDate,
    endDate,
    fundingSourceFilter,
    serviceTransactionStatusFilter,
    serviceSortBy,
    serviceSortOrder,
    servicePage,
    serviceLimitParam
}) {
    const serviceFolderIds = await getFolderIdsForQuery('Master Plan,Shift Planning and Reporting');
    const serviceBaseQuery = { workspaceId, boardId };
    if (serviceFolderIds && serviceFolderIds.length > 0) {
        serviceBaseQuery.folderId = { $in: serviceFolderIds };
    }

    const allServiceItems = await monthlyStmtRunnerServiceItemsLeanOrNull(
        Item,
        serviceBaseQuery,
        req,
        res,
        error,
        workspaceId,
        boardId
    );
    if (!allServiceItems) return null;

    const getValueFromItem = monthlyStmtGetAttributeFromItem;

    const earlyIds = monthlyStmtCollectServiceAndFundingRefIdsEarly(
        allServiceItems,
        getValueFromItem,
        ATTRIBUTE_NAMES,
        extractRefId,
        extractAllRefIds
    );

    const earlyRefIds = [...earlyIds.serviceParticipantProfileIds, ...earlyIds.serviceFundingSourceIds];
    const serviceProfilesAndFsMap = await bulkFetchReferenceItemsFromDB(workspaceId, boardId, earlyRefIds);

    const parted = monthlyStmtPartitionEarlyRefMaps(
        serviceProfilesAndFsMap,
        earlyIds.serviceParticipantProfileIds,
        earlyIds.serviceFundingSourceIds
    );
    const serviceProfilesMap = parted.serviceProfilesMap;
    const fundingSourceRefMap = parted.fundingSourceRefMap;

    info('Items-Service', 'Bulk fetched participant profiles and funding sources from DB (monthly-statement service processing)', {
        profileIds: earlyIds.serviceParticipantProfileIds.size,
        foundProfiles: serviceProfilesMap.size,
        fundingSourceIds: earlyIds.serviceFundingSourceIds.size,
        foundFundingSources: fundingSourceRefMap.size
    }, req ?? null);

    const processedServiceItems = mapAllMonthlyStatementProcessedServiceRows(allServiceItems, {
        getValueFromItem,
        ATTRIBUTE_NAMES,
        TRANSACTION_STATUS_USE_ACTUAL_END,
        formatStatusLabel: monthlyStmtFormatStatusLabelForProcessedRow,
        parseDate: monthlyStmtParseDateParam,
        normalizeString: monthlyStmtNormalizeComparableString,
        extractRefId,
        extractAllRefIds,
        serviceProfilesMap,
        fundingSourceRefMap,
        getParticipantNameFromProfile,
        getFundingSourceNameFromItem,
        parseNumber: monthlyStmtParseNumberLoose
    });

    const piped = monthlyStmtRunnerPipelineProcessedServicesBeforePaging(processedServiceItems, {
        participant,
        startDate,
        endDate,
        fundingSourceFilter,
        serviceTransactionStatusFilter,
        serviceSortBy,
        serviceSortOrder,
        compareMonthlyStatementProcessedServiceRows
    });
    const { filteredServiceItems, distinctTransactionStatuses, distinctFundingSources, serviceTotal } = piped;

    const servicePag = monthlyStmtResolvePaginationParams(serviceLimitParam, servicePage, 10);
    const serviceSkip =
        servicePag.hasLimit && servicePag.limitNumber
            ? (servicePag.pageNumber - 1) * servicePag.limitNumber
            : 0;
    const paginatedServiceItems =
        servicePag.hasLimit && servicePag.limitNumber
            ? filteredServiceItems.slice(serviceSkip, serviceSkip + servicePag.limitNumber)
            : filteredServiceItems;

    const serviceItems = paginatedServiceItems.map((p) => p.item);

    const refSets = monthlyStmtCollectPaginatedServiceRefIds(
        serviceItems,
        ATTRIBUTE_NAMES,
        extractRefId,
        extractAllRefIds
    );
    const { msServicePlanIds, msParticipantProfileIds, msFundingSourceIds, msAssociatedProviderIds } =
        refSets;

    const msParticipantProfileIdsToFetch = [...msParticipantProfileIds].filter((id) => !serviceProfilesMap.has(id));
    const msAllRefIds = [...msServicePlanIds, ...msParticipantProfileIdsToFetch, ...msFundingSourceIds, ...msAssociatedProviderIds];
    const msRefItemsMap = await bulkFetchReferenceItemsFromDB(workspaceId, boardId, msAllRefIds);

    for (const [key, value] of serviceProfilesMap) {
        msRefItemsMap.set(key, value);
    }

    info('Items-Service', 'Bulk fetched reference items from DB (monthly-statement service)', {
        servicePlans: msServicePlanIds.size,
        participantProfiles: msParticipantProfileIds.size,
        participantProfilesAlreadyFetched: serviceProfilesMap.size,
        participantProfilesNewlyFetched: msParticipantProfileIdsToFetch.length,
        fundingSources: msFundingSourceIds.size,
        totalFound: msRefItemsMap.size
    }, req ?? null);

    const serviceDisplayRow = monthlyStmtCreateServiceDisplayRowTransformer({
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
    });

    const transformedServiceItems = monthlyStmtMapPaginatedServiceItems(serviceItems, serviceDisplayRow);

    return {
        allServiceItems,
        filteredServiceItems,
        transformedServiceItems,
        serviceProfilesMap,
        msRefItemsMap,
        serviceTotal,
        servicePageNumber: servicePag.pageNumber,
        serviceLimitNumber: servicePag.limitNumber,
        distinctTransactionStatuses,
        distinctFundingSources
    };
}

export async function runMonthlyStatementGet(req, res, ctx) {
    const {
            ATTRIBUTE_NAMES,
            REF_ATTRIBUTE_NAMES,
            BUDGET_CATEGORY_CONFIG,
            BUDGET_CATEGORY_ORDER,
            TRANSACTION_STATUS_USE_ACTUAL_END,
            warn,
            error,
            info,
            bulkFetchReferenceItemsFromDB,
            extractRefId,
            extractAllRefIds,
            getValueFromFlatData,
            getParticipantNameFromProfile,
            getServiceFromServicePlan,
            getFundingSourceNameFromItem,
            stripEmojiFromFundingSource,
            isUuidLike,
            getReferenceDisplayName,
            getCachedMSBudget,
            setCachedMSBudget,
            getCachedMSService,
            setCachedMSService,
            compareMonthlyStatementProcessedServiceRows,
            mapAllMonthlyStatementProcessedServiceRows,
        } = ctx;

    const { workspaceId, boardId } = req.params;
    const {
        participant = '',
        startDate,
        endDate,
        month,
        year,
        budgetPage = 1,
        budgetLimit: budgetLimitParam,
        servicePage = 1,
        serviceLimit: serviceLimitParam,
        serviceSortBy,
        serviceSortOrder = 'asc',
        serviceTransactionStatus: serviceTransactionStatusFilter = '',
        serviceFundingSource: fundingSourceFilter = ''
    } = req.query;

    if (!workspaceId || !boardId) {
        return res.status(400).json({
            message: 'WorkspaceId and boardId are required'
        });
    }

    let businessProfile = null;
    try {
        businessProfile = await Business.findOne({ workspaceId: workspaceId.toString() })
            .select('name phone email companyRegistrationId address')
            .lean();
    } catch (err) {
        warn('Items-Service', 'Failed to fetch business name', {
            message: err.message,
            workspaceId
        }, req ?? null);
    }

    let folders = [];
    try {
        const { folder } = await getFolder(workspaceId, boardId);
        folders = Array.isArray(folder) ? folder : [];
    } catch (folderErr) {
        warn('Items-Service', 'Failed to fetch folders', {
            message: folderErr.message,
            workspaceId,
            boardId
        }, req ?? null);
    }

    const { folderIdToName, folderIdToCode } = monthlyStmtMergeFolderMappings(folders, BUDGET_CATEGORY_CONFIG);

    const getFolderIdsForQuery = monthlyStmtBuildFolderIdsForQueryFn(folders);

    const normalizeString = monthlyStmtNormalizeComparableString;
    const isIdLike = (value) => typeof value === 'string' && value.includes('-');
    const normalizedParticipant = normalizeString(participant);

    const monthLabelLookup = {
        '01': 'January',
        '02': 'February',
        '03': 'March',
        '04': 'April',
        '05': 'May',
        '06': 'June',
        '07': 'July',
        '08': 'August',
        '09': 'September',
        '10': 'October',
        '11': 'November',
        '12': 'December'
    };

    const normalizedMonth = typeof month === 'string' ? month.padStart(2, '0') : null;
    const targetMonthLabel =
        normalizedMonth && monthLabelLookup[normalizedMonth] ? monthLabelLookup[normalizedMonth] : null;

    const budgetOut = await monthlyStmtRunnerLoadBudgetSection({
        Item,
        req,
        res,
        workspaceId,
        boardId,
        ATTRIBUTE_NAMES,
        REF_ATTRIBUTE_NAMES,
        BUDGET_CATEGORY_CONFIG,
        BUDGET_CATEGORY_ORDER,
        error,
        info,
        bulkFetchReferenceItemsFromDB,
        extractRefId,
        extractAllRefIds,
        getValueFromFlatData,
        getParticipantNameFromProfile,
        getCachedMSBudget,
        setCachedMSBudget,
        isUuidLike,
        getReferenceDisplayName,
        getFolderIdsForQuery,
        folderIdToName,
        folderIdToCode,
        participant,
        year,
        budgetPage,
        budgetLimitParam,
        normalizeString,
        isIdLike,
        normalizedParticipant,
        targetMonthLabel
    });
    if (!budgetOut) return;

    const serviceOut = await monthlyStmtRunnerLoadServiceSection({
        Item,
        req,
        res,
        workspaceId,
        boardId,
        ATTRIBUTE_NAMES,
        TRANSACTION_STATUS_USE_ACTUAL_END,
        error,
        info,
        bulkFetchReferenceItemsFromDB,
        extractRefId,
        extractAllRefIds,
        getParticipantNameFromProfile,
        getFundingSourceNameFromItem,
        stripEmojiFromFundingSource,
        getValueFromFlatData,
        getCachedMSService,
        setCachedMSService,
        getServiceFromServicePlan,
        getFolderIdsForQuery,
        mapAllMonthlyStatementProcessedServiceRows,
        compareMonthlyStatementProcessedServiceRows,
        businessProfile,
        participant,
        startDate,
        endDate,
        fundingSourceFilter,
        serviceTransactionStatusFilter,
        serviceSortBy,
        serviceSortOrder,
        servicePage,
        serviceLimitParam
    });
    if (!serviceOut) return;

    const {
        filteredBudgetItems,
        paginatedGroupedBudgetItems,
        budgetProfilesMap,
        budgetTotal,
        budgetPageNumber,
        budgetLimitNumber
    } = budgetOut;

    const {
        allServiceItems,
        filteredServiceItems,
        transformedServiceItems,
        msRefItemsMap,
        serviceTotal,
        servicePageNumber,
        serviceLimitNumber,
        distinctTransactionStatuses,
        distinctFundingSources
    } = serviceOut;

    const budgetCategoryAggregates = {};
    const createBudgetAggregate = monthlyStmtCreateBudgetAggregate;

    const summaryTotals = monthlyStmtFoldServiceSummaryTotals(filteredServiceItems);

    monthlyStmtAccumulateServiceRollupsIntoBudgetCategories({
        filteredServiceItems,
        budgetCategoryAggregates,
        createBudgetAggregate,
        ATTRIBUTE_NAMES,
        getValueFromItem: monthlyStmtGetAttributeFromItem
    });

    const summary = {
        ...summaryTotals,
        averageServiceCost: summaryTotals.totalServices > 0
            ? summaryTotals.totalAmount / summaryTotals.totalServices
            : 0
    };

    monthlyStmtMergeBudgetRollupsFromFilteredBudgetRows({
        filteredBudgetItems,
        budgetCategoryAggregates,
        createBudgetAggregate
    });

    monthlyStmtFinalizeBudgetCategoryAggregates(budgetCategoryAggregates);

    const participantProfileId = monthlyStmtResolveParticipantProfileIdPreferBudget({
        filteredBudgetItems,
        transformedServiceItems,
        allServiceItems,
        ATTRIBUTE_NAMES
    });

    const participantProfileValues = monthlyStmtParticipantProfileValuesFromMaps(
        participantProfileId,
        msRefItemsMap,
        budgetProfilesMap
    );

    const participantDemographics = monthlyStmtResolveParticipantDemographics(
        participantProfileValues,
        ATTRIBUTE_NAMES,
        getValueFromFlatData,
        monthlyStmtExtractProfileDisplayString,
        participant
    );

    const {
        participantFullName,
        participantAddress,
        participantSuburb,
        participantState,
        participantPostcode,
        myAgedCareIdNumber,
        providerIdFromProfile
    } = participantDemographics;

    let budgetDataFromProfile = null;
    if (participantProfileId) {
        budgetDataFromProfile = await monthlyStmtLoadParticipantProfileBudgetData({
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
        });
    }

    const { monthNum, yearStr } = monthlyStmtParseMonthNumAndYearStr(month, year);

    const quarterMonths = monthlyStmtGetQuarterMonthRange(monthNum);
    const defaultFundingEndDate = new Date(parseInt(yearStr, 10), 11, 31).toISOString();

    const budgetCategories = monthlyStmtBuildBudgetCategoryResponseRows({
        BUDGET_CATEGORY_CONFIG,
        budgetDataFromProfile,
        budgetCategoryAggregates,
        createBudgetAggregate,
        quarterMonths,
        yearStr,
        defaultFundingEndDate
    });

    const providerIdValue = monthlyStmtPickProviderIdForMsResponse(
        businessProfile,
        providerIdFromProfile
    );

    const monthLabelForResponse = monthlyStmtMonthLabelForResponse(
        targetMonthLabel,
        monthLabelLookup,
        normalizedMonth
    );

    const monthNumberForResponse = monthlyStmtMonthNumberForResponse(normalizedMonth, month);

    const participantNameForResponse = monthlyStmtParticipantNameForResponse(
        participantFullName,
        participant
    );

    res.status(200).json({
        budgetItems: {
            items: paginatedGroupedBudgetItems,
            total: budgetTotal,
            page: budgetPageNumber,
            limit: budgetLimitNumber || budgetTotal
        },
        serviceItems: {
            items: transformedServiceItems,
            total: serviceTotal,
            page: servicePageNumber,
            limit: serviceLimitNumber,
            distinctTransactionStatuses: distinctTransactionStatuses,
            distinctFundingSources: distinctFundingSources
        },
        budgetCategories,
        participant: participantNameForResponse,
        participantProfile: participantNameForResponse,
        participantAddress,
        participantSuburb,
        participantState,
        participantPostcode,
        myAgedCareIdNumber,
        providerId: providerIdValue,
        month: monthLabelForResponse,
        monthNumber: monthNumberForResponse,
        year: yearStr,
        summary,
        fundingSources: distinctFundingSources
    });
}
