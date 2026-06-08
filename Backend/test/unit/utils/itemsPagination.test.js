import { describe, it, expect } from "vitest";
import { parseInvoiceListPagination } from "../../../src/utils/itemsPagination.js";

describe("parseInvoiceListPagination", () => {
  it("returns no pagination when limit is missing", () => {
    expect(parseInvoiceListPagination(undefined, undefined)).toEqual({
      skip: 0,
      limitNumber: null,
      applyPagination: false,
      pageNumber: 1,
    });
  });

  it("returns no pagination when limit is 'all'", () => {
    const result = parseInvoiceListPagination("all", 5);
    expect(result.applyPagination).toBe(false);
    expect(result.limitNumber).toBeNull();
    expect(result.pageNumber).toBe(1);
    expect(result.skip).toBe(0);
  });

  it("parses limit and page when both valid", () => {
    expect(parseInvoiceListPagination("10", "3")).toEqual({
      skip: 20,
      limitNumber: 10,
      applyPagination: true,
      pageNumber: 3,
    });
  });

  it("defaults pageNumber to 1 when page is invalid", () => {
    const result = parseInvoiceListPagination("25", "abc");
    expect(result.pageNumber).toBe(1);
    expect(result.skip).toBe(0);
    expect(result.limitNumber).toBe(25);
    expect(result.applyPagination).toBe(true);
  });

  it("treats non-positive limit as no pagination", () => {
    const result = parseInvoiceListPagination("0", "3");
    expect(result.applyPagination).toBe(false);
    expect(result.limitNumber).toBeNull();
  });
});
