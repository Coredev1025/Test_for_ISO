import axios from '@/app/utils/axiosConfig';
import type { DateRange } from 'react-day-picker';
import {
  showErrorToast,
  showSuccessToast,
  showWarningToast,
} from '@/lib/toast-utils';
import { buildNdisClaimCsvContent, buildNdisClaimExportFilename } from './invoiceGeneratorNdisClaimCsv';
import { appendScheduledServiceDateParams, appendServiceDeliveryDateParams } from './invoiceGeneratorSearchParams';
import { buildSaHInvoiceCsvContent, buildSaHClaimExportFilename } from './invoiceGeneratorSaHClaimCsv';
import type { ServiceRecord } from './invoiceGeneratorTypes';
import { getTransactionStatusSearchValue } from './invoiceGeneratorFundingUtils';

type CsvExportInput = {
  id: string;
  boardId: string;
  isNdisBoard: boolean;
  participantFilter: string;
  scheduledServiceDateRange: DateRange | undefined;
  serviceDeliveryDateRange: DateRange | undefined;
  paymentStatusFilter: string;
  jobStatusFilter: string;
  transactionStatusFilter: string;
  sortBy: string;
  sortOrder: string;
};

function downloadCsvBlob(csvContent: string, fileName: string) {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, 100);
}

async function exportNdisInvoiceCsv(input: CsvExportInput): Promise<boolean> {
  const apiUrl = `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/export/${input.id}/${input.boardId}/invoice-csv-ndis`;
  const params = new URLSearchParams();
  if (input.participantFilter && input.participantFilter !== 'all') {
    params.append('participant', input.participantFilter);
  }
  appendScheduledServiceDateParams(params, input.scheduledServiceDateRange, false);
  appendServiceDeliveryDateParams(params, input.serviceDeliveryDateRange, false);
  if (input.paymentStatusFilter !== 'all') {
    params.append('paymentStatus', input.paymentStatusFilter);
  }
  if (input.jobStatusFilter !== 'all') {
    params.append('jobStatus', input.jobStatusFilter);
  }
  params.append('sortBy', input.sortBy);
  params.append('sortOrder', input.sortOrder);
  params.append('limit', 'all');

  const response = await axios.get(apiUrl, {
    params: Object.fromEntries(params),
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
  });

  const allItems: Array<Record<string, unknown>> = response.data?.items || [];
  const skippedCount: number = response.data?.skippedCount || 0;
  const exportDuration = response.data?.exportDurationMs as number | undefined;

  if (skippedCount > 0) {
    showWarningToast(
      `${skippedCount} record${skippedCount === 1 ? '' : 's'} were skipped because required data was missing.`,
    );
  }
  if (allItems.length === 0) {
    showErrorToast('No records to export.');
    return false;
  }

  downloadCsvBlob(buildNdisClaimCsvContent(allItems), buildNdisClaimExportFilename(input.participantFilter));

  const durationText = exportDuration ? ` (${(exportDuration / 1000).toFixed(1)}s)` : '';
  showSuccessToast(`Successfully exported ${allItems.length} records to CSV${durationText}.`);
  return true;
}

async function exportSaHInvoiceCsv(input: CsvExportInput): Promise<boolean> {
  const apiUrl = `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/export/${input.id}/${input.boardId}/invoice-csv`;
  const params = new URLSearchParams();
  if (input.participantFilter && input.participantFilter !== 'all') {
    params.append('participant', input.participantFilter);
  }
  appendScheduledServiceDateParams(params, input.scheduledServiceDateRange, false);
  appendServiceDeliveryDateParams(params, input.serviceDeliveryDateRange, false);
  const transactionStatusParam = getTransactionStatusSearchValue(input.transactionStatusFilter);
  if (transactionStatusParam) {
    params.append('transactionStatus', transactionStatusParam);
  }
  if (input.paymentStatusFilter !== 'all') {
    params.append('paymentStatus', input.paymentStatusFilter);
  }
  params.append('sortBy', input.sortBy);
  params.append('sortOrder', input.sortOrder);
  params.append('limit', 'all');

  const response = await axios.get(apiUrl, {
    params: Object.fromEntries(params),
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
  });

  const allItems: ServiceRecord[] = response.data?.items || [];
  const exportDuration = response.data?.exportDurationMs as number | undefined;
  if (allItems.length === 0) {
    showErrorToast('No records to export.');
    return false;
  }

  downloadCsvBlob(buildSaHInvoiceCsvContent(allItems), buildSaHClaimExportFilename(input.participantFilter));

  const durationText = exportDuration ? ` (${(exportDuration / 1000).toFixed(1)}s)` : '';
  showSuccessToast(`Successfully exported ${allItems.length} records to CSV${durationText}.`);
  return true;
}

export async function runInvoiceGeneratorCsvExport(input: CsvExportInput): Promise<void> {
  if (input.isNdisBoard) {
    await exportNdisInvoiceCsv(input);
    return;
  }
  await exportSaHInvoiceCsv(input);
}
