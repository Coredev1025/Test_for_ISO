import { describe, it, expect } from "vitest";
import { sanitizeForLog } from "../../../src/utils/logInjectionSafe.js";

describe("sanitizeForLog", () => {
  it("passes null and undefined through", () => {
    expect(sanitizeForLog(null)).toBeNull();
    expect(sanitizeForLog(undefined)).toBeUndefined();
  });

  it("replaces line separators in strings", () => {
    expect(sanitizeForLog("foo\nbar")).toBe("foo_bar");
    expect(sanitizeForLog("a\r\nb")).toBe("a__b");
    expect(sanitizeForLog("u v")).toBe("u_v");
    expect(sanitizeForLog("u v")).toBe("u_v");
  });

  it("passes numbers, booleans, bigints unchanged", () => {
    expect(sanitizeForLog(42)).toBe(42);
    expect(sanitizeForLog(true)).toBe(true);
    expect(sanitizeForLog(10n)).toBe(10n);
  });

  it("sanitises Error name/message/stack", () => {
    const err = new Error("oops\nfaked-log-line");
    const out = sanitizeForLog(err);
    expect(out.message).toBe("oops_faked-log-line");
    expect(out.stack).not.toContain("\n");
  });

  it("recursively sanitises objects and arrays", () => {
    const out = sanitizeForLog({ a: "line\nbreak", arr: ["x\ny", "z"] });
    expect(out.a).toBe("line_break");
    expect(out.arr[0]).toBe("x_y");
    expect(out.arr[1]).toBe("z");
  });

  it("returns _ placeholder for functions and symbols", () => {
    expect(sanitizeForLog(() => 1)).toBe("_");
    expect(sanitizeForLog(Symbol("s"))).toBe("_");
  });
});
