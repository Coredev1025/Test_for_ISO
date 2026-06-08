"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import Spinner from "@/components/ui/spin";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar as CalendarComponent } from "@/components/ui/calendar";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  TRANSACTION_STATUS_FILTERS,
  PAYMENT_STATUS_FILTERS,
} from "./invoiceGeneratorConstants";
import type { ServiceRecord, TableColumn } from "./invoiceGeneratorTypes";
import { serviceRecordShowsInvoicedChip } from "./invoiceGeneratorInvoiceRecordBadge";
import {
  ArrowDown,
  ArrowLeftCircle,
  ArrowRightCircle,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  Calendar,
  CheckCircle,
  Clock,
  DollarSign,
  FileSpreadsheet,
  FileText,
  Filter,
  HelpCircle,
  Percent,
  Receipt,
  Search,
  X,
} from "lucide-react";
import { formatDistanceToNow, format } from "date-fns";
import type { DateRange } from "react-day-picker";
import type { RefObject, Dispatch, SetStateAction } from "react";
import type { SyncStatus } from "@/app/context";

function formatRangeLabel(range: DateRange | undefined, emptyLabel: string) {
  if (!range?.from) return emptyLabel;
  if (range.to) {
    return (
      <>
        {format(range.from, "dd/MM/yyyy")} - {format(range.to, "dd/MM/yyyy")}
      </>
    );
  }
  return format(range.from, "dd/MM/yyyy");
}

type DashboardTopProps = {
  isNdisBoard: boolean;
  isLowCatBoard: boolean;
  invoiceLabel: string;
  handleManualSync: () => Promise<void>;
  isManualSyncing: boolean;
  syncStatuses: SyncStatus[];
  boardId: string;
  setShowHelpDialog: Dispatch<SetStateAction<boolean>>;
  handleExportCSV: () => Promise<void>;
  exportingCSV: boolean;
  handleOpenInvoiceModal: () => void;
  lastSyncedAt: Date | null;
};

function InvoiceGeneratorDashboardTop({
  isNdisBoard,
  isLowCatBoard,
  invoiceLabel,
  handleManualSync,
  isManualSyncing,
  syncStatuses,
  boardId,
  setShowHelpDialog,
  handleExportCSV,
  exportingCSV,
  handleOpenInvoiceModal,
  lastSyncedAt,
}: DashboardTopProps) {
  const manualSyncBusy = syncStatuses.some(
    (s) => s.boardId === boardId && (s.status === "started" || s.status === "in-progress"),
  );
  const description = isNdisBoard
    ? "Manage NDIS service records and export NDIA claim CSV."
    : isLowCatBoard
      ? "Manage service records and generate tax invoices."
      : "Manage service records, submit claims and generate participant tax invoices.";

  return (
    <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-bold">Invoice Generator</h1>
        <p className="text-muted-foreground">{description}</p>
      </div>
      <div className="flex flex-col items-end gap-3">
        <div className="flex flex-wrap justify-end gap-2 pl-2">
          <div className="flex flex-col items-start gap-2">
            <div className="flex gap-2">
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="secondary"
                      className="gap-2"
                      onClick={handleManualSync}
                      disabled={isManualSyncing || manualSyncBusy}
                    >
                      {isManualSyncing ? (
                        <>
                          <Spinner className="h-4 w-4" />
                          Syncing...
                        </>
                      ) : (
                        <>Resync Data</>
                      )}
                      <HelpCircle
                        className="h-4 w-4"
                        aria-label="Learn more about Resync Data"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowHelpDialog(true);
                        }}
                      />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    It downloads brand-new data from the server, including any edits and new records.
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
              <Button variant="outline" onClick={handleExportCSV} className="gap-2" disabled={exportingCSV}>
                <FileSpreadsheet className="h-4 w-4" />
                Export to CSV
              </Button>
              <Button className="gap-2" onClick={handleOpenInvoiceModal}>
                <Receipt className="h-4 w-4" />
                {invoiceLabel}
              </Button>
            </div>
            <div className="flex items-start gap-2 text-sm text-muted-foreground">
              <Clock className="h-4 w-4" />
              {lastSyncedAt ? (
                <span>Last refreshed {formatDistanceToNow(lastSyncedAt, { addSuffix: true })}</span>
              ) : (
                <span>Not refreshed yet</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

type FiltersBarProps = {
  participantFilter: string;
  setParticipantFilter: Dispatch<SetStateAction<string>>;
  uniqueParticipants: string[];
  scheduledServiceDateRange: DateRange | undefined;
  setScheduledServiceDateRange: Dispatch<SetStateAction<DateRange | undefined>>;
  serviceDeliveryDateRange: DateRange | undefined;
  setServiceDeliveryDateRange: Dispatch<SetStateAction<DateRange | undefined>>;
  transactionStatusFilter: string;
  setTransactionStatusFilter: Dispatch<SetStateAction<string>>;
  paymentStatusFilter: string;
  setPaymentStatusFilter: Dispatch<SetStateAction<string>>;
  jobStatusFilter: string;
  setJobStatusFilter: Dispatch<SetStateAction<string>>;
  isNdisBoard: boolean;
  ndisStatusFieldLabel: string;
  ndisPaymentStatusOptions: string[];
};

function InvoiceGeneratorFiltersBar({
  participantFilter,
  setParticipantFilter,
  uniqueParticipants,
  scheduledServiceDateRange,
  setScheduledServiceDateRange,
  serviceDeliveryDateRange,
  setServiceDeliveryDateRange,
  transactionStatusFilter,
  setTransactionStatusFilter,
  paymentStatusFilter,
  setPaymentStatusFilter,
  jobStatusFilter,
  setJobStatusFilter,
  isNdisBoard,
  ndisStatusFieldLabel,
  ndisPaymentStatusOptions,
}: FiltersBarProps) {
  return (
    <div className="flex flex-nowrap gap-4 mb-6 overflow-x-auto p-2">
      <div className="w-fit flex-shrink-0">
        <Select value={participantFilter} onValueChange={setParticipantFilter}>
          <SelectTrigger className="w-full">
            <div className="flex items-center gap-2 min-w-0 w-full">
              <Search className="h-4 w-4 flex-shrink-0" />
              <SelectValue placeholder="Participant" className="truncate" />
            </div>
          </SelectTrigger>
          <SelectContent className="max-h-[300px] overflow-y-auto">
            <SelectItem value="all">All Participants</SelectItem>
            {uniqueParticipants.map((participant) => (
              <SelectItem key={participant} value={participant}>
                {participant}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Popover>
        <PopoverTrigger asChild>
          <Button variant="outline" className="w-fit justify-start text-left font-normal flex-shrink-0">
            <div className="flex items-center gap-2 min-w-0 w-full">
              <Calendar className="h-4 w-4 flex-shrink-0" />
              <span className="truncate">{formatRangeLabel(scheduledServiceDateRange, "Scheduled Service Date")}</span>
            </div>
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <CalendarComponent
            mode="range"
            selected={scheduledServiceDateRange}
            onSelect={setScheduledServiceDateRange}
            numberOfMonths={2}
            initialFocus
          />
        </PopoverContent>
      </Popover>
      {scheduledServiceDateRange?.from && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setScheduledServiceDateRange(undefined)}
          className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </Button>
      )}

      <Popover>
        <PopoverTrigger asChild>
          <Button variant="outline" className="w-fit justify-start text-left font-normal flex-shrink-0">
            <div className="flex items-center gap-2 min-w-0 w-full">
              <Calendar className="h-4 w-4 flex-shrink-0" />
              <span className="truncate">{formatRangeLabel(serviceDeliveryDateRange, "Service Delivery Date")}</span>
            </div>
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <CalendarComponent
            mode="range"
            selected={serviceDeliveryDateRange}
            onSelect={setServiceDeliveryDateRange}
            numberOfMonths={2}
            initialFocus
          />
        </PopoverContent>
      </Popover>
      {serviceDeliveryDateRange?.from && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setServiceDeliveryDateRange(undefined)}
          className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </Button>
      )}

      {!isNdisBoard && (
        <Select value={transactionStatusFilter} onValueChange={setTransactionStatusFilter}>
          <SelectTrigger className="w-fit flex-shrink-0 min-w-[220px]">
            <div className="flex items-center gap-2 min-w-0 w-full">
              <Filter className="h-4 w-4 flex-shrink-0" />
              <SelectValue placeholder="Transaction Status" className="truncate" />
            </div>
          </SelectTrigger>
          <SelectContent>
            {TRANSACTION_STATUS_FILTERS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      {isNdisBoard && (
        <Select value={jobStatusFilter} onValueChange={setJobStatusFilter}>
          <SelectTrigger className="w-fit flex-shrink-0 min-w-[180px]">
            <div className="flex items-center gap-2 min-w-0 w-full">
              <Filter className="h-4 w-4 flex-shrink-0" />
              <SelectValue placeholder={ndisStatusFieldLabel} className="truncate" />
            </div>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All {ndisStatusFieldLabel}</SelectItem>
            <SelectItem value="Scheduled">Scheduled</SelectItem>
            <SelectItem value="Completed">Completed</SelectItem>
            <SelectItem value="Cancelled">Cancelled</SelectItem>
          </SelectContent>
        </Select>
      )}

      <Select value={paymentStatusFilter} onValueChange={setPaymentStatusFilter}>
        <SelectTrigger className="w-fit flex-shrink-0">
          <div className="flex items-center gap-2 min-w-0 w-full">
            <Filter className="h-4 w-4 flex-shrink-0" />
            <SelectValue placeholder="Payment Status" className="truncate" />
          </div>
        </SelectTrigger>
        <SelectContent>
          {isNdisBoard ? (
            <>
              <SelectItem value="all">All Payment Status</SelectItem>
              {ndisPaymentStatusOptions.map((status) => (
                <SelectItem key={status} value={status}>
                  {status}
                </SelectItem>
              ))}
            </>
          ) : (
            PAYMENT_STATUS_FILTERS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))
          )}
        </SelectContent>
      </Select>
    </div>
  );
}

type SummaryProps = {
  filteredSummary: {
    totalRecords: number;
    totalAmount: number;
    totalGovSubsidy: number;
    totalParticipantContribution: number;
  };
  formatCurrency: (n: number) => string;
  isLowCatBoard: boolean;
  isNdisBoard: boolean;
};

function InvoiceGeneratorSummaryCards({
  filteredSummary,
  formatCurrency,
  isLowCatBoard,
  isNdisBoard,
}: SummaryProps) {
  return (
    <div className={`grid grid-cols-1 md:grid-cols-4 gap-6 mb-6`}>
      <Card className="p-6">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-muted-foreground">Total Records</p>
            <p className="text-2xl font-bold">{filteredSummary.totalRecords}</p>
          </div>
          <BarChart3 className="h-8 w-8 text-blue-600" />
        </div>
      </Card>

      <Card className="p-6">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-muted-foreground">Total Amount</p>
            <p className="text-2xl font-bold">{formatCurrency(filteredSummary.totalAmount)}</p>
          </div>
          <DollarSign className="h-8 w-8 text-blue-600" />
        </div>
      </Card>

      {!isLowCatBoard && !isNdisBoard && (
        <>
          <Card className="p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-muted-foreground">Total Government Subsidy</p>
                <p className="text-2xl font-bold text-green-600">{formatCurrency(filteredSummary.totalGovSubsidy)}</p>
              </div>
              <CheckCircle className="h-8 w-8 text-green-600" />
            </div>
          </Card>

          <Card className="p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-muted-foreground">Total Participant Contribution</p>
                <p className="text-2xl font-bold text-purple-600">
                  {formatCurrency(filteredSummary.totalParticipantContribution)}
                </p>
              </div>
              <Percent className="h-8 w-8 text-purple-600" />
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

type TableSectionProps = {
  canScrollLeft: boolean;
  canScrollRight: boolean;
  handleHorizontalScroll: (direction: "left" | "right") => void;
  tableContainerRef: RefObject<HTMLDivElement>;
  tableColumns: TableColumn[];
  sortBy: "scheduledServiceDate" | "serviceDeliveryDate";
  sortOrder: "asc" | "desc";
  setSortBy: Dispatch<SetStateAction<"scheduledServiceDate" | "serviceDeliveryDate">>;
  setSortOrder: Dispatch<SetStateAction<"asc" | "desc">>;
  loading: boolean;
  error: string | null;
  currentItems: ServiceRecord[];
};

function InvoiceGeneratorServiceRecordsTable({
  canScrollLeft,
  canScrollRight,
  handleHorizontalScroll,
  tableContainerRef,
  tableColumns,
  sortBy,
  sortOrder,
  setSortBy,
  setSortOrder,
  loading,
  error,
  currentItems,
}: TableSectionProps) {
  return (
    <div className="relative">
      {canScrollLeft && (
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="absolute left-2 top-1/2 z-10 flex -translate-y-1/2 shadow-md bg-background/95 dark:bg-black/90 dark:text-white dark:border-white/10"
          onClick={() => handleHorizontalScroll("left")}
          aria-label="Scroll table left"
        >
          <ArrowLeftCircle className="h-5 w-5" />
        </Button>
      )}
      {canScrollRight && (
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="absolute right-2 top-1/2 z-10 flex -translate-y-1/2 shadow-md bg-background/95 dark:bg-black/90 dark:text-white dark:border-white/10"
          onClick={() => handleHorizontalScroll("right")}
          aria-label="Scroll table right"
        >
          <ArrowRightCircle className="h-5 w-5" />
        </Button>
      )}
      <div
        ref={tableContainerRef}
        className="overflow-x-auto rounded-lg border bg-white text-foreground dark:bg-black dark:text-white dark:border-white/10"
      >
        <Table className="min-w-[2400px] dark:text-white">
          <TableHeader>
            <TableRow>
              {tableColumns.map((column) => {
                const isSortable = column.key === "scheduledServiceDate" || column.key === "serviceDeliveryDate";
                const isActiveSort = sortBy === column.key;
                return (
                  <TableHead
                    key={column.key}
                    className={`${column.className ?? ""} whitespace-nowrap dark:text-white ${isSortable ? "cursor-pointer hover:bg-muted/50 dark:hover:bg-white/10" : ""} ${isActiveSort ? "text-primary font-semibold dark:text-white" : ""}`}
                    onClick={
                      isSortable
                        ? () => {
                            if (isActiveSort) {
                              setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
                            } else {
                              setSortBy(column.key as "scheduledServiceDate" | "serviceDeliveryDate");
                              setSortOrder("asc");
                            }
                          }
                        : undefined
                    }
                  >
                    <div className="flex items-center gap-2">
                      <span className={isActiveSort ? "text-primary dark:text-white" : ""}>{column.label}</span>
                      {isSortable && (
                        <span className="inline-flex items-center justify-center w-4 h-4 flex-shrink-0">
                          {isActiveSort ? (
                            sortOrder === "asc" ? (
                              <ArrowUp className="h-4 w-4 text-primary dark:text-white" />
                            ) : (
                              <ArrowDown className="h-4 w-4 text-primary dark:text-white" />
                            )
                          ) : (
                            <ArrowUpDown className="h-4 w-4 text-muted-foreground dark:text-white" />
                          )}
                        </span>
                      )}
                    </div>
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={tableColumns.length} className="h-64 text-center">
                  <div className="flex flex-col items-center justify-center">
                    <Spinner />
                    <p className="mt-4 text-muted-foreground dark:text-white">Loading service records...</p>
                  </div>
                </TableCell>
              </TableRow>
            ) : error ? (
              <TableRow>
                <TableCell colSpan={tableColumns.length} className="h-64 text-center">
                  <div className="flex flex-col items-center justify-center">
                    <X className="h-8 w-8 text-destructive mb-2" />
                    <p className="text-destructive">Error: {error}</p>
                  </div>
                </TableCell>
              </TableRow>
            ) : currentItems.length === 0 ? (
              <TableRow>
                <TableCell colSpan={tableColumns.length} className="h-64 text-center">
                  <div className="flex flex-col items-center justify-center">
                    <FileText className="h-8 w-8 text-muted-foreground mb-2" />
                    <p className="text-muted-foreground dark:text-white">No service records found matching your criteria.</p>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              currentItems.map((record) => (
                <TableRow
                  key={record.id}
                  className={
                    serviceRecordShowsInvoicedChip(record)
                      ? "bg-green-50 text-gray-600 dark:bg-black dark:text-white"
                      : "hover:bg-blue-50 transition-colors dark:hover:bg-white/10 dark:text-white"
                  }
                >
                  {tableColumns.map((column) => (
                    <TableCell key={`${record.id}-${column.key}`} className={column.className}>
                      {column.render(record)}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

type PaginationProps = {
  currentPage: number;
  setCurrentPage: Dispatch<SetStateAction<number>>;
  totalPages: number;
};

function InvoiceGeneratorPaginationBar({ currentPage, setCurrentPage, totalPages }: PaginationProps) {
  return (
    <div className="mt-4 flex justify-center dark:text-white">
      <Pagination>
        <PaginationContent>
          <PaginationItem>
            <PaginationPrevious
              onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
              className={currentPage === 1 ? "pointer-events-none opacity-50" : "cursor-pointer"}
            />
          </PaginationItem>

          {Array.from({ length: totalPages }, (_, i) => i + 1)
            .filter((page) => page === 1 || page === totalPages || (page >= currentPage - 1 && page <= currentPage + 1))
            .map((page, i, arr) => (
              <div key={`pagination-${page}`} style={{ display: "flex" }}>
                {i > 0 && arr[i - 1] !== page - 1 && (
                  <PaginationItem>
                    <PaginationEllipsis />
                  </PaginationItem>
                )}
                <PaginationItem>
                  <PaginationLink onClick={() => setCurrentPage(page)} isActive={currentPage === page}>
                    {page}
                  </PaginationLink>
                </PaginationItem>
              </div>
            ))}

          <PaginationItem>
            <PaginationNext
              onClick={() => setCurrentPage(Math.min(totalPages, currentPage + 1))}
              className={currentPage === totalPages ? "pointer-events-none opacity-50" : "cursor-pointer"}
            />
          </PaginationItem>
        </PaginationContent>
      </Pagination>
    </div>
  );
}

export type InvoiceGeneratorDashboardProps = DashboardTopProps &
  FiltersBarProps &
  SummaryProps &
  TableSectionProps &
  PaginationProps;

export function InvoiceGeneratorDashboard(props: InvoiceGeneratorDashboardProps) {
  return (
    <Card className="p-6">
      <InvoiceGeneratorDashboardTop
        isNdisBoard={props.isNdisBoard}
        isLowCatBoard={props.isLowCatBoard}
        invoiceLabel={props.invoiceLabel}
        handleManualSync={props.handleManualSync}
        isManualSyncing={props.isManualSyncing}
        syncStatuses={props.syncStatuses}
        boardId={props.boardId}
        setShowHelpDialog={props.setShowHelpDialog}
        handleExportCSV={props.handleExportCSV}
        exportingCSV={props.exportingCSV}
        handleOpenInvoiceModal={props.handleOpenInvoiceModal}
        lastSyncedAt={props.lastSyncedAt}
      />
      <InvoiceGeneratorFiltersBar
        participantFilter={props.participantFilter}
        setParticipantFilter={props.setParticipantFilter}
        uniqueParticipants={props.uniqueParticipants}
        scheduledServiceDateRange={props.scheduledServiceDateRange}
        setScheduledServiceDateRange={props.setScheduledServiceDateRange}
        serviceDeliveryDateRange={props.serviceDeliveryDateRange}
        setServiceDeliveryDateRange={props.setServiceDeliveryDateRange}
        transactionStatusFilter={props.transactionStatusFilter}
        setTransactionStatusFilter={props.setTransactionStatusFilter}
        paymentStatusFilter={props.paymentStatusFilter}
        setPaymentStatusFilter={props.setPaymentStatusFilter}
        jobStatusFilter={props.jobStatusFilter}
        setJobStatusFilter={props.setJobStatusFilter}
        isNdisBoard={props.isNdisBoard}
        ndisStatusFieldLabel={props.ndisStatusFieldLabel}
        ndisPaymentStatusOptions={props.ndisPaymentStatusOptions}
      />
      <InvoiceGeneratorSummaryCards
        filteredSummary={props.filteredSummary}
        formatCurrency={props.formatCurrency}
        isLowCatBoard={props.isLowCatBoard}
        isNdisBoard={props.isNdisBoard}
      />
      <div className="mb-4">
        <h2 className="text-xl font-semibold dark:text-white">Service Records</h2>
      </div>
      <InvoiceGeneratorServiceRecordsTable
        canScrollLeft={props.canScrollLeft}
        canScrollRight={props.canScrollRight}
        handleHorizontalScroll={props.handleHorizontalScroll}
        tableContainerRef={props.tableContainerRef}
        tableColumns={props.tableColumns}
        sortBy={props.sortBy}
        sortOrder={props.sortOrder}
        setSortBy={props.setSortBy}
        setSortOrder={props.setSortOrder}
        loading={props.loading}
        error={props.error}
        currentItems={props.currentItems}
      />
      <InvoiceGeneratorPaginationBar
        currentPage={props.currentPage}
        setCurrentPage={props.setCurrentPage}
        totalPages={props.totalPages}
      />
    </Card>
  );
}
