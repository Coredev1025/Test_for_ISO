import type { ChartConfig } from "@/components/ui/chart";
import type { BudgetCategory } from "./monthlyStatementPageTypes";
import type { ChartBarDatum, ChartCardConfig } from "./monthlyStatementChartTypes";

const LOCAL_MONTHS = [
  { value: "01", label: "January" },
  { value: "02", label: "February" },
  { value: "03", label: "March" },
  { value: "04", label: "April" },
  { value: "05", label: "May" },
  { value: "06", label: "June" },
  { value: "07", label: "July" },
  { value: "08", label: "August" },
  { value: "09", label: "September" },
  { value: "10", label: "October" },
  { value: "11", label: "November" },
  { value: "12", label: "December" },
] as const;

export function chartToNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function chartPositive(value: unknown): number {
  return Math.max(0, chartToNumber(value));
}

function calculateCategoryExpenditure(
  category: BudgetCategory | undefined,
  options: { signed?: boolean }
): number {
  if (!category) return 0;
  const delivered = options.signed
    ? chartToNumber(
        category.serviceDeliveredAmountRaw ??
          category.serviceDeliveredAmount ??
          category.deliveredAmount ??
          0
      )
    : chartPositive(category.serviceDeliveredAmount ?? category.deliveredAmount ?? 0);
  const adjustment = options.signed
    ? chartToNumber(category.adjustmentAmount ?? 0)
    : chartPositive(category.adjustmentAmount ?? 0);
  return Math.abs(delivered + adjustment);
}

function getPreviousSpendingChartValue(category: BudgetCategory | undefined): number {
  if (!category) return 0;
  if (category.previousMonthSpending && category.previousMonthSpending !== 0) {
    return chartPositive(category.previousMonthSpending);
  }
  const derived = chartToNumber(category.fundAmount) - chartToNumber(category.availableFundStart);
  return derived > 0 ? derived : 0;
}

function currentQuarterRange(monthNum: number): { start: string; end: string } {
  if (monthNum >= 1 && monthNum <= 3) return { start: "January", end: "March" };
  if (monthNum >= 4 && monthNum <= 6) return { start: "April", end: "June" };
  if (monthNum >= 7 && monthNum <= 9) return { start: "July", end: "September" };
  return { start: "October", end: "December" };
}

function nextQuarterRange(monthNum: number): { start: string; end: string } {
  if (monthNum <= 3) return { start: "April", end: "June" };
  if (monthNum <= 6) return { start: "July", end: "September" };
  if (monthNum <= 9) return { start: "October", end: "December" };
  return { start: "January", end: "March" };
}

function fundingEndLabel(
  category: BudgetCategory,
  formatDate: (d: string | null | undefined) => string
): string {
  if (category.fundingEndDate != null && String(category.fundingEndDate).trim() !== "") {
    return formatDate(category.fundingEndDate);
  }
  return "N/A";
}

const COMMITTED_COPY: Record<"ATS" | "ATO" | "HMB", { label: string; short: string }> = {
  ATS: { label: "Committed AT Short-term Funds", short: "Committed\nShort-term" },
  ATO: { label: "Committed AT Ongoing Funds", short: "Committed\nOngoing" },
  HMB: { label: "Committed HM Funds", short: "Committed\nFunds" },
};

function pushNormalizedChart(
  charts: ChartCardConfig[],
  chart: Omit<ChartCardConfig, "chartConfig" | "hasData">
): void {
  const chartData: ChartBarDatum[] = chart.data.map((datum) => ({
    ...datum,
    value: chartToNumber(datum.value),
  }));
  const chartConfig: ChartConfig = chartData.reduce((acc, datum) => {
    acc[datum.name] = { label: datum.label, color: datum.color };
    return acc;
  }, {} as ChartConfig);
  const hasData = chartData.some((datum) => Math.abs(datum.value) > 0.0001);
  charts.push({ ...chart, data: chartData, chartConfig, hasData });
}

function appendHsqChart(
  charts: ChartCardConfig[],
  ctx: {
    categoryLookup: Map<string, BudgetCategory>;
    statementYear: string;
    normalizedMonthNumber: string;
    selectedMonthLabel: string;
    selectedMonthTickLabel: string;
    nextMonthLabel: string;
    formatDate: (d: string | null | undefined) => string;
  }
): void {
  const homeSupport = ctx.categoryLookup.get("HSQ") ?? ({ code: "HSQ" } as BudgetCategory);
  const available = chartPositive(
    chartToNumber(homeSupport.availableFundStart) + chartToNumber(homeSupport.quarterlyAdjustment)
  );
  const expenditure = calculateCategoryExpenditure(homeSupport, { signed: true });
  const remaining = chartPositive(homeSupport.remainingBudget);
  const defaultQuarterRange = currentQuarterRange(parseInt(ctx.normalizedMonthNumber, 10) || 1);
  const quarterStart = homeSupport.quarterStartMonth ?? defaultQuarterRange.start;
  const quarterEnd = homeSupport.quarterEndMonth ?? defaultQuarterRange.end;
  const selectedMonthNum = parseInt(ctx.normalizedMonthNumber, 10) || 1;
  const isLastMonthOfQuarter = [3, 6, 9, 12].includes(selectedMonthNum);
  const balanceLabel = isLastMonthOfQuarter
    ? (() => {
        const nextQ = nextQuarterRange(selectedMonthNum);
        return `${nextQ.start} - ${nextQ.end}`;
      })()
    : quarterEnd
      ? ctx.nextMonthLabel === quarterEnd
        ? "Next quarter"
        : `${ctx.nextMonthLabel} - ${quarterEnd}`
      : ctx.nextMonthLabel;
  const hsqBalanceLabel = `Available balance ${balanceLabel}`;

  pushNormalizedChart(charts, {
    code: "HSQ",
    subtitle: "Quarterly Budget",
    title: `Home Support Quarterly Budget ${quarterStart} - ${quarterEnd} ${ctx.statementYear}`,
    data: [
      {
        name: "hsq-expenditure",
        label: `${ctx.selectedMonthLabel} expenditure`,
        shortLabel: ctx.selectedMonthTickLabel,
        value: expenditure,
        color: "#dc2626",
      },
      {
        name: "hsq-balance",
        label: hsqBalanceLabel,
        shortLabel: `Available\nbalance\n${balanceLabel}`,
        value: remaining,
        color: "#2563eb",
      },
    ],
    metrics: [
      { label: "Available funds", value: available },
      { label: "Remaining budget", value: remaining },
    ],
  });
}

function appendAssistiveOrModificationChart(
  charts: ChartCardConfig[],
  code: "ATS" | "ATO" | "HMB",
  title: string,
  ctx: {
    categoryLookup: Map<string, BudgetCategory>;
    statementYear: string;
    selectedMonthLabel: string;
    selectedMonthTickLabel: string;
    formatDate: (d: string | null | undefined) => string;
  }
): void {
  const category = ctx.categoryLookup.get(code) ?? ({ code } as BudgetCategory);
  const available = chartPositive(category.availableFunds);
  const isAssistive = code === "ATS" || code === "ATO";
  const isHomeModification = code === "HMB";
  const expenditure = calculateCategoryExpenditure(category, { signed: isAssistive || isHomeModification });
  const remaining = chartPositive(
    category.remainingBalanceAllocationPeriod ??
      category.remainingBalanceEndOfMonth ??
      category.remainingBudget
  );
  const committed = Math.abs(chartToNumber(category.committedFunds ?? 0));
  const committedMeta = COMMITTED_COPY[code];
  const fundingEndDisplay = fundingEndLabel(category, ctx.formatDate);
  const remainingLabel = `Remaining budget ${fundingEndDisplay}`;
  const remainingShortLabel = `Remaining\nbudget\n${fundingEndDisplay}`;
  const subtitle = isAssistive ? "Assistive Technology" : isHomeModification ? "Home Modification" : title;
  const chartTitle = isAssistive || isHomeModification ? title : `${title} (${ctx.statementYear})`;

  pushNormalizedChart(charts, {
    code,
    subtitle,
    title: chartTitle,
    data: [
      {
        name: `${code}-expenditure`,
        label: `${ctx.selectedMonthLabel} expenditure`,
        shortLabel: ctx.selectedMonthTickLabel,
        value: expenditure,
        color: "#dc2626",
      },
      {
        name: `${code}-committed`,
        label: committedMeta.label,
        shortLabel: committedMeta.short,
        value: committed,
        color: "#16a34a",
      },
      {
        name: `${code}-balance`,
        label: remainingLabel,
        shortLabel: remainingShortLabel,
        value: remaining,
        color: "#2563eb",
      },
    ],
    metrics: [
      { label: "Available funds", value: available },
      { label: "Remaining budget", value: remaining },
      { label: "Committed funds", value: committed },
    ],
  });
}

function appendRestorativeChart(
  charts: ChartCardConfig[],
  code: "RCP" | "EOL",
  title: string,
  ctx: {
    categoryLookup: Map<string, BudgetCategory>;
    statementYear: string;
    selectedMonthLabel: string;
    selectedMonthTickLabel: string;
    formatDate: (d: string | null | undefined) => string;
  }
): void {
  const category = ctx.categoryLookup.get(code) ?? ({ code } as BudgetCategory);
  const previousSpending = getPreviousSpendingChartValue(category);
  const totalAvailable = chartPositive(category.totalAvailableBudget ?? category.availableFunds ?? 0);
  const expenditure = calculateCategoryExpenditure(category, { signed: true });
  const remaining = chartPositive(category.remainingBudget);
  const fundingEndDisplay = fundingEndLabel(category, ctx.formatDate);
  const blueBarLabel = `Remaining budget ${fundingEndDisplay}`;
  const blueBarShortLabel = `Remaining\nbudget\n${fundingEndDisplay}`;

  pushNormalizedChart(charts, {
    code,
    subtitle: title,
    title: `${title} (${ctx.statementYear})`,
    data: [
      {
        name: `${code}-previous`,
        label: "Spending from previous months",
        shortLabel: "Previous\nspending",
        value: previousSpending,
        color: "#7c3aed",
      },
      {
        name: `${code}-expenditure`,
        label: `${ctx.selectedMonthLabel} expenditure`,
        shortLabel: ctx.selectedMonthTickLabel,
        value: expenditure,
        color: "#dc2626",
      },
      {
        name: `${code}-balance`,
        label: blueBarLabel,
        shortLabel: blueBarShortLabel,
        value: remaining,
        color: "#2563eb",
      },
    ],
    metrics: [
      {
        label:
          code === "EOL"
            ? "Total Available Budget for End-of-Life Care ($)"
            : "Total Available Budget for Restorative Care ($)",
        value: totalAvailable,
      },
      { label: "Previous spending", value: previousSpending },
      { label: "Remaining balance", value: remaining },
    ],
  });
}

export type ChartBuilderStatementInput = Pick<
  { budgetCategories: BudgetCategory[]; month: string; year: string; monthNumber: string },
  "budgetCategories" | "month" | "year" | "monthNumber"
>;

export function buildMonthlyStatementChartCardConfigs(
  statementData: ChartBuilderStatementInput,
  formatDate: (dateString: string | null | undefined) => string
): ChartCardConfig[] {
  if (!statementData?.budgetCategories?.length) {
    return [];
  }

  const categoryLookup = new Map<string, BudgetCategory>();
  statementData.budgetCategories.forEach((cat) => {
    categoryLookup.set(cat.code, cat);
  });

  const normalizedMonthNumber = statementData.monthNumber?.padStart(2, "0") || "01";
  const monthIndex = LOCAL_MONTHS.findIndex((m) => m.value === normalizedMonthNumber);
  const nextMonthLabel =
    monthIndex >= 0 ? LOCAL_MONTHS[(monthIndex + 1) % LOCAL_MONTHS.length].label : statementData.month;
  const selectedMonthLabel =
    statementData.month || LOCAL_MONTHS[monthIndex]?.label || "Selected month";
  const selectedMonthTickLabel = `${selectedMonthLabel}\nexpenditure`;

  const charts: ChartCardConfig[] = [];
  const sharedCtx = {
    categoryLookup,
    statementYear: statementData.year,
    normalizedMonthNumber,
    selectedMonthLabel,
    selectedMonthTickLabel,
    nextMonthLabel,
    formatDate,
  };

  appendHsqChart(charts, sharedCtx);
  appendAssistiveOrModificationChart(
    charts,
    "ATS",
    "Assistive Technology - Short-term Budget",
    sharedCtx
  );
  appendAssistiveOrModificationChart(
    charts,
    "ATO",
    "Assistive Technology - Ongoing Budget",
    sharedCtx
  );
  appendAssistiveOrModificationChart(charts, "HMB", "Home Modification Budget", sharedCtx);
  appendRestorativeChart(charts, "RCP", "Restorative Care Pathway Budget", sharedCtx);
  appendRestorativeChart(charts, "EOL", "End-of-Life Pathway Budget", sharedCtx);

  return charts;
}
