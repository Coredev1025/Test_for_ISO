import type { DateRange } from "react-day-picker";

/** End-of-day ISO string for list/export APIs (matches existing page behaviour). */
function endOfDayIso(d: Date): string {
  const to = new Date(d);
  to.setHours(23, 59, 59, 999);
  return to.toISOString();
}

/** Start-of-day ISO string. */
function startOfDayIso(d: Date): string {
  const from = new Date(d);
  from.setHours(0, 0, 0, 0);
  return from.toISOString();
}

/**
 * Append scheduled-service date range (startDate / endDate).
 * When `useFromAsEndWhenToMissing` is true, end date uses `to ?? from` (eligible-records + main list).
 */
export function appendScheduledServiceDateParams(
  params: URLSearchParams,
  range: DateRange | undefined,
  useFromAsEndWhenToMissing: boolean
): void {
  if (range?.from) {
    params.append("startDate", startOfDayIso(range.from));
  }
  const toSource = useFromAsEndWhenToMissing ? range?.to || range?.from : range?.to;
  if (toSource) {
    params.append("endDate", endOfDayIso(toSource));
  }
}

/**
 * Append service-delivery date range (serviceDeliveryStart / serviceDeliveryEnd).
 */
export function appendServiceDeliveryDateParams(
  params: URLSearchParams,
  range: DateRange | undefined,
  useFromAsEndWhenToMissing: boolean
): void {
  if (range?.from) {
    params.append("serviceDeliveryStart", startOfDayIso(range.from));
  }
  const toSource = useFromAsEndWhenToMissing ? range?.to || range?.from : range?.to;
  if (toSource) {
    params.append("serviceDeliveryEnd", endOfDayIso(toSource));
  }
}
