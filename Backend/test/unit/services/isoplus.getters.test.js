import { describe, it, expect, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "../../msw/server.js";
import {
  listWorkspacesForAuthorization,
  getBoard,
  getFolder,
  getViewsById,
  getMember,
} from "../../../src/services/isoplus.js";

const API_BASE = "https://app.isoplus.online/api/v2";

beforeEach(() => {
  process.env.PERSONAL_ACCESS_TOKEN = "PAT-test";
});

describe("listWorkspacesForAuthorization", () => {
  it("collects workspaces across pages", async () => {
    let call = 0;
    server.use(
      http.get(`${API_BASE}/workspaces`, () => {
        call++;
        if (call === 1) {
          return HttpResponse.json({
            data: [{ id: "ws-1", name: "First" }],
            has_more: true,
            after: "cursor-1",
          });
        }
        return HttpResponse.json({
          data: [{ id: "ws-2", name: "Second" }],
          has_more: false,
          after: null,
        });
      })
    );

    const result = await listWorkspacesForAuthorization("Bearer x");
    expect(result.status).toBe(200);
    expect(result.workspaces).toHaveLength(2);
    expect(result.workspaces.map((w) => w.id)).toEqual(["ws-1", "ws-2"]);
  });

  it("returns {status: 500} when the upstream throws", async () => {
    server.use(
      http.get(`${API_BASE}/workspaces`, () => HttpResponse.error())
    );
    const result = await listWorkspacesForAuthorization("Bearer x");
    expect(result.status).toBe(500);
    expect(result.workspaces).toEqual([]);
  });
});

describe("getBoard", () => {
  it("returns 200 with paginated boards", async () => {
    server.use(
      http.get(`${API_BASE}/workspaces/:workspaceId/boards`, () =>
        HttpResponse.json({
          data: [{ id: "b-1", name: "Ops" }],
          has_more: false,
          after: null,
        })
      )
    );
    const r = await getBoard("Bearer x", "ws-1");
    expect(r.status).toBe(200);
    expect(r.board).toHaveLength(1);
    expect(r.board[0].id).toBe("b-1");
  });
});

describe("getFolder", () => {
  it("returns paginated folders", async () => {
    server.use(
      http.get(
        `${API_BASE}/workspaces/:workspaceId/boards/:boardId/folders`,
        () =>
          HttpResponse.json({
            data: [{ id: "f-1", name: "Folder 1" }],
            has_more: false,
            after: null,
          })
      )
    );
    const r = await getFolder("ws-1", "b-1");
    expect(r.status).toBe(200);
    expect(r.folder).toHaveLength(1);
  });
});

describe("getViewsById", () => {
  it("returns view data on 200", async () => {
    server.use(
      http.get(
        `${API_BASE}/workspaces/:workspaceId/boards/:boardId/views/:viewId`,
        () => HttpResponse.json({ id: "v-1", name: "My view" })
      )
    );
    const r = await getViewsById("Bearer x", "ws-1", "b-1", "v-1");
    expect(r.id).toBe("v-1");
  });

  it("returns error payload on upstream failure", async () => {
    server.use(
      http.get(
        `${API_BASE}/workspaces/:workspaceId/boards/:boardId/views/:viewId`,
        () => HttpResponse.json({ message: "no" }, { status: 500 })
      )
    );
    const r = await getViewsById("Bearer x", "ws-1", "b-1", "v-1");
    expect(r.status).toBe(500);
  });
});

describe("getMember", () => {
  it("collects members across pages", async () => {
    server.use(
      http.get(`${API_BASE}/workspaces/:workspaceId/members`, () =>
        HttpResponse.json({
          data: [{ id: "u-1", email: "a@example.com" }],
          has_more: false,
          after: null,
        })
      )
    );
    const r = await getMember("Bearer x", "ws-1");
    expect(r.status).toBe(200);
    expect(r.members[0].id).toBe("u-1");
  });
});
