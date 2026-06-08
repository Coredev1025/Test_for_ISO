import { describe, it, expect } from "vitest";
import {
  applySaHInvoiceInitialFilters,
  applySaHInvoicePostNameFilters,
} from "../../../src/utils/exportOptimizedSaHProcessedFilters.js";

const items = [
  {
    scheduledStartDate: new Date("2025-01-01"),
    actualEndDate: new Date("2025-01-10"),
    transactionStatus: "Approved",
    paymentStatus: "Paid",
    participantName: "Alice",
    fundingSourceIds: ["fs-ndis"],
  },
  {
    scheduledStartDate: new Date("2025-03-15"),
    actualEndDate: new Date("2025-03-20"),
    transactionStatus: "Pending",
    paymentStatus: "Unpaid",
    participantName: "Bob",
    fundingSourceIds: ["fs-medicare"],
  },
  {
    scheduledStartDate: null,
    actualEndDate: null,
    transactionStatus: "Approved",
    paymentStatus: "Paid",
    participantName: "No Date",
    fundingSourceIds: [],
  },
];

describe("applySaHInvoiceInitialFilters", () => {
  it("returns all items when no filters", () => {
    expect(applySaHInvoiceInitialFilters(items, {})).toHaveLength(3);
  });

  it("filters by startDate (>= scheduledStartDate)", () => {
    const out = applySaHInvoiceInitialFilters(items, { startDate: "2025-02-01" });
    expect(out).toHaveLength(1);
    expect(out[0].participantName).toBe("Bob");
  });

  it("filters by endDate (<= scheduledStartDate)", () => {
    const out = applySaHInvoiceInitialFilters(items, { endDate: "2025-02-01" });
    expect(out).toHaveLength(1);
    expect(out[0].participantName).toBe("Alice");
  });

  it("filters by serviceDeliveryStart and serviceDeliveryEnd", () => {
    const out = applySaHInvoiceInitialFilters(items, {
      serviceDeliveryStart: "2025-03-01",
      serviceDeliveryEnd: "2025-03-31",
    });
    expect(out).toHaveLength(1);
    expect(out[0].participantName).toBe("Bob");
  });

  it("filters by transactionStatusFilter (skips 'all')", () => {
    expect(
      applySaHInvoiceInitialFilters(items, { transactionStatusFilter: "Pending" })
    ).toHaveLength(1);
    expect(
      applySaHInvoiceInitialFilters(items, { transactionStatusFilter: "all" })
    ).toHaveLength(3);
  });

  it("filters by paymentStatusFilter", () => {
    expect(
      applySaHInvoiceInitialFilters(items, { paymentStatusFilter: "Paid" })
    ).toHaveLength(2);
  });
});

describe("applySaHInvoicePostNameFilters", () => {
  it("filters by participant substring (case-insensitive)", () => {
    expect(
      applySaHInvoicePostNameFilters(items, { participant: "alice" })
    ).toHaveLength(1);
  });

  it("returns all items when participant is 'all'", () => {
    expect(
      applySaHInvoicePostNameFilters(items, { participant: "all" })
    ).toHaveLength(3);
  });

  it("filters by fundingSourceFilter using refItemsMap", () => {
    const refItemsMap = new Map([
      ["fs-ndis", { name: "NDIS" }],
      ["fs-medicare", { name: "Medicare" }],
    ]);
    const getFundingSourceNameFromItem = (item) => item?.name || "";
    const result = applySaHInvoicePostNameFilters(items, {
      fundingSourceFilter: "NDIS",
      refItemsMap,
      getFundingSourceNameFromItem,
    });
    expect(result).toHaveLength(1);
    expect(result[0].participantName).toBe("Alice");
  });
});
