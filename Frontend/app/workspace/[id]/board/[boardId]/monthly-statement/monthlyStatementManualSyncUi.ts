import { showErrorToast, showWarningToast } from "@/lib/toast-utils";

export function readBoardDisplayNameFromSession(boardIdFallback: string): string {
  try {
    const currentBoardData = sessionStorage.getItem("currentBoard");
    if (currentBoardData) {
      const boardData = JSON.parse(currentBoardData) as { boardName?: string };
      return boardData.boardName || boardIdFallback;
    }
  } catch {
    // use board id
  }
  return boardIdFallback;
}

type SyncAxiosError = {
  response?: {
    data?: { message?: string; alreadyRunning?: boolean };
    status?: number;
  };
  message?: string;
};

export function showMonthlyStatementManualSyncRequestError(err: unknown): void {
  const axiosErr = err as SyncAxiosError;
  console.error("Error triggering manual sync:", err);
  const errorMessage =
    axiosErr.response?.data?.message || axiosErr.message || "Unknown error";
  const statusCode = axiosErr.response?.status;

  if (axiosErr.response?.data?.alreadyRunning) {
    showWarningToast("Sync already running", {
      description:
        axiosErr.response.data?.message ||
        "A manual sync is already in progress. Please wait for it to complete.",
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
