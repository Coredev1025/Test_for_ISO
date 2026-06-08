import type { SyncStatus } from "@/app/context";

type ApiBoard = {
  boardId: string;
  boardName?: string;
  syncStatus?: string;
  syncExecution?: {
    status?: string;
    syncType?: string;
    startTime?: string;
    endTime?: string;
    duration?: number;
    progress?: Record<string, unknown>;
    counters?: { itemsProcessed?: number };
    error?: { message?: string; stack?: string | null; details?: unknown };
  };
  jobStatus?: {
    state?: string;
    progress?: Record<string, unknown>;
    processedOn?: number;
    finishedOn?: number;
    failedReason?: string;
  };
  syncStats?: { foldersProcessed?: number; itemsSynced?: number };
  lastSyncError?: string;
};

function hasActiveSyncExecution(board: ApiBoard): boolean {
  const ex = board.syncExecution;
  return !!(
    ex &&
    (ex.status === "started" || ex.status === "in-progress") &&
    ex.syncType !== "realtime_sync"
  );
}

function hasFailedSyncExecution(board: ApiBoard): boolean {
  const ex = board.syncExecution;
  return !!(
    ex &&
    (ex.status === "failed" || ex.status === "timeout") &&
    ex.syncType !== "realtime_sync" &&
    ex.endTime &&
    Date.now() - new Date(ex.endTime as string).getTime() < 60 * 1000
  );
}

function hasActiveJobStatus(board: ApiBoard): boolean {
  const j = board.jobStatus;
  return !!(
    j &&
    (j.state === "active" || j.state === "waiting") &&
    board.syncStatus !== "realtime_sync"
  );
}

function hasFailedJobStatus(board: ApiBoard): boolean {
  const j = board.jobStatus;
  return !!(
    j &&
    j.state === "failed" &&
    board.syncStatus !== "realtime_sync" &&
    j.finishedOn &&
    Date.now() - new Date(j.finishedOn).getTime() < 5 * 60 * 1000
  );
}

export function boardMatchesSyncIndicator(board: ApiBoard): boolean {
  return (
    hasActiveSyncExecution(board) ||
    hasFailedSyncExecution(board) ||
    hasActiveJobStatus(board) ||
    hasFailedJobStatus(board)
  );
}

function isSyncFailed(board: ApiBoard): boolean {
  return (
    (!!board.syncExecution &&
      (board.syncExecution.status === "failed" || board.syncExecution.status === "timeout")) ||
    (!!board.jobStatus && board.jobStatus.state === "failed")
  );
}

function mapManualSyncBoard(board: ApiBoard): SyncStatus {
  const isFailed = isSyncFailed(board);
  const jobProgress = board.jobStatus?.progress || {};
  const syncStats = board.syncStats || {};
  const errorMessage =
    board.jobStatus?.failedReason ||
    board.lastSyncError ||
    (board.syncExecution?.error?.message as string | undefined) ||
    "Sync failed with unknown error";

  const foldersProcessed =
    (jobProgress.foldersProcessed as number | undefined) ?? syncStats.foldersProcessed ?? 0;
  const totalFolders = (jobProgress.totalFolders as number | undefined) ?? 0;
  const currentFolder =
    (jobProgress.currentFolder as string | null | undefined) ?? undefined;
  const itemsProcessed =
    (jobProgress.itemsProcessed as number | undefined) ?? syncStats.itemsSynced ?? 0;

  const js = board.jobStatus;
  const status: SyncStatus["status"] =
    js?.state === "active"
      ? "in-progress"
      : js?.state === "failed"
        ? "failed"
        : "started";

  return {
    boardId: board.boardId,
    boardName: board.boardName || board.boardId,
    status,
    syncType: board.syncStatus || "manual_triggered_sync",
    startTime: js?.processedOn
      ? new Date(js.processedOn).toISOString()
      : new Date().toISOString(),
    duration:
      js?.finishedOn && js?.processedOn ? js.finishedOn - js.processedOn : undefined,
    progress: {
      foldersProcessed,
      totalFolders,
      currentFolder,
      itemsProcessed,
    },
    isManualSync: true,
    error: isFailed
      ? {
          message: errorMessage,
          stack: board.syncExecution?.error?.stack ?? null,
          details: board.syncExecution?.error?.details ?? null,
        }
      : null,
  };
}

function mapExecutionSyncBoard(board: ApiBoard): SyncStatus {
  const ex = board.syncExecution!;
  const isFailed = isSyncFailed(board);
  const errorMessage =
    ex.error?.message || board.lastSyncError || "Sync failed with unknown error";
  const syncProgress = ex.progress || {};
  const syncCounters = ex.counters || {};
  const syncStats = board.syncStats || {};

  return {
    boardId: board.boardId,
    boardName: board.boardName || board.boardId,
    status: ex.status as SyncStatus["status"],
    syncType: ex.syncType || "",
    startTime: ex.startTime || "",
    duration: ex.duration,
    progress: {
      foldersProcessed:
        (syncProgress.foldersProcessed as number | undefined) ?? syncStats.foldersProcessed ?? 0,
      totalFolders: (syncProgress.totalFolders as number | undefined) ?? 0,
      currentFolder: (syncProgress.currentFolder as string | null | undefined) ?? undefined,
      currentPage: syncProgress.currentPage as number | undefined,
      totalPages: syncProgress.totalPages as number | undefined,
      itemsProcessed:
        (syncCounters.itemsProcessed as number | undefined) ?? syncStats.itemsSynced ?? 0,
    },
    isManualSync: false,
    error: isFailed
      ? {
          message: errorMessage,
          stack: ex.error?.stack ?? null,
          details: ex.error?.details ?? null,
        }
      : null,
  };
}

export function mapBoardToSyncStatus(board: ApiBoard): SyncStatus {
  const isManualSync = !!(
    board.jobStatus &&
    (board.jobStatus.state === "active" ||
      board.jobStatus.state === "waiting" ||
      board.jobStatus.state === "failed")
  );
  return isManualSync ? mapManualSyncBoard(board) : mapExecutionSyncBoard(board);
}

export function boardsToActiveSyncStatuses(boards: ApiBoard[]): SyncStatus[] {
  return boards.filter(boardMatchesSyncIndicator).map(mapBoardToSyncStatus);
}
