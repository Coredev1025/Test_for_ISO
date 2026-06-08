import type { Dispatch, SetStateAction } from "react";
import axios from "@/app/utils/axiosConfig";
import { showFetchSuccessToast } from "@/lib/toast-utils";

export interface ConfigureBusinessFormState {
  name: string;
  phone: string;
  email: string;
  companyRegistrationId: string;
  street: string;
  country: string;
  suburb: string;
  state: string;
  postcode: string;
  abn: string;
  acn: string;
  workspaceId: string;
  bankAccountName: string;
  bankName: string;
  bsb: string;
  accountNumber: string;
  paymentReference: string;
  accountsReceivableTerms: string;
  accountsPayableTerms: string;
}

export interface NumberSequence {
  prefix: string;
  nextNumber: number;
}

export function mapApiProfileToFormData(data: Record<string, unknown>, workspaceId: string): ConfigureBusinessFormState {
  return {
    name: (data.name as string) || "",
    phone: (data.phone as string) || "",
    email: (data.email as string) || "",
    companyRegistrationId: (data.companyRegistrationId as string) || "",
    street: ((data.address as Record<string, string>)?.street) || "",
    country: ((data.address as Record<string, string>)?.country) || "",
    suburb: ((data.address as Record<string, string>)?.suburb) || "",
    state: ((data.address as Record<string, string>)?.state) || "",
    postcode: ((data.address as Record<string, string>)?.postcode) || "",
    abn: (data.abn as string) || "",
    acn: (data.acn as string) || "",
    workspaceId,
    bankAccountName: ((data.bankDetails as Record<string, string>)?.accountName) || "",
    bankName: ((data.bankDetails as Record<string, string>)?.bankName) || "",
    bsb: ((data.bankDetails as Record<string, string>)?.bsb) || "",
    accountNumber: ((data.bankDetails as Record<string, string>)?.accountNumber) || "",
    paymentReference: ((data.bankDetails as Record<string, string>)?.paymentReference) || "",
    accountsReceivableTerms: ((data.bankDetails as Record<string, string>)?.accountsReceivableTerms) || "",
    accountsPayableTerms: ((data.bankDetails as Record<string, string>)?.accountsPayableTerms) || "",
  };
}

export function applyFetchedBusinessProfile(
  data: Record<string, unknown>,
  workspaceId: string,
  setFormData: Dispatch<SetStateAction<ConfigureBusinessFormState>>,
  setInvoiceSequence: Dispatch<SetStateAction<NumberSequence>>,
  setPurchaseOrderSequence: Dispatch<SetStateAction<NumberSequence>>,
  setQuoteSequence: Dispatch<SetStateAction<NumberSequence>>,
  setDefaultLogoPreview: Dispatch<SetStateAction<string | null>>,
  setSquareLogoPreview: Dispatch<SetStateAction<string | null>>,
  setWideLogoPreview: Dispatch<SetStateAction<string | null>>
): void {
  setFormData(mapApiProfileToFormData(data, workspaceId));

  const docNum = data.documentNumbering as
    | { invoice?: NumberSequence; purchaseOrder?: NumberSequence; quote?: NumberSequence }
    | undefined;
  if (docNum?.invoice) setInvoiceSequence(docNum.invoice);
  if (docNum?.purchaseOrder) setPurchaseOrderSequence(docNum.purchaseOrder);
  if (docNum?.quote) setQuoteSequence(docNum.quote);

  setDefaultLogoPreview(data.defaultLogo ? (data.defaultLogo as string) : null);
  setSquareLogoPreview(data.squareLogo ? (data.squareLogo as string) : null);
  setWideLogoPreview(data.wideLogo ? (data.wideLogo as string) : null);

  showFetchSuccessToast("Business profile");
}

export async function fetchBusinessProfileWithHandlers(
  workspaceId: string,
  signal: AbortSignal,
  setFormData: Dispatch<SetStateAction<ConfigureBusinessFormState>>,
  setInvoiceSequence: Dispatch<SetStateAction<NumberSequence>>,
  setPurchaseOrderSequence: Dispatch<SetStateAction<NumberSequence>>,
  setQuoteSequence: Dispatch<SetStateAction<NumberSequence>>,
  setDefaultLogoPreview: Dispatch<SetStateAction<string | null>>,
  setSquareLogoPreview: Dispatch<SetStateAction<string | null>>,
  setWideLogoPreview: Dispatch<SetStateAction<string | null>>
): Promise<void> {
  const response = await axios.get(`${process.env.NEXT_PUBLIC_BACKEND_URL}/api/business/profile`, {
    params: { workspaceId },
    signal,
  });

  if (signal.aborted) return;

  applyFetchedBusinessProfile(
    response.data as Record<string, unknown>,
    workspaceId,
    setFormData,
    setInvoiceSequence,
    setPurchaseOrderSequence,
    setQuoteSequence,
    setDefaultLogoPreview,
    setSquareLogoPreview,
    setWideLogoPreview
  );
}
