import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import axios from "@/app/utils/axiosConfig";
import type { SyncStatus } from "@/app/context";
import {
  wasBoardSyncPreviouslyActive,
  findBoardInWorkspaceStatusResponse,
  computeBoardSyncFlags,
  buildManualJobSyncStatusPayload,
  mergeBoardSyncStatus,
  extractBoardSyncFailureMessage,
  shouldAssumeSyncCompletedWithoutBoard,
  type SyncPollRefState,
} from "../careBoardSyncStatusUtils";
import { showErrorToast, showSuccessToast } from "@/lib/toast-utils";

export type InvoiceGeneratorSyncPollDeps = {
  workspaceId: string;
  boardId: string;
  previousSyncRef: MutableRefObject<SyncPollRefState>;
  setSyncStatuses: Dispatch<SetStateAction<SyncStatus[]>>;
  stopSyncChecking: () => void;
  onSyncCompletedRefresh: () => void;
};

export async function runInvoiceGeneratorSyncStatusPoll(deps: InvoiceGeneratorSyncPollDeps): Promise<void> {
  const { workspaceId, boardId, previousSyncRef, setSyncStatuses, stopSyncChecking, onSyncCompletedRefresh } =
    deps;

  const previousSync = previousSyncRef.current;
  const wasActive = wasBoardSyncPreviouslyActive(previousSync, boardId);
  if (!wasActive) return;

  const response = await axios.get(
    `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/sync/workspace/status/${workspaceId}`
  );
  const statusPayload = response.data?.boards ? response.data : null;
  if (!statusPayload) return;

  const board = findBoardInWorkspaceStatusResponse(statusPayload, boardId);

  if (!board) {
    if (shouldAssumeSyncCompletedWithoutBoard(previousSync, wasActive)) {
      showSuccessToast("Sync completed", {
        description:
          "The sync job has finished successfully. Refreshing data with latest records and clearing filters...",
      });
      setSyncStatuses((prev) => prev.filter((s) => s.boardId !== boardId));
      stopSyncChecking();
      setTimeout(onSyncCompletedRefresh, 500);
    }
    return;
  }

  const flags = computeBoardSyncFlags(board, wasActive);

  if (flags.isManualSync) {
    const updatedSyncStatus = buildManualJobSyncStatusPayload(board, previousSync, flags.isFailed);
    setSyncStatuses((prev) => mergeBoardSyncStatus(prev, boardId, updatedSyncStatus));
    previousSyncRef.current = {
      boardId: board.boardId,
      status: updatedSyncStatus.status,
      startTime: previousSync?.startTime || Date.now(),
    };
  }

  if (flags.isFailed && wasActive) {
    showErrorToast("Sync job failed", {
      description: extractBoardSyncFailureMessage(board),
    });
    stopSyncChecking();
    return;
  }

  if (flags.isCompleted) {
    showSuccessToast("Sync completed", {
      description:
        "The sync job has finished successfully. Refreshing data with latest records and clearing filters...",
    });
    setSyncStatuses((prev) => prev.filter((s) => s.boardId !== boardId));
    stopSyncChecking();
    setTimeout(onSyncCompletedRefresh, 500);
  }
}
