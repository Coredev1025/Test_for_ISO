import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "../../src/app.js";
import Business from "../../src/models/Business.js";
import { authenticatedAgent } from "../helpers/auth.js";

const app = createApp();

describe("Business routes", () => {
  beforeEach(() => {
    process.env.JWT_SECRET = "test-jwt-secret";
  });

  describe("Unauthenticated access", () => {
    it("GET /api/business/profile returns 401 without session", async () => {
      const res = await request(app).get("/api/business/profile?workspaceId=ws-1");
      expect(res.status).toBe(401);
    });

    it("PUT /api/business/profile returns 401 without session", async () => {
      const res = await request(app)
        .put("/api/business/profile")
        .field("name", "Acme");
      expect(res.status).toBe(401);
    });
  });

  describe("GET /api/business/profile (authenticated)", () => {
    it("returns 400 when workspaceId is missing", async () => {
      const { agent } = await authenticatedAgent(app);
      const res = await agent.get("/api/business/profile");
      expect(res.status).toBe(400);
    });

    it("returns 404 when business is not found", async () => {
      const { agent } = await authenticatedAgent(app);
      const res = await agent.get("/api/business/profile?workspaceId=does-not-exist");
      expect(res.status).toBe(404);
    });

    it("returns the business profile when it exists", async () => {
      await Business.create({
        workspaceId: "ws-profile",
        name: "Acme Co",
        email: "biz@acme.com",
      });
      const { agent } = await authenticatedAgent(app);
      const res = await agent.get("/api/business/profile?workspaceId=ws-profile");
      expect(res.status).toBe(200);
      expect(res.body.name).toBe("Acme Co");
    });
  });

  describe("PUT /api/business/profile (authenticated)", () => {
    it("returns 400 when validation fails (missing name)", async () => {
      const { agent } = await authenticatedAgent(app);
      const res = await agent
        .put("/api/business/profile")
        .field("workspaceId", "ws-x")
        .field("phone", "bad-phone-format");
      expect(res.status).toBe(400);
      expect(res.body.status).toBe("error");
      expect(Array.isArray(res.body.errors)).toBe(true);
    });
  });
});
