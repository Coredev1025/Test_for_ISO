import axios from '@/app/utils/axiosConfig';
import type { DateRange } from 'react-day-picker';
import { showErrorToast, showInfoToast } from '@/lib/toast-utils';
import { getTransactionStatusSearchValue } from './invoiceGeneratorFundingUtils';
import { appendScheduledServiceDateParams, appendServiceDeliveryDateParams } from './invoiceGeneratorSearchParams';
import type { ServiceRecord } from './invoiceGeneratorTypes';

export type InvoiceGeneratorEligibleFetchInput = {
  id: string;
  boardId: string;
  isNdisBoard: boolean;
  participantFilter: string;
  scheduledServiceDateRange: DateRange | undefined;
  serviceDeliveryDateRange: DateRange | undefined;
  transactionStatusFilter: string;
  paymentStatusFilter: string;
  jobStatusFilter: string;
  sortBy: string;
  sortOrder: string;
};

function buildEligibleRecordsParams(input: InvoiceGeneratorEligibleFetchInput) {
  const params = new URLSearchParams();
  params.append('status', 'all');
  if (input.participantFilter && input.participantFilter !== 'all') {
    params.append('participant', input.participantFilter);
  }
  appendScheduledServiceDateParams(params, input.scheduledServiceDateRange, true);
  appendServiceDeliveryDateParams(params, input.serviceDeliveryDateRange, true);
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
  params.append('sortBy', input.sortBy);
  params.append('sortOrder', input.sortOrder);
  params.append('page', '1');
  params.append('limit', '1000');
  return params;
}

function notifyEligibleLoadComplete(
  itemsLen: number,
  total: number,
  suppressToasts: () => boolean,
) {
  if (suppressToasts()) return;
  if (itemsLen === 0) return;
  const desc =
    total > itemsLen
      ? 'Showing first 1000 records. Use filters to narrow down if needed.'
      : 'All records (including invoiced) are shown. You can select which ones to include in the invoice.';
  const title =
    total > itemsLen
      ? `Loaded ${itemsLen} of ${total} eligible records`
      : `Loaded ${itemsLen} eligible record${itemsLen === 1 ? '' : 's'}`;
  showInfoToast(title, { description: desc });
}

export async function fetchInvoiceGeneratorEligibleRecords(
  input: InvoiceGeneratorEligibleFetchInput,
  signal: AbortSignal,
  suppressToasts: () => boolean,
): Promise<{ items: ServiceRecord[]; total: number; statusFieldLabel?: string } | null> {
  const apiUrl = input.isNdisBoard
    ? `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/items/${input.id}/${input.boardId}/invoice-generator-ndis`
    : `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/items/${input.id}/${input.boardId}/invoice-generator`;
  const params = buildEligibleRecordsParams(input);

  const response = await axios.get(apiUrl, {
    params: Object.fromEntries(params),
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    signal,
  });

  const rawItems = response.data?.items;
  if (rawItems === undefined || rawItems === null) {
    if (!suppressToasts()) {
      showInfoToast('No eligible records found', { description: 'No records match your current filters.' });
    }
    return null;
  }

  const items = rawItems as ServiceRecord[];
  const total = response.data.total || 0;
  const statusFieldLabel = response.data?.statusFieldLabel as string | undefined;

  notifyEligibleLoadComplete(items.length, total, suppressToasts);

  return { items, total, statusFieldLabel };
}

export function isEligibleFetchAbort(err: unknown) {
  const e = err as { name?: string; code?: string };
  return e?.name === 'AbortError' || e?.code === 'ERR_CANCELED';
}

export function showEligibleFetchErrorToast(err: unknown, suppressToasts: () => boolean) {
  if (suppressToasts()) return;
  showErrorToast('Failed to fetch eligible records', {
    description: err instanceof Error ? err.message : 'Unknown error',
  });
}
