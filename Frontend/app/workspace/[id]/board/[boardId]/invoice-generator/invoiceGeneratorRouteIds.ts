/** Route params from pathname must be non-empty real strings (not "undefined"). */
export function isInvoiceGeneratorRouteId(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.trim() !== "" &&
    value !== "undefined" &&
    value !== "null"
  );
}
