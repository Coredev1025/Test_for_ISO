import { describe, it, expect } from "vitest";
import request from "supertest";
import { http, HttpResponse } from "msw";
import { server } from "../../msw/server.js";
import { createApp } from "../../../src/app.js";
import Business from "../../../src/models/Business.js";

const app = createApp();

const API_BASE = "https://app.isoplus.online/api/v2";

function stubIsoPlusItemPut() {
  server.use(
    http.put(
      `${API_BASE}/workspaces/:workspaceId/boards/:boardId/items/:itemId`,
      () => HttpResponse.json({ ok: true })
    )
  );
}

describe("getValidatedBusiness (upsert behaviour)", () => {
  it("auto-creates a Business document when none exists for the workspace", async () => {
    stubIsoPlusItemPut();

    await request(app)
      .post("/api/pdf/ws-new/board1/quote")
      .send({ items: [{ id: "item1", values: {} }] });

    const created = await Business.findOne({ workspaceId: "ws-new" });
    expect(created).not.toBeNull();
    expect(created.workspaceId).toBe("ws-new");
  });

  it("returns the existing Business document without overwriting it", async () => {
    stubIsoPlusItemPut();

    await Business.create({
      workspaceId: "ws-existing",
      name: "Existing Co",
      documentNumbering: {
        quote: { prefix: "Q-", nextNumber: 42 },
      },
    });

    await request(app)
      .post("/api/pdf/ws-existing/board1/quote")
      .send({ items: [{ id: "item1", values: {} }] });

    const found = await Business.findOne({ workspaceId: "ws-existing" });
    expect(found.name).toBe("Existing Co");
    expect(found.documentNumbering.quote.nextNumber).toBe(42);
  });

  it("does not expose a 500 when Business is missing — responds 200", async () => {
    stubIsoPlusItemPut();

    const res = await request(app)
      .post("/api/pdf/ws-brand-new/board1/quote")
      .send({ items: [{ id: "item1", values: {} }] });

    expect(res.status).toBe(200);
  });
});

describe("PDF route outer-catch fallback — setIntegrationMessage per item", () => {
  it("notifies each item via setIntegrationMessage when validateRequestParams throws (no items)", async () => {
    stubIsoPlusItemPut();

    const res = await request(app)
      .post("/api/pdf/ws1/board1/quote")
      .send({ items: [] });

    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/no items/i);
  });
});
