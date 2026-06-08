import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { errorHandler } from "../../../src/middleware/errorHandler.js";

function makeRes() {
  return {
    statusCode: 200,
    headersSent: false,
    locals: {},
    body: null,
    status(code) { this.statusCode = code; return this; },
    json: vi.fn(function (body) { this.body = body; return this; }),
  };
}

function makeReq(overrides = {}) {
  return {
    params: {}, query: {}, body: {}, headers: {},
    method: "GET", originalUrl: "/api/test", url: "/api/test",
    requestId: "req-test-id",
    ...overrides,
  };
}

describe("errorHandler middleware", () => {
  const originalEnv = process.env.NODE_ENV;
  afterEach(() => { process.env.NODE_ENV = originalEnv; });

  it("responds 500 with message when statusCode is not on the error", () => {
    const err = new Error("boom");
    const req = makeReq();
    const res = makeRes();
    errorHandler(err, req, res, vi.fn());
    expect(res.statusCode).toBe(500);
    expect(res.body.message).toBe("boom");
  });

  it("uses err.statusCode when present", () => {
    const err = Object.assign(new Error("bad input"), { statusCode: 400 });
    const req = makeReq();
    const res = makeRes();
    errorHandler(err, req, res, vi.fn());
    expect(res.statusCode).toBe(400);
  });

  it("redacts the request body before logging (does not throw)", () => {
    const err = new Error("oops");
    const req = makeReq({ body: { password: "supersecret", normal: "ok" } });
    const res = makeRes();
    expect(() => errorHandler(err, req, res, vi.fn())).not.toThrow();
  });

  it("masks message in production mode", () => {
    process.env.NODE_ENV = "production";
    const err = new Error("internal-detail");
    const req = makeReq();
    const res = makeRes();
    errorHandler(err, req, res, vi.fn());
    expect(res.body.message).toBe("Server error");
  });

  it("delegates to next when headers already sent", () => {
    const err = new Error("late");
    const req = makeReq();
    const res = makeRes();
    res.headersSent = true;
    const next = vi.fn();
    errorHandler(err, req, res, next);
    expect(next).toHaveBeenCalledWith(err);
  });

  it("includes requestId from req in the response body", () => {
    const err = new Error("oops");
    const req = makeReq({ requestId: "req-xyz" });
    const res = makeRes();
    errorHandler(err, req, res, vi.fn());
    expect(res.body.requestId).toBeDefined();
  });

  it("handles undefined error gracefully", () => {
    const req = makeReq();
    const res = makeRes();
    expect(() => errorHandler(undefined, req, res, vi.fn())).not.toThrow();
  });
});
