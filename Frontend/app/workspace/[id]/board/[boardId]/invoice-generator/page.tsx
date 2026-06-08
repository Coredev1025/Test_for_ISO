"use client";

import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { Header } from "@/components/ui/header";
import { useState, useEffect, useCallback, useRef } from "react";
import { useAppContext } from "@/app/context";
import axios from "@/app/utils/axiosConfig";
import { showSuccessToast, showErrorToast, showInfoToast, showWarningToast } from "@/lib/toast-utils";
import { canAccessWorkspace, isCareManagementLabel } from "@/lib/access";
import { DateRange } from "react-day-picker";
import { NDIS_PAYMENT_STATUS_OPTIONS } from "./invoiceGeneratorConstants";
import { getDefaultInvoiceDates } from "./invoiceGeneratorDateUtils";
import type { ServiceRecord, InvoiceSummary } from "./invoiceGeneratorTypes";
import { buildInvoiceTableColumns } from "./invoiceGeneratorTableColumns";
import {
  fetchInvoiceGeneratorEligibleRecords,
  isEligibleFetchAbort,
  showEligibleFetchErrorToast,
} from "./invoiceGeneratorEligibleFetch";
import { fetchInvoiceGeneratorTablePage, isTableFetchAbort } from "./invoiceGeneratorTableFetch";
import { runInvoiceGeneratorCsvExport } from "./invoiceGeneratorCsvExport";
import { InvoiceGeneratorResyncHelpDialog } from "./InvoiceGeneratorResyncHelpDialog";
import { InvoiceGeneratorInvoiceModal } from "./InvoiceGeneratorInvoiceModal";
import { InvoiceGeneratorDashboard } from "./InvoiceGeneratorDashboard";
import { isInvoiceGeneratorRouteId } from "./invoiceGeneratorRouteIds";
import { resolveModalInvoiceSelection, extractItemIdsForPdfInvoice } from "./invoiceGeneratorModalSelection";
import {
  buildPdfInvoiceApiUrl,
  postPdfParticipantTaxInvoice,
  postItemsInvoicedWithPdf,
  downloadInvoicePdfToDisk,
} from "./invoiceGeneratorPdfInvoiceFlow";
import {
  buildXeroInvoiceApiUrl,
  postXeroParticipantTaxInvoice,
  postItemsInvoicedXero,
} from "./invoiceGeneratorXeroInvoiceFlow";
import { getManualRefreshPlan } from "./invoiceGeneratorManualRefreshPlan";
import {
  readBoardNameFromSessionOrFallback,
  buildInitialManualSyncStatus,
  mergeSyncStatusesForManualStart,
  postManualBoardSync,
  showManualSyncRequestErrorToast,
} from "./invoiceGeneratorManualSyncHelpers";
import { runInvoiceGeneratorSyncStatusPoll } from "./invoiceGeneratorSyncPoll";

const INVOICE_ISO_PLUS_SUFFIX = "(ISO+™)";

function stripTrailingIsoPlusInvoiceMarker(invoiceNumber: string): string {
  let t = invoiceNumber;
  let end = t.length;
  while (end > 0 && /\s/.test(t[end - 1])) end--;
  t = t.slice(0, end);
  if (t.length < INVOICE_ISO_PLUS_SUFFIX.length || !t.endsWith(")")) return invoiceNumber;
  if (!t.endsWith(INVOICE_ISO_PLUS_SUFFIX)) return invoiceNumber;
  let start = t.length - INVOICE_ISO_PLUS_SUFFIX.length;
  while (start > 0 && /\s/.test(t[start - 1])) start--;
  return t.slice(0, start);
}

function stripHtmlTagsLinear(str: string): string {
  let out = "";
  let i = 0;
  while (i < str.length) {
    const lt = str.indexOf("<", i);
    if (lt === -1) {
      out += str.slice(i);
      break;
    }
    out += str.slice(i, lt);
    const gt = str.indexOf(">", lt + 1);
    if (gt === -1) {
      out += str.slice(lt);
      break;
    }
    i = gt + 1;
  }
  return out;
}



export default function InvoiceGenerator() {
  const router = useRouter();
  const pathname = usePathname();
  const id = pathname.split('/')[2];
  const boardId = pathname.split('/')[4];
  const { workspaces, user, setCurrentWorkspaceId, syncStatuses, setSyncStatuses } = useAppContext();
  const workspace = workspaces.find(w => w.id.toString() === id);
  
  const [boardLabel, setBoardLabel] = useState<string>('');

  const [serviceRecords, setServiceRecords] = useState<ServiceRecord[]>([]);
  const [summary, setSummary] = useState<InvoiceSummary>({
    totalRecords: 0,
    invoiced: 0,
    pending: 0,
    totalValue: 0,
    totalGovSubsidy: 0,
    totalParticipantContribution: 0
  });
  const [participantFilter, setParticipantFilter] = useState("all");
  const [scheduledServiceDateRange, setScheduledServiceDateRange] = useState<DateRange | undefined>();
  const [serviceDeliveryDateRange, setServiceDeliveryDateRange] = useState<DateRange | undefined>();
  const [transactionStatusFilter, setTransactionStatusFilter] = useState("all");
  const [paymentStatusFilter, setPaymentStatusFilter] = useState("all");
  const [jobStatusFilter, setJobStatusFilter] = useState("all");
  const [ndisStatusFieldLabel, setNdisStatusFieldLabel] = useState<string>('Job Status');
  const [ndisPaymentStatusOptions, setNdisPaymentStatusOptions] = useState<string[]>(NDIS_PAYMENT_STATUS_OPTIONS);
  const [statusFilter, setStatusFilter] = useState("all");
  const [sortBy, setSortBy] = useState<"scheduledServiceDate" | "serviceDeliveryDate">("scheduledServiceDate");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");
  const [loading, setLoading] = useState(true);
  const [exportingCSV, setExportingCSV] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const ITEMS_PER_PAGE = 10;

  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [isManualSyncing, setIsManualSyncing] = useState(false);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const isGeneratingInvoiceRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const eligibleRecordsAbortControllerRef = useRef<AbortController | null>(null);
  const syncCheckIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const previousSyncStatusRef = useRef<{ boardId: string; status: string; startTime?: number; seenInContext?: boolean } | null>(null);

  // Modal state for invoice generation
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [eligibleRecords, setEligibleRecords] = useState<ServiceRecord[]>([]);
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  const [loadingEligible, setLoadingEligible] = useState(false);
  const defaultInvoiceDatesRef = useRef<{ invoiceDate: string; dueDate: string } | null>(null);
  if (!defaultInvoiceDatesRef.current) {
    defaultInvoiceDatesRef.current = getDefaultInvoiceDates();
  }
  const [invoiceDate, setInvoiceDate] = useState<string>(defaultInvoiceDatesRef.current!.invoiceDate);
  const [dueDate, setDueDate] = useState<string>(defaultInvoiceDatesRef.current!.dueDate);
  const [uniqueParticipants, setUniqueParticipants] = useState<string[]>([]);
  const [showHelpDialog, setShowHelpDialog] = useState(false);
  const [generatingPDF, setGeneratingPDF] = useState(false);
  const [generatingXero, setGeneratingXero] = useState(false);

  const clearAllFilters = useCallback(() => {
    setParticipantFilter("all");
    setScheduledServiceDateRange(undefined);
    setServiceDeliveryDateRange(undefined);
    setTransactionStatusFilter("all");
    setPaymentStatusFilter("all");
    setJobStatusFilter("all");
    setStatusFilter("all");
  }, []);

  useEffect(() => {
    if (id) {
      setCurrentWorkspaceId(id);
    }
    return () => {
      setCurrentWorkspaceId(null);
    };
  }, [id, setCurrentWorkspaceId]);

  useEffect(() => {
    const fetchBoardLabel = async () => {
      try {
        const response = await axios.get(
          `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/boards?id=${boardId}`,
          {
            headers: {
              'Content-Type': 'application/json',
              'Accept': 'application/json'
            }
          }
        );
        if (response.data?.board?.label) {
          setBoardLabel(response.data.board.label);
        }
      } catch (err) {
        console.error('Error fetching board label:', err);
      }
    };

    if (boardId) {
      fetchBoardLabel();
    }
  }, [boardId]);

  const isLowCatBoard = boardLabel === 'Care Management - SaH - Low Cat';
  const isCareManagementBoard = isCareManagementLabel(boardLabel);
  const isNdisBoard = typeof boardLabel === 'string' && boardLabel.toLowerCase().includes('ndis');
  const isNdisCertificationOrVerificationBoard =
    boardLabel === 'Care Management - NDIS - Certification' ||
    boardLabel === 'Care Management - NDIS - Verification';
  const canAccessInvoiceGenerator = isCareManagementBoard && canAccessWorkspace(user, workspace);

  useEffect(() => {
    if (!boardLabel) return;
    // Avoid false-deny while workspace context is still loading for ISO+ users
    if (user.role === 'isoplus_user' && !workspace) return;
    if (!canAccessInvoiceGenerator) {
      router.replace("/workspace/access-denied");
    }
  }, [
    boardLabel,
    canAccessInvoiceGenerator,
    workspace,
    router,
    user.role,
  ]);

  const handleManualRefresh = useCallback(async (silent = false, clearFilters = false) => {
    if (!id || !boardId) {
      if (!silent) {
        showErrorToast('Workspace or board missing', { description: 'Please navigate back and select a workspace again.' });
      }
      return;
    }

    if (clearFilters) {
      clearAllFilters();
    }

    const plan = getManualRefreshPlan(syncStatuses, boardId);

    if (plan === "completed") {
      if (!silent) {
        showSuccessToast('Manual sync completed', {
          description: 'The sync job has finished successfully. Reloading service records with latest data...'
        });
      }
      setTimeout(() => setRefreshKey((prev) => prev + 1), 500);
      return;
    }

    if (plan === "active") {
      if (!silent) {
        showInfoToast('Refreshing data', {
          description: 'Loading the latest cached service records. Sync is in progress - latest changes may appear after sync completes.'
        });
      }
      setRefreshKey((prev) => prev + 1);
      return;
    }

    if (plan === "failed") {
      if (!silent) {
        showErrorToast('Sync job failed', {
          description: 'The last sync job encountered an error. Data refreshed, but you may want to trigger a new sync.'
        });
      }
      setRefreshKey((prev) => prev + 1);
      return;
    }

    if (!silent) {
      showInfoToast('Refreshing data', {
        description: 'Loading the latest cached service records...'
      });
    }
    setRefreshKey((prev) => prev + 1);
  }, [id, boardId, clearAllFilters, syncStatuses]);

  const stopSyncChecking = useCallback(() => {
    if (syncCheckIntervalRef.current) {
      clearInterval(syncCheckIntervalRef.current);
      syncCheckIntervalRef.current = null;
    }
    previousSyncStatusRef.current = null;
  }, []);

  const checkSyncStatus = useCallback(async () => {
    if (!id || !boardId) return;

    try {
      await runInvoiceGeneratorSyncStatusPoll({
        workspaceId: id,
        boardId,
        previousSyncRef: previousSyncStatusRef,
        setSyncStatuses,
        stopSyncChecking,
        onSyncCompletedRefresh: () => handleManualRefresh(true, true),
      });
    } catch (err: unknown) {
      console.error("Error checking sync status:", err);
    }
  }, [id, boardId, handleManualRefresh, stopSyncChecking, setSyncStatuses]);

  useEffect(() => {
    return () => {
      stopSyncChecking();
    };
  }, [stopSyncChecking]);

  // Update "last refreshed" time display every 1 minute
  // This forces a re-render to update the relative time text (e.g., "2 minutes ago" -> "3 minutes ago")
  useEffect(() => {
    const refreshTimeInterval = setInterval(() => {
      // Force a re-render to update "last refreshed" relative time in the dashboard
      // We use a dummy state update to trigger re-render without changing actual data
      setLastSyncedAt(prev => prev ? new Date(prev.getTime()) : null);
    }, 60000); // Update every 1 minute

    return () => {
      clearInterval(refreshTimeInterval);
    };
  }, []);

  // Fetch unique participants for the modal dropdown using dedicated endpoint
  useEffect(() => {
    const fetchParticipants = async () => {
      try {
        const apiUrl = isNdisBoard
          ? `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/items/${id}/${boardId}/invoice-generator-ndis/participants`
          : `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/items/${id}/${boardId}/invoice-generator/participants`;

        const response = await axios.get(apiUrl, {
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json'
          }
        });

        if (response.data?.participants) {
          const participants = response.data.participants.filter((p: string) => p && p.trim() !== '');
          setUniqueParticipants(participants as string[]);
        }
      } catch (err) {
        console.error('Error fetching participants:', err);
      }
    };

    if (id && boardId) {
      fetchParticipants();
    }
  }, [id, boardId, isNdisBoard]);

  // Fetch NDIS Payment Status options (dynamic, falls back to defaults)
  useEffect(() => {
    const fetchPaymentStatusOptions = async () => {
      try {
        if (!isNdisBoard) return;
        const apiUrl = `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/items/${id}/${boardId}/invoice-generator-ndis/payment-status-options`;
        const response = await axios.get(apiUrl, {
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json'
          }
        });
        const options = Array.isArray(response.data?.options) ? response.data.options : [];
        const cleaned = options.map((o: any) => String(o || '').trim()).filter((s: string) => s);
        if (cleaned.length > 0) {
          setNdisPaymentStatusOptions(cleaned);
        } else {
          setNdisPaymentStatusOptions(NDIS_PAYMENT_STATUS_OPTIONS);
        }
      } catch (err) {
        setNdisPaymentStatusOptions(NDIS_PAYMENT_STATUS_OPTIONS);
      }
    };

    if (id && boardId && isNdisBoard) {
      fetchPaymentStatusOptions();
    }
  }, [id, boardId, isNdisBoard]);

  // Fetch eligible records when modal opens - use current filters
  useEffect(() => {
    const loadEligible = async () => {
      if (!showInvoiceModal) {
        setEligibleRecords([]);
        return;
      }

      if (eligibleRecordsAbortControllerRef.current) {
        eligibleRecordsAbortControllerRef.current.abort();
      }

      const abortController = new AbortController();
      eligibleRecordsAbortControllerRef.current = abortController;

      setLoadingEligible(true);
      try {
        const result = await fetchInvoiceGeneratorEligibleRecords(
          {
            id,
            boardId,
            isNdisBoard,
            participantFilter,
            scheduledServiceDateRange,
            serviceDeliveryDateRange,
            transactionStatusFilter,
            paymentStatusFilter,
            jobStatusFilter,
            sortBy,
            sortOrder,
          },
          abortController.signal,
          () => isGeneratingInvoiceRef.current,
        );
        if (!result) {
          setEligibleRecords([]);
          setSelectedItems(new Set());
          return;
        }
        if (isNdisBoard && result.statusFieldLabel) {
          setNdisStatusFieldLabel(result.statusFieldLabel);
        }
        setEligibleRecords(result.items);
        setSelectedItems(new Set(result.items.map((r) => r.id)));
      } catch (err: unknown) {
        if (isEligibleFetchAbort(err)) return;
        console.error('Error fetching eligible records:', err);
        showEligibleFetchErrorToast(err, () => isGeneratingInvoiceRef.current);
        setEligibleRecords([]);
      } finally {
        if (!abortController.signal.aborted) {
          setLoadingEligible(false);
        }
      }
    };

    void loadEligible();

    return () => {
      eligibleRecordsAbortControllerRef.current?.abort();
    };
  }, [showInvoiceModal, id, boardId, participantFilter, scheduledServiceDateRange, serviceDeliveryDateRange, transactionStatusFilter, paymentStatusFilter, jobStatusFilter, sortBy, sortOrder, refreshKey, isNdisBoard]);

  useEffect(() => {
    const loadTablePage = async () => {
      if (!id || !boardId) return;

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }

      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      setLoading(true);
      setError(null);
      try {
        const result = await fetchInvoiceGeneratorTablePage(
          {
            id,
            boardId,
            isNdisBoard,
            statusFilter,
            participantFilter,
            scheduledServiceDateRange,
            serviceDeliveryDateRange,
            transactionStatusFilter,
            paymentStatusFilter,
            jobStatusFilter,
            sortBy,
            sortOrder,
            currentPage,
            itemsPerPage: ITEMS_PER_PAGE,
          },
          abortController.signal,
        );
        if (isNdisBoard && result.statusFieldLabel) {
          setNdisStatusFieldLabel(result.statusFieldLabel);
        }
        setServiceRecords(result.items);
        setSummary(result.summary);
        setLastSyncedAt(new Date());
      } catch (err: unknown) {
        if (isTableFetchAbort(err)) return;
        const e = err as { response?: { data?: { message?: string } }; message?: string };
        const errorMessage = e.response?.data?.message || e.message || 'An error occurred while fetching data';
        setError(errorMessage);
        console.error('Error fetching invoice data:', err);
      } finally {
        if (!abortController.signal.aborted) {
          setLoading(false);
        }
      }
    };

    void loadTablePage();

    return () => {
      abortControllerRef.current?.abort();
    };
  }, [
    id,
    boardId,
    isNdisBoard,
    statusFilter,
    participantFilter,
    scheduledServiceDateRange,
    serviceDeliveryDateRange,
    transactionStatusFilter,
    paymentStatusFilter,
    jobStatusFilter,
    sortBy,
    sortOrder,
    currentPage,
    ITEMS_PER_PAGE,
    refreshKey
  ]);

  // Whenever filters change, reset to first page for consistent results
  useEffect(() => {
    setCurrentPage(1);
  }, [statusFilter, participantFilter, scheduledServiceDateRange, serviceDeliveryDateRange, transactionStatusFilter, paymentStatusFilter, jobStatusFilter, sortBy, sortOrder]);

  const handleHorizontalScroll = useCallback((direction: 'left' | 'right') => {
    if (!tableContainerRef.current) {
      return;
    }
    const offset = direction === 'left' ? -480 : 480;
    tableContainerRef.current.scrollBy({
      left: offset,
      behavior: 'smooth'
    });
  }, []);

  useEffect(() => {
    const container = tableContainerRef.current;
    if (!container) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }

    const updateScrollIndicators = () => {
      setCanScrollLeft(container.scrollLeft > 0);
      setCanScrollRight(container.scrollLeft + container.clientWidth < container.scrollWidth - 1);
    };

    updateScrollIndicators();
    container.addEventListener('scroll', updateScrollIndicators);
    window.addEventListener('resize', updateScrollIndicators);

    return () => {
      container.removeEventListener('scroll', updateScrollIndicators);
      window.removeEventListener('resize', updateScrollIndicators);
    };
  }, [serviceRecords]);

  const formatDate = (dateString: string | null) => {
    if (!dateString) return '-';
    const date = new Date(dateString);
    return date.toLocaleDateString('en-AU', {
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
  };

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-AU', {
      style: 'currency',
      currency: 'AUD'
    }).format(amount || 0);
  };

  const getInvoiceAmount = (record: ServiceRecord) => {
    if (isNdisBoard) return record.totalAmount || 0;
    return isLowCatBoard ? (record.totalAmount || 0) : (record.participantContribution || 0);
  };

  const invoiceLabel = (isLowCatBoard || isNdisBoard) ? 'Tax Invoice' : 'Participant Tax Invoice';

  const formatDisplayDate = (dateString: string | null | undefined) => {
    if (!dateString) return '-';
    return dateString;
  };

  const stripHtml = (value?: string) => {
    if (!value) return "";
    return stripHtmlTagsLinear(value).trim();
  };


  const handleDownloadPDF = async (fileUrl: string, invoiceNumber?: string) => {
    try {
      if (!fileUrl) {
        if (invoiceNumber) {
          // Fallback to the old method if fileUrl is not available
          await handleDownloadInvoice(invoiceNumber);
        } else {
          showErrorToast('PDF link not available', {
            description: 'The invoice PDF link is not available.'
          });
        }
        return;
      }

      // Download the PDF file directly from fileUrl
      try {
        const pdfResponse = await fetch(fileUrl);
        const pdfBlob = await pdfResponse.blob();
        const pdfObjectUrl = URL.createObjectURL(pdfBlob);
        const link = document.createElement('a');
        link.href = pdfObjectUrl;
        const baseInvoiceNumber = invoiceNumber ? stripTrailingIsoPlusInvoiceMarker(invoiceNumber).trim() : 'Invoice';
        link.download = `Invoice_${baseInvoiceNumber}.pdf`;
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();

        // Clean up
        setTimeout(() => {
          document.body.removeChild(link);
          URL.revokeObjectURL(pdfObjectUrl);
        }, 100);

        showSuccessToast('Invoice downloaded', {
          description: invoiceNumber 
            ? `Invoice ${invoiceNumber} has been downloaded successfully.`
            : 'Invoice has been downloaded successfully.'
        });
      } catch (downloadErr: any) {
        console.error('Error downloading PDF:', downloadErr);
        // Fallback to opening in new tab if download fails
        window.open(fileUrl, '_blank');
        showInfoToast('PDF opened in new tab', {
          description: 'Download failed, opened PDF in new tab instead.'
        });
      }
    } catch (err: any) {
      console.error('Error downloading PDF:', err);
      const errorMessage = err.message || 'Unknown error occurred';
      showErrorToast('Failed to download invoice', { description: errorMessage });
    }
  };

  const handleDownloadInvoice = async (invoiceNumber: string) => {
    try {
      if (!id || !boardId) {
        showErrorToast('Workspace or board missing', { description: 'Please navigate back and select a workspace again.' });
        return;
      }

      // Extract the base invoice number (remove (ISO+™) suffix if present)
      const baseInvoiceNumber = stripTrailingIsoPlusInvoiceMarker(invoiceNumber);

      const apiUrl = `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/items/${id}/${boardId}/invoice/${baseInvoiceNumber}/pdf-link`;

      showInfoToast('Fetching invoice...', { description: 'Please wait while we retrieve the invoice PDF.' });

      const response = await axios.get(apiUrl, {
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        }
      });

      if (response.data?.pdfLink) {
        await handleDownloadPDF(response.data.pdfLink, invoiceNumber);
      } else {
        showErrorToast('PDF link not found', {
          description: 'The invoice PDF link is not available.'
        });
      }
    } catch (err: any) {
      console.error('Error fetching invoice PDF:', err);
      const errorMessage = err.response?.data?.message || err.message || 'Unknown error occurred';
      showErrorToast('Failed to download invoice', { description: errorMessage });
    }
  };



  // Use summary data from backend response (already filtered and aggregated)
  const tableColumns = buildInvoiceTableColumns({
    isNdisBoard,
    isLowCatBoard,
    ndisStatusFieldLabel,
    formatDisplayDate,
    formatCurrency,
    stripHtml,
    handleDownloadPDF,
  });

  const filteredSummary = {
    totalRecords: summary.totalRecords,
    totalAmount: summary.totalValue,
    totalGovSubsidy: summary.totalGovSubsidy,
    totalParticipantContribution: summary.totalParticipantContribution
  };

  // Pagination
  const totalPages = Math.ceil(summary.totalRecords / ITEMS_PER_PAGE);
  const currentItems = serviceRecords; // Use the paginated data directly from the backend


  const handleExportCSV = async () => {
    try {
      setExportingCSV(true);
      await runInvoiceGeneratorCsvExport({
        id,
        boardId,
        isNdisBoard,
        participantFilter,
        scheduledServiceDateRange,
        serviceDeliveryDateRange,
        paymentStatusFilter,
        jobStatusFilter,
        transactionStatusFilter,
        sortBy,
        sortOrder,
      });
    } catch (err: unknown) {
      console.error('Error exporting CSV:', err);
      const e = err as { message?: string };
      showErrorToast('Failed to export CSV', { description: e.message });
    } finally {
      setExportingCSV(false);
    }
  };

  const handleManualSync = async () => {
    if (!isInvoiceGeneratorRouteId(id) || !isInvoiceGeneratorRouteId(boardId)) {
      console.error('Invalid parameters for manual sync:', {
        workspaceId: id,
        boardId,
        workspaceIdType: typeof id,
        boardIdType: typeof boardId
      });
      showErrorToast('Workspace or board missing', {
        description: 'Please navigate back and select a workspace and board again. The current URL may be invalid.'
      });
      return;
    }

    try {
      setIsManualSyncing(true);
      const response = await postManualBoardSync(id, boardId);

      if (response.data?.success) {
        showSuccessToast('Manual sync queued', {
          description: 'Your job is in the queue and will be processed shortly. Data will refresh automatically when complete. You can track progress in the sync indicator.'
        });

        if (syncCheckIntervalRef.current) {
          clearInterval(syncCheckIntervalRef.current);
          syncCheckIntervalRef.current = null;
        }

        const boardName = readBoardNameFromSessionOrFallback(boardId);
        const initialSyncStatus = buildInitialManualSyncStatus(boardId, boardName);

        setSyncStatuses((prev) => mergeSyncStatusesForManualStart(prev, boardId, initialSyncStatus));

        previousSyncStatusRef.current = {
          boardId: boardId,
          status: 'started',
          startTime: Date.now(),
          seenInContext: false
        };

        setTimeout(() => {
          checkSyncStatus();
        }, 10000);

        syncCheckIntervalRef.current = setInterval(() => {
          checkSyncStatus();
        }, 10000);
      } else if (response.data?.alreadyRunning) {
        showWarningToast('Sync already running', {
          description: response.data?.message || 'A manual sync is already in progress. Please wait for it to complete.',
          duration: 5000
        });
      } else {
        showErrorToast('Sync not started', {
          description: response.data?.message || 'Sync could not be started. It may already be in progress.'
        });
      }
    } catch (err: unknown) {
      console.error('Error triggering manual sync:', err);
      showManualSyncRequestErrorToast(err);
    } finally {
      setIsManualSyncing(false);
    }
  };

  // Open modal for participant tax invoice
  const handleOpenInvoiceModal = () => {
    setSelectedItems(new Set()); // Reset selected items
    // Set default dates
    const { invoiceDate: defaultInvoiceDate, dueDate: defaultDueDate } = getDefaultInvoiceDates();
    setInvoiceDate(defaultInvoiceDate);
    setDueDate(defaultDueDate);
    setShowInvoiceModal(true);
    // Don't show toast here - fetchEligibleRecords will show appropriate toasts
  };

  // Toggle item selection
  const handleToggleItem = (itemId: string) => {
    const newSelected = new Set(selectedItems);
    if (newSelected.has(itemId)) {
      newSelected.delete(itemId);
    } else {
      newSelected.add(itemId);
    }
    setSelectedItems(newSelected);
  };

  // Select/Deselect all items
  const handleSelectAll = () => {
    if (selectedItems.size === eligibleRecords.length) {
      setSelectedItems(new Set());
    } else {
      setSelectedItems(new Set(eligibleRecords.map(r => r.id)));
    }
  };

  // Generate PDF invoice from modal
  const handleGeneratePDFInvoice = async () => {
    try {
      const selection = resolveModalInvoiceSelection(selectedItems, invoiceDate, dueDate, eligibleRecords);
      if (!selection.ok) {
        showErrorToast(selection.message);
        return;
      }

      const { selectedRecords, participantName } = selection;

      setGeneratingPDF(true);
      isGeneratingInvoiceRef.current = true;

      const apiUrl = buildPdfInvoiceApiUrl(isNdisBoard, id, boardId);
      const itemIds = extractItemIdsForPdfInvoice(isNdisBoard, selectedRecords);
      const payload = {
        itemIds,
        items: selectedRecords,
        participantName,
        invoiceDate,
        dueDate,
        isLowCat: isLowCatBoard
      };

      const { invoiceNumber, fileUrl, itemCount } = await postPdfParticipantTaxInvoice(apiUrl, payload);

      if (!isNdisBoard) {
        try {
          await postItemsInvoicedWithPdf(id, boardId, Array.from(selectedItems), invoiceNumber, fileUrl);
        } catch (updateErr: unknown) {
          console.error('Error updating item statuses:', updateErr);
          showInfoToast('Invoice generated but status update failed', {
            description: 'The invoice was created but item statuses could not be updated. Please refresh the page.'
          });
        }
      }

      if (fileUrl) {
        const downloadResult = await downloadInvoicePdfToDisk(fileUrl, invoiceNumber, participantName);
        if (downloadResult === 'fallback-tab') {
          showInfoToast('PDF opened in new tab', {
            description: 'Download failed, opened PDF in new tab instead.'
          });
        }
      }

      setShowInvoiceModal(false);
      showSuccessToast(`${invoiceLabel} generated`, {
        description: `Invoice ${invoiceNumber} for ${participantName} (${itemCount} item${itemCount === 1 ? '' : 's'}) created. You can download it from the PDF Download column in the Service Records table.`
      });
      setTimeout(() => {
        handleManualRefresh(true);
        setTimeout(() => {
          isGeneratingInvoiceRef.current = false;
        }, 2000);
      }, 1000);
    } catch (err: unknown) {
      console.error('Error generating participant invoice', err);
      isGeneratingInvoiceRef.current = false;
      const e = err as { response?: { data?: { message?: string } }; message?: string };
      const errorMessage = e.response?.data?.message || e.message || 'Unknown error occurred';
      showErrorToast('Failed to generate invoice', { description: errorMessage });
    } finally {
      setGeneratingPDF(false);
    }
  };

  // Generate Xero invoice from modal
  const handleGenerateXeroInvoice = async () => {
    try {
      const selection = resolveModalInvoiceSelection(selectedItems, invoiceDate, dueDate, eligibleRecords);
      if (!selection.ok) {
        showErrorToast(selection.message);
        return;
      }

      const { selectedRecords, participantName } = selection;

      setGeneratingXero(true);
      isGeneratingInvoiceRef.current = true;

      const apiUrl = buildXeroInvoiceApiUrl(isNdisBoard, id, boardId);
      const { invoiceNumber, invoiceUrl, itemCount } = await postXeroParticipantTaxInvoice(apiUrl, {
        items: selectedRecords,
        participantName,
        invoiceDate,
        dueDate,
        isLowCat: isLowCatBoard
      });

      if (!isNdisBoard) {
        try {
          await postItemsInvoicedXero(id, boardId, Array.from(selectedItems), invoiceNumber);
        } catch (updateErr: unknown) {
          console.error('Error updating item statuses:', updateErr);
          showInfoToast('Xero invoice created but status update failed', {
            description: 'The invoice was created in Xero but item statuses could not be updated. Please refresh the page.'
          });
        }
      }

      if (invoiceUrl) {
        window.open(invoiceUrl, '_blank');
      }

      setShowInvoiceModal(false);
      showSuccessToast(`Xero ${invoiceLabel} generated`, {
        description: `Invoice ${invoiceNumber} for ${participantName} (${itemCount} item${itemCount === 1 ? '' : 's'}) created in Xero.`
      });
      setTimeout(() => {
        handleManualRefresh(true);
        setTimeout(() => {
          isGeneratingInvoiceRef.current = false;
        }, 2000);
      }, 1000);
    } catch (err: unknown) {
      console.error('Error generating Xero invoice', err);
      isGeneratingInvoiceRef.current = false;
      const e = err as { response?: { data?: { message?: string } }; message?: string };
      const errorMessage = e.response?.data?.message || e.message || 'Unknown error occurred';
      showErrorToast('Failed to generate Xero invoice', { description: errorMessage });
    } finally {
      setGeneratingXero(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <div className="container mx-auto py-8">
        <Button
          variant="ghost"
          className="mb-6"
          onClick={() => router.push(`/workspace/${id}/board/${boardId}`)}
        >
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back to Board
        </Button>

        <div className="space-y-6">
          <InvoiceGeneratorDashboard
            isNdisBoard={isNdisBoard}
            isLowCatBoard={isLowCatBoard}
            invoiceLabel={invoiceLabel}
            handleManualSync={handleManualSync}
            isManualSyncing={isManualSyncing}
            syncStatuses={syncStatuses}
            boardId={boardId}
            setShowHelpDialog={setShowHelpDialog}
            handleExportCSV={handleExportCSV}
            exportingCSV={exportingCSV}
            handleOpenInvoiceModal={handleOpenInvoiceModal}
            lastSyncedAt={lastSyncedAt}
            participantFilter={participantFilter}
            setParticipantFilter={setParticipantFilter}
            uniqueParticipants={uniqueParticipants}
            scheduledServiceDateRange={scheduledServiceDateRange}
            setScheduledServiceDateRange={setScheduledServiceDateRange}
            serviceDeliveryDateRange={serviceDeliveryDateRange}
            setServiceDeliveryDateRange={setServiceDeliveryDateRange}
            transactionStatusFilter={transactionStatusFilter}
            setTransactionStatusFilter={setTransactionStatusFilter}
            paymentStatusFilter={paymentStatusFilter}
            setPaymentStatusFilter={setPaymentStatusFilter}
            jobStatusFilter={jobStatusFilter}
            setJobStatusFilter={setJobStatusFilter}
            ndisStatusFieldLabel={ndisStatusFieldLabel}
            ndisPaymentStatusOptions={ndisPaymentStatusOptions}
            filteredSummary={filteredSummary}
            formatCurrency={formatCurrency}
            canScrollLeft={canScrollLeft}
            canScrollRight={canScrollRight}
            handleHorizontalScroll={handleHorizontalScroll}
            tableContainerRef={tableContainerRef}
            tableColumns={tableColumns}
            sortBy={sortBy}
            sortOrder={sortOrder}
            setSortBy={setSortBy}
            setSortOrder={setSortOrder}
            loading={loading}
            error={error}
            currentItems={currentItems}
            currentPage={currentPage}
            setCurrentPage={setCurrentPage}
            totalPages={totalPages}
          />
        </div>

        <InvoiceGeneratorResyncHelpDialog open={showHelpDialog} onOpenChange={setShowHelpDialog} />

        <InvoiceGeneratorInvoiceModal
          open={showInvoiceModal}
          onOpenChange={(nextOpen) => {
            setShowInvoiceModal(nextOpen);
            if (!nextOpen) {
              setSelectedItems(new Set());
              setEligibleRecords([]);
            }
          }}
          isLowCatBoard={isLowCatBoard}
          invoiceDate={invoiceDate}
          dueDate={dueDate}
          onInvoiceDateChange={setInvoiceDate}
          onDueDateChange={setDueDate}
          eligibleRecords={eligibleRecords}
          loadingEligible={loadingEligible}
          selectedItems={selectedItems}
          onToggleItem={handleToggleItem}
          onSelectAll={handleSelectAll}
          formatCurrency={formatCurrency}
          formatDate={formatDate}
          getInvoiceAmount={getInvoiceAmount}
          isNdisBoard={isNdisBoard}
          onGeneratePdf={handleGeneratePDFInvoice}
          onGenerateXero={handleGenerateXeroInvoice}
          generatingPDF={generatingPDF}
          generatingXero={generatingXero}
        />
      </div>
    </div>
  );
}
