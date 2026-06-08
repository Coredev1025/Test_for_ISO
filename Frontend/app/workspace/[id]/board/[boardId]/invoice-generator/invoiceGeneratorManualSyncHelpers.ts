import axios from "@/app/utils/axiosConfig";
import type { SyncStatus } from "@/app/context";
import { showErrorToast, showWarningToast } from "@/lib/toast-utils";

export function readBoardNameFromSessionOrFallback(fallbackBoardId: string): string {
  try {
    const currentBoardData = sessionStorage.getItem("currentBoard");
    if (!currentBoardData) return fallbackBoardId;
    const boardData = JSON.parse(currentBoardData) as { boardName?: string };
    return boardData.boardName || fallbackBoardId;
  } catch {
    return fallbackBoardId;
  }
}

export function buildInitialManualSyncStatus(boardId: string, boardName: string): SyncStatus {
  return {
    boardId,
    boardName,
    status: "started",
    syncType: "manual_triggered_sync",
    startTime: new Date().toISOString(),
    progress: {
      foldersProcessed: 0,
      totalFolders: 0,
      currentFolder: undefined,
      itemsProcessed: 0,
    },
    isManualSync: true,
  };
}

export function mergeSyncStatusesForManualStart(
  prev: SyncStatus[],
  boardId: string,
  initialSyncStatus: SyncStatus
): SyncStatus[] {
  const existingIndex = prev.findIndex((s) => s.boardId === boardId);
  if (existingIndex >= 0) {
    const updated = [...prev];
    updated[existingIndex] = {
      ...initialSyncStatus,
      ...updated[existingIndex],
      status: "started",
      startTime: new Date().toISOString(),
    };
    return updated;
  }
  return [...prev, initialSyncStatus];
}

export async function postManualBoardSync(workspaceId: string, boardId: string) {
  const apiUrl = `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/sync/board/manual`;
  return axios.post(
    apiUrl,
    { workspaceId: workspaceId.trim(), boardId: boardId.trim() },
    {
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
    }
  );
}

type ManualSyncAxiosError = {
  response?: { data?: { alreadyRunning?: boolean; message?: string }; status?: number };
  message?: string;
};

export function showManualSyncRequestErrorToast(err: unknown): void {
  const e = err as ManualSyncAxiosError;
  const errorMessage = e.response?.data?.message || e.message || "Unknown error";
  const statusCode = e.response?.status;

  if (e.response?.data?.alreadyRunning) {
    showWarningToast("Sync already running", {
      description:
        e.response.data?.message || "A manual sync is already in progress. Please wait for it to complete.",
      duration: 5000,
    });
    return;
  }

  if (statusCode === 404 || errorMessage.toLowerCase().includes("board not found")) {
    showErrorToast("Board not found", {
      description:
        "The board could not be found. Please navigate back and select a valid board, or check if the board ID is correct.",
      duration: 7000,
    });
    return;
  }

  if (statusCode === 400) {
    showErrorToast("Invalid request", {
      description: errorMessage || "Please check that workspace and board IDs are valid.",
      duration: 7000,
    });
    return;
  }

  showErrorToast("Failed to trigger manual sync", {
    description: errorMessage,
  });
}
