"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import Spinner from "@/components/ui/spin";
import type { ServiceRecord } from "./invoiceGeneratorTypes";
import { serviceRecordShowsInvoicedChip } from "./invoiceGeneratorInvoiceRecordBadge";
import { Calendar, CheckCircle, DollarSign, FileText, Receipt } from "lucide-react";

type InvoiceModalRecordRowProps = {
  record: ServiceRecord;
  selected: boolean;
  isLowCatBoard: boolean;
  isNdisBoard: boolean;
  formatCurrency: (n: number) => string;
  formatDate: (d: string | null) => string;
  invoiceAmount: (r: ServiceRecord) => number;
  onToggle: (id: string) => void;
};

function InvoiceModalRecordRow({
  record,
  selected,
  isLowCatBoard,
  isNdisBoard,
  formatCurrency,
  formatDate,
  invoiceAmount,
  onToggle,
}: InvoiceModalRecordRowProps) {
  const invoiced = serviceRecordShowsInvoicedChip(record);
  return (
    <div
      className={`flex items-start gap-3 py-2 border-b last:border-0 hover:bg-muted/50 rounded px-2 cursor-pointer ${invoiced ? 'bg-green-50/50 border-l-4 border-l-green-500' : ''
        }`}
      onClick={() => onToggle(record.id)}
    >
      <Checkbox
        checked={selected}
        onCheckedChange={() => onToggle(record.id)}
        onClick={(e) => e.stopPropagation()}
        className="mt-1"
      />
      <div className="flex-1 flex justify-between items-center">
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <p className="font-medium">{record?.service || record?.notes || 'Service'}</p>
            {invoiced && (
              <Badge variant="outline" className="bg-green-100 text-green-800 border-green-300 text-xs">
                <CheckCircle className="h-3 w-3 mr-1" />
                Invoiced
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {record.scheduledServiceDate ? formatDate(record.scheduledServiceDate) : 'N/A'} • {record.quantity}{' '}
            {record.unit}
          </p>
        </div>
        <div className="text-right">
          <p className="font-semibold">{formatCurrency(invoiceAmount(record))}</p>
          <p className="text-xs text-muted-foreground">{isLowCatBoard || isNdisBoard ? 'Total' : 'Contribution'}</p>
        </div>
      </div>
    </div>
  );
}

export type InvoiceGeneratorInvoiceModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isLowCatBoard: boolean;
  invoiceDate: string;
  dueDate: string;
  onInvoiceDateChange: (v: string) => void;
  onDueDateChange: (v: string) => void;
  eligibleRecords: ServiceRecord[];
  loadingEligible: boolean;
  selectedItems: Set<string>;
  onToggleItem: (id: string) => void;
  onSelectAll: () => void;
  formatCurrency: (n: number) => string;
  formatDate: (d: string | null) => string;
  getInvoiceAmount: (r: ServiceRecord) => number;
  isNdisBoard: boolean;
  onGeneratePdf: () => void;
  onGenerateXero: () => void;
  generatingPDF: boolean;
  generatingXero: boolean;
};

export function InvoiceGeneratorInvoiceModal({
  open,
  onOpenChange,
  isLowCatBoard,
  invoiceDate,
  dueDate,
  onInvoiceDateChange,
  onDueDateChange,
  eligibleRecords,
  loadingEligible,
  selectedItems,
  onToggleItem,
  onSelectAll,
  formatCurrency,
  formatDate,
  getInvoiceAmount,
  isNdisBoard,
  onGeneratePdf,
  onGenerateXero,
  generatingPDF,
  generatingXero,
}: InvoiceGeneratorInvoiceModalProps) {
  const eligibleTotalSelected = eligibleRecords
    .filter((r) => selectedItems.has(r.id))
    .reduce((sum, record) => sum + getInvoiceAmount(record), 0);

  const allSelected =
    eligibleRecords.length > 0 && selectedItems.size === eligibleRecords.length;

  const descriptionText = isLowCatBoard
    ? 'Select items and enter invoice details to generate a tax invoice'
    : 'Select items and enter invoice details to generate a participant tax invoice';

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Receipt className="h-5 w-5" />
            Generate Invoice
          </DialogTitle>
          <DialogDescription>{descriptionText}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-row gap-6 py-4 items-end">
          <div className="flex-1 min-w-[200px]">
            <Label htmlFor="invoiceDate" className="flex items-center gap-2 mb-1">
              <Calendar className="h-4 w-4" /> Invoice Date
            </Label>
            <Input id="invoiceDate" type="date" value={invoiceDate} onChange={(e) => onInvoiceDateChange(e.target.value)} className="w-full" />
          </div>
          <div className="flex-1 min-w-[200px]">
            <Label htmlFor="dueDate" className="flex items-center gap-2 mb-1">
              <Calendar className="h-4 w-4" /> Due Date
            </Label>
            <Input id="dueDate" type="date" value={dueDate} onChange={(e) => onDueDateChange(e.target.value)} className="w-full" />
          </div>
        </div>

        {open && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <h3 className="text-lg font-semibold">Eligible Records</h3>
                {eligibleRecords.length > 0 && (
                  <Button variant="ghost" size="sm" onClick={onSelectAll} className="h-8 text-xs">
                    {allSelected ? 'Deselect All' : 'Select All'}
                  </Button>
                )}
              </div>
              <Badge variant="secondary" className="text-lg px-3 py-1">
                <DollarSign className="h-4 w-4 mr-1" />
                Total: {formatCurrency(eligibleTotalSelected)} ({selectedItems.size} selected)
              </Badge>
            </div>

            {loadingEligible ? (
              <div className="flex items-center justify-center py-8">
                <Spinner />
                <span className="ml-2">Loading eligible records...</span>
              </div>
            ) : eligibleRecords.length > 0 ? (
              <div className="border rounded-lg p-4 max-h-60 overflow-y-auto bg-muted/30">
                <div className="space-y-2">
                  {eligibleRecords.map((record) => (
                    <InvoiceModalRecordRow
                      key={record.id}
                      record={record}
                      selected={selectedItems.has(record.id)}
                      isLowCatBoard={isLowCatBoard}
                      isNdisBoard={isNdisBoard}
                      formatCurrency={formatCurrency}
                      formatDate={formatDate}
                      invoiceAmount={getInvoiceAmount}
                      onToggle={onToggleItem}
                    />
                  ))}
                </div>
              </div>
            ) : (
              <div className="text-center py-8 text-muted-foreground">
                <FileText className="h-12 w-12 mx-auto mb-2 opacity-50" />
                <p>No eligible records found matching your filters.</p>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={onGeneratePdf}
            disabled={!selectedItems.size || generatingPDF || generatingXero}
            className="gap-2"
          >
            {generatingPDF ? (
              <>
                <Spinner />
                Generating...
              </>
            ) : (
              <>
                <Receipt className="h-4 w-4" />
                Generate PDF Invoice
              </>
            )}
          </Button>
          <Button
            onClick={onGenerateXero}
            disabled={!selectedItems.size || generatingPDF || generatingXero}
            variant="secondary"
            className="gap-2"
          >
            {generatingXero ? (
              <>
                <Spinner />
                Generating...
              </>
            ) : (
              <>
                <FileText className="h-4 w-4" />
                Generate Xero Invoice
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
