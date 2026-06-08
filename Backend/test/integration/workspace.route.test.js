import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { http, HttpResponse } from "msw";
import { server } from "../msw/server.js";
import { createApp } from "../../src/app.js";
import { authenticatedAgent } from "../helpers/auth.js";

const app = createApp();
const API_BASE = "https://app.isoplus.online/api/v2";

describe("Workspace routes", () => {
  beforeEach(() => {
    process.env.JWT_SECRET = "test-jwt-secret";
    process.env.PERSONAL_ACCESS_TOKEN = "PAT-test";
  });

  describe("Unauthenticated", () => {
    it("GET /api/workspaces returns 401 without session", async () => {
      const res = await request(app).get("/api/workspaces");
      expect(res.status).toBe(401);
    });
    it("GET /api/workspaces/boards returns 401 without session", async () => {
      const res = await request(app).get("/api/workspaces/boards");
      expect(res.status).toBe(401);
    });
  });

  describe("GET /api/workspaces/boards (authenticated)", () => {
    it("returns 400 when workspaceId missing", async () => {
      const { agent } = await authenticatedAgent(app);
      const res = await agent.get("/api/workspaces/boards");
      expect(res.status).toBe(400);
    });
  });

  describe("POST /api/workspaces (authenticated)", () => {
    it("creates a Workspace document", async () => {
      const { agent, user } = await authenticatedAgent(app);
      const res = await agent.post("/api/workspaces").send({
        name: "My Workspace",
        businessId: new mongoose.Types.ObjectId().toString(),
      });
      expect([200, 201]).toContain(res.status);
    });
  });
});
