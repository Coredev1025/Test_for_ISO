import { describe, it, expect, vi } from "vitest";
import { EventEmitter } from "node:events";
import { requestContextMiddleware } from "../../../src/middleware/requestContext.js";

function makeRes() {
  const emitter = new EventEmitter();
  const headers = {};
  return Object.assign(emitter, {
    statusCode: 200,
    locals: {},
    setHeader(k, v) { headers[k] = v; },
    getHeader(k) { return headers[k]; },
    json(b) { this._body = b; return this; },
    send(b) { this._body = b; return this; },
  });
}

function makeReq(overrides = {}) {
  return { headers: {}, originalUrl: "/api/x", url: "/api/x", ...overrides };
}

describe("requestContextMiddleware", () => {
  it("assigns a new requestId when no x-request-id header is present", () => {
    const req = makeReq();
    const res = makeRes();
    const next = vi.fn();
    requestContextMiddleware(req, res, next);
    expect(req.requestId).toBeDefined();
    expect(typeof req.requestId).toBe("string");
    expect(req.requestId.length).toBeGreaterThan(10);
    expect(res.getHeader("x-request-id")).toBe(req.requestId);
    expect(next).toHaveBeenCalledOnce();
  });

  it("reuses incoming x-request-id header value", () => {
    const req = makeReq({ headers: { "x-request-id": "custom-id-123" } });
    const res = makeRes();
    requestContextMiddleware(req, res, vi.fn());
    expect(req.requestId).toBe("custom-id-123");
    expect(res.getHeader("x-request-id")).toBe("custom-id-123");
  });

  it("trims and falls back to uuid if incoming header is empty whitespace", () => {
    const req = makeReq({ headers: { "x-request-id": "   " } });
    const res = makeRes();
    requestContextMiddleware(req, res, vi.fn());
    expect(req.requestId).not.toBe("   ");
    expect(req.requestId.length).toBeGreaterThan(10);
  });

  it("wraps res.json so failure reasons are captured on 4xx", () => {
    const req = makeReq();
    const res = makeRes();
    requestContextMiddleware(req, res, vi.fn());

    res.statusCode = 400;
    res.json({ message: "Bad request", error_type: "validation" });
    expect(res.locals.__failureReason).toBe("Bad request");
    expect(res.locals.__failureType).toBe("validation");
  });

  it("does not capture failure reason for 2xx", () => {
    const req = makeReq();
    const res = makeRes();
    requestContextMiddleware(req, res, vi.fn());
    res.statusCode = 200;
    res.json({ ok: true });
    expect(res.locals.__failureReason).toBeUndefined();
  });

  it("captures failure reason via res.send too", () => {
    const req = makeReq();
    const res = makeRes();
    requestContextMiddleware(req, res, vi.fn());
    res.statusCode = 500;
    res.send("server crashed");
    expect(res.locals.__failureReason).toBe("server crashed");
  });
});
