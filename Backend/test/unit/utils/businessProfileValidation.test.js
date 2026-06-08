import { describe, it, expect } from "vitest";
import { collectBusinessProfileValidationErrors } from "../../../src/utils/businessProfileValidation.js";

describe("collectBusinessProfileValidationErrors", () => {
  it("requires a name", () => {
    const errors = collectBusinessProfileValidationErrors({});
    expect(errors.some((e) => /Business name is required/i.test(e))).toBe(true);
  });

  it("returns no errors for a minimal valid profile", () => {
    expect(collectBusinessProfileValidationErrors({ name: "Acme" })).toEqual([]);
  });

  it("rejects invalid phone formats", () => {
    expect(
      collectBusinessProfileValidationErrors({ name: "Acme", phone: "1" })
    ).toContain("Invalid phone number format");
  });

  it("accepts valid phone formats", () => {
    expect(
      collectBusinessProfileValidationErrors({ name: "Acme", phone: "+61 412 345 678" })
    ).toEqual([]);
  });

  it("rejects invalid email formats", () => {
    expect(
      collectBusinessProfileValidationErrors({ name: "Acme", email: "not-an-email" })
    ).toContain("Invalid email format");
  });

  it("rejects ABN with wrong digit count", () => {
    expect(
      collectBusinessProfileValidationErrors({ name: "Acme", abn: "1234567" })
    ).toContain("ABN must be exactly 11 digits");
  });

  it("rejects ACN with wrong digit count", () => {
    expect(
      collectBusinessProfileValidationErrors({ name: "Acme", acn: "12345" })
    ).toContain("ACN must be exactly 9 digits");
  });

  it("rejects BSB with wrong digit count", () => {
    expect(
      collectBusinessProfileValidationErrors({ name: "Acme", bsb: "1234" })
    ).toContain("BSB must be exactly 6 digits");
  });

  it("rejects malformed documentNumbering JSON", () => {
    expect(
      collectBusinessProfileValidationErrors({
        name: "Acme",
        documentNumbering: "not-json",
      })
    ).toContain("Invalid document numbering format");
  });

  it("rejects invalid documentNumbering shapes", () => {
    const errors = collectBusinessProfileValidationErrors({
      name: "Acme",
      documentNumbering: JSON.stringify({
        invoice: { prefix: "WAY_TOO_LONG_PREFIX", nextNumber: -1 },
      }),
    });
    expect(errors).toContain("invoice prefix must be a string less than 10 characters");
    expect(errors).toContain("invoice number must be a positive integer");
  });

  it("accepts valid documentNumbering", () => {
    expect(
      collectBusinessProfileValidationErrors({
        name: "Acme",
        documentNumbering: JSON.stringify({
          invoice: { prefix: "INV-", nextNumber: 1000 },
          purchaseOrder: { prefix: "PO-", nextNumber: 2000 },
          quote: { prefix: "QT-", nextNumber: 3000 },
        }),
      })
    ).toEqual([]);
  });
});
