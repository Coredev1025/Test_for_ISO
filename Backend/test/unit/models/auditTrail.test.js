import { describe, it, expect } from "vitest";
import AuditTrail from "../../../src/models/AuditTrail.js";

describe("AuditTrail model", () => {
  it("requires workspaceId, action and detail", async () => {
    await expect(AuditTrail.create({})).rejects.toThrow();
    await expect(
      AuditTrail.create({ workspaceId: "ws-1" })
    ).rejects.toThrow();
  });

  it("creates with defaults", async () => {
    const a = await AuditTrail.create({
      workspaceId: "ws-1",
      action: "Login",
      detail: "User signed in",
    });

    expect(a.boardId).toBe("");
    expect(a.userEmail).toBe("");
    expect(a.userIp).toBe("127.0.0.1");
    expect(a.success).toBe(true);
    expect(a.before).toBeNull();
    expect(a.after).toBeNull();
  });

  it("stores structured before/after and metadata", async () => {
    const a = await AuditTrail.create({
      workspaceId: "ws-2",
      action: "UpdateBusiness",
      detail: "name changed",
      before: { name: "Old Co" },
      after: { name: "New Co" },
      metadata: { source: "ui" },
    });

    expect(a.before).toEqual({ name: "Old Co" });
    expect(a.after).toEqual({ name: "New Co" });
    expect(a.metadata.source).toBe("ui");
  });
});
