import axios from "@/app/utils/axiosConfig";
import type { ServiceRecord } from "./invoiceGeneratorTypes";

export function buildPdfInvoiceApiUrl(isNdisBoard: boolean, workspaceId: string, boardId: string): string {
  const base = process.env.NEXT_PUBLIC_BACKEND_URL;
  return isNdisBoard
    ? `${base}/api/pdf/${workspaceId}/${boardId}/invoicendis-invoice-generator`
    : `${base}/api/pdf/${workspaceId}/${boardId}/invoiceparticipanttax`;
}

export async function postPdfParticipantTaxInvoice(
  apiUrl: string,
  payload: {
    itemIds: string[];
    items: ServiceRecord[];
    participantName: string;
    invoiceDate: string;
    dueDate: string;
    isLowCat: boolean;
  }
): Promise<{ invoiceNumber: string; fileUrl?: string; itemCount: number }> {
  const resp = await axios.post(apiUrl, payload, {
    headers: { "Content-Type": "application/json", Accept: "application/json" },
  });
  if (resp.status !== 200 || !resp.data) {
    throw new Error("Unexpected response while generating invoice");
  }
  const { invoiceNumber, fileUrl, itemCount } = resp.data;
  return { invoiceNumber, fileUrl, itemCount };
}

export async function postItemsInvoicedWithPdf(
  workspaceId: string,
  boardId: string,
  itemIds: string[],
  invoiceNumber: string,
  fileUrl?: string
): Promise<void> {
  const updateUrl = `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/items/${workspaceId}/${boardId}/update-status`;
  await axios.post(
    updateUrl,
    { itemIds, invoiceNumber, status: "invoiced", fileUrl },
    { headers: { "Content-Type": "application/json", Accept: "application/json" } }
  );
}

export async function downloadInvoicePdfToDisk(
  fileUrl: string,
  invoiceNumber: string,
  participantName: string
): Promise<"downloaded" | "fallback-tab"> {
  try {
    const pdfResponse = await fetch(fileUrl);
    const pdfBlob = await pdfResponse.blob();
    const pdfUrl = URL.createObjectURL(pdfBlob);
    const link = document.createElement("a");
    link.href = pdfUrl;
    link.download = `Invoice_${invoiceNumber}_${participantName.replace(/\s+/g, "_")}.pdf`;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      document.body.removeChild(link);
      URL.revokeObjectURL(pdfUrl);
    }, 100);
    return "downloaded";
  } catch {
    window.open(fileUrl, "_blank");
    return "fallback-tab";
  }
}
