import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "../../src/app.js";
import PDFLink from "../../src/models/PDFLink.js";

const app = createApp();

describe("PDFLink routes", () => {
  describe("GET /api/pdf-links", () => {
    it("returns 400 when workspaceId missing", async () => {
      const res = await request(app).get("/api/pdf-links");
      expect(res.status).toBe(400);
    });

    it("returns all PDF links for a workspace", async () => {
      await PDFLink.create({
        itemId: "i1", workspaceId: "ws-test", pdfLink: "https://x/1.pdf", type: "invoice",
      });
      await PDFLink.create({
        itemId: "i2", workspaceId: "ws-test", pdfLink: "https://x/2.pdf", type: "quote",
      });
      await PDFLink.create({
        itemId: "i3", workspaceId: "ws-other", pdfLink: "https://x/3.pdf", type: "invoice",
      });

      const res = await request(app).get("/api/pdf-links?workspaceId=ws-test");
      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(2);
    });
  });

  describe("GET /api/pdf-links/:id", () => {
    it("returns 400 if workspaceId is missing", async () => {
      const res = await request(app).get("/api/pdf-links/item-x");
      expect(res.status).toBe(400);
    });

    it("returns documents for a specific item id", async () => {
      await PDFLink.create({
        itemId: "item-a", workspaceId: "ws-x", pdfLink: "https://x/a.pdf", type: "invoice",
      });
      const res = await request(app).get("/api/pdf-links/item-a?workspaceId=ws-x");
      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0].itemId).toBe("item-a");
    });
  });

  describe("POST /api/pdf-links", () => {
    it("creates a new PDF link", async () => {
      const res = await request(app)
        .post("/api/pdf-links")
        .send({
          itemId: "new-item",
          workspaceId: "ws-new",
          pdfLink: "https://example.com/new.pdf",
          SignatureStatus: "Unsigned",
          type: "quote",
        });
      expect(res.status).toBe(201);
      expect(res.body.itemId).toBe("new-item");

      const found = await PDFLink.findOne({ itemId: "new-item" });
      expect(found).not.toBeNull();
    });

    it("returns 400 when required fields are missing", async () => {
      const res = await request(app).post("/api/pdf-links").send({});
      expect(res.status).toBe(400);
    });
  });

  describe("PUT /api/pdf-links", () => {
    it("returns 400 when input is incomplete", async () => {
      const res = await request(app).put("/api/pdf-links").send({});
      expect(res.status).toBe(400);
    });

    it("returns 404 when PDF link is not found", async () => {
      const res = await request(app).put("/api/pdf-links").send({
        workspaceId: "no-such", itemId: "no-such", pdfLink: "https://no.pdf",
      });
      expect(res.status).toBe(404);
    });

    it("soft-deletes the PDFLink by setting isDeleted=true", async () => {
      await PDFLink.create({
        itemId: "del-item",
        workspaceId: "ws-del",
        pdfLink: "https://example.com/del.pdf",
        type: "invoice",
      });

      const res = await request(app).put("/api/pdf-links").send({
        workspaceId: "ws-del",
        itemId: "del-item",
        pdfLink: "https://example.com/del.pdf",
      });

      expect(res.status).toBe(200);
      const refreshed = await PDFLink.findOne({ itemId: "del-item" });
      expect(refreshed.isDeleted).toBe(true);
    });
  });
});
