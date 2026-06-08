import axios from "@/app/utils/axiosConfig";
import type { ServiceRecord } from "./invoiceGeneratorTypes";

export function buildXeroInvoiceApiUrl(isNdisBoard: boolean, workspaceId: string, boardId: string): string {
  const base = process.env.NEXT_PUBLIC_BACKEND_URL;
  return isNdisBoard
    ? `${base}/api/xero/${workspaceId}/${boardId}/invoicendis-invoice-generator`
    : `${base}/api/xero/${workspaceId}/${boardId}/invoiceparticipanttax`;
}

export async function postXeroParticipantTaxInvoice(
  apiUrl: string,
  payload: {
    items: ServiceRecord[];
    participantName: string;
    invoiceDate: string;
    dueDate: string;
    isLowCat: boolean;
  }
): Promise<{ invoiceNumber: string; invoiceUrl?: string; itemCount: number }> {
  const resp = await axios.post(apiUrl, payload, {
    headers: { "Content-Type": "application/json", Accept: "application/json" },
  });
  if (resp.status !== 200 || !resp.data) {
    throw new Error("Unexpected response while generating Xero invoice");
  }
  const { invoiceNumber, invoiceUrl, itemCount } = resp.data;
  return { invoiceNumber, invoiceUrl, itemCount };
}

export async function postItemsInvoicedXero(
  workspaceId: string,
  boardId: string,
  itemIds: string[],
  invoiceNumber: string
): Promise<void> {
  const updateUrl = `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/items/${workspaceId}/${boardId}/update-status`;
  await axios.post(
    updateUrl,
    { itemIds, invoiceNumber, status: "invoiced" },
    { headers: { "Content-Type": "application/json", Accept: "application/json" } }
  );
}
