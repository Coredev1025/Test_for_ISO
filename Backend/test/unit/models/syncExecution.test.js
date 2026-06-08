import { describe, it, expect } from "vitest";
import SyncExecution from "../../../src/models/SyncExecution.js";

describe("SyncExecution model", () => {
  it("requires syncGUID, boardId, workspaceId and syncType", async () => {
    await expect(SyncExecution.create({})).rejects.toThrow();
  });

  it("rejects invalid syncType enum", async () => {
    await expect(
      SyncExecution.create({
        syncGUID: "g-1",
        boardId: "b",
        workspaceId: "w",
        syncType: "bogus_sync",
      })
    ).rejects.toThrow();
  });

  it("defaults status to started and triggeredBy to system", async () => {
    const ex = await SyncExecution.create({
      syncGUID: "g-2",
      boardId: "b",
      workspaceId: "w",
      syncType: "data_backlog_sync",
    });
    expect(ex.status).toBe("started");
    expect(ex.triggeredBy).toBe("system");
    expect(ex.endTime).toBeNull();
  });

  it("enforces unique syncGUID", async () => {
    await SyncExecution.create({
      syncGUID: "g-dup",
      boardId: "b",
      workspaceId: "w",
      syncType: "realtime_sync",
    });
    await expect(
      SyncExecution.create({
        syncGUID: "g-dup",
        boardId: "b2",
        workspaceId: "w2",
        syncType: "realtime_sync",
      })
    ).rejects.toThrow();
  });

  describe("static helpers", () => {
    it("createSyncExecution builds and saves a document", async () => {
      const doc = await SyncExecution.createSyncExecution({
        syncGUID: "g-static-1",
        boardId: "b",
        workspaceId: "w",
        syncType: "data_backlog_sync",
        triggeredBy: "alice",
        jobId: "job-1",
      });
      expect(doc.status).toBe("started");
      expect(doc.triggeredBy).toBe("alice");
      expect(doc.jobId).toBe("job-1");
    });

    it("updateProgress sets status to in-progress and merges counters", async () => {
      await SyncExecution.createSyncExecution({
        syncGUID: "g-prog",
        boardId: "b", workspaceId: "w", syncType: "data_backlog_sync",
      });
      const updated = await SyncExecution.updateProgress(
        "g-prog",
        { currentPage: 3, totalPages: 5 },
        { itemsProcessed: 30, itemsInserted: 10, lastUpdatedItem: "item-42" }
      );
      expect(updated.status).toBe("in-progress");
      expect(updated.progress.currentPage).toBe(3);
      expect(updated.counters.itemsProcessed).toBe(30);
      expect(updated.lastUpdatedItem).toBe("item-42");
    });

    it("markCompleted sets completed status, endTime and duration", async () => {
      await SyncExecution.createSyncExecution({
        syncGUID: "g-done",
        boardId: "b", workspaceId: "w", syncType: "data_backlog_sync",
      });
      const completed = await SyncExecution.markCompleted("g-done", {
        itemsProcessed: 100, itemsInserted: 30, itemsUpdated: 50, itemsDeleted: 20,
      });
      expect(completed.status).toBe("completed");
      expect(completed.endTime).toBeInstanceOf(Date);
      expect(typeof completed.duration).toBe("number");
      expect(completed.counters.itemsDeleted).toBe(20);
    });

    it("markFailed sets failed status and captures error info", async () => {
      await SyncExecution.createSyncExecution({
        syncGUID: "g-fail",
        boardId: "b", workspaceId: "w", syncType: "data_backlog_sync",
      });
      const failed = await SyncExecution.markFailed("g-fail", {
        message: "boom",
        stack: "stacky",
        details: { code: 500 },
      });
      expect(failed.status).toBe("failed");
      expect(failed.error.message).toBe("boom");
      expect(failed.error.details).toEqual({ code: 500 });
    });

    it("markTimeout records a timeout status with default error details", async () => {
      await SyncExecution.createSyncExecution({
        syncGUID: "g-timeout",
        boardId: "b", workspaceId: "w", syncType: "data_backlog_sync",
      });
      const tout = await SyncExecution.markTimeout("g-timeout");
      expect(tout.status).toBe("timeout");
      expect(tout.error.message).toMatch(/timed out/i);
    });

    it("getLatestForBoard returns the newest sync execution", async () => {
      await SyncExecution.createSyncExecution({
        syncGUID: "g-old", boardId: "b-x", workspaceId: "w", syncType: "data_backlog_sync",
      });
      await new Promise((r) => setTimeout(r, 5));
      await SyncExecution.createSyncExecution({
        syncGUID: "g-new", boardId: "b-x", workspaceId: "w", syncType: "manual_triggered_sync",
      });
      const latest = await SyncExecution.getLatestForBoard("b-x");
      expect(latest.syncGUID).toBe("g-new");
    });

    it("hasRunningSync returns true when an in-progress sync exists", async () => {
      await SyncExecution.create({
        syncGUID: "g-run", boardId: "b-r", workspaceId: "w",
        syncType: "data_backlog_sync", status: "in-progress",
      });
      const has = await SyncExecution.hasRunningSync("b-r");
      expect(has).toBe(true);
    });

    it("hasRunningSync ignores realtime_sync", async () => {
      await SyncExecution.create({
        syncGUID: "g-rt", boardId: "b-rt", workspaceId: "w",
        syncType: "realtime_sync", status: "in-progress",
      });
      const has = await SyncExecution.hasRunningSync("b-rt");
      expect(has).toBe(false);
    });

    it("hasRunningSync auto-times-out syncs older than 20 minutes", async () => {
      const old = new Date(Date.now() - 25 * 60 * 1000);
      await SyncExecution.create({
        syncGUID: "g-stale", boardId: "b-stale", workspaceId: "w",
        syncType: "data_backlog_sync", status: "started", startTime: old,
      });
      const has = await SyncExecution.hasRunningSync("b-stale");
      expect(has).toBe(false);
      const refreshed = await SyncExecution.findOne({ syncGUID: "g-stale" });
      expect(refreshed.status).toBe("timeout");
    });
  });
});
