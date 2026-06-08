import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "../../msw/server.js";
import {
  getBoardHooks,
  registerHook,
  unregisterHook,
  registerBoardWebhooks,
  unregisterBoardWebhooks,
} from "../../../src/services/webhookService.js";

const API_BASE = "https://app.isoplus.online/api/v2";

const authorization = "Bearer test";
const workspaceId = "ws-1";
const boardId = "b-1";

describe("getBoardHooks (extra)", () => {
  it("returns success=false when no authorization", async () => {
    const r = await getBoardHooks(null, workspaceId, boardId);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Authorization/);
  });

  it("propagates upstream errors as success=false", async () => {
    server.use(
      http.get(`${API_BASE}/workspaces/:workspaceId/boards/:boardId/hooks`, () =>
        HttpResponse.json({ message: "boom" }, { status: 500 })
      )
    );
    const r = await getBoardHooks(authorization, workspaceId, boardId);
    expect(r.success).toBe(false);
    expect(r.hooks).toEqual([]);
  });
});

describe("registerHook (extra)", () => {
  it("rejects when no authorization", async () => {
    const r = await registerHook(null, workspaceId, boardId, ["x"], "http://cb");
    expect(r.success).toBe(false);
  });

  it("rejects when callbackUrl missing", async () => {
    const r = await registerHook(authorization, workspaceId, boardId, ["x"], "");
    expect(r.success).toBe(false);
  });

  it("returns success=false when upstream returns 400", async () => {
    server.use(
      http.post(`${API_BASE}/workspaces/:workspaceId/boards/:boardId/hooks`, () =>
        HttpResponse.json({ message: "bad" }, { status: 400 })
      )
    );
    const r = await registerHook(
      authorization, workspaceId, boardId, ["item.created"], "https://cb"
    );
    expect(r.success).toBe(false);
  });
});

describe("unregisterHook (extra)", () => {
  it("returns success=true when no hookId provided", async () => {
    const r = await unregisterHook(authorization, workspaceId, boardId, null);
    expect(r.success).toBe(true);
    expect(r.message).toMatch(/No hook/);
  });

  it("returns success=false on 500", async () => {
    server.use(
      http.delete(
        `${API_BASE}/workspaces/:workspaceId/boards/:boardId/hooks/:hookId`,
        () => HttpResponse.json({ message: "fail" }, { status: 500 })
      )
    );
    const r = await unregisterHook(authorization, workspaceId, boardId, "h-1");
    expect(r.success).toBe(false);
  });
});

describe("registerBoardWebhooks", () => {
  const originalBackendUrl = process.env.BACKEND_URL;
  beforeEach(() => {
    process.env.BACKEND_URL = "http://backend.test";
  });
  afterEach(() => {
    process.env.BACKEND_URL = originalBackendUrl;
  });

  it("rejects without authorization", async () => {
    const r = await registerBoardWebhooks(null, workspaceId, boardId);
    expect(r.success).toBe(false);
  });

  it("deletes existing hooks and creates a new one (default MSW handlers)", async () => {
    server.use(
      http.get(`${API_BASE}/workspaces/:workspaceId/boards/:boardId/hooks`, () =>
        HttpResponse.json([
          { id: "old-hook", url: "http://old", events: [] },
        ])
      )
    );
    const r = await registerBoardWebhooks(authorization, workspaceId, boardId);
    expect(r.success).toBe(true);
    expect(r.hookId).toBe("hook_test_1");
  });
});

describe("unregisterBoardWebhooks", () => {
  it("returns early when no hookId is provided", async () => {
    const r = await unregisterBoardWebhooks(authorization, workspaceId, boardId, null);
    expect(r.success).toBe(true);
    expect(r.message).toMatch(/No hook/);
  });

  it("delegates to unregisterHook and returns success on 200", async () => {
    const r = await unregisterBoardWebhooks(authorization, workspaceId, boardId, "hook-1");
    expect(r.success).toBe(true);
    expect(r.hookId).toBe("hook-1");
  });
});
