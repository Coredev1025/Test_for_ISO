import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import mongoose from "mongoose";
import { server } from "../../msw/server.js";
import { setIntegrationMessage } from "../../../src/services/isoplus.js";
import Board from "../../../src/models/Board.js";

const API_BASE = "https://app.isoplus.online/api/v2";

async function createBoard(boardId, attributeId = null) {
  return Board.create({
    boardId,
    name: "Test Board",
    workspaceId: "ws1",
    label: "Test Board",
    attribute: attributeId ? { id: attributeId } : undefined,
  });
}

describe("setIntegrationMessage", () => {
  it("returns true and calls the ISO+ API when board has attribute.id", async () => {
    await createBoard("board1", "attr-uuid-1234");

    let capturedAttributeId;
    server.use(
      http.put(
        `${API_BASE}/workspaces/:workspaceId/boards/:boardId/items/:itemId`,
        async ({ request }) => {
          const body = await request.json();
          capturedAttributeId = body.values?.[0]?.attribute_id;
          return HttpResponse.json({ ok: true });
        }
      )
    );

    const result = await setIntegrationMessage("ws1", "board1", "item1", "Running...");

    expect(result).toBe(true);
    expect(capturedAttributeId).toBe("attr-uuid-1234");
  });

  it("falls back to INTEGRATION_MESSAGE_ATTRIBUTE_ID env var when board has no attribute.id", async () => {
    await createBoard("board-no-attr");
    process.env.INTEGRATION_MESSAGE_ATTRIBUTE_ID = "env-attr-5678";

    let capturedAttributeId;
    server.use(
      http.put(
        `${API_BASE}/workspaces/:workspaceId/boards/:boardId/items/:itemId`,
        async ({ request }) => {
          const body = await request.json();
          capturedAttributeId = body.values?.[0]?.attribute_id;
          return HttpResponse.json({ ok: true });
        }
      )
    );

    const result = await setIntegrationMessage("ws1", "board-no-attr", "item1", "Done");

    expect(result).toBe(true);
    expect(capturedAttributeId).toBe("env-attr-5678");

    delete process.env.INTEGRATION_MESSAGE_ATTRIBUTE_ID;
  });

  it("falls back to hardcoded default UUID when board and env var are both missing", async () => {
    await createBoard("board-no-attr-2");
    delete process.env.INTEGRATION_MESSAGE_ATTRIBUTE_ID;

    let capturedAttributeId;
    server.use(
      http.put(
        `${API_BASE}/workspaces/:workspaceId/boards/:boardId/items/:itemId`,
        async ({ request }) => {
          const body = await request.json();
          capturedAttributeId = body.values?.[0]?.attribute_id;
          return HttpResponse.json({ ok: true });
        }
      )
    );

    const result = await setIntegrationMessage("ws1", "board-no-attr-2", "item1", "Error");

    expect(result).toBe(true);
    expect(capturedAttributeId).toBe("b84bf475-b4f7-4e35-891a-72c24631468f");
  });

  it("returns true and falls back to default attribute when board is missing entirely", async () => {
    server.use(
      http.put(
        `${API_BASE}/workspaces/:workspaceId/boards/:boardId/items/:itemId`,
        async () => HttpResponse.json({ ok: true })
      )
    );

    const result = await setIntegrationMessage("ws-none", "board-ghost", "item1", "test");
    expect(result).toBe(true);
  });

  it("returns false and does not throw when the ISO+ API responds with 404", async () => {
    await createBoard("board2", "attr-abc");

    server.use(
      http.put(
        `${API_BASE}/workspaces/:workspaceId/boards/:boardId/items/:itemId`,
        () => HttpResponse.json({ message: "Not Found" }, { status: 404 })
      )
    );

    const result = await setIntegrationMessage("ws1", "board2", "no-such-item", "test");
    expect(result).toBe(false);
  });
});
