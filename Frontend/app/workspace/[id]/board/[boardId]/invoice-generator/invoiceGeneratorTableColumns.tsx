"use client";

import { Button } from "@/components/ui/button";
import { Download } from "lucide-react";
import type { ServiceRecord, TableColumn } from "./invoiceGeneratorTypes";

export type BuildInvoiceTableColumnsDeps = {
  isNdisBoard: boolean;
  isLowCatBoard: boolean;
  ndisStatusFieldLabel: string;
  formatDisplayDate: (dateString: string | null | undefined) => string;
  formatCurrency: (amount: number) => string;
  stripHtml: (value?: string) => string;
  handleDownloadPDF: (fileUrl: string, invoiceNumber?: string) => void | Promise<void>;
};

export function buildInvoiceTableColumns(deps: BuildInvoiceTableColumnsDeps): TableColumn[] {
  const {
    isNdisBoard,
    isLowCatBoard,
    ndisStatusFieldLabel,
    formatDisplayDate,
    formatCurrency,
    stripHtml,
    handleDownloadPDF,
  } = deps;

  return isNdisBoard ? [
    {
      key: 'participant',
      label: 'Participant Name',
      className: 'min-w-[200px]',
      render: (record) => record.participant || '-'
    },
    {
      key: 'service',
      label: 'Service',
      className: 'min-w-[260px]',
      render: (record) => record.service || '-'
    },
    {
      key: 'scheduledServiceDate',
      label: 'Scheduled Service Date',
      className: 'min-w-[220px]',
      render: (record) => formatDisplayDate(record.scheduledServiceDate)
    },
    {
      key: 'serviceDeliveryDate',
      label: 'Service Delivery Date',
      className: 'min-w-[220px]',
      render: (record) => formatDisplayDate(record.serviceDeliveryDate)
    },
    {
      key: 'jobStatus',
      label: ndisStatusFieldLabel,
      className: 'min-w-[160px]',
      render: (record) => record.jobStatus || '-'
    },
    {
      key: 'unit',
      label: 'Unit',
      className: 'min-w-[140px]',
      render: (record) => record.unit || '-'
    },
    {
      key: 'quantity',
      label: 'Quantity',
      className: 'min-w-[120px]',
      render: (record) => (typeof record.quantity === 'number' ? record.quantity : record.quantity ?? '-')
    },
    {
      key: 'unitPrice',
      label: 'Unit Price',
      className: 'min-w-[150px]',
      render: (record) => formatCurrency(record.unitPrice)
    },
    {
      key: 'gst',
      label: 'GST',
      className: 'min-w-[120px]',
      render: (record) => record.gst || 'GST Free'
    },
    {
      key: 'totalAmount',
      label: 'Total Amount',
      className: 'min-w-[150px]',
      render: (record) => formatCurrency(record.totalAmount)
    },
    {
      key: 'fileUrl',
      label: 'PDF Download',
      className: 'min-w-[140px]',
      render: (record) => {
        if (record.fileUrl) {
          return (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 gap-2"
              onClick={() => handleDownloadPDF(record.fileUrl!, record.invoiceNumber)}
              title="Download PDF Invoice"
            >
              <Download className="h-4 w-4" />
              {record.invoiceNumber ? `Invoice #${record.invoiceNumber}` : 'Download'}
            </Button>
          );
        }
        return '-';
      }
    },
    {
      key: 'paymentStatus',
      label: 'Payment Status',
      className: 'min-w-[180px]',
      render: (record) => record.paymentStatus || '-'
    }
  ] : isLowCatBoard ? [
    {
      key: 'participant',
      label: 'Participant Name',
      className: 'min-w-[200px]',
      render: (record) => record.participant || '-'
    },
    {
      key: 'service',
      label: 'Service',
      className: 'min-w-[220px]',
      render: (record) => record.service || '-'
    },
    {
      key: 'scheduledServiceDate',
      label: 'Scheduled Service Date',
      className: 'min-w-[220px]',
      render: (record) => formatDisplayDate(record.scheduledServiceDate)
    },
    {
      key: 'serviceDeliveryDate',
      label: 'Service Delivery Date',
      className: 'min-w-[220px]',
      render: (record) => formatDisplayDate(record.serviceDeliveryDate)
    },
    {
      key: 'transactionStatus',
      label: 'Transaction Status',
      className: 'min-w-[220px]',
      render: (record) => record.transactionStatus || '-'
    },
    {
      key: 'unit',
      label: 'Unit',
      className: 'min-w-[140px]',
      render: (record) => record.unit || '-'
    },
    {
      key: 'quantity',
      label: 'Quantity',
      className: 'min-w-[120px]',
      render: (record) => (typeof record.quantity === 'number' ? record.quantity : record.quantity ?? '-')
    },
    {
      key: 'unitPrice',
      label: 'Unit Price',
      className: 'min-w-[150px]',
      render: (record) => formatCurrency(record.unitPrice)
    },
    {
      key: 'totalAmount',
      label: 'Total Amount',
      className: 'min-w-[150px]',
      render: (record) => formatCurrency(record.totalAmount)
    },
    {
      key: 'fundingSource',
      label: 'Funding Source',
      className: 'min-w-[200px]',
      render: (record) => record.fundingSource || '-'
    },
    {
      key: 'notes',
      label: 'Notes',
      className: 'min-w-[220px]',
      render: (record) => {
        const cleanNotes = stripHtml(record.notes);
        return cleanNotes ? (
          <span title={cleanNotes} className="block max-h-12 overflow-hidden text-sm text-muted-foreground">
            {cleanNotes}
          </span>
        ) : '-';
      }
    },
    {
      key: 'fileUrl',
      label: 'PDF Download',
      className: 'min-w-[100px]',
      render: (record) => {
        if (record.fileUrl) {
          return (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 gap-2"
              onClick={() => handleDownloadPDF(record.fileUrl!, record.invoiceNumber)}
              title="Download PDF Invoice"
            >
              <Download className="h-4 w-4" />
              {record.invoiceNumber ? `Invoice #${record.invoiceNumber}` : 'Download'}
            </Button>
          );
        }
        return '-';
      }
    },
    {
      key: 'paymentStatus',
      label: 'Payment Status',
      className: 'min-w-[180px]',
      render: (record) => record.paymentStatus || '-'
    }
  ] : [
    {
      key: 'participant',
      label: 'Participant',
      className: 'min-w-[200px]',
      render: (record) => record.participant || '-'
    },
    {
      key: 'service',
      label: 'Service',
      className: 'min-w-[220px]',
      render: (record) => record.service || '-'
    },
    {
      key: 'scheduledServiceDate',
      label: 'Scheduled Service Date',
      className: 'min-w-[220px]',
      render: (record) => formatDisplayDate(record.scheduledServiceDate)
    },
    {
      key: 'serviceDeliveryDate',
      label: 'Service Delivery Date',
      className: 'min-w-[220px]',
      render: (record) => formatDisplayDate(record.serviceDeliveryDate)
    },
    {
      key: 'transactionStatus',
      label: 'Transaction Status',
      className: 'min-w-[220px]',
      render: (record) => record.transactionStatus || '-'
    },
    {
      key: 'unit',
      label: 'Unit',
      className: 'min-w-[140px]',
      render: (record) => record.unit || '-'
    },
    {
      key: 'quantity',
      label: 'Quantity',
      className: 'min-w-[120px]',
      render: (record) => (typeof record.quantity === 'number' ? record.quantity : record.quantity ?? '-')
    },
    {
      key: 'unitPrice',
      label: 'Unit Price',
      className: 'min-w-[150px]',
      render: (record) => formatCurrency(record.unitPrice)
    },
    {
      key: 'totalAmount',
      label: 'Total Amount',
      className: 'min-w-[150px]',
      render: (record) => formatCurrency(record.totalAmount)
    },
    {
      key: 'govSubsidy',
      label: 'Government Subsidy',
      className: 'min-w-[150px]',
      render: (record) => formatCurrency(record.govSubsidy)
    },
    {
      key: 'participantContribution',
      label: 'Participant Contribution',
      className: 'min-w-[190px]',
      render: (record) => formatCurrency(record.participantContribution)
    },
    {
      key: 'fundingSource',
      label: 'Funding Source',
      className: 'min-w-[200px]',
      render: (record) => record.fundingSource || '-'
    },
    {
      key: 'notes',
      label: 'Notes',
      className: 'min-w-[220px]',
      render: (record) => {
        const cleanNotes = stripHtml(record.notes);
        return cleanNotes ? (
          <span title={cleanNotes} className="block max-h-12 overflow-hidden text-sm text-muted-foreground">
            {cleanNotes}
          </span>
        ) : '-';
      }
    },
    {
      key: 'fileUrl',
      label: 'PDF Download',
      className: 'min-w-[100px]',
      render: (record) => {
        if (record.fileUrl) {
          return (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 gap-2"
              onClick={() => handleDownloadPDF(record.fileUrl!, record.invoiceNumber)}
              title="Download PDF Invoice"
            >
              <Download className="h-4 w-4" />
              {record.invoiceNumber ? `Invoice #${record.invoiceNumber}` : 'Download'}
            </Button>
          );
        }
        return '-';
      }
    },
    {
      key: 'paymentStatus',
      label: 'Payment Status',
      className: 'min-w-[180px]',
      render: (record) => record.paymentStatus || '-'
    }
  ];
}
