/** NDIS claim CSV column order (matches backend export keys). */
export const NDIS_CLAIM_CSV_HEADERS = [
  "RegistrationNumber",
  "NDISNumber",
  "SupportDeliveredFrom",
  "SupportDeliveredTo",
  "SupportNumber",
  "ClaimReference",
  "Quantity",
  "Hours",
  "UnitPrice",
  "GSTCode",
  "ClaimType",
  "CancellationReason",
  "ABN of Support Provider",
] as const;

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined || value === "") {
    return "";
  }
  const stringValue = String(value).replace(/"/g, '""');
  return `"${stringValue}"`;
}

function trimOuterCsvDoubleQuotes(raw: string): string {
  let t = raw.trim();
  if (t.startsWith('"')) t = t.slice(1);
  while (t.endsWith('"')) t = t.slice(0, -1);
  return t;
}

export function normalizeHoursForNdisCsv(value: unknown): string {
  const raw = trimOuterCsvDoubleQuotes(String(value ?? ""));
  if (!raw) return "";

  if (raw.length > 20) return raw;
  const timeMatch = raw.match(/^(\d{1,10}):(\d{1,2})(?::\d{1,2}(?:\.\d{1,10})?)?$/);
  if (!timeMatch) return raw;

  const hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || minutes < 0 || minutes >= 60) {
    return raw;
  }

  return `${hours}:${String(minutes).padStart(2, "0")}`;
}

export function buildNdisClaimCsvContent(rows: Array<Record<string, unknown>>): string {
  const headerLine = NDIS_CLAIM_CSV_HEADERS.join(",");
  const lines = [headerLine];
  for (const row of rows) {
    const line = NDIS_CLAIM_CSV_HEADERS.map((h) => {
      const value = row[h];
      return h === "Hours" ? escapeCsvCell(normalizeHoursForNdisCsv(value)) : escapeCsvCell(value);
    }).join(",");
    lines.push(line);
  }
  return lines.join("\n");
}

export function buildNdisClaimExportFilename(participantFilter: string): string {
  const uniqueBytes = new Uint8Array(4);
  crypto.getRandomValues(uniqueBytes);
  const uniqueCode = Array.from(uniqueBytes, (b) => b.toString(36)).join("").slice(0, 5).toUpperCase();
  const currentDate = new Date();
  const timestamp = `${currentDate.getFullYear().toString().slice(2)}${(currentDate.getMonth() + 1)
    .toString()
    .padStart(2, "0")}${currentDate.getDate().toString().padStart(2, "0")}${currentDate
    .getHours()
    .toString()
    .padStart(2, "0")}${currentDate.getMinutes().toString().padStart(2, "0")}${currentDate
    .getSeconds()
    .toString()
    .padStart(2, "0")}`;
  const participantName = participantFilter && participantFilter !== "all" ? participantFilter : "(Multiple)";
  return `NDIS_CLAIM~${timestamp}~${participantName}~${uniqueCode}.csv`;
}
