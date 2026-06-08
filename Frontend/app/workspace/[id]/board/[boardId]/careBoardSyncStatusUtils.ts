/** Shared helpers for polling `/api/sync/workspace/status/:workspaceId` from Care Management boards. */

export type SyncPollRefState = {
  boardId: string;
  status: string;
  startTime?: number;
  seenInContext?: boolean;
} | null;

export function wasBoardSyncPreviouslyActive(previous: SyncPollRefState, boardId: string): boolean {
  if (!previous || previous.boardId !== boardId) {
    return false;
  }
  return previous.status === "started" || previous.status === "in-progress";
}

export function findBoardInWorkspaceStatusResponse(data: unknown, boardId: string): any | undefined {
  if (!data || typeof data !== "object") {
    return undefined;
  }
  const boards = (data as { boards?: unknown }).boards;
  if (!Array.isArray(boards)) {
    return undefined;
  }
  return boards.find((b: any) => b.boardId === boardId);
}

export type BoardSyncFlags = {
  isManualSync: boolean;
  isFailed: boolean;
  isActive: boolean;
  isCompleted: boolean;
};

export function computeBoardSyncFlags(board: any, wasActive: boolean): BoardSyncFlags {
  const isManualSync = Boolean(
    board.jobStatus &&
      (board.jobStatus.state === "active" ||
        board.jobStatus.state === "waiting" ||
        board.jobStatus.state === "failed"),
  );

  const isFailed = Boolean(
    (board.syncExecution &&
      (board.syncExecution.status === "failed" || board.syncExecution.status === "timeout")) ||
      (board.jobStatus && board.jobStatus.state === "failed"),
  );

  const isActive = Boolean(
    (board.syncExecution &&
      (board.syncExecution.status === "started" || board.syncExecution.status === "in-progress")) ||
      (board.jobStatus && (board.jobStatus.state === "active" || board.jobStatus.state === "waiting")),
  );

  const isCompleted = !isActive && !isFailed && wasActive;

  return { isManualSync, isFailed, isActive, isCompleted };
}

export function buildManualJobSyncStatusPayload(board: any, previousSync: SyncPollRefState, isFailed: boolean) {
  const jobProgress = board.jobStatus?.progress || {};
  const syncStats = board.syncStats || {};
  const foldersProcessed = jobProgress.foldersProcessed ?? syncStats.foldersProcessed ?? 0;
  const totalFolders = jobProgress.totalFolders ?? 0;
  const currentFolder = jobProgress.currentFolder || null;
  const itemsProcessed = jobProgress.itemsProcessed ?? syncStats.itemsSynced ?? 0;

  return {
    boardId: board.boardId,
    boardName: board.boardName || board.boardId,
    status:
      board.jobStatus.state === "active"
        ? ("in-progress" as const)
        : board.jobStatus.state === "failed"
          ? ("failed" as const)
          : ("started" as const),
    syncType: board.syncStatus || "manual_triggered_sync",
    startTime: board.jobStatus.processedOn
      ? new Date(board.jobStatus.processedOn).toISOString()
      : previousSync?.startTime
        ? new Date(previousSync.startTime).toISOString()
        : new Date().toISOString(),
    progress: {
      foldersProcessed,
      totalFolders,
      currentFolder,
      itemsProcessed,
    },
    isManualSync: true,
    error: isFailed
      ? {
          message:
            board.jobStatus?.failedReason ||
            board.lastSyncError ||
            "Sync failed with unknown error",
          stack: null,
          details: null,
        }
      : null,
  };
}

export function mergeBoardSyncStatus(
  prev: any[],
  boardId: string,
  nextRow: ReturnType<typeof buildManualJobSyncStatusPayload>,
): any[] {
  const existingIndex = prev.findIndex((s) => s.boardId === boardId);
  if (existingIndex >= 0) {
    const updated = [...prev];
    updated[existingIndex] = nextRow;
    return updated;
  }
  return [...prev, nextRow];
}

export function extractBoardSyncFailureMessage(board: any): string {
  return (
    board.jobStatus?.failedReason ||
    board.lastSyncError ||
    board.syncExecution?.error?.message ||
    "The sync job encountered an error. Please try again."
  );
}

export function shouldAssumeSyncCompletedWithoutBoard(previousSync: SyncPollRefState, wasActive: boolean): boolean {
  const timeSinceStart = previousSync?.startTime ? Date.now() - previousSync.startTime : 0;
  return timeSinceStart > 15000 && wasActive;
}
