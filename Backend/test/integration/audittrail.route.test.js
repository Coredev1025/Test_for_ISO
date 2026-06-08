import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { createApp } from "../../src/app.js";
import AuditTrail from "../../src/models/AuditTrail.js";
import { authenticatedAgent } from "../helpers/auth.js";

const app = createApp();

describe("AuditTrail routes", () => {
  beforeEach(() => {
    process.env.JWT_SECRET = "test-jwt-secret";
  });

  describe("Unauthenticated", () => {
    it("GET /api/audit returns 401", async () => {
      const res = await request(app).get("/api/audit");
      expect(res.status).toBe(401);
    });
  });

  describe("GET /api/audit", () => {
    it("returns 400 when workspaceId missing", async () => {
      const { agent } = await authenticatedAgent(app);
      const res = await agent.get("/api/audit");
      expect(res.status).toBe(400);
    });

    it("paginates and sorts by createdAt desc by default", async () => {
      await AuditTrail.create({ workspaceId: "ws-aud", action: "A1", detail: "d1" });
      await new Promise((r) => setTimeout(r, 5));
      await AuditTrail.create({ workspaceId: "ws-aud", action: "A2", detail: "d2" });

      const { agent } = await authenticatedAgent(app);
      const res = await agent.get("/api/audit?workspaceId=ws-aud");
      expect(res.status).toBe(200);
      expect(res.body.items[0].action).toBe("A2"); // newest first
      expect(res.body.total).toBe(2);
      expect(res.body.totalPages).toBe(1);
    });

    it("accepts a custom sortBy if it is in the allowlist", async () => {
      await AuditTrail.create({ workspaceId: "ws-srt", action: "AAA", detail: "d" });
      await AuditTrail.create({ workspaceId: "ws-srt", action: "BBB", detail: "d" });

      const { agent } = await authenticatedAgent(app);
      const res = await agent.get(
        "/api/audit?workspaceId=ws-srt&sortBy=action&sortOrder=asc"
      );
      expect(res.body.items[0].action).toBe("AAA");
    });

    it("falls back to createdAt when sortBy is not allow-listed", async () => {
      await AuditTrail.create({ workspaceId: "ws-bad", action: "X", detail: "d" });
      const { agent } = await authenticatedAgent(app);
      const res = await agent.get(
        "/api/audit?workspaceId=ws-bad&sortBy=evilField"
      );
      expect(res.status).toBe(200);
    });
  });

  describe("POST /api/audit", () => {
    it("creates an audit trail", async () => {
      const { agent } = await authenticatedAgent(app);
      const res = await agent.post("/api/audit").send({
        workspaceId: "ws-post",
        action: "ManualLog",
        detail: "user triggered",
      });
      expect(res.status).toBe(201);
      expect(res.body.action).toBe("ManualLog");
    });

    it("returns 400 when fields are missing", async () => {
      const { agent } = await authenticatedAgent(app);
      const res = await agent.post("/api/audit").send({ workspaceId: "ws-post" });
      expect(res.status).toBe(400);
    });
  });

  describe("PUT /api/audit/:id", () => {
    it("returns 400 when id/workspaceId missing", async () => {
      const { agent } = await authenticatedAgent(app);
      const res = await agent.put("/api/audit/" + new mongoose.Types.ObjectId());
      expect(res.status).toBe(400);
    });

    it("returns 404 when audit trail not found", async () => {
      const { agent } = await authenticatedAgent(app);
      const res = await agent
        .put(`/api/audit/${new mongoose.Types.ObjectId()}`)
        .send({ workspaceId: "ws-x" });
      expect(res.status).toBe(404);
    });

    it("updates an existing audit trail", async () => {
      const doc = await AuditTrail.create({
        workspaceId: "ws-upd",
        action: "Old",
        detail: "old detail",
      });
      const { agent } = await authenticatedAgent(app);
      const res = await agent.put(`/api/audit/${doc._id}`).send({
        workspaceId: "ws-upd",
        action: "Updated",
        detail: "new detail",
      });
      expect(res.status).toBe(200);
      expect(res.body.action).toBe("Updated");
    });
  });
});
