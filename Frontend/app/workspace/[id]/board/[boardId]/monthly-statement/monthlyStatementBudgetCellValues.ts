import { BUDGET_COLUMN_ALIASES } from "./monthlyStatementConstants";
import type { BudgetRecord } from "./monthlyStatementPageTypes";

export function isCurrencyColumn(label: string): boolean {
  return label.includes("($");
}

export function isHourColumn(label: string): boolean {
  return label.includes("(Hr.)");
}

export function isDateColumn(label: string): boolean {
  return label.toLowerCase().includes("date");
}

export function parseBudgetNumber(value: unknown): number {
  if (value === null || value === undefined) return 0;
  if (Array.isArray(value) && value.length > 0) {
    return parseBudgetNumber(value[0]);
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === "string") {
    const normalized = value.replace(/[^0-9.\-]/g, "");
    const parsed = Number.parseFloat(normalized);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function normalizeBudgetValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) {
    return value.map(normalizeBudgetValue).filter(Boolean).join(", ");
  }
  if (typeof value === "object") {
    const maybeName = (value as { name?: string }).name;
    if (maybeName) return String(maybeName);
    const maybeId = (value as { id?: string }).id;
    if (maybeId) return String(maybeId);
    return value.toString ? value.toString() : "";
  }
  return String(value);
}

export function looksLikeId(value: unknown): boolean {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

export function isIdArray(value: unknown): boolean {
  return Array.isArray(value) && value.some((entry) => looksLikeId(entry));
}

export function getBudgetRawValue(item: BudgetRecord, columnLabel: string): unknown {
  const rawData = item.rawData || {};
  const aliases = BUDGET_COLUMN_ALIASES[columnLabel] || [columnLabel];
  for (const key of aliases) {
    const value = (rawData as Record<string, unknown>)[key];
    if (value !== undefined && value !== null && value !== "") {
      return value;
    }
  }
  return undefined;
}

export function getBudgetFallbackValue(item: BudgetRecord, columnLabel: string): string | number {
  switch (columnLabel) {
    case "Funding Stream":
      return item.folderName || "";
    case "Participant Profile":
    case "Associated Participant":
      return item.participantName || "";
    case "Month":
      return item.month || "";
    case "Year":
      return item.year || "";
    case "FY Quarter":
      return item.quarter || "";
    case "Funding Start Date":
      return item.fundingStartDate || "";
    case "Funding End Date":
      return item.fundingEndDate || "";
    case "Fund":
      return item.fund || "";
    case "Fund Classification":
      return item.fundClassification || "";
    case "Fund Amount ($)":
      return item.fundAmount ?? 0;
    case "Quarterly Budget ($)":
      return 0;
    case "Available Fund at the Start of the Month ($)":
      return item.availableFundStart ?? 0;
    case "Classification Quarterly Budget Adjustment ($)":
      return item.quarterlyAdjustment ?? 0;
    case "Primary Supplement ($)":
      return item.primarySupplementAmount ?? 0;
    case "Carryover Funding from the Previous Quarter ($)":
      return item.carryoverFunding ?? 0;
    case "Unspent Budget at the End of the Quarter-Returned ($-)":
      return item.unspentReturned ?? 0;
    case "Unspent HCP Funds Commonwealth Portion (Provider-held) ($)":
      return item.commonwealthUnspent ?? 0;
    case "Commonwealth-held HCP Unspent Funds (Notional Home Care Account) ($)":
      return item.providerUnspent ?? 0;
    case "Unspent HCP Funds-Participant Portion (Provider-held) ($)":
      return item.participantUnspent ?? 0;
    case "Spending from Previous Month(s) within same Quarter ($)":
    case "Spending from Previous Month(s) within Allocated Period ($)":
      return item.previousMonthSpending ?? 0;
    case "Total Available Budget for Home Support ($)":
    case "Total Available Fund for AT - Short-term ($)":
    case "Total Available Fund for AT Ongoing ($)":
    case "Total Available Fund for HM ($)":
    case "Total Available Budget for Restorative Care ($)":
    case "Total Available Budget for End-of-Life Care ($)":
      return item.totalAvailableBudget ?? 0;
    case "Home Support Delivered During the Month ($-)":
    case "AT - Short-term Delivered During the Month ($-)":
    case "AT - Ongoing Delivered During the Month ($-)":
    case "Home Modification Delivered During the Month ($-)":
    case "Restorative Care Delivered During the Month ($-)":
    case "End-of-Life Care Delivered During the Month ($-)":
      return item.deliveredAmountRaw ?? item.deliveredAmount ?? 0;
    case "Adjustments from Previous Months [Charges($-)/Refund($)]":
      return item.adjustmentAmount ?? 0;
    case "Remaining Home Support Balance as at the End of the Month ($)":
    case "Remaining AT - Short-term Balance as at the End of the Month ($)":
    case "Remaining AT - Ongoing Balance as at the End of the Month ($)":
    case "Remaining HM Balance as at the End of the Month ($)":
    case "Remaining Restorative Care Balance as at the End of the Month ($)":
    case "Remaining End-of-Life Care Balance as at the End of the Month ($)":
      return item.remainingBalanceEndOfMonth ?? item.remainingBalance ?? 0;
    case "Remaining AT - Short-term Balance for Allocation Period ($)":
    case "Remaining AT - Ongoing Balance for Allocation Period ($)":
    case "Remaining HM Balance for Allocation Period ($)":
      return item.remainingBalanceAllocationPeriod ?? item.remainingBalance ?? 0;
    case "Committed AT Short-term Funds - to be delivered ($-)":
    case "Committed AT Ongoing Funds - to be delivered ($-)":
    case "Committed HM Funds - to be delivered ($-)":
      return item.committedFunds ?? 0;
    case "Date":
      return item.hscmDate || "";
    case "Transaction Type":
      return item.hscmTransactionType || "";
    case "Received Amount ($)":
      return item.hscmReceivedAmount ?? 0;
    case "Allocated Time (Hr.)":
      return item.hscmAllocatedTime ?? 0;
    case "Allocated Amount ($-)":
      return item.hscmAllocatedAmount ?? 0;
    case "Net Movement ($)":
      return item.hscmCurrentBalance ?? item.remainingBalance ?? 0;
    default:
      return "";
  }
}

export function getBudgetCellValue(item: BudgetRecord, columnLabel: string): unknown {
  const rawValue = getBudgetRawValue(item, columnLabel);
  if (rawValue !== undefined) {
    if (columnLabel === "Funding Stream" && (looksLikeId(rawValue) || isIdArray(rawValue))) {
      return item.folderName || "";
    }
    if (columnLabel === "Participant Profile" && (looksLikeId(rawValue) || isIdArray(rawValue))) {
      return item.participantName || "";
    }
    if (columnLabel === "Associated Participant" && (looksLikeId(rawValue) || isIdArray(rawValue))) {
      return item.participantName || "";
    }
    if (columnLabel === "Primary Supplement" && (looksLikeId(rawValue) || isIdArray(rawValue))) {
      return item.primarySupplementLabel || "";
    }
    return rawValue;
  }
  return getBudgetFallbackValue(item, columnLabel);
}

export function formatBudgetCellDisplay(
  columnLabel: string,
  item: BudgetRecord,
  opts: {
    formatDate: (dateString: string | null | undefined) => string;
    formatCurrency: (amount?: number | null) => string;
  }
): string {
  const rawValue = getBudgetCellValue(item, columnLabel);
  if (isDateColumn(columnLabel)) {
    return opts.formatDate(normalizeBudgetValue(rawValue));
  }
  if (isHourColumn(columnLabel)) {
    return parseBudgetNumber(rawValue).toFixed(2);
  }
  if (isCurrencyColumn(columnLabel)) {
    return opts.formatCurrency(parseBudgetNumber(rawValue));
  }
  const normalized = normalizeBudgetValue(rawValue);
  return normalized || "N/A";
}

export function formatBudgetCellCsv(
  columnLabel: string,
  item: BudgetRecord,
  opts: { formatDateForCsv: (dateString: string | null | undefined) => string }
): string {
  const rawValue = getBudgetCellValue(item, columnLabel);
  if (isDateColumn(columnLabel)) {
    return opts.formatDateForCsv(normalizeBudgetValue(rawValue));
  }
  if (isHourColumn(columnLabel) || isCurrencyColumn(columnLabel)) {
    return parseBudgetNumber(rawValue).toFixed(2);
  }
  return normalizeBudgetValue(rawValue);
}
