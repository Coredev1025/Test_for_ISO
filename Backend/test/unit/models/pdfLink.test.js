import { describe, it, expect } from "vitest";
import PDFLink from "../../../src/models/PDFLink.js";

describe("PDFLink model", () => {
  it("requires itemId, workspaceId, pdfLink, and type", async () => {
    await expect(PDFLink.create({})).rejects.toThrow();
    await expect(PDFLink.create({ itemId: "i1" })).rejects.toThrow();
  });

  it("creates a PDFLink with defaults", async () => {
    const link = await PDFLink.create({
      itemId: "item-1",
      workspaceId: "ws-1",
      pdfLink: "https://s3.example/file.pdf",
      type: "invoice",
    });

    expect(link.SignatureStatus).toBe("Unsigned");
    expect(link.isDeleted).toBe(false);
    expect(link.createdBy).toBe("");
    expect(link.createdAt).toBeInstanceOf(Date);
  });

  it("stores explicit SignatureStatus and isDeleted", async () => {
    const link = await PDFLink.create({
      itemId: "item-2",
      workspaceId: "ws-1",
      pdfLink: "https://s3.example/file2.pdf",
      type: "quote",
      SignatureStatus: "Signed",
      isDeleted: true,
    });

    expect(link.SignatureStatus).toBe("Signed");
    expect(link.isDeleted).toBe(true);
  });
});
