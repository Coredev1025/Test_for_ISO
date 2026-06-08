import { describe, it, expect, vi, afterEach } from "vitest";
import logger, { extractContextFromReq, warn, error, info, debug } from "../../../src/utils/logger.js";

describe("extractContextFromReq", () => {
  it("returns normalized context from express-like request", () => {
    const req = {
      ip: "::ffff:127.0.0.1",
      user: { email: "user@isoplus.com", userId: "u1", role: "owner" },
      method: "POST",
      originalUrl: "/api/workspaces/w1",
      params: { workspaceId: "w1", boardId: "b1" },
      headers: {
        "x-request-id": "req-1",
        "x-user-action": "create_workspace",
        "user-agent": "vitest",
      },
      get: (name) => req.headers[name.toLowerCase()],
    };

    expect(extractContextFromReq(req)).toEqual(
      expect.objectContaining({
        ip: "127.0.0.1",
        email: "user@isoplus.com",
        userId: "u1",
        userRole: "owner",
        method: "POST",
        workspaceId: "w1",
        boardId: "b1",
        requestId: "req-1",
        userAction: "create_workspace",
      })
    );
  });

  it("returns empty object for invalid input", () => {
    expect(extractContextFromReq(null)).toEqual({});
    expect(extractContextFromReq(undefined)).toEqual({});
  });
});

describe("log de-duplication", () => {
  afterEach(() => vi.restoreAllMocks());

  // Important/operational levels must never be silently dropped, even when identical
  // entries are emitted within the de-dup window.
  it("never de-duplicates warn/error/info", () => {
    const spy = vi.spyOn(logger, "log").mockImplementation(() => logger);
    const uniq = `nodupe-${Date.now()}-${Math.random()}`;

    warn("Test", uniq, { a: 1 });
    warn("Test", uniq, { a: 1 });
    error("Test", uniq, { a: 1 });
    error("Test", uniq, { a: 1 });
    info("Test", uniq, { a: 1 });
    info("Test", uniq, { a: 1 });

    expect(spy.mock.calls.filter((c) => c[0] === "warn")).toHaveLength(2);
    expect(spy.mock.calls.filter((c) => c[0] === "error")).toHaveLength(2);
    expect(spy.mock.calls.filter((c) => c[0] === "info")).toHaveLength(2);
  });

  // debug is the only level collapsed, to keep high-frequency tracing from flooding.
  it("collapses repeated debug entries within the window", () => {
    const spy = vi.spyOn(logger, "log").mockImplementation(() => logger);
    const uniq = `dbg-${Date.now()}-${Math.random()}`;

    debug("Test", uniq, { a: 1 });
    debug("Test", uniq, { a: 1 });

    expect(spy.mock.calls.filter((c) => c[0] === "debug")).toHaveLength(1);
  });
});
