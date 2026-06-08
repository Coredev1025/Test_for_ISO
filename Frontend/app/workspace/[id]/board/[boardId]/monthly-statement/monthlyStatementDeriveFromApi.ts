import { MONTH_VALUE_LABELS } from "./monthlyStatementConstants";
import { categorizeMonthlyStatementServices } from "./monthlyStatementCategorizeServices";
import type { BudgetRecord, MonthlyStatementData, ServiceRecord } from "./monthlyStatementPageTypes";

type BudgetPagination = { page: number; limit: number; total: number };

function groupBudgetItemsFromResponse(
  data: Record<string, { items?: unknown }> | undefined,
): { grouped: Record<string, BudgetRecord[]>; flat: BudgetRecord[] } {
  const groupedItems = Object.entries(data || {}).reduce(
    (acc, [folderName, group]) => {
      const groupItems = Array.isArray((group as { items?: unknown })?.items)
        ? ((group as { items: unknown }).items as BudgetRecord[])
        : [];
      if (groupItems.length > 0) {
        acc[folderName] = groupItems;
      }
      return acc;
    },
    {} as Record<string, BudgetRecord[]>,
  );
  const flat = Object.values(groupedItems).flat();
  return { grouped: groupedItems, flat };
}

function readBudgetPagination(api: { page?: number; limit?: number; total?: number } | undefined, fallback: BudgetPagination): BudgetPagination {
  return {
    page: api?.page ?? fallback.page,
    limit: api?.limit ?? fallback.limit,
    total: api?.total ?? 0,
  };
}

function readServicePagination(api: { page?: number; limit?: number; total?: number } | undefined, fallback: BudgetPagination): BudgetPagination {
  return readBudgetPagination(api, fallback);
}

function buildFallbackSummary(services: ServiceRecord[]) {
  return {
    totalServices: services.length,
    totalHours: services.reduce((sum, s) => sum + (s.unit === "Hour" ? s.quantity : 0), 0),
    totalAmount: services.reduce((sum, s) => sum + (s.totalAmount || 0), 0),
    govSubsidy: services.reduce((sum, s) => sum + (s.govSubsidy || 0), 0),
    participantContribution: services.reduce((sum, s) => sum + (s.participantContribution || 0), 0),
  };
}

/** Maps GET /monthly-statement payload into state used by Monthly Statement UI. */
export function deriveMonthlyStatementStateFromApi(
  data: Record<string, unknown> | undefined,
  input: {
    selectedParticipant: string;
    selectedMonth: string;
    selectedYear: string;
    providerIdFallback: string;
    budgetPagination: BudgetPagination;
    servicePagination: BudgetPagination;
  },
): {
  groupedBudgetItems: Record<string, BudgetRecord[]>;
  flatBudgetItems: BudgetRecord[];
  budgetPagination?: BudgetPagination;
  serviceItems: ServiceRecord[];
  servicePagination: BudgetPagination;
  distinctTransactionStatuses: string[];
  distinctFundingSources: string[];
  monthlyStatementPayload: MonthlyStatementData;
} {
  const services: ServiceRecord[] = (data?.serviceItems as { items?: ServiceRecord[] } | undefined)?.items || [];

  let groupedBudgetItems: Record<string, BudgetRecord[]> = {};
  let flatBudgetItems: BudgetRecord[] = [];

  const budgetEnvelope = data?.budgetItems as
    | { items?: Record<string, { items?: unknown }>; page?: number; limit?: number; total?: number }
    | undefined;

  if (budgetEnvelope?.items) {
    const parsed = groupBudgetItemsFromResponse(budgetEnvelope.items);
    groupedBudgetItems = parsed.grouped;
    flatBudgetItems = parsed.flat;
  }

  const nextBudgetPagination = budgetEnvelope?.items
    ? readBudgetPagination(budgetEnvelope, input.budgetPagination)
    : undefined;

  let nextServicePagination = input.servicePagination;
  let distinctTransactionStatuses: string[] = [];
  let distinctFundingSources: string[] = [];

  if (data?.serviceItems) {
    const serviceEnvelope = data.serviceItems as {
      items?: ServiceRecord[];
      page?: number;
      limit?: number;
      total?: number;
      distinctTransactionStatuses?: string[];
      distinctFundingSources?: string[];
    };
    nextServicePagination = readServicePagination(serviceEnvelope, input.servicePagination);
    distinctTransactionStatuses = Array.isArray(serviceEnvelope.distinctTransactionStatuses)
      ? serviceEnvelope.distinctTransactionStatuses
      : [];
    distinctFundingSources = Array.isArray(serviceEnvelope.distinctFundingSources)
      ? serviceEnvelope.distinctFundingSources
      : [];
  } else {
    nextServicePagination = { page: 1, limit: input.servicePagination.limit, total: 0 };
    distinctTransactionStatuses = [];
    distinctFundingSources = [];
  }

  const fallbackSummary = buildFallbackSummary(services);
  const backendSummary = data?.summary as
    | {
        totalServices?: number;
        totalHours?: number;
        totalAmount?: number;
        govSubsidy?: number;
        participantContribution?: number;
      }
    | undefined;

  const totalServices = backendSummary?.totalServices ?? fallbackSummary.totalServices;
  const totalAmount = backendSummary?.totalAmount ?? fallbackSummary.totalAmount;

  const summary = {
    totalServices,
    totalHours: backendSummary?.totalHours ?? fallbackSummary.totalHours,
    totalAmount,
    govSubsidy: backendSummary?.govSubsidy ?? fallbackSummary.govSubsidy,
    participantContribution: backendSummary?.participantContribution ?? fallbackSummary.participantContribution,
  };

  const effectiveMonthNumber = ((data?.monthNumber ?? input.selectedMonth ?? "01") as string).toString().padStart(2, "0");
  const effectiveYear = ((data?.year ?? input.selectedYear) as string).toString();

  const monthLabel =
    (data?.month as string | undefined) ??
    MONTH_VALUE_LABELS.find((m) => m.value === effectiveMonthNumber)?.label ??
    effectiveMonthNumber;

  const participantName = (data?.participant as string | undefined) ?? input.selectedParticipant;
  const participantProfile = (data?.participantProfile as string | undefined) ?? participantName;

  const providerIdValue =
    (data?.providerId as string | undefined) || input.providerIdFallback || "";

  const budgetCategoriesEnvelope = data?.budgetCategories as MonthlyStatementData["budgetCategories"];

  const budgetCategories = categorizeMonthlyStatementServices(
    services,
    budgetCategoriesEnvelope,
    effectiveMonthNumber,
    effectiveYear,
  );

  const fundingSourcesRaw = data?.fundingSources;

  const monthlyStatementPayload = {
    participant: participantName,
    participantProfile,
    month: monthLabel,
    year: effectiveYear,
    monthNumber: effectiveMonthNumber,
    services,
    budgetCategories,
    budgetItems: flatBudgetItems,
    serviceItems: services,
    summary,
    participantAddress: (data?.participantAddress as string | undefined) ?? "",
    participantSuburb: (data?.participantSuburb as string | undefined) ?? "",
    participantState: (data?.participantState as string | undefined) ?? "",
    participantPostcode: (data?.participantPostcode as string | undefined) ?? "",
    myAgedCareIdNumber: (data?.myAgedCareIdNumber as string | undefined) ?? "",
    providerId: providerIdValue,
    fundingSources: Array.isArray(fundingSourcesRaw) ? (fundingSourcesRaw as string[]) : [],
  };

  return {
    groupedBudgetItems,
    flatBudgetItems,
    budgetPagination: nextBudgetPagination,
    serviceItems: services,
    servicePagination: data?.serviceItems
      ? nextServicePagination
      : { page: 1, limit: input.servicePagination.limit, total: 0 },
    distinctTransactionStatuses,
    distinctFundingSources,
    monthlyStatementPayload,
  };
}

/** @returns User-facing error message, or `null` when selection is valid */
export function validateMonthlyStatementSelectionInputs(
  selectedParticipant: string,
  selectedMonth: string,
  selectedYear: string,
  currentYear: number,
): string | null {
  if (!selectedParticipant || !selectedMonth || !selectedYear) {
    return "Please select participant, month, and year";
  }

  const monthNum = parseInt(selectedMonth, 10);
  const yearNum = parseInt(selectedYear, 10);

  if (monthNum < 1 || monthNum > 12) {
    return "Please select a valid month (01-12)";
  }

  if (yearNum > currentYear + 1) {
    return "Cannot generate statements for future years beyond next year";
  }

  if (yearNum < currentYear - 10) {
    return "Cannot generate statements for years more than 10 years ago";
  }

  return null;
}
