import axios from '@/app/utils/axiosConfig';
import type { DateRange } from 'react-day-picker';
import { getTransactionStatusSearchValue } from './invoiceGeneratorFundingUtils';
import { appendScheduledServiceDateParams, appendServiceDeliveryDateParams } from './invoiceGeneratorSearchParams';
import type { InvoiceSummary, ServiceRecord } from './invoiceGeneratorTypes';

export type InvoiceGeneratorTableFetchInput = {
  id: string;
  boardId: string;
  isNdisBoard: boolean;
  statusFilter: string;
  participantFilter: string;
  scheduledServiceDateRange: DateRange | undefined;
  serviceDeliveryDateRange: DateRange | undefined;
  transactionStatusFilter: string;
  paymentStatusFilter: string;
  jobStatusFilter: string;
  sortBy: string;
  sortOrder: string;
  currentPage: number;
  itemsPerPage: number;
};

export type InvoiceGeneratorTableFetchResult = {
  items: ServiceRecord[];
  summary: InvoiceSummary;
  statusFieldLabel?: string;
};

function buildTableParams(input: InvoiceGeneratorTableFetchInput) {
  const params = new URLSearchParams();
  if (input.statusFilter !== 'all') {
    params.append('status', input.statusFilter);
  }
  if (input.participantFilter && input.participantFilter !== 'all') {
    params.append('participant', input.participantFilter);
  }
  const transactionStatusParam = getTransactionStatusSearchValue(input.transactionStatusFilter);
  if (transactionStatusParam) {
    params.append('transactionStatus', transactionStatusParam);
  }
  if (input.paymentStatusFilter !== 'all') {
    params.append('paymentStatus', input.paymentStatusFilter);
  }
  if (input.isNdisBoard && input.jobStatusFilter !== 'all') {
    params.append('jobStatus', input.jobStatusFilter);
  }
  appendScheduledServiceDateParams(params, input.scheduledServiceDateRange, true);
  appendServiceDeliveryDateParams(params, input.serviceDeliveryDateRange, true);
  params.append('sortBy', input.sortBy);
  params.append('sortOrder', input.sortOrder);
  params.append('page', input.currentPage.toString());
  params.append('limit', input.itemsPerPage.toString());
  return params;
}

export async function fetchInvoiceGeneratorTablePage(
  input: InvoiceGeneratorTableFetchInput,
  signal: AbortSignal,
): Promise<InvoiceGeneratorTableFetchResult> {
  const apiUrl = input.isNdisBoard
    ? `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/items/${input.id}/${input.boardId}/invoice-generator-ndis`
    : `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/items/${input.id}/${input.boardId}/invoice-generator`;
  const params = buildTableParams(input);

  const response = await axios.get(apiUrl, {
    params: Object.fromEntries(params),
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    signal,
  });

  if (!response.data || typeof response.data !== 'object') {
    throw new Error('Invalid data format received from server');
  }

  const {
    items = [],
    total = 0,
    invoiced = 0,
    pending = 0,
    totalAmount = 0,
    totalGovSubsidy = 0,
    totalParticipantContribution = 0,
    statusFieldLabel,
  } = response.data;

  if (!Array.isArray(items)) {
    throw new Error('Invalid items format received from server');
  }

  const summary: InvoiceSummary = {
    totalRecords: total,
    invoiced,
    pending,
    totalValue: totalAmount,
    totalGovSubsidy,
    totalParticipantContribution,
  };

  return {
    items: items as ServiceRecord[],
    summary,
    statusFieldLabel: statusFieldLabel as string | undefined,
  };
}

export function isTableFetchAbort(err: unknown) {
  const e = err as { name?: string; code?: string };
  return e?.name === 'AbortError' || e?.code === 'ERR_CANCELED';
}
