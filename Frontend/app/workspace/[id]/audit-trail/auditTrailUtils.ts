export interface AuditTrailItem {
  timestamp: string;
  action: string;
  user: string;
  ipAddress: string;
  detail: string;
}

const ACTION_PATH_RULES: { test: (urlPath: string) => boolean; label: string }[] = [
  {
    test: (p) =>
      p.includes("/api/age-care/") && p.endsWith("/update-variables-participants-service"),
    label: "Update Participants Service variables",
  },
  {
    test: (p) => p.includes("/api/age-care/") && p.endsWith("/update-variables-masterplan"),
    label: "Update Master Plan variables",
  },
  {
    test: (p) => p.includes("/api/pdf/") && p.endsWith("/monthly-statement"),
    label: "Generate Monthly Statement",
  },
];

function titleCaseWords(str: string) {
  return str
    .split(/\s+/g)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export function humanizeActionFromPath(method: string | undefined, path: string | undefined) {
  if (!path) return "";
  const urlPath = String(path).split("?")[0];

  for (const rule of ACTION_PATH_RULES) {
    if (rule.test(urlPath)) return rule.label;
  }

  const segments = urlPath.split("/").filter(Boolean);
  const last = segments[segments.length - 1] || "";
  const words = last.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  if (!words) return "";

  const m = (method || "").toUpperCase();
  const verbPrefix = m === "DELETE" ? "Delete " : m === "PUT" || m === "PATCH" ? "Update " : "";
  return titleCaseWords(`${verbPrefix}${words}`.trim());
}

export function normalizeAuditAction(item: { action?: string; method?: string; path?: string }) {
  const action = String(item?.action || "");
  if (!action) return "";
  if (action.startsWith("HTTP ")) {
    const derived = humanizeActionFromPath(item?.method, item?.path);
    return derived || "Unknown Action";
  }
  return action;
}

type ParsedAuditDetailJson = {
  statusCode?: number;
  durationMs?: number;
};

function parseAuditDetailJsonObject(detail: string): ParsedAuditDetailJson | null {
  try {
    return JSON.parse(detail) as ParsedAuditDetailJson;
  } catch {
    return null;
  }
}

function numberField(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function humanSummaryFromParsedAuditJson(parsed: ParsedAuditDetailJson): string {
  const statusCode = numberField(parsed?.statusCode);
  const durationMs = numberField(parsed?.durationMs);
  const ok = typeof statusCode === "number" ? statusCode < 400 : undefined;

  const parts: string[] = [];
  if (ok !== undefined) {
    parts.push(ok ? "OK" : "FAILED");
  }
  if (statusCode !== undefined) {
    parts.push(`status=${statusCode}`);
  }
  if (durationMs !== undefined) {
    parts.push(`durationMs=${Math.round(durationMs * 100) / 100}`);
  }
  return parts.join(" ");
}

function tryFormatJsonAuditDetail(detail: string): string | null {
  if (!detail.startsWith("{") || !detail.endsWith("}")) {
    return null;
  }
  const parsed = parseAuditDetailJsonObject(detail);
  if (!parsed) {
    return detail;
  }
  const summary = humanSummaryFromParsedAuditJson(parsed);
  return summary || detail;
}

export function normalizeAuditDetail(item: { detail?: string }) {
  const detail = String(item?.detail || "");
  if (!detail) return "";

  const formatted = tryFormatJsonAuditDetail(detail);
  return formatted ?? detail;
}

export function mapApiItemsToAuditRows(items: unknown[]): AuditTrailItem[] {
  return items.map((item: any) => ({
    action: normalizeAuditAction(item),
    user: item.userEmail,
    ipAddress: item.userIp,
    detail: normalizeAuditDetail(item),
    timestamp: new Date(item.createdAt).toLocaleString("en-AU", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    }),
  }));
}

export function filterAuditRowsClient(
  rows: AuditTrailItem[],
  debouncedSearch: string,
  actionFilter: string,
  userFilter: string,
): AuditTrailItem[] {
  return rows.filter((item) => {
    const matchesSearch =
      !debouncedSearch ||
      item.action.toLowerCase().includes(debouncedSearch.toLowerCase()) ||
      item.user.toLowerCase().includes(debouncedSearch.toLowerCase()) ||
      item.ipAddress.includes(debouncedSearch);

    const matchesAction = actionFilter === "all" || item.action === actionFilter;
    const matchesUser = userFilter === "all" || item.user === userFilter;

    return matchesSearch && matchesAction && matchesUser;
  });
}
