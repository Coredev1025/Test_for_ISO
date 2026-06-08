import { describe, it, expect } from "vitest";
import request from "supertest";
import { createApp } from "../../src/app.js";

const app = createApp();

describe("POST /api/webhooks/isoplus", () => {
  it("returns 400 for missing event/payload", async () => {
    const res = await request(app).post("/api/webhooks/isoplus").send({});

    expect(res.status).toBe(400);
    expect(res.body).toEqual(
      expect.objectContaining({
        success: false,
        message: "Invalid hook payload",
      })
    );
  });

  it("acknowledges unknown events with 200", async () => {
    const res = await request(app)
      .post("/api/webhooks/isoplus")
      .send({ event: "unknown.event", payload: { id: "x" } });

    expect(res.status).toBe(200);
    expect(res.body).toEqual(
      expect.objectContaining({
        success: true,
        message: "Event acknowledged",
      })
    );
  });

  it("processes lightweight events (comment.created) with 200", async () => {
    const res = await request(app)
      .post("/api/webhooks/isoplus")
      .send({ event: "comment.created", payload: { id: "c1", item_id: "i1" } });

    expect(res.status).toBe(200);
    expect(res.body).toEqual(
      expect.objectContaining({
        success: true,
        message: "Hook processed successfully",
      })
    );
  });
});

