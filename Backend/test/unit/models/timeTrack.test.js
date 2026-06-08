import { describe, it, expect } from "vitest";
import TimeTrack from "../../../src/models/TimeTrack.js";

describe("TimeTrack model", () => {
  it("requires workspaceId, boardId, itemId, Task and User", async () => {
    await expect(TimeTrack.create({})).rejects.toThrow();
  });

  it("creates with defaults", async () => {
    const t = await TimeTrack.create({
      workspaceId: "ws-1",
      boardId: "b-1",
      itemId: "i-1",
      Task: "Clean kitchen",
      User: "alice@example.com",
    });

    expect(t.started_at).toBeNull();
    expect(t.ended_at).toBeNull();
    expect(t.Duration).toBeNull();
    expect(t.source).toBe("portal");
    expect(t.isoPlusSynced).toBe(false);
    expect(t.Location.lat).toBeNull();
  });

  it("rejects invalid source enum", async () => {
    await expect(
      TimeTrack.create({
        workspaceId: "ws", boardId: "b", itemId: "i",
        Task: "t", User: "u",
        source: "elsewhere",
      })
    ).rejects.toThrow();
  });

  it("stores Location, StartLocation and EndLocation", async () => {
    const t = await TimeTrack.create({
      workspaceId: "ws-1",
      boardId: "b-1",
      itemId: "i-2",
      Task: "Drive",
      User: "bob@example.com",
      StartLocation: { lat: -33.8, lng: 151.2, address: "Sydney" },
      EndLocation: { lat: -37.8, lng: 144.9, address: "Melbourne" },
    });

    expect(t.StartLocation.lat).toBe(-33.8);
    expect(t.EndLocation.address).toBe("Melbourne");
  });
});
