import { describe, it, expect } from "vitest";
import Business from "../../../src/models/Business.js";

describe("Business model", () => {
  it("creates a Business with default documentNumbering", async () => {
    const business = await Business.create({
      workspaceId: "ws-1",
      name: "Acme Co",
    });

    expect(business.workspaceId).toBe("ws-1");
    expect(business.name).toBe("Acme Co");
    expect(business.xeroIntegrated).toBe(false);
    expect(business.xeroAuthStatus).toBe("ok");
    expect(business.documentNumbering.invoice.prefix).toBe("INV-");
    expect(business.documentNumbering.invoice.nextNumber).toBe(1000);
    expect(business.documentNumbering.purchaseOrder.prefix).toBe("PO-");
    expect(business.documentNumbering.purchaseOrder.nextNumber).toBe(1000);
    expect(business.documentNumbering.quote.prefix).toBe("QT-");
    expect(business.documentNumbering.quote.nextNumber).toBe(1000);
  });

  it("respects custom documentNumbering on create", async () => {
    const business = await Business.create({
      workspaceId: "ws-2",
      documentNumbering: {
        invoice: { prefix: "ACME-INV-", nextNumber: 5000 },
      },
    });

    expect(business.documentNumbering.invoice.prefix).toBe("ACME-INV-");
    expect(business.documentNumbering.invoice.nextNumber).toBe(5000);
    expect(business.documentNumbering.purchaseOrder.prefix).toBe("PO-");
  });

  it("rejects invalid xeroAuthStatus enum values", async () => {
    await expect(
      Business.create({
        workspaceId: "ws-3",
        xeroAuthStatus: "broken",
      })
    ).rejects.toThrow();
  });

  it("stores nested address object", async () => {
    const business = await Business.create({
      workspaceId: "ws-4",
      address: {
        street: "1 King St",
        country: "AU",
        suburb: "Sydney",
        state: "NSW",
        postcode: "2000",
      },
    });

    expect(business.address.street).toBe("1 King St");
    expect(business.address.postcode).toBe("2000");
  });

  it("accepts xeroConnectionLogs subdocuments", async () => {
    const business = await Business.create({
      workspaceId: "ws-5",
      xeroConnectionLogs: [
        { outcome: "success", level: "INFO", message: "Connected" },
        { outcome: "failure", level: "ERROR", message: "Token expired" },
      ],
    });

    expect(business.xeroConnectionLogs).toHaveLength(2);
    expect(business.xeroConnectionLogs[0].level).toBe("INFO");
    expect(business.xeroConnectionLogs[1].outcome).toBe("failure");
  });
});
