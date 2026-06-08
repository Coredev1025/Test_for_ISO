import type { ReactNode } from "react";

export interface ServiceRecord {
  id: string;
  sourceItemId?: string;
  status: "invoiced" | "pending";
  participant: string;
  scheduledServiceDate: string | null;
  serviceDeliveryDate?: string | null;
  jobStatus?: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  govSubsidy: number;
  participantContribution: number;
  notes: string;
  service: string;
  gst?: string;
  invoiceNumber?: string;
  transactionStatus?: string;
  paymentStatus?: string;
  fundingSource?: string;
  fileUrl?: string;
  itemFirstPayment?: string;
  careRecipientIdentifier?: string;
  serviceIdentifier?: string;
  deliveredByThirdParty?: string;
  itemOrWraparound?: string;
  itemDescriptionCode?: string;
  itemDescription?: string;
  wraparoundDescriptionCode?: string;
  wraparoundDescription?: string;
  prescribedItem?: string;
  itemPurchasedMethod?: string;
  loanedByOrganisationName?: string;
  loanedByInvoiceNumber?: string;
  healthProfessionalTypeCode?: string;
  healthProfessionalTypeOther?: string;
  values?: Array<{ attribute: { name: string }; data?: unknown }>;
}

export interface InvoiceSummary {
  totalRecords: number;
  invoiced: number;
  pending: number;
  totalValue: number;
  totalGovSubsidy: number;
  totalParticipantContribution: number;
}

export type TableColumn = {
  key: string;
  label: string;
  className?: string;
  render: (record: ServiceRecord) => ReactNode;
};
