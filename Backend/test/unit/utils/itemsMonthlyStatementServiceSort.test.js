import { describe, it, expect } from "vitest";
import { compareMonthlyStatementProcessedServiceRows } from "../../../src/utils/itemsMonthlyStatementServiceSort.js";

const dateA = new Date("2025-01-01");
const dateB = new Date("2025-02-01");

const row = (scheduled, actual, updatedAt) => ({
  scheduledStartDate: scheduled,
  actualEndDate: actual,
  item: { updatedAt, createdAt: updatedAt },
});

describe("compareMonthlyStatementProcessedServiceRows", () => {
  it("sorts by scheduledServiceDate ascending", () => {
    const a = row(dateA, null, new Date());
    const b = row(dateB, null, new Date());
    expect(compareMonthlyStatementProcessedServiceRows(a, b, "scheduledServiceDate", "asc")).toBe(-1);
    expect(compareMonthlyStatementProcessedServiceRows(b, a, "scheduledServiceDate", "asc")).toBe(1);
  });

  it("sorts by scheduledServiceDate descending", () => {
    const a = row(dateA, null, new Date());
    const b = row(dateB, null, new Date());
    expect(compareMonthlyStatementProcessedServiceRows(a, b, "scheduledServiceDate", "desc")).toBe(1);
  });

  it("treats null dates as last when sorting by date", () => {
    const a = row(null, null, new Date());
    const b = row(dateB, null, new Date());
    expect(compareMonthlyStatementProcessedServiceRows(a, b, "scheduledServiceDate", "asc")).toBe(1);
    expect(compareMonthlyStatementProcessedServiceRows(b, a, "scheduledServiceDate", "asc")).toBe(-1);
  });

  it("sorts by serviceDeliveryDate using actualEndDate", () => {
    const a = row(new Date(), dateA, new Date());
    const b = row(new Date(), dateB, new Date());
    expect(compareMonthlyStatementProcessedServiceRows(a, b, "serviceDeliveryDate", "asc")).toBe(-1);
  });

  it("default sort uses item.updatedAt with newer first", () => {
    const newer = row(null, null, new Date("2025-03-01"));
    const older = row(null, null, new Date("2025-01-01"));
    expect(compareMonthlyStatementProcessedServiceRows(newer, older, "other")).toBe(-1);
    expect(compareMonthlyStatementProcessedServiceRows(older, newer, "other")).toBe(1);
    expect(compareMonthlyStatementProcessedServiceRows(newer, newer, "other")).toBe(0);
  });
});
