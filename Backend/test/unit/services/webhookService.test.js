import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "../../msw/server.js";
import {
  getBoardHooks,
  registerHook,
  unregisterHook,
} from "../../../src/services/webhookService.js";

describe("webhookService", () => {
  const authorization = "Bearer token";
  const workspaceId = "workspace_1";
  const boardId = "board_1";

  it("registerHook returns created hook details", async () => {
    const result = await registerHook(
      authorization,
      workspaceId,
      boardId,
      ["item.created"],
      "https://example.com/callback"
    );

    expect(result.success).toBe(true);
    expect(result.hookId).toBe("hook_test_1");
    expect(result.secret).toBe("secret_test");
  });

  it("getBoardHooks handles 404 as empty set", async () => {
    server.use(
      http.get(
        "https://app.isoplus.online/api/v2/workspaces/:workspaceId/boards/:boardId/hooks",
        () => HttpResponse.json({ message: "not found" }, { status: 404 })
      )
    );

    const result = await getBoardHooks(authorization, workspaceId, boardId);
    expect(result).toEqual({ success: true, hooks: [] });
  });

  it("unregisterHook treats 404 as success", async () => {
    server.use(
      http.delete(
        "https://app.isoplus.online/api/v2/workspaces/:workspaceId/boards/:boardId/hooks/:hookId",
        () => HttpResponse.json({ message: "not found" }, { status: 404 })
      )
    );

    const result = await unregisterHook(authorization, workspaceId, boardId, "missing");
    expect(result.success).toBe(true);
  });
});
