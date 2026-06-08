import { describe, it, expect } from "vitest";
import { logAuditTrail } from "../../../src/utils/auditLogger.js";
import AuditTrail from "../../../src/models/AuditTrail.js";

describe("logAuditTrail", () => {
  it("creates an AuditTrail document for a valid call", async () => {
    await logAuditTrail({
      workspaceId: "ws-1",
      action: "TestAction",
      detail: "Hello world",
    });
    const docs = await AuditTrail.find({ workspaceId: "ws-1" });
    expect(docs).toHaveLength(1);
    expect(docs[0].action).toBe("TestAction");
    expect(docs[0].detail).toBe("Hello world");
  });

  it("stringifies object detail", async () => {
    await logAuditTrail({
      workspaceId: "ws-2",
      action: "Object",
      detail: { foo: "bar" },
    });
    const doc = await AuditTrail.findOne({ workspaceId: "ws-2" });
    expect(doc.detail).toBe('{"foo":"bar"}');
  });

  it("falls back to action when detail is empty", async () => {
    await logAuditTrail({
      workspaceId: "ws-3",
      action: "Fallback",
      detail: "",
    });
    const doc = await AuditTrail.findOne({ workspaceId: "ws-3" });
    expect(doc.detail).toBe("Fallback");
  });

  it("does not throw when invalid params are passed (logs internally)", async () => {
    await expect(
      logAuditTrail({ workspaceId: "", action: "" })
    ).resolves.toBeUndefined();
  });

  it("truncates very long errorMessage and errorStack", async () => {
    const huge = "x".repeat(20000);
    await logAuditTrail({
      workspaceId: "ws-4",
      action: "TruncTest",
      detail: "ok",
      errorMessage: huge,
      errorStack: huge,
    });
    const doc = await AuditTrail.findOne({ workspaceId: "ws-4" });
    expect(doc.errorMessage.length).toBeLessThanOrEqual(4000);
    expect(doc.errorStack.length).toBeLessThanOrEqual(8000);
  });

  it("uses req context when provided", async () => {
    const req = {
      requestId: "req-id-123",
      method: "POST",
      originalUrl: "/api/test",
      user: { email: "alice@example.com", userId: "u-1", role: "owner" },
    };
    await logAuditTrail({
      workspaceId: "ws-5",
      action: "Contextual",
      detail: "with req",
      req,
    });
    const doc = await AuditTrail.findOne({ workspaceId: "ws-5" });
    expect(doc.requestId).toBe("req-id-123");
    expect(doc.method).toBe("POST");
    expect(doc.userEmail).toBe("alice@example.com");
  });
});
