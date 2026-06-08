export type ManualRefreshPlan = "completed" | "active" | "failed" | "idle";

export function getManualRefreshPlan(
  syncStatuses: Array<{ boardId: string; status?: string }>,
  boardId: string
): ManualRefreshPlan {
  const currentSync = syncStatuses.find((sync) => sync.boardId === boardId);
  if (!currentSync) return "idle";

  const status = currentSync.status;
  if (status === "completed") return "completed";
  if (status === "started" || status === "in-progress") return "active";
  if (status === "failed" || status === "timeout") return "failed";
  return "idle";
}
