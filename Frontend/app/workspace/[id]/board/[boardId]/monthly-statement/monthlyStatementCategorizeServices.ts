import type { BudgetCategory, ServiceRecord } from "./monthlyStatementPageTypes";

export function getQuarterMonths(monthNumber: string): { start: string; end: string } {
  const month = parseInt(monthNumber, 10);
  if (month >= 1 && month <= 3) {
    return { start: "January", end: "March" };
  }
  if (month >= 4 && month <= 6) {
    return { start: "April", end: "June" };
  }
  if (month >= 7 && month <= 9) {
    return { start: "July", end: "September" };
  }
  return { start: "October", end: "December" };
}

function toLowerStr(value: unknown): string {
  if (typeof value === "string") return value.toLowerCase();
  return String(value || "").toLowerCase();
}

/** Infer SaH budget category code from service row heuristics (client-side display grouping). */
export function inferServiceCategoryCode(service: ServiceRecord): string {
  const fundingSource = toLowerStr(service.fundingSource);
  const serviceCategory = toLowerStr(service.serviceCategory);
  const notes = toLowerStr(service.notes);
  const taskName = toLowerStr(service.taskName);

  if (fundingSource.includes("restorative care") || serviceCategory.includes("restorative")) {
    return "RCP";
  }
  if (
    fundingSource.includes("end-of-life") ||
    fundingSource.includes("end of life") ||
    notes.includes("end of life") ||
    taskName.includes("end of life")
  ) {
    return "EOL";
  }
  if (
    (fundingSource.includes("assistive") && fundingSource.includes("short")) ||
    (notes.includes("assistive") && notes.includes("short"))
  ) {
    return "ATS";
  }
  if (
    (fundingSource.includes("assistive") && fundingSource.includes("ongoing")) ||
    (notes.includes("assistive") && notes.includes("ongoing"))
  ) {
    return "ATO";
  }
  if (
    fundingSource.includes("modification") ||
    fundingSource.includes("home modification") ||
    notes.includes("modification") ||
    taskName.includes("modification")
  ) {
    return "HMB";
  }
  if (fundingSource.includes("home support") || fundingSource.includes("hs") || serviceCategory.includes("home support")) {
    return "HSQ";
  }
  return "HSQ";
}

function buildEmptyFallbackCategories(
  quarterMonths: { start: string; end: string },
  defaultFundingEndDate: string,
  year: string
): BudgetCategory[] {
  return [
    {
      name: `Home Support Quarterly Budget ${quarterMonths.start}-${quarterMonths.end} ${year}`,
      code: "HSQ",
      availableFunds: 0,
      remainingBudget: 0,
      services: [],
      quarterStartMonth: quarterMonths.start,
      quarterEndMonth: quarterMonths.end,
      fundingEndDate: defaultFundingEndDate,
      serviceDeliveredAmount: 0,
      govSubsidyAmount: 0,
      participantContributionAmount: 0,
      adjustmentAmount: 0,
      serviceCount: 0,
    },
    {
      name: "Restorative Care Pathway Budget",
      code: "RCP",
      availableFunds: 0,
      remainingBudget: 0,
      services: [],
      fundingEndDate: defaultFundingEndDate,
      serviceDeliveredAmount: 0,
      govSubsidyAmount: 0,
      participantContributionAmount: 0,
      adjustmentAmount: 0,
      serviceCount: 0,
    },
    {
      name: "End-of-Life Pathway",
      code: "EOL",
      availableFunds: 0,
      remainingBudget: 0,
      services: [],
      fundingEndDate: defaultFundingEndDate,
      serviceDeliveredAmount: 0,
      govSubsidyAmount: 0,
      participantContributionAmount: 0,
      adjustmentAmount: 0,
      serviceCount: 0,
    },
    {
      name: "Assistive Technology - Short-term Budget",
      code: "ATS",
      availableFunds: 0,
      remainingBudget: 0,
      services: [],
      fundingEndDate: defaultFundingEndDate,
      committedFunds: 0,
      serviceDeliveredAmount: 0,
      govSubsidyAmount: 0,
      participantContributionAmount: 0,
      adjustmentAmount: 0,
      serviceCount: 0,
    },
    {
      name: "Assistive Technology - Ongoing Budget",
      code: "ATO",
      availableFunds: 0,
      remainingBudget: 0,
      services: [],
      fundingEndDate: defaultFundingEndDate,
      committedFunds: 0,
      serviceDeliveredAmount: 0,
      govSubsidyAmount: 0,
      participantContributionAmount: 0,
      adjustmentAmount: 0,
      serviceCount: 0,
    },
    {
      name: "Home Modification Budget",
      code: "HMB",
      availableFunds: 0,
      remainingBudget: 0,
      services: [],
      fundingEndDate: defaultFundingEndDate,
      committedFunds: 0,
      serviceDeliveredAmount: 0,
      govSubsidyAmount: 0,
      participantContributionAmount: 0,
      adjustmentAmount: 0,
      serviceCount: 0,
    },
  ];
}

function attachServicesToApiCategories(
  services: ServiceRecord[],
  budgetCategoriesFromAPI: BudgetCategory[]
): BudgetCategory[] {
  const categoryMap = new Map<string, BudgetCategory>();
  budgetCategoriesFromAPI.forEach((cat) => {
    categoryMap.set(cat.code, { ...cat, services: cat.services || [] });
  });

  services.forEach((service) => {
    const categoryCode = inferServiceCategoryCode(service);
    const category = categoryMap.get(categoryCode);
    if (!category) return;
    if (!category.services) {
      category.services = [];
    }
    category.services.push(service);
  });

  const categoryOrder = ["HSQ", "HSCM", "ATS", "ATO", "HMB", "RCP", "EOL"];
  return categoryOrder
    .map((code) => categoryMap.get(code))
    .filter((cat): cat is BudgetCategory => cat !== undefined);
}

export function categorizeMonthlyStatementServices(
  services: ServiceRecord[],
  budgetCategoriesFromAPI: BudgetCategory[] | undefined,
  monthNumber: string,
  year: string
): BudgetCategory[] {
  const quarterMonths = getQuarterMonths(monthNumber);
  const defaultFundingEndDate = new Date(parseInt(year, 10), 11, 31).toISOString();

  if (budgetCategoriesFromAPI && budgetCategoriesFromAPI.length > 0) {
    return attachServicesToApiCategories(services, budgetCategoriesFromAPI);
  }

  return buildEmptyFallbackCategories(quarterMonths, defaultFundingEndDate, year);
}
