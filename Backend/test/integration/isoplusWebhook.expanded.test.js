import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { http, HttpResponse } from "msw";
import { server } from "../msw/server.js";
import { createApp } from "../../src/app.js";
import Board from "../../src/models/Board.js";
import Item from "../../src/models/Item.js";

const app = createApp();
const API_BASE = "https://app.isoplus.online/api/v2";

beforeEach(() => {
  process.env.PERSONAL_ACCESS_TOKEN = "PAT-test";
});

describe("POST /api/webhooks/isoplus — item.created", () => {
  it("creates an Item document when the ISO+ API returns the item", async () => {
    await Board.create({
      boardId: "b-iso-1",
      name: "Iso board",
      workspaceId: "ws-iso-1",
      syncData: true,
    });

    server.use(
      http.get(
        `${API_BASE}/workspaces/:workspaceId/boards/:boardId/items/:itemId`,
        ({ params }) =>
          HttpResponse.json({
            id: params.itemId,
            folder_id: "f-1",
            values: [],
          })
      )
    );

    const res = await request(app)
      .post("/api/webhooks/isoplus")
      .send({
        event: "item.created",
        payload: {
          id: "item-iso-1",
          board_id: "b-iso-1",
          workspace_id: "ws-iso-1",
        },
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const item = await Item.findOne({ itemId: "item-iso-1" });
    expect(item).not.toBeNull();
    expect(item.workspaceId).toBe("ws-iso-1");
    expect(item.boardId).toBe("b-iso-1");
  });

  it("returns 200 success even when the item cannot be fetched anywhere", async () => {
    server.use(
      http.get(
        `${API_BASE}/workspaces/:workspaceId/boards/:boardId/items/:itemId`,
        () => HttpResponse.json({ message: "not found" }, { status: 404 })
      )
    );

    const res = await request(app)
      .post("/api/webhooks/isoplus")
      .send({
        event: "item.created",
        payload: {
          id: "item-missing",
          board_id: "ghost-board",
          workspace_id: "ghost-ws",
        },
      });
    expect(res.status).toBe(200);
  });
});

describe("POST /api/webhooks/isoplus — item.deleted", () => {
  it("removes an existing Item from the database when the board has syncData=true", async () => {
    await Board.create({
      boardId: "b-del",
      name: "Del board",
      workspaceId: "ws-del",
      syncData: true,
    });
    await Item.create({
      workspaceId: "ws-del",
      boardId: "b-del",
      folderId: "f-1",
      itemId: "item-to-delete",
    });

    const res = await request(app)
      .post("/api/webhooks/isoplus")
      .send({
        event: "item.deleted",
        payload: { id: "item-to-delete", board_id: "b-del" },
      });

    expect(res.status).toBe(200);
    const exists = await Item.findOne({ itemId: "item-to-delete" });
    expect(exists).toBeNull();
  });

  it("returns 200 success when item.deleted has no board_id and item is unknown", async () => {
    const res = await request(app)
      .post("/api/webhooks/isoplus")
      .send({
        event: "item.deleted",
        payload: { id: "unknown-item" },
      });
    expect(res.status).toBe(200);
  });
});

describe("POST /api/webhooks/isoplus — value.created/updated", () => {
  it("acknowledges value.created with success 200", async () => {
    const res = await request(app)
      .post("/api/webhooks/isoplus")
      .send({
        event: "value.created",
        payload: { id: "v1", item_id: "i1", attribute_id: "a1" },
      });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it("acknowledges value.updated with success 200", async () => {
    const res = await request(app)
      .post("/api/webhooks/isoplus")
      .send({
        event: "value.updated",
        payload: { id: "v2", item_id: "i2", attribute_id: "a2" },
      });
    expect(res.status).toBe(200);
  });
});
