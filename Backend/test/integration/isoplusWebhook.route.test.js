import { describe, it, expect } from "vitest";
import request from "supertest";
import { createApp } from "../../src/app.js";

const app = createApp();

describe("POST /api/webhooks/isoplus (additional events)", () => {
  it("returns 400 on missing event/payload", async () => {
    const res = await request(app).post("/api/webhooks/isoplus").send({});
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it("acknowledges unknown event types with 200", async () => {
    const res = await request(app)
      .post("/api/webhooks/isoplus")
      .send({ event: "ridiculous.unknown", payload: { id: "p" } });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Event acknowledged");
  });

  it("handles comment.created with success", async () => {
    const res = await request(app)
      .post("/api/webhooks/isoplus")
      .send({ event: "comment.created", payload: { id: "c1", item_id: "i1" } });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it("handles comment.updated with success", async () => {
    const res = await request(app)
      .post("/api/webhooks/isoplus")
      .send({ event: "comment.updated", payload: { id: "c2", item_id: "i2" } });
    expect(res.status).toBe(200);
  });

  it("handles item.deleted with success even for unknown items", async () => {
    const res = await request(app)
      .post("/api/webhooks/isoplus")
      .send({ event: "item.deleted", payload: { id: "never-seen" } });
    expect(res.status).toBe(200);
  });

  it("returns 200 even when a handler throws (errors are swallowed)", async () => {
    const res = await request(app)
      .post("/api/webhooks/isoplus")
      .send({
        event: "item.created",
        payload: { id: "with-broken-data", board: { id: "no-such-board" } },
      });
    expect(res.status).toBe(200);
  });
});
