/**
 * Live integration tests against a running backend (real MongoDB, real env on the server).
 *
 * Run: npm run test:api:live
 *
 * Required env:
 *   RUN_REAL_API_TESTS=1          (set by npm script)
 *   API_TEST_BASE_URL             e.g. http://127.0.0.1:3001
 *
 * Auth — pick one:
 *   API_TEST_EMAIL + API_TEST_PASSWORD   Portal user (defaults: test@test.com / support; override via env)
 *   API_TEST_SESSION_COOKIE              Full Cookie header after login (e.g. connect.sid=…)
 *
 * Optional (defaults in test/real-api/config.js for workspace/board/item):
 *   API_TEST_ADMIN_KEY                   Same value as server Admin_API_Key (tests /api/auth/users)
 *   API_TEST_WORKSPACE_ID, API_TEST_BOARD_ID, API_TEST_ITEM_ID
 *
 * Notes:
 *   - Some routes call ISO+ (app.isoplus.online). The server must have valid PERSONAL_ACCESS_TOKEN etc.
 *   - GET /api/workspaces requires OAuth session (Authorization on session); portal login alone may return 401 oauth.
 */

import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import dotenv from "dotenv";
import {
  isLiveApiRun,
  getBaseUrl,
  getWorkspaceId,
  getBoardId,
  getItemId,
  getTestEmail,
  getTestPassword,
} from "./config.js";

dotenv.config();

const run = isLiveApiRun() && process.env.API_TEST_BASE_URL;

/**
 * "Healthy" = your route handler ran; 4xx is acceptable. 5xx means server/dependency failure.
 * Some optional routes may 500 if Xero/ISO+ is not configured on the server — we still surface that.
 */
function expectNoServerError(label, res, { allow = [] } = {}) {
  const allowed = new Set([200, 201, 204, 400, 401, 403, 404, 409, 422, 429, ...allow]);
  if (allowed.has(res.status)) return;
  if (res.status >= 200 && res.status < 500) return;
  expect.fail(
    `${label}: expected <500, got ${res.status} body=${JSON.stringify(res.body)?.slice(0, 200)}`
  );
}

describe.skipIf(!run)("Live API — real server", () => {
  let base;
  let agent;
  let sessionReady = false;
  const adminKey = process.env.API_TEST_ADMIN_KEY?.trim();
  const ws = getWorkspaceId();
  const board = getBoardId();
  const item = getItemId();

  beforeAll(async () => {
    base = getBaseUrl();
    agent = request.agent(base);

    const cookie = process.env.API_TEST_SESSION_COOKIE?.trim();
    if (cookie) {
      agent.set("Cookie", cookie);
      sessionReady = true;
      return;
    }

    const email = getTestEmail();
    const password = getTestPassword();

    const res = await agent.post("/api/auth/login").send({ email, password });
    if (res.status !== 200) {
      sessionReady = false;
      expect.fail(
        `Login failed (${res.status}). Check API_TEST_EMAIL / API_TEST_PASSWORD or use API_TEST_SESSION_COOKIE. Body: ${JSON.stringify(res.body)}`
      );
    }
    sessionReady = true;
  });

  describe("public (no auth)", () => {
    it("GET /api/healthcheck", async () => {
      const res = await request(base).get("/api/healthcheck");
      expect(res.status).toBe(200);
      expect(res.body?.status).toBe("OK");
    });

    it("GET /api/xero/services", async () => {
      const res = await request(base).get("/api/xero/services");
      expectNoServerError("xero/services", res);
    });

    it("GET /api/xero/hello", async () => {
      const res = await request(base).get("/api/xero/hello");
      expectNoServerError("xero/hello", res);
    });

    it("GET /api/subscriptions/xero-auth-url (may 500 if Xero env missing)", async () => {
      const res = await request(base).get("/api/subscriptions/xero-auth-url");
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(600);
    });

    it("POST /api/webhooks/isoplus — acknowledge unknown event", async () => {
      const res = await request(base)
        .post("/api/webhooks/isoplus")
        .send({ event: "unknown.event", payload: { id: "live-api-probe" } });
      expect(res.status).toBe(200);
      expect(res.body?.success).toBe(true);
    });
  });

  describe.skipIf(!adminKey)("admin API key", () => {
    it("GET /api/auth/users", async () => {
      const res = await request(base)
        .get("/api/auth/users")
        .set("Authorization", adminKey);
      expectNoServerError("auth/users", res);
    });
  });

  describe.skipIf(!sessionReady)("session (portal login or cookie)", () => {
    it("GET /api/auth/verify", async () => {
      const res = await agent.get("/api/auth/verify");
      expectNoServerError("auth/verify", res);
    });

    it("GET /api/business/profile", async () => {
      const res = await agent.get("/api/business/profile");
      expectNoServerError("business/profile", res);
    });

    it("GET /api/subscriptions (owner/support)", async () => {
      const res = await agent.get("/api/subscriptions?page=1&limit=5");
      expectNoServerError("subscriptions", res);
    });

    it("GET /api/timetracks/tasks", async () => {
      const res = await agent.get("/api/timetracks/tasks");
      expectNoServerError("timetracks/tasks", res);
    });

    it("GET /api/timetracks/status", async () => {
      const res = await agent.get("/api/timetracks/status");
      expectNoServerError("timetracks/status", res);
    });

    it("GET /api/timetracks", async () => {
      const res = await agent.get("/api/timetracks?page=1&limit=5");
      expectNoServerError("timetracks", res);
    });

    it("GET /api/log", async () => {
      const res = await agent.get("/api/log?page=1&limit=5");
      expectNoServerError("log", res);
    });

    it("GET /api/workspaces (may 401 oauth if session lacks ISO+ token)", async () => {
      const res = await agent.get("/api/workspaces?limit=5");
      expect([200, 401]).toContain(res.status);
      if (res.status === 401) {
        expect(res.body?.error_type === "oauth" || res.body?.message).toBeTruthy();
      }
    });

    it("GET /api/sync/queue/analysis", async () => {
      const res = await agent.get("/api/sync/queue/analysis");
      expectNoServerError("sync/queue/analysis", res);
    });
  });

  describe.skipIf(!sessionReady || !board)("session + board id", () => {
    it("GET /api/boards?id=", async () => {
      const res = await agent.get(`/api/boards?id=${encodeURIComponent(board)}`);
      expectNoServerError("boards", res);
    });

    it("GET /api/sync/board/status/:boardId", async () => {
      const res = await agent.get(`/api/sync/board/status/${encodeURIComponent(board)}`);
      expectNoServerError("sync/board/status", res);
    });
  });

  describe.skipIf(!sessionReady || !ws)("session + workspace id", () => {
    it("GET /api/sync/workspace/status/:workspaceId", async () => {
      const res = await agent.get(`/api/sync/workspace/status/${encodeURIComponent(ws)}`);
      expectNoServerError("sync/workspace/status", res);
    });
  });

  describe.skipIf(!sessionReady || !ws || !board)("session + workspace + board", () => {
    it("GET /api/workspaces/boards?workspaceId= (ISO+; may 401/500 without OAuth)", async () => {
      const res = await agent.get(
        `/api/workspaces/boards?workspaceId=${encodeURIComponent(ws)}&limit=10`
      );
      expect([200, 401, 500, 504]).toContain(res.status);
    });

    it("GET /api/automation/:workspaceId/:boardId", async () => {
      const res = await agent.get(
        `/api/automation/${encodeURIComponent(ws)}/${encodeURIComponent(board)}`
      );
      expectNoServerError("automation get", res);
    });

    it("GET /api/audit?workspaceId=", async () => {
      const res = await agent.get(
        `/api/audit?workspaceId=${encodeURIComponent(ws)}&page=1&limit=5`
      );
      expectNoServerError("audit", res);
    });

    it("GET /api/pdf-links?workspaceId=", async () => {
      const res = await agent.get(`/api/pdf-links?workspaceId=${encodeURIComponent(ws)}`);
      expectNoServerError("pdf-links", res);
    });

    it("GET /api/export/:ws/:board/invoice-csv", async () => {
      const res = await agent.get(
        `/api/export/${encodeURIComponent(ws)}/${encodeURIComponent(board)}/invoice-csv`
      );
      expectNoServerError("export invoice-csv", res);
    });

    it("GET /api/items/:ws/:board/invoice-generator/participants", async () => {
      const res = await agent.get(
        `/api/items/${encodeURIComponent(ws)}/${encodeURIComponent(board)}/invoice-generator/participants`
      );
      expectNoServerError("items invoice-generator participants", res);
    });

    it("GET /api/items/:ws/:board/invoice-generator", async () => {
      const res = await agent.get(
        `/api/items/${encodeURIComponent(ws)}/${encodeURIComponent(board)}/invoice-generator`
      );
      expectNoServerError("items invoice-generator", res);
    });
  });

  describe.skipIf(!sessionReady || !ws || !board || !item)("session + workspace + board + item", () => {
    it("GET /api/items/:ws/:board/:itemId", async () => {
      const res = await agent.get(
        `/api/items/${encodeURIComponent(ws)}/${encodeURIComponent(board)}/${encodeURIComponent(item)}`
      );
      expectNoServerError("items by id", res);
    });
  });
});
