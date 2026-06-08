import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { createApp } from "../../src/app.js";
import { authenticatedAgent } from "../helpers/auth.js";

const app = createApp();

// Fixed window in the recent past so it never overlaps "now" (which auth/login logs use)
// and is well within the 90-day TTL so the TTL monitor won't remove the fixtures.
const FROM = "2026-05-20T03:00:00.000Z";
const TO = "2026-05-20T04:00:00.000Z";

async function seedLogs() {
  await mongoose.connection.collection("logs").insertMany([
    { message: "before-window", level: "info", timestamp: new Date("2026-05-20T02:00:00.000Z"), metadata: { source: "Test" } },
    { message: "inside-window", level: "warn", timestamp: new Date("2026-05-20T03:15:00.000Z"), metadata: { source: "Test" } },
    { message: "after-window", level: "info", timestamp: new Date("2026-05-20T05:00:00.000Z"), metadata: { source: "Test" } },
  ]);
}

describe("Log routes", () => {
  beforeEach(() => {
    process.env.JWT_SECRET = "test-jwt-secret";
  });

  it("returns 401 when unauthenticated", async () => {
    const res = await request(app).get("/api/log");
    expect(res.status).toBe(401);
  });

  it("filters by from/to time range so a precise window is returned in full", async () => {
    await seedLogs();
    const { agent } = await authenticatedAgent(app);

    const res = await agent.get(`/api/log?from=${FROM}&to=${TO}&source=Test`);
    expect(res.status).toBe(200);

    const messages = res.body.items.map((i) => i.message);
    expect(messages).toContain("inside-window");
    expect(messages).not.toContain("before-window");
    expect(messages).not.toContain("after-window");
  });
});
