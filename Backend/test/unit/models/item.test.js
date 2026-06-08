import { describe, it, expect, beforeAll } from "vitest";
import Item from "../../../src/models/Item.js";

describe("Item model", () => {
  beforeAll(async () => {
    await Item.init();
  });

  it("requires workspaceId, boardId, folderId, itemId", async () => {
    await expect(Item.create({})).rejects.toThrow();
  });

  it("pre-save hook sets isoPlusItemId to itemId", async () => {
    const item = await Item.create({
      workspaceId: "ws-1",
      boardId: "b-1",
      folderId: "f-1",
      itemId: "iso-abc",
    });
    expect(item.isoPlusItemId).toBe("iso-abc");
  });

  it("pre-save hook updates updatedAt on subsequent saves", async () => {
    const item = await Item.create({
      workspaceId: "ws-2",
      boardId: "b-1",
      folderId: "f-1",
      itemId: "iso-xyz",
      data: { x: 1 },
    });
    const first = item.updatedAt.getTime();
    await new Promise((r) => setTimeout(r, 10));
    item.data = { x: 2 };
    await item.save();
    expect(item.updatedAt.getTime()).toBeGreaterThan(first);
  });

  it("enforces unique itemId", async () => {
    await Item.create({
      workspaceId: "ws-3", boardId: "b", folderId: "f", itemId: "unique-1",
    });
    await expect(
      Item.create({
        workspaceId: "ws-other", boardId: "b2", folderId: "f2", itemId: "unique-1",
      })
    ).rejects.toThrow();
  });

  it("defaults data to empty object", async () => {
    const item = await Item.create({
      workspaceId: "ws-4", boardId: "b", folderId: "f", itemId: "i-data-empty",
    });
    expect(item.data).toEqual({});
  });
});
