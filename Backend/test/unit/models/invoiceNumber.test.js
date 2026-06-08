import { describe, it, expect } from "vitest";
import InvoiceNumber from "../../../src/models/InvoiceNumber.js";

describe("InvoiceNumber model", () => {
  it("requires all of itemId, workspaceId, boardId, invoiceNumber and type", async () => {
    await expect(InvoiceNumber.create({})).rejects.toThrow();
  });

  it("rejects type values not in enum [PDF, Xero]", async () => {
    await expect(
      InvoiceNumber.create({
        itemId: "i",
        workspaceId: "w",
        boardId: "b",
        invoiceNumber: "INV-1",
        type: "Bogus",
      })
    ).rejects.toThrow();
  });

  it("accepts PDF and Xero type values", async () => {
    const pdf = await InvoiceNumber.create({
      itemId: "i1",
      workspaceId: "w",
      boardId: "b",
      invoiceNumber: "INV-1",
      type: "PDF",
    });
    const xero = await InvoiceNumber.create({
      itemId: "i2",
      workspaceId: "w",
      boardId: "b",
      invoiceNumber: "INV-2",
      type: "Xero",
    });

    expect(pdf.type).toBe("PDF");
    expect(xero.type).toBe("Xero");
  });

  it("updates updatedAt on save via pre-save hook", async () => {
    const doc = await InvoiceNumber.create({
      itemId: "i3",
      workspaceId: "w",
      boardId: "b",
      invoiceNumber: "INV-3",
      type: "PDF",
    });
    const firstUpdated = doc.updatedAt.getTime();

    await new Promise((r) => setTimeout(r, 10));
    doc.invoiceNumber = "INV-3-revised";
    await doc.save();

    expect(doc.updatedAt.getTime()).toBeGreaterThan(firstUpdated);
  });
});
