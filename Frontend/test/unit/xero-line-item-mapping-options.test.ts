import { describe, it, expect } from "vitest";
import {
  EMPTY_LINE_ITEM_MAPPING,
  accountClass,
  normalizeMapping,
  taxRatesForAccount,
  type XeroAccountOption,
  type XeroTaxRateOption,
} from "@/app/workspace/[id]/xero-integration/xero-line-item-mapping-options";

const account = (over: Partial<XeroAccountOption>): XeroAccountOption => ({
  code: "200",
  name: "Sales",
  type: "REVENUE",
  class: "REVENUE",
  status: "ACTIVE",
  ...over,
});

const taxRate = (over: Partial<XeroTaxRateOption>): XeroTaxRateOption => ({
  taxType: "OUTPUT",
  name: "GST on Income",
  status: "ACTIVE",
  canApplyToRevenue: true,
  canApplyToExpenses: false,
  ...over,
});

const REVENUE = account({ code: "200", name: "Sales", class: "REVENUE" });
const OTHER_INCOME = account({ code: "270", name: "Interest", class: "revenue" });
const EXPENSE = account({ code: "400", name: "Advertising", class: "EXPENSE" });
const ASSET = account({ code: "610", name: "Accounts Receivable", class: "ASSET" });
const NO_CLASS = account({ code: "999", name: "Mystery", class: "" });

const GST_INCOME = taxRate({ taxType: "OUTPUT", canApplyToRevenue: true, canApplyToExpenses: false });
const GST_FREE_INCOME = taxRate({ taxType: "EXEMPTOUTPUT", name: "GST Free Income", canApplyToRevenue: true, canApplyToExpenses: false });
const GST_EXPENSE = taxRate({ taxType: "INPUT", name: "GST on Expenses", canApplyToRevenue: false, canApplyToExpenses: true });
const GST_FREE_EXPENSE = taxRate({ taxType: "EXEMPTEXPENSES", name: "GST Free Expenses", canApplyToRevenue: false, canApplyToExpenses: true });
const BOTH = taxRate({ taxType: "NONE", name: "No GST", canApplyToRevenue: true, canApplyToExpenses: true });
const NEITHER = taxRate({ taxType: "BASEXCLUDED", name: "BAS Excluded", canApplyToRevenue: false, canApplyToExpenses: false });

const taxRates = [GST_INCOME, GST_FREE_INCOME, GST_EXPENSE, GST_FREE_EXPENSE, BOTH, NEITHER];

describe("accountClass", () => {
  it("uppercases the class", () => {
    expect(accountClass(OTHER_INCOME)).toBe("REVENUE");
  });

  it("treats a missing class as an empty string", () => {
    expect(accountClass(NO_CLASS)).toBe("");
  });
});

describe("taxRatesForAccount", () => {
  it("returns nothing when no account is selected", () => {
    expect(taxRatesForAccount(taxRates, undefined)).toEqual([]);
  });

  it("returns revenue-applicable rates for a REVENUE account", () => {
    expect(taxRatesForAccount(taxRates, REVENUE)).toEqual([GST_INCOME, GST_FREE_INCOME, BOTH]);
  });

  it("returns expense-applicable rates for an EXPENSE account", () => {
    expect(taxRatesForAccount(taxRates, EXPENSE)).toEqual([GST_EXPENSE, GST_FREE_EXPENSE, BOTH]);
  });

  it("excludes rates that apply to neither", () => {
    expect(taxRatesForAccount(taxRates, REVENUE)).not.toContain(NEITHER);
    expect(taxRatesForAccount(taxRates, EXPENSE)).not.toContain(NEITHER);
  });

  it("treats a non-EXPENSE class as revenue when matching", () => {
    expect(taxRatesForAccount(taxRates, ASSET)).toEqual([GST_INCOME, GST_FREE_INCOME, BOTH]);
  });
});

describe("normalizeMapping", () => {
  it("fills missing fields with empty strings", () => {
    expect(normalizeMapping(undefined)).toEqual(EMPTY_LINE_ITEM_MAPPING);
    expect(normalizeMapping(null)).toEqual(EMPTY_LINE_ITEM_MAPPING);
    expect(normalizeMapping({})).toEqual(EMPTY_LINE_ITEM_MAPPING);
  });

  it("preserves provided values and defaults the rest", () => {
    const result = normalizeMapping({
      quote: { accountCode: "200", taxType: "OUTPUT" },
      purchaseOrder: { accountCode: "400" },
    });
    expect(result.quote).toEqual({ accountCode: "200", taxType: "OUTPUT", taxFreeType: "" });
    expect(result.purchaseOrder).toEqual({ accountCode: "400", taxType: "", taxFreeType: "" });
    expect(result.invoice).toEqual({ accountCode: "", taxType: "", taxFreeType: "" });
  });
});
