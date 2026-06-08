import type { ServiceRecord } from "./invoiceGeneratorTypes";

export type ModalSelectionResult =
  | { ok: true; selectedRecords: ServiceRecord[]; participantName: string }
  | { ok: false; message: string };

export function resolveModalInvoiceSelection(
  selectedItems: Set<string>,
  invoiceDate: string,
  dueDate: string,
  eligibleRecords: ServiceRecord[]
): ModalSelectionResult {
  if (!selectedItems.size) {
    return { ok: false, message: "Please select at least one item to include in the invoice." };
  }
  if (!invoiceDate) {
    return { ok: false, message: "Please enter an invoice date." };
  }
  if (!dueDate) {
    return { ok: false, message: "Please enter a due date." };
  }

  const selectedRecords = eligibleRecords.filter((record) => selectedItems.has(record.id));
  if (!selectedRecords.length) {
    return { ok: false, message: "No items selected for invoice generation." };
  }

  const participantName = selectedRecords[0]?.participant || "";
  return { ok: true, selectedRecords, participantName };
}

export function extractItemIdsForPdfInvoice(isNdisBoard: boolean, selectedRecords: ServiceRecord[]): string[] {
  if (isNdisBoard) {
    return Array.from(
      new Set(
        selectedRecords
          .map((r) => ((r as { sourceItemId?: string }).sourceItemId || String(r.id || "")).toString().split(":")[0])
          .filter(Boolean)
      )
    );
  }
  return selectedRecords.map((record) => record.id);
}
