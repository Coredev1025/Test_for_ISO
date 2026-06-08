import { SYDNEY_TIME_ZONE } from "./invoiceGeneratorConstants";

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

export function formatDateOnlyInTimeZone(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-AU", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;

  if (!year || !month || !day) {
    throw new Error("Failed to format date-only value.");
  }

  return `${year}-${month}-${day}`;
}

export function addDaysDateOnlyUTC(yyyyMmDd: string, days: number) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(yyyyMmDd);
  if (!match) {
    throw new Error(`Invalid date-only value: ${yyyyMmDd}`);
  }
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);

  const dt = new Date(Date.UTC(year, monthIndex, day));
  dt.setUTCDate(dt.getUTCDate() + days);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function getDefaultInvoiceDates() {
  const invoiceDate = formatDateOnlyInTimeZone(new Date(), SYDNEY_TIME_ZONE);
  const dueDate = addDaysDateOnlyUTC(invoiceDate, 14);
  return { invoiceDate, dueDate };
}
