"use client";

import { Badge } from "@/components/ui/badge";
import { TableCell, TableRow } from "@/components/ui/table";
import type { ServiceRecord } from "./monthlyStatementPageTypes";

type Props = {
  service: ServiceRecord;
  formatDate: (value: string | null | undefined) => string;
  formatCurrency: (amount?: number | null) => string;
  getServiceProviderLabel: (service: ServiceRecord) => string;
  sanitizeNotesHtml: (html: string) => string;
};

function transactionBadgeVariant(status: string): "destructive" | "default" | "secondary" {
  const s = status.toLowerCase();
  if (s.includes("cancelled")) return "destructive";
  if (s.includes("delivered")) return "default";
  return "secondary";
}

export function MonthlyStatementServiceTableRow({
  service,
  formatDate,
  formatCurrency,
  getServiceProviderLabel,
  sanitizeNotesHtml,
}: Props) {
  const scheduledDisplay = service.scheduledServiceDate
    ? formatDate(service.scheduledServiceDate)
    : service.scheduledShiftStart
      ? formatDate(service.scheduledShiftStart)
      : "N/A";

  const deliveryDisplay = service.serviceDeliveryDate
    ? formatDate(service.serviceDeliveryDate)
    : service.actualShiftEndDateTime
      ? formatDate(service.actualShiftEndDateTime)
      : "N/A";

  const hasStatus = !!(service.transactionStatus && service.transactionStatus.trim() !== "");

  return (
    <TableRow className="text-xs">
      <TableCell className="whitespace-nowrap">{service.participant || service.participantName || "-"}</TableCell>
      <TableCell className="min-w-[250px]">{service.service || service.taskName || "-"}</TableCell>
      <TableCell className="min-w-[180px]">{getServiceProviderLabel(service)}</TableCell>
      <TableCell className="whitespace-nowrap">{scheduledDisplay}</TableCell>
      <TableCell className="whitespace-nowrap">{deliveryDisplay}</TableCell>
      <TableCell className="whitespace-nowrap">
        {hasStatus ? (
          <Badge
            variant={transactionBadgeVariant(service.transactionStatus || "")}
            className="text-xs w-max"
          >
            {service.transactionStatus}
          </Badge>
        ) : (
          "N/A"
        )}
      </TableCell>
      <TableCell className="text-center">
        {service.committedAtHmForDelivery && service.committedAtHmForDelivery > 0 ? (
          <span className="inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium bg-blue-500 text-white">
            Yes
          </span>
        ) : (
          <span className="inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium bg-background text-foreground border border-input dark:bg-white/10 dark:text-white dark:border-white/10">
            No
          </span>
        )}
      </TableCell>
      <TableCell className="whitespace-nowrap">{service.unit || "-"}</TableCell>
      <TableCell className="text-right">{Number(service.quantity ?? 0).toFixed(2)}</TableCell>
      <TableCell className="text-right">{formatCurrency(service.unitPrice ?? 0)}</TableCell>
      <TableCell className="text-right font-medium">{formatCurrency(service.totalAmount ?? 0)}</TableCell>
      <TableCell className="text-right">{formatCurrency(service.govSubsidy ?? 0)}</TableCell>
      <TableCell className="text-right">{formatCurrency(service.participantContribution ?? 0)}</TableCell>
      <TableCell className="min-w-[150px]">{service.fundingSource || "N/A"}</TableCell>
      <TableCell className="max-w-[250px]">
        {service.notes && service.notes.trim() ? (
          <div
            className="notes-cell text-sm prose prose-p:my-0.5 prose-p:leading-tight max-w-none dark:prose-invert"
            dangerouslySetInnerHTML={{ __html: sanitizeNotesHtml(service.notes) }}
          />
        ) : (
          "N/A"
        )}
      </TableCell>
    </TableRow>
  );
}
