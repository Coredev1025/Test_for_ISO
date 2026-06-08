import { describe, it, expect, vi, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "../../msw/server.js";
import {
  validateBoard,
  getValidationRulesForLabel,
} from "../../../src/services/sync/validator.js";

const API_BASE = "https://app.isoplus.online/api/v2";

function stubFolders(folders) {
  server.use(
    http.get(`${API_BASE}/workspaces/:workspaceId/boards/:boardId/folders`, () =>
      HttpResponse.json({ data: folders, has_more: false, after: null })
    )
  );
}

describe("getValidationRulesForLabel", () => {
  it("returns specific rules for a known label", () => {
    expect(getValidationRulesForLabel("Quotes").requiredFolders).toContain("Active");
    expect(getValidationRulesForLabel("NDIS").requiredFolders).toContain("Participants");
  });

  it("returns the Default rules for unknown labels", () => {
    expect(getValidationRulesForLabel("Made-up label")).toEqual(
      getValidationRulesForLabel("Default")
    );
  });
});

describe("validateBoard", () => {
  beforeEach(() => {
    process.env.PERSONAL_ACCESS_TOKEN = "PAT-test";
  });

  it("returns isValid=true for the Default label (no rules)", async () => {
    stubFolders([]);
    const r = await validateBoard("ws-1", "b-1", "Default");
    expect(r.isValid).toBe(true);
    expect(r.errors).toEqual([]);
  });

  it("returns isValid=true when all required folders for Quotes exist", async () => {
    stubFolders([
      { id: "f1", name: "Active" },
      { id: "f2", name: "Pending" },
      { id: "f3", name: "Approved" },
      { id: "f4", name: "Rejected" },
    ]);
    const r = await validateBoard("ws-1", "b-1", "Quotes");
    expect(r.isValid).toBe(true);
  });

  it("flags missing required folders", async () => {
    stubFolders([{ id: "f1", name: "Active" }]);
    const r = await validateBoard("ws-1", "b-1", "Quotes");
    expect(r.isValid).toBe(false);
    expect(r.errors).toContain("Missing required folder: Pending");
    expect(r.errors).toContain("Missing required folder: Approved");
    expect(r.errors).toContain("Missing required folder: Rejected");
  });

  it("surfaces unexpected folders as warnings (not errors)", async () => {
    stubFolders([
      { id: "f1", name: "Active" },
      { id: "f2", name: "Pending" },
      { id: "f3", name: "Approved" },
      { id: "f4", name: "Rejected" },
      { id: "f5", name: "Random Extra" },
    ]);
    const r = await validateBoard("ws-1", "b-1", "Quotes");
    expect(r.isValid).toBe(true);
    expect(r.warnings.some((w) => w.includes("Random Extra"))).toBe(true);
  });

  it("returns isValid=false when folder fetch fails", async () => {
    server.use(
      http.get(`${API_BASE}/workspaces/:workspaceId/boards/:boardId/folders`, () =>
        HttpResponse.json({ message: "boom" }, { status: 500 })
      )
    );
    const r = await validateBoard("ws-1", "b-1", "NDIS");
    expect(r.isValid).toBe(false);
    expect(r.errors[0]).toMatch(/Validation failed/);
  });
});
