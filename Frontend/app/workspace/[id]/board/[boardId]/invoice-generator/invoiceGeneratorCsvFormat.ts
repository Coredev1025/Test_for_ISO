export function formatDateForCsv(dateString: string | null | undefined) {
  if (!dateString) {
    return "";
  }
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return date.toISOString().split("T")[0];
}

export function formatNumberForCsv(value: number | string | undefined | null) {
  if (value === null || value === undefined || value === "") {
    return "";
  }
  const numeric = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(numeric)) {
    return "";
  }
  return numeric.toFixed(2);
}

export function escapeForCsvCell(value: unknown) {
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

export function normalizeHoursForCsv(value: unknown) {
  const raw = trimOuterCsvDoubleQuotes(String(value ?? ""));
  if (!raw) return "";

  // Skip strict time parsing for unusually long cell values (not typical for HH:MM).
  if (raw.length > 20) return raw;
  // Bounded quantifiers (\d{1,10}) prevent ReDoS on very long digit sequences.
  const timeMatch = raw.match(/^(\d{1,10}):(\d{1,2})(?::\d{1,2}(?:\.\d{1,10})?)?$/);
  if (!timeMatch) return raw;

  const hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || minutes < 0 || minutes >= 60) {
    return raw;
  }

  return `${hours}:${String(minutes).padStart(2, "0")}`;
}
