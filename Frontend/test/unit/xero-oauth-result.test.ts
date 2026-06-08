import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { logXeroOAuthResult } from "@/lib/xero-oauth-result";

describe("logXeroOAuthResult", () => {
  let info: ReturnType<typeof vi.spyOn>;
  let errorLog: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    info.mockRestore();
    errorLog.mockRestore();
  });

  it("returns false and logs nothing when there is no status", () => {
    expect(logXeroOAuthResult("connection", "xero", null)).toBe(false);
    expect(logXeroOAuthResult("connection", "xero", undefined)).toBe(false);
    expect(logXeroOAuthResult("connection", "xero", "")).toBe(false);
    expect(info).not.toHaveBeenCalled();
    expect(errorLog).not.toHaveBeenCalled();
  });

  it("logs success outcomes via console.info", () => {
    expect(logXeroOAuthResult("connection", "xero", "success")).toBe(true);
    expect(info).toHaveBeenCalledWith(
      expect.stringContaining("xero=success")
    );
    expect(errorLog).not.toHaveBeenCalled();
  });

  it("treats duplicate (signup) as a success outcome", () => {
    expect(logXeroOAuthResult("signup", "xero_signup", "duplicate")).toBe(true);
    expect(info).toHaveBeenCalledWith(
      expect.stringContaining("xero_signup=duplicate")
    );
    expect(errorLog).not.toHaveBeenCalled();
  });

  it("logs error/unknown outcomes via console.error", () => {
    expect(logXeroOAuthResult("connection", "xero", "error")).toBe(true);
    expect(logXeroOAuthResult("signup", "xero_signup", "weird_value")).toBe(true);
    expect(errorLog).toHaveBeenCalledTimes(2);
    expect(info).not.toHaveBeenCalled();
  });
});
