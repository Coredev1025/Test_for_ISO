import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import Workspace from "../../../src/models/Workspace.js";

describe("Workspace model", () => {
  it("requires name, userId and businessId", async () => {
    await expect(Workspace.create({})).rejects.toThrow();
    await expect(
      Workspace.create({ name: "Just a name" })
    ).rejects.toThrow();
  });

  it("creates with valid ObjectId refs", async () => {
    const ws = await Workspace.create({
      name: "Acme Workspace",
      userId: new mongoose.Types.ObjectId(),
      businessId: new mongoose.Types.ObjectId(),
    });
    expect(ws.name).toBe("Acme Workspace");
    expect(ws.userId).toBeInstanceOf(mongoose.Types.ObjectId);
    expect(ws.businessId).toBeInstanceOf(mongoose.Types.ObjectId);
    expect(ws.createdAt).toBeInstanceOf(Date);
  });
});
