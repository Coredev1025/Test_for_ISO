import { describe, it, expect } from "vitest";
import { toSafeMongoScalar } from "../../../src/utils/mongoQuerySafe.js";

describe("toSafeMongoScalar", () => {
  it("throws when value is null/undefined/empty string", () => {
    expect(() => toSafeMongoScalar(null, "field")).toThrow(/required/);
    expect(() => toSafeMongoScalar(undefined, "field")).toThrow(/required/);
    expect(() => toSafeMongoScalar("", "field")).toThrow(/required/);
  });

  it("rejects object values (Mongo operator injection guard)", () => {
    expect(() => toSafeMongoScalar({ $ne: null }, "id")).toThrow(/Invalid id/);
    expect(() => toSafeMongoScalar([], "id")).toThrow(/Invalid id/);
  });

  it("coerces numbers and booleans to string", () => {
    expect(toSafeMongoScalar(42, "id")).toBe("42");
    expect(toSafeMongoScalar(true, "id")).toBe("true");
  });

  it("returns the trimmed/coerced string for valid inputs", () => {
    expect(toSafeMongoScalar("workspace-1", "id")).toBe("workspace-1");
  });
});
