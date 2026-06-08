import { describe, it, expect } from "vitest";
import {
  XERO_DOC_TYPES,
  XERO_LINE_ITEM_TAX_DEFAULTS,
  isGstApplied,
  resolveLineItemTax,
  normalizeLineItemMapping,
} from "../../../src/utils/xeroLineItemMapping.js";

describe("xeroLineItemMapping", () => {
  it("isGstApplied is true only for the '10%' string", () => {
    expect(isGstApplied("10%")).toBe(true);
    expect(isGstApplied(" 10% ")).toBe(true);
    expect(isGstApplied("0%")).toBe(false);
    expect(isGstApplied("")).toBe(false);
    expect(isGstApplied(undefined)).toBe(false);
    expect(isGstApplied(null)).toBe(false);
  });

  it("resolveLineItemTax falls back to defaults when no mapping is set", () => {
    for (const docType of XERO_DOC_TYPES) {
      const defaults = XERO_LINE_ITEM_TAX_DEFAULTS[docType];
      expect(resolveLineItemTax(undefined, docType, "10%")).toEqual({
        accountCode: undefined,
        taxType: defaults.taxType,
      });
      expect(resolveLineItemTax({}, docType, "0%")).toEqual({
        accountCode: undefined,
        taxType: defaults.taxFreeType,
      });
    }
  });

  it("resolveLineItemTax uses the configured mapping for GST and GST-free lines", () => {
    const business = {
      xeroLineItemMapping: {
        invoice: { accountCode: "201", taxType: "OUTPUT2", taxFreeType: "ZERORATEDOUTPUT" },
      },
    };
    expect(resolveLineItemTax(business, "invoice", "10%")).toEqual({
      accountCode: "201",
      taxType: "OUTPUT2",
    });
    expect(resolveLineItemTax(business, "invoice", "0%")).toEqual({
      accountCode: "201",
      taxType: "ZERORATEDOUTPUT",
    });
  });

  it("resolveLineItemTax falls back to the tax default when only accountCode is configured", () => {
    const business = {
      xeroLineItemMapping: { quote: { accountCode: "260", taxType: "", taxFreeType: "" } },
    };
    const result = resolveLineItemTax(business, "quote", "10%");
    expect(result.accountCode).toBe("260");
    expect(result.taxType).toBe(XERO_LINE_ITEM_TAX_DEFAULTS.quote.taxType);
  });

  it("normalizeLineItemMapping returns a clean, complete mapping and drops unknown keys", () => {
    const result = normalizeLineItemMapping({
      quote: { accountCode: " 200 ", taxType: "OUTPUT", taxFreeType: "EXEMPTOUTPUT" },
      invoice: { accountCode: 123 },
      bogus: { accountCode: "999" },
    });
    expect(Object.keys(result).sort()).toEqual([...XERO_DOC_TYPES].sort());
    expect(result.quote).toEqual({ accountCode: "200", taxType: "OUTPUT", taxFreeType: "EXEMPTOUTPUT" });
    expect(result.invoice).toEqual({ accountCode: "", taxType: "", taxFreeType: "" });
    expect(result.purchaseOrder).toEqual({ accountCode: "", taxType: "", taxFreeType: "" });
  });

  it("normalizeLineItemMapping tolerates non-object input", () => {
    const result = normalizeLineItemMapping(null);
    expect(result.quote).toEqual({ accountCode: "", taxType: "", taxFreeType: "" });
  });
});
