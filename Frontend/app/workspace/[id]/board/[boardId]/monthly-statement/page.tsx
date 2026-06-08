"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ArrowLeft, Calendar, HelpCircle, Download } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { Header } from "@/components/ui/header";
import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import axios from "@/app/utils/axiosConfig";
import { useAppContext } from "@/app/context";
import { fetchMonthlyStatementItems } from "@/app/utils/items";
import { format, startOfMonth, endOfMonth, isValid, parse } from "date-fns";
import Spinner from "@/components/ui/spin";
import { showSuccessToast, showErrorToast, showWarningToast } from "@/lib/toast-utils";
import { isCareManagementLabel, isLowCatCareManagementLabel } from "@/lib/access";
import {
  wasBoardSyncPreviouslyActive,
  findBoardInWorkspaceStatusResponse,
  computeBoardSyncFlags,
  buildManualJobSyncStatusPayload,
  mergeBoardSyncStatus,
  extractBoardSyncFailureMessage,
  shouldAssumeSyncCompletedWithoutBoard,
} from "../careBoardSyncStatusUtils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  BUDGET_CATEGORY_LABELS,
  BUDGET_TABLE_COLUMNS,
  CATEGORY_ORDER,
  countryStates,
} from "./monthlyStatementConstants";
import { resolveBudgetCategoryCodeFromFolder } from "./monthlyStatementBudgetCategory";
import type {
  ServiceRecord,
  BudgetRecord,
  BudgetCategory,
  MonthlyStatementData,
} from "./monthlyStatementPageTypes";
import type { ChartCardConfig } from "./monthlyStatementChartTypes";
import { buildMonthlyStatementChartCardConfigs } from "./monthlyStatementChartConfigsBuilder";
import {
  formatBudgetCellDisplay as formatBudgetCellDisplayValue,
  formatBudgetCellCsv as formatBudgetCellCsvValue,
  isCurrencyColumn,
  isHourColumn,
} from "./monthlyStatementBudgetCellValues";
import { MonthlyStatementFilterCard } from "./MonthlyStatementFilterCard";
import { MonthlyStatementLoadedContent } from "./MonthlyStatementLoadedContent";
import { captureMonthlyStatementChartsCompositeImage } from "./monthlyStatementChartPdfHelpers";
import {
  deriveMonthlyStatementStateFromApi,
  validateMonthlyStatementSelectionInputs,
} from "./monthlyStatementDeriveFromApi";
import {
  readBoardDisplayNameFromSession,
  showMonthlyStatementManualSyncRequestError,
} from "./monthlyStatementManualSyncUi";
import { downloadMonthlyStatementPdfFromUrl } from "./monthlyStatementPdfClientDownload";

const MAX_INLINE_HANDLER_WS = 64;
const MAX_INLINE_HANDLER_NAME = 30;
const MAX_INLINE_HANDLER_VAL = 2000;

function isInlineHandlerNameChar(c: string): boolean {
  return /[a-zA-Z0-9_]/.test(c);
}

function skipBoundedInlineWhitespace(s: string, n: number, start: number, maxWs: number): number {
  let j = start;
  let ws = 0;
  while (j < n && ws < maxWs && /\s/.test(s[j])) {
    j++;
    ws++;
  }
  return j;
}

function matchLowerOnLiteral(s: string, n: number, j: number): number | null {
  if (j + 2 > n || s.slice(j, j + 2).toLowerCase() !== "on") return null;
  return j + 2;
}

function consumeInlineHandlerNameSegment(s: string, n: number, k: number): number | null {
  if (k >= n || !isInlineHandlerNameChar(s[k])) return null;
  let nameLen = 0;
  let p = k;
  while (p < n && nameLen < MAX_INLINE_HANDLER_NAME && isInlineHandlerNameChar(s[p])) {
    p++;
    nameLen++;
  }
  return p;
}

function skipInlineWhitespaceRun(s: string, n: number, k: number): number {
  let p = k;
  while (p < n && /\s/.test(s[p])) p++;
  return p;
}

/** After `=`, returns index after trailing whitespace; null if no `=`. */
function afterInlineHandlerEquals(s: string, n: number, k: number): number | null {
  if (k >= n || s[k] !== "=") return null;
  return skipInlineWhitespaceRun(s, n, k + 1);
}

function consumeQuotedInlineHandlerValue(s: string, n: number, afterQuote: number, q: string): number | null {
  const valStart = afterQuote;
  const lim = Math.min(n, valStart + MAX_INLINE_HANDLER_VAL);
  let p = afterQuote;
  while (p < lim && s[p] !== q) p++;
  if (p >= lim || p >= n) return null;
  return p + 1;
}

function consumeUnquotedInlineHandlerValue(s: string, n: number, k: number): number {
  const lim = Math.min(n, k + MAX_INLINE_HANDLER_VAL);
  let p = k;
  while (p < lim && !/\s/.test(s[p]) && s[p] !== ">") p++;
  return p;
}

/**
 * Remove inline event handler attributes without regex (Sonar ReDoS safe).
 * Mirrors prior quoted / unquoted on*= patterns with bounded runs.
 */
function stripInlineEventHandlersFromHtml(html: string): string {
  const s = html;
  const n = s.length;
  const chunks: string[] = [];
  let segmentStart = 0;
  let i = 0;

  const tryConsume = (start: number): number | null => {
    const j = skipBoundedInlineWhitespace(s, n, start, MAX_INLINE_HANDLER_WS);
    const afterOn = matchLowerOnLiteral(s, n, j);
    if (afterOn === null) return null;
    let k = consumeInlineHandlerNameSegment(s, n, afterOn);
    if (k === null) return null;
    k = skipInlineWhitespaceRun(s, n, k);
    k = afterInlineHandlerEquals(s, n, k);
    if (k === null) return null;
    if (k >= n) return k;
    const q = s[k];
    if (q === '"' || q === "'") {
      return consumeQuotedInlineHandlerValue(s, n, k + 1, q);
    }
    return consumeUnquotedInlineHandlerValue(s, n, k);
  };

  while (i < n) {
    const end = tryConsume(i);
    if (end !== null) {
      chunks.push(s.slice(segmentStart, i));
      segmentStart = end;
      i = end;
    } else {
      i++;
    }
  }
  chunks.push(s.slice(segmentStart));
  return chunks.join("");
}

interface BusinessDetails {
  companyName: string;
  phoneNumber: string;
  businessEmail: string;
  address: string;
  location: string;
  country: string;
  suburb: string;
  state: string;
  postcode: string;
  companyRegistrationId: string;
}

export default function MonthlyStatement() {
  const router = useRouter();
  const pathname = usePathname();
  const id = pathname.split('/')[2];
  const boardId = pathname.split('/')[4];

  const { syncStatuses, setSyncStatuses } = useAppContext();

  const [boardLabel, setBoardLabel] = useState<string>("");
  const [boardLabelChecked, setBoardLabelChecked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingParticipants, setLoadingParticipants] = useState(false);
  const [loadingServiceItems, setLoadingServiceItems] = useState(false);
  const [statementData, setStatementData] = useState<MonthlyStatementData | null>(null);
  const [budgetItems, setBudgetItems] = useState<Record<string, BudgetRecord[]>>({});
  const [serviceItems, setServiceItems] = useState<ServiceRecord[]>([]);
  const [budgetPagination, setBudgetPagination] = useState({ page: 1, limit: 10, total: 0 });
  const [servicePagination, setServicePagination] = useState({ page: 1, limit: 10, total: 0 });
  const [selectedParticipant, setSelectedParticipant] = useState<string>("");
  const [selectedMonth, setSelectedMonth] = useState<string>("");
  const [selectedYear, setSelectedYear] = useState<string>("");
  const [uniqueParticipants, setUniqueParticipants] = useState<string[]>([]);
  const [isPrintMode, setIsPrintMode] = useState(false);
  const [showBusinessDialog, setShowBusinessDialog] = useState(false);
  const [businessDetails, setBusinessDetails] = useState<BusinessDetails>({
    companyName: "",
    phoneNumber: "",
    businessEmail: "",
    address: "",
    location: "",
    country: "",
    suburb: "",
    state: "",
    postcode: "",
    companyRegistrationId: "",
  });
  const [exportingSection, setExportingSection] = useState<null | 'budget-csv' | 'service-csv' | 'statement-pdf' | 'budget-HSQ' | 'budget-HSCM' | 'budget-ATS' | 'budget-ATO' | 'budget-HMB' | 'budget-RCP' | 'budget-EOL'>(null);
  const [businessDetailsErrors, setBusinessDetailsErrors] = useState<string[]>([]);
  const [serviceSortBy, setServiceSortBy] = useState<'scheduledServiceDate' | 'serviceDeliveryDate' | ''>('scheduledServiceDate');
  const [serviceSortOrder, setServiceSortOrder] = useState<'asc' | 'desc'>('asc');
  const [serviceTransactionStatusFilter, setServiceTransactionStatusFilter] = useState<string>('all');
  const [distinctTransactionStatuses, setDistinctTransactionStatuses] = useState<string[]>([]);
  const [serviceFundingSourceFilter, setServiceFundingSourceFilter] = useState<string>('all');
  const [distinctFundingSources, setDistinctFundingSources] = useState<string[]>([]);
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartCardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [isManualSyncing, setIsManualSyncing] = useState(false);
  const [showHelpDialog, setShowHelpDialog] = useState(false);
  const syncCheckIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const previousSyncStatusRef = useRef<{ boardId: string; status: string; startTime?: number; seenInContext?: boolean } | null>(null);


  // Budget data will come from the API response

  const canUseMonthlyStatement =
    boardLabelChecked &&
    isCareManagementLabel(boardLabel) &&
    !isLowCatCareManagementLabel(boardLabel);

  useEffect(() => {
    const fetchBoardLabel = async () => {
      try {
        setBoardLabelChecked(false);
        const response = await axios.get(
          `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/boards?id=${boardId}`,
          {
            headers: {
              'Content-Type': 'application/json',
              'Accept': 'application/json'
            }
          }
        );

        setBoardLabel(response.data?.board?.label || "");
      } catch (err) {
        console.error('Error fetching board label:', err);
        setBoardLabel("");
      } finally {
        setBoardLabelChecked(true);
      }
    };

    if (boardId) {
      fetchBoardLabel();
    }
  }, [boardId]);

  useEffect(() => {
    if (boardLabelChecked && !canUseMonthlyStatement) {
      router.replace("/workspace/access-denied");
    }
  }, [boardLabelChecked, canUseMonthlyStatement, router]);

  // Fetch unique participants using dedicated endpoint
  useEffect(() => {
    const fetchParticipants = async () => {
      if (!id || !boardId) return;
      if (!canUseMonthlyStatement) return;

      setLoadingParticipants(true);
      try {
        const response = await axios.get(
          `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/items/${id}/${boardId}/monthly-statement/participants`,
          {
            headers: {
              'Content-Type': 'application/json',
              'Accept': 'application/json'
            }
          }
        );

        if (response.data?.participants) {
          const participants = response.data.participants.filter((p: string) => p && p.trim() !== '');
          setUniqueParticipants(participants as string[]);
        }
      } catch (err) {
        console.error('Error fetching participants:', err);
        showErrorToast('Failed to fetch participants');
      } finally {
        setLoadingParticipants(false);
      }
    };

    fetchParticipants();
  }, [id, boardId, canUseMonthlyStatement]);

  // Set default month and year
  useEffect(() => {
    const now = new Date();
    if (!selectedMonth) {
      setSelectedMonth((now.getMonth() + 1).toString().padStart(2, '0'));
    }
    if (!selectedYear) {
      setSelectedYear(now.getFullYear().toString());
    }
  }, [selectedMonth, selectedYear]);

  // Load business details
  useEffect(() => {
    const loadBusinessDetails = async () => {
      try {
        const response = await axios.get(
          `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/business/profile`,
          { params: { workspaceId: id } }
        );
        if (response.data) {
          setBusinessDetails({
            companyName: response.data.name || "",
            phoneNumber: response.data.phone || "",
            businessEmail: response.data.email || "",
            address: response.data.address?.street || "",
            location: `${response.data.address?.suburb || ""}, ${response.data.address?.state || ""}`,
            country: response.data.address?.country || "",
            suburb: response.data.address?.suburb || "",
            state: response.data.address?.state || "",
            postcode: response.data.address?.postcode || "",
            companyRegistrationId: response.data.companyRegistrationId || "",
          });
        }
      } catch (err) {
        console.error('Error loading business details:', err);
      }
    };

    if (id) {
      if (!canUseMonthlyStatement) return;
      loadBusinessDetails();
    }
  }, [id, canUseMonthlyStatement]);

  const getSelectedMonthDateRange = () => {
    if (!selectedMonth || !selectedYear) {
      return null;
    }

    const monthNum = parseInt(selectedMonth, 10);
    const yearNum = parseInt(selectedYear, 10);

    if (Number.isNaN(monthNum) || Number.isNaN(yearNum)) {
      return null;
    }

    const monthDate = new Date(yearNum, monthNum - 1, 1);
    const startDate = startOfMonth(monthDate);
    const endDate = new Date(endOfMonth(monthDate));
    endDate.setHours(23, 59, 59, 999);

    return {
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
    };
  };

  const sanitizeForFileName = (value: string) =>
    value.replace(/[^\w.-]+/g, "_");

  const escapeForCsv = (value: unknown) => {
    if (value === null || value === undefined) {
      return '""';
    }
    const stringValue = String(value).replace(/"/g, '""');
    return `"${stringValue}"`;
  };

  const downloadCsv = (content: string, filename: string) => {
    // Prepend BOM for Excel to recognise UTF-8
    const bom = '\uFEFF';
    const blob = new Blob([bom + content], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  };

  const formatDateForCsv = (dateString: string | null | undefined) => {
    if (!dateString) {
      return '';
    }
    const date = new Date(dateString);
    if (Number.isNaN(date.getTime())) {
      return dateString;
    }
    return format(date, 'dd/MM/yyyy');
  };

  const handleServicePageChange = (page: number) => {
    if (loadingServiceItems) return;
    const totalPages = Math.max(1, Math.ceil(servicePagination.total / servicePagination.limit));
    if (page < 1 || page > totalPages || page === servicePagination.page) return;
    fetchServiceItems(page, servicePagination.limit);
  };

  const serviceTotalPages = Math.max(1, Math.ceil((servicePagination.total || 0) / (servicePagination.limit || 1)));

  const fetchServiceItems = async (page: number = 1, limit: number = servicePagination.limit, sortBy?: 'scheduledServiceDate' | 'serviceDeliveryDate' | '', sortOrder?: 'asc' | 'desc', transactionStatus?: string, fundingSource?: string) => {
    if (!selectedParticipant || !selectedMonth || !selectedYear) {
      return;
    }

    setLoadingServiceItems(true);
    try {
      const monthNum = parseInt(selectedMonth);
      const yearNum = parseInt(selectedYear);
      const monthDate = new Date(yearNum, monthNum - 1, 1);
      const startDate = startOfMonth(monthDate);
      const endDate = new Date(endOfMonth(monthDate));
      endDate.setHours(23, 59, 59, 999);

      const response = await axios.get(
        `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/items/${id}/${boardId}/monthly-statement`,
        {
          params: {
            participant: selectedParticipant,
            startDate: startDate.toISOString(),
            endDate: endDate.toISOString(),
            month: selectedMonth,
            year: selectedYear,
            servicePage: page,
            serviceLimit: limit,
            ...((sortBy ?? serviceSortBy) ? { serviceSortBy: sortBy ?? serviceSortBy, serviceSortOrder: (sortOrder ?? serviceSortOrder) || 'asc' } : {}),
            ...(transactionStatus !== undefined ? { serviceTransactionStatus: transactionStatus } : { serviceTransactionStatus: serviceTransactionStatusFilter }),
            ...(fundingSource !== undefined ? { serviceFundingSource: fundingSource } : { serviceFundingSource: serviceFundingSourceFilter }),
          },
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json'
          }
        }
      );

      if (response.data?.serviceItems) {
        const serviceData = response.data.serviceItems;
        setServiceItems(serviceData.items as ServiceRecord[]);
        setServicePagination({
          page: serviceData.page || page,
          limit: serviceData.limit || limit,
          total: serviceData.total || 0,
        });
        if (Array.isArray(serviceData.distinctTransactionStatuses)) {
          setDistinctTransactionStatuses(serviceData.distinctTransactionStatuses);
        }
        if (Array.isArray(serviceData.distinctFundingSources)) {
          setDistinctFundingSources(serviceData.distinctFundingSources);
        }
      } else {
        setServiceItems([]);
        setServicePagination({ page: 1, limit, total: 0 });
      }
    } catch (err) {
      console.error('Error fetching service items:', err);
      showErrorToast('Failed to fetch service items');
      setServiceItems([]);
      setServicePagination({ page: 1, limit, total: 0 });
    } finally {
      setLoadingServiceItems(false);
    }
  };

  const stopSyncChecking = useCallback(() => {
    if (syncCheckIntervalRef.current) {
      clearInterval(syncCheckIntervalRef.current);
      syncCheckIntervalRef.current = null;
    }
    previousSyncStatusRef.current = null;
  }, []);

  const checkSyncStatus = useCallback(async () => {
    if (!id || !boardId) {
      return;
    }

    try {
      const previousSync = previousSyncStatusRef.current;
      const wasActive = wasBoardSyncPreviouslyActive(previousSync, boardId);
      if (!wasActive) {
        return;
      }

      const response = await axios.get(
        `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/sync/workspace/status/${id}`,
      );

      const statusPayload = response.data?.boards ? response.data : null;
      if (!statusPayload) {
        return;
      }

      const board = findBoardInWorkspaceStatusResponse(statusPayload, boardId);

      if (!board) {
        if (shouldAssumeSyncCompletedWithoutBoard(previousSync, wasActive)) {
          showSuccessToast("Sync completed", {
            description: "The sync job has finished successfully.",
          });
          setSyncStatuses((prev) => prev.filter((s) => s.boardId !== boardId));
          stopSyncChecking();
        }
        return;
      }

      const flags = computeBoardSyncFlags(board, wasActive);

      if (flags.isManualSync) {
        const updatedSyncStatus = buildManualJobSyncStatusPayload(board, previousSync, flags.isFailed);
        setSyncStatuses((prev) => mergeBoardSyncStatus(prev, boardId, updatedSyncStatus));
        previousSyncStatusRef.current = {
          boardId: board.boardId,
          status: updatedSyncStatus.status,
          startTime: previousSync?.startTime || Date.now(),
        };
      }

      if (flags.isFailed && wasActive) {
        showErrorToast("Sync job failed", {
          description: extractBoardSyncFailureMessage(board),
        });
        stopSyncChecking();
        return;
      }

      if (flags.isCompleted) {
        showSuccessToast("Sync completed", {
          description: "The sync job has finished successfully.",
        });
        setSyncStatuses((prev) => prev.filter((s) => s.boardId !== boardId));
        stopSyncChecking();
      }
    } catch (err: any) {
      console.error("Error checking sync status:", err);
    }
  }, [id, boardId, stopSyncChecking, setSyncStatuses]);

  useEffect(() => {
    return () => {
      stopSyncChecking();
    };
  }, [stopSyncChecking]);

  const handleManualSync = async () => {
    const isValidWorkspaceId = id &&
      typeof id === 'string' &&
      id.trim() !== '' &&
      id !== 'undefined' &&
      id !== 'null';

    const isValidBoardId = boardId &&
      typeof boardId === 'string' &&
      boardId.trim() !== '' &&
      boardId !== 'undefined' &&
      boardId !== 'null';

    if (!isValidWorkspaceId || !isValidBoardId) {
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
      const apiUrl = `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/sync/board/manual`;
      const response = await axios.post(apiUrl, {
        workspaceId: id.trim(),
        boardId: boardId.trim()
      }, {
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        }
      });

      if (response.data?.success) {
        showSuccessToast('Manual sync queued', {
          description: 'Your job is in the queue and will be processed shortly. Data will refresh automatically when complete. You can track progress in the sync indicator.'
        });

        if (syncCheckIntervalRef.current) {
          clearInterval(syncCheckIntervalRef.current);
          syncCheckIntervalRef.current = null;
        }

        const boardName = readBoardDisplayNameFromSession(boardId);

        const initialSyncStatus = {
          boardId: boardId,
          boardName: boardName,
          status: 'started' as const,
          syncType: 'manual_triggered_sync',
          startTime: new Date().toISOString(),
          progress: {
            foldersProcessed: 0,
            totalFolders: 0,
            currentFolder: undefined,
            itemsProcessed: 0
          },
          isManualSync: true
        };

        setSyncStatuses(prev => {
          const existingIndex = prev.findIndex(s => s.boardId === boardId);
          if (existingIndex >= 0) {
            const updated = [...prev];
            updated[existingIndex] = {
              ...initialSyncStatus,
              ...updated[existingIndex],
              status: 'started' as const,
              startTime: new Date().toISOString()
            };
            return updated;
          } else {
            return [...prev, initialSyncStatus];
          }
        });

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
      showMonthlyStatementManualSyncRequestError(err);
    } finally {
      setIsManualSyncing(false);
    }
  };

  // Fetch statement data
  const fetchStatementData = async () => {
    const currentYear = new Date().getFullYear();
    const validationMessage = validateMonthlyStatementSelectionInputs(
      selectedParticipant,
      selectedMonth,
      selectedYear,
      currentYear,
    );
    if (validationMessage) {
      showErrorToast(validationMessage);
      return;
    }

    const monthNum = parseInt(selectedMonth, 10);
    const yearNum = parseInt(selectedYear, 10);

    setLoading(true);
    setLoadingServiceItems(true);
    setServiceTransactionStatusFilter('all');
    setServiceFundingSourceFilter('all');
    try {
      const monthDate = new Date(yearNum, monthNum - 1, 1);
      if (!isValid(monthDate)) {
        showErrorToast('Invalid date selected');
        return;
      }
      const startDate = startOfMonth(monthDate);
      const endDate = new Date(endOfMonth(monthDate));
      endDate.setHours(23, 59, 59, 999);

      const response = await axios.get(
        `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/items/${id}/${boardId}/monthly-statement`,
        {
          params: {
            participant: selectedParticipant,
            startDate: startDate.toISOString(),
            endDate: endDate.toISOString(),
            month: selectedMonth,
            year: selectedYear,
            budgetPage: budgetPagination.page,
            budgetLimit: budgetPagination.limit,
            servicePage: servicePagination.page,
            serviceLimit: servicePagination.limit,
            ...(serviceSortBy ? { serviceSortBy, serviceSortOrder: serviceSortOrder || 'asc' } : {}),
            ...(serviceTransactionStatusFilter && serviceTransactionStatusFilter !== 'all' ? { serviceTransactionStatus: serviceTransactionStatusFilter } : {}),
            ...(serviceFundingSourceFilter && serviceFundingSourceFilter !== 'all' ? { serviceFundingSource: serviceFundingSourceFilter } : {}),
          },
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json'
          }
        }
      );

      const derived = deriveMonthlyStatementStateFromApi(
        response.data as Record<string, unknown>,
        {
          selectedParticipant,
          selectedMonth,
          selectedYear,
          providerIdFallback: businessDetails.companyRegistrationId,
          budgetPagination,
          servicePagination,
        },
      );

      setBudgetItems(derived.groupedBudgetItems);
      if (derived.budgetPagination) {
        setBudgetPagination(derived.budgetPagination);
      }
      setServiceItems(derived.serviceItems);
      setServicePagination(derived.servicePagination);
      setDistinctTransactionStatuses(derived.distinctTransactionStatuses);
      setDistinctFundingSources(derived.distinctFundingSources);
      setStatementData(derived.monthlyStatementPayload);

      showSuccessToast('Statement loaded successfully');
    } catch (err) {
      console.error('Error fetching statement data:', err);
      showErrorToast('Failed to fetch statement data');
    } finally {
      setLoading(false);
      setLoadingServiceItems(false);
    }
  };

  // Handle PDF generation/export (consolidated function)
  const handlePDFAction = async (action: 'generate' | 'export' = 'generate') => {
    if (!statementData) {
      showErrorToast('Please load a statement first');
      return null;
    }

    if (!businessDetails.companyName || !businessDetails.companyRegistrationId || !businessDetails.phoneNumber || !businessDetails.businessEmail) {
      showErrorToast(`Please configure business details before ${action === 'generate' ? 'generating' : 'exporting'} PDF`);
      setShowBusinessDialog(true);
      return null;
    }

    try {
      const dateRange = getSelectedMonthDateRange();
      if (!dateRange) {
        showErrorToast('Please choose a valid month and year before generating PDF.');
        return null;
      }

      const chartImage = await captureMonthlyStatementChartsCompositeImage(chartConfigs, chartCardRefs);

      const userActionLabel =
        action === 'generate' ? 'Generate Monthly Statement PDF' : 'Export Monthly Statement PDF';

      // Call backend PDF generation endpoint, sending browser timezone so dates are formatted correctly
      const response = await axios.post(
        `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/pdf/${id}/${boardId}/monthly-statement`,
        {
          statementData: {
            ...statementData,
            monthNumber: statementData.monthNumber || selectedMonth,
            year: statementData.year || selectedYear,
          },
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
          businessDetails,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          ...(chartImage ? { chartImage } : {}),
        }
        ,
        {
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'X-User-Action': userActionLabel
          }
        }
      );

      const fileUrl = response.data?.fileUrl;
      if (!fileUrl) {
        showErrorToast('Failed to retrieve PDF link from server.');
        return null;
      }

      await downloadMonthlyStatementPdfFromUrl(
        fileUrl,
        response.data?.filename ?? "monthly-statement.pdf",
        action,
      );
      return fileUrl;
    } catch (err) {
      console.error(`Error ${action === 'generate' ? 'generating' : 'exporting'} PDF:`, err);
      showErrorToast('Failed to generate PDF. Please try again.');
      return null;
    }
  };

  const handleBudgetExportCSV = async () => {
    if (!statementData) {
      showErrorToast('Please load a statement before exporting.');
      return;
    }

    const dateRange = getSelectedMonthDateRange();
    if (!dateRange) {
      showErrorToast('Please choose a valid month and year before exporting.');
      return;
    }

    try {
      setExportingSection('budget-csv');

      // Use optimized export endpoint for faster CSV generation
      const apiUrl = `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/export/${id}/${boardId}/monthly-statement-csv`;
      const response = await axios.get(apiUrl, {
        params: {
          participant: selectedParticipant,
          month: selectedMonth,
          year: selectedYear,
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
          type: 'budget'
        },
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        }
      });

      const allItems: BudgetRecord[] = response.data?.items || [];
      const exportDuration = response.data?.exportDurationMs;

      if (allItems.length === 0) {
        showErrorToast('No budget items to export.');
        setExportingSection(null);
        return;
      }

      const items = allItems;

      const headers = [
        'Funding Stream',
        'Participant',
        'Month',
        'Year',
        'FY Quarter',
        'Total Available',
        'Delivered (Selected Month)',
        'Adjustments',
        'Remaining Balance',
        'Funding Start',
        'Funding End',
        'Fund',
        'Committed Funds'
      ];

      const rows = items.map((item) => [
        item.folderName || BUDGET_CATEGORY_LABELS[item.categoryCode] || 'Budget',
        item.participantName || statementData.participant || 'N/A',
        item.month || '',
        item.year || '',
        item.quarter || '',
        Number(item.totalAvailableBudget ?? 0).toFixed(2),
        Number(item.deliveredAmount ?? 0).toFixed(2),
        Number(item.adjustmentAmount ?? 0).toFixed(2),
        Number(item.remainingBalance ?? 0).toFixed(2),
        formatDateForCsv(item.fundingStartDate),
        formatDateForCsv(item.fundingEndDate),
        item.fund || item.fundClassification || '',
        Number(item.committedFunds ?? 0).toFixed(2),
      ]);

      const csvContent = [headers, ...rows]
        .map((row) => row.map(escapeForCsv).join(','))
        .join('\n');

      const participantSlug = sanitizeForFileName(statementData.participant || 'participant');
      const monthSlug = sanitizeForFileName(statementData.monthNumber || selectedMonth || '01');
      const filename = `Individualised_Budgets_${participantSlug}_${statementData.year}_${monthSlug}.csv`;
      downloadCsv(csvContent, filename);
      const durationText = exportDuration ? ` (${(exportDuration / 1000).toFixed(1)}s)` : '';
      showSuccessToast(`Exported ${items.length} budget item${items.length === 1 ? '' : 's'} to CSV${durationText}.`);
    } catch (err: any) {
      console.error('Error exporting budget items:', err);
      showErrorToast('Failed to export budget items', { description: err?.message || 'Unknown error' });
    } finally {
      setExportingSection(null);
    }
  };

  // Export CSV for a specific budget category
  const handleBudgetCategoryExportCSV = async (categoryCode: string, categoryTitle: string) => {
    if (!statementData) {
      showErrorToast('Please load a statement before exporting.');
      return;
    }

    try {
      const exportState = `budget-${categoryCode}` as typeof exportingSection;
      setExportingSection(exportState);

      const matchingSection = categorizedBudgetSections.find((s) => s.categoryCode === categoryCode);
      const items = matchingSection?.items || [];

      if (items.length === 0) {
        showErrorToast('No budget items to export for this category.');
        setExportingSection(null);
        return;
      }

      const columns = getBudgetColumnsForCode(categoryCode);
      const rows = items.map((item) =>
        columns.map((column) => formatBudgetCellCsv(column, item))
      );

      const csvContent = [columns, ...rows]
        .map((row) => row.map(escapeForCsv).join(','))
        .join('\n');

      const participantSlug = sanitizeForFileName(statementData.participant || 'participant');
      const monthSlug = sanitizeForFileName(statementData.monthNumber || selectedMonth || '01');
      const categorySlug = sanitizeForFileName(categoryTitle || categoryCode);
      const filename = `Budget_${categorySlug}_${participantSlug}_${statementData.year}_${monthSlug}.csv`;
      downloadCsv(csvContent, filename);
      showSuccessToast(`Exported ${items.length} ${categoryTitle} item${items.length === 1 ? '' : 's'} to CSV.`);
    } catch (err: any) {
      console.error(`Error exporting budget items for ${categoryCode}:`, err);
      showErrorToast(`Failed to export ${categoryTitle} budget items`, { description: err?.message || 'Unknown error' });
    } finally {
      setExportingSection(null);
    }
  };

  // Export CSV for Home Support Care Management Budget
  const handleServiceExportCSV = async () => {
    if (!statementData) {
      showErrorToast('Please load a statement before exporting.');
      return;
    }

    const dateRange = getSelectedMonthDateRange();
    if (!dateRange) {
      showErrorToast('Please choose a valid month and year before exporting.');
      return;
    }

    try {
      setExportingSection('service-csv');

      // Use optimized export endpoint for faster CSV generation
      const apiUrl = `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/export/${id}/${boardId}/monthly-statement-csv`;
      const response = await axios.get(apiUrl, {
        params: {
          participant: selectedParticipant,
          month: selectedMonth,
          year: selectedYear,
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
          type: 'service',
          ...(serviceTransactionStatusFilter && serviceTransactionStatusFilter !== 'all' ? { serviceTransactionStatus: serviceTransactionStatusFilter } : {}),
          ...(serviceFundingSourceFilter && serviceFundingSourceFilter !== 'all' ? { serviceFundingSource: serviceFundingSourceFilter } : {}),
        },
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        }
      });

      const allItems: ServiceRecord[] = response.data?.items || [];
      const exportDuration = response.data?.exportDurationMs;

      if (allItems.length === 0) {
        showErrorToast('No service records to export.');
        setExportingSection(null);
        return;
      }

      const items = allItems;

      const headers = [
        'Participant',
        'Service',
        'Service Provider',
        'Scheduled Service Date',
        'Service Delivery Date',
        'Transaction Status',
        'Committed AT-HM for Delivery',
        'Unit',
        'Quantity',
        'Unit Price ($)',
        'Total Amount ($)',
        'Gov Subsidy ($)',
        'Participant Contribution ($)',
        'Funding Source',
        'Notes'
      ];

      const rows = items.map((service) => [
        service.participant || service.participantName || '',
        service.service || service.taskName || '',
        service.serviceProvider || service.loanedByOrganisationName || '',
        formatDateForCsv(service.scheduledServiceDate || service.scheduledShiftStart),
        formatDateForCsv(service.serviceDeliveryDate || service.actualShiftEndDateTime),
        service.transactionStatus || '',
        service.committedAtHmForDelivery && service.committedAtHmForDelivery > 0 ? 'Yes' : 'No',
        service.unit || '',
        Number(service.quantity ?? 0).toFixed(2),
        Number(service.unitPrice ?? 0).toFixed(2),
        Number(service.totalAmount ?? 0).toFixed(2),
        Number(service.govSubsidy ?? 0).toFixed(2),
        Number(service.participantContribution ?? 0).toFixed(2),
        service.fundingSource || '',
        (service.notes || '').replace(/[\r\n]+/g, ' '),
      ]);

      const csvContent = [headers, ...rows]
        .map((row) => row.map(escapeForCsv).join(','))
        .join('\n');

      const participantSlug = sanitizeForFileName(statementData.participant || 'participant');
      const monthSlug = sanitizeForFileName(statementData.monthNumber || selectedMonth || '01');
      const filename = `Service_Records_${participantSlug}_${statementData.year}_${monthSlug}.csv`;
      downloadCsv(csvContent, filename);
      const durationText = exportDuration ? ` (${(exportDuration / 1000).toFixed(1)}s)` : '';
      showSuccessToast(`Service records CSV exported successfully. ${items.length} record${items.length === 1 ? '' : 's'} exported${durationText}.`);
    } catch (err: any) {
      console.error('Error exporting service records:', err);
      showErrorToast('Failed to export service records', { description: err?.message || 'Unknown error' });
    } finally {
      setExportingSection(null);
    }
  };

  const handleSaHMonthlyStatement = async () => {
    if (!statementData) {
      showErrorToast('Please load a statement before generating.');
      return;
    }
    try {
      setExportingSection('statement-pdf');
      await handlePDFAction('generate');
    } finally {
      setExportingSection(null);
    }
  };

  // Save business details
  const handleSaveBusinessDetails = async () => {
    // Clear previous errors
    setBusinessDetailsErrors([]);

    // Validation
    const errors: string[] = [];

    if (!businessDetails.companyName?.trim()) {
      errors.push('Company Name is required');
    }

    if (!businessDetails.companyRegistrationId?.trim()) {
      errors.push('Company Registration ID is required');
    }

    if (!businessDetails.phoneNumber?.trim()) {
      errors.push('Phone Number is required');
    }

    if (!businessDetails.businessEmail?.trim()) {
      errors.push('Business Email is required');
    } else if (!/^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{1,63}$/.test(businessDetails.businessEmail.slice(0, 254))) {
      errors.push('Business Email must be a valid email address');
    }

    // Validate postcode if provided (should be numeric and max 8 characters)
    if (businessDetails.postcode && businessDetails.postcode.trim()) {
      if (!/^\d{1,8}$/.test(businessDetails.postcode)) {
        errors.push('Postcode must be numeric and maximum 8 digits');
      }
    }

    if (errors.length > 0) {
      setBusinessDetailsErrors(errors);
      showErrorToast('Please correct the validation errors');
      return;
    }

    try {
      setLoading(true);
      await axios.put(
        `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/business/profile`,
        {
          workspaceId: id,
          name: businessDetails.companyName,
          phone: businessDetails.phoneNumber,
          email: businessDetails.businessEmail,
          street: businessDetails.address,
          country: businessDetails.country,
          suburb: businessDetails.suburb,
          state: businessDetails.state,
          postcode: businessDetails.postcode,
          companyRegistrationId: businessDetails.companyRegistrationId,
        }
      );
      setShowBusinessDialog(false);
      setBusinessDetailsErrors([]);
      showSuccessToast('Business details saved successfully');
    } catch (err: any) {
      console.error('Error saving business details:', err);
      if (err.response?.data?.errors) {
        setBusinessDetailsErrors(err.response.data.errors);
      } else if (err.response?.data?.message) {
        showErrorToast(err.response.data.message);
      } else {
        showErrorToast('Failed to save business details. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  // Format currency
  const formatCurrency = (amount?: number | null) => {
    const value = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
    return new Intl.NumberFormat('en-AU', {
      style: 'currency',
      currency: 'AUD',
    }).format(value);
  };

  // Format date
  const formatDate = (dateString: string | null | undefined) => {
    if (!dateString) return 'N/A';
    try {
      if (typeof dateString === 'string') {
        const trimmed = dateString.trim();
        if (/^\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) {
          return trimmed;
        }
        const parsedLocal = parse(trimmed, 'dd/MM/yyyy', new Date());
        if (isValid(parsedLocal)) {
          return format(parsedLocal, 'dd/MM/yyyy');
        }
      }
      // Handle date-only strings (YYYY-MM-DD) by adding time component if needed
      let dateStr = dateString;
      if (dateStr && !dateStr.includes('T') && !dateStr.includes(' ')) {
        // It's a date-only string, parse it directly
        const parts = dateStr.split('-');
        if (parts.length === 3) {
          const date = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
          if (!isNaN(date.getTime())) {
            return format(date, 'dd/MM/yyyy');
          }
        }
      }
      const date = new Date(dateString);
      if (isNaN(date.getTime())) return 'N/A';
      return format(date, 'dd/MM/yyyy');
    } catch (e) {
      return 'N/A';
    }
  };

  const getBudgetColumnsForCode = (code?: string) =>
    BUDGET_TABLE_COLUMNS[code || 'HSQ'] || BUDGET_TABLE_COLUMNS.HSQ;

  // Pre-compute categorized budget items grouped by category code
  const categorizedBudgetSections = useMemo(() => {
    const groupedByCode = new Map<string, { folderName: string; items: BudgetRecord[] }>();

    // Group all budget items by their resolved category code
    Object.entries(budgetItems).forEach(([folderName, items]) => {
      const code = resolveBudgetCategoryCodeFromFolder(folderName, items);
      const existing = groupedByCode.get(code);
      if (existing) {
        existing.items.push(...items);
      } else {
        groupedByCode.set(code, { folderName, items: [...items] });
      }
    });

    // Build the ordered sections array
    return CATEGORY_ORDER.map((code) => {
      const group = groupedByCode.get(code);
      return {
        categoryCode: code,
        sectionTitle: group?.folderName || BUDGET_CATEGORY_LABELS[code] || 'Budget',
        items: group?.items || [],
        columns: getBudgetColumnsForCode(code),
      };
    });
  }, [budgetItems]);

  const formatBudgetCellDisplay = (columnLabel: string, item: BudgetRecord) =>
    formatBudgetCellDisplayValue(columnLabel, item, { formatDate, formatCurrency });

  const formatBudgetCellCsv = (columnLabel: string, item: BudgetRecord) =>
    formatBudgetCellCsvValue(columnLabel, item, { formatDateForCsv });

  // Sanitize HTML for safe display in Notes (strip scripts and inline event handlers).
  // Script tags are removed with a linear index-based loop to avoid ReDoS from
  // tempered-greedy patterns like [^<]*(?:(?!<\/script>)<[^<]*)*.
  const sanitizeNotesHtml = (html: string): string => {
    if (!html || typeof html !== 'string') return '';
    if (html.length > 200_000) return '';

    let result = html;
    // Strip <script>…</script> blocks without regex backtracking.
    let scriptStart = result.toLowerCase().indexOf('<script');
    while (scriptStart !== -1) {
      const scriptEnd = result.toLowerCase().indexOf('</script>', scriptStart);
      if (scriptEnd === -1) {
        result = result.slice(0, scriptStart);
        break;
      }
      result = result.slice(0, scriptStart) + result.slice(scriptEnd + '</script>'.length);
      scriptStart = result.toLowerCase().indexOf('<script');
    }

    return stripInlineEventHandlersFromHtml(result);
  };

  const getServiceProviderLabel = (service: ServiceRecord) => {
    const candidates = [
      service.serviceProvider,
      service.loanedByOrganisationName
    ];
    const first = candidates.find((value) => typeof value === 'string' && value.trim() !== '');
    const looksLikeUuid =
      typeof first === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(first.trim());
    if (first && !looksLikeUuid) {
      return first;
    }
    if (service.deliveredBy && service.deliveredBy.trim() !== '') {
      return service.deliveredBy;
    }
    if (first) {
      return first;
    }
    return 'N/A';
  };

  const formatAxisCurrency = (value: number) => {
    if (!Number.isFinite(value)) return '$0';
    const sign = value < 0 ? '-' : '';
    const abs = Math.abs(value);
    if (abs >= 1_000_000) {
      return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
    }
    if (abs >= 1_000) {
      return `${sign}$${(abs / 1_000).toFixed(1)}k`;
    }
    return `${sign}$${abs.toFixed(0)}`;
  };

  const chartConfigs = useMemo(
    () =>
      statementData?.budgetCategories?.length
        ? buildMonthlyStatementChartCardConfigs(statementData, formatDate)
        : [],
    [statementData],
  );


  const visibleBudgetCategories = useMemo(() => {
    if (!statementData) return [];
    return statementData.budgetCategories.filter((category) => category.shouldDisplay !== false);
  }, [statementData]);

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <div className="container mx-auto py-8">
        {!isPrintMode && (
          <>
            <Button
              variant="ghost"
              className="mb-6 print:hidden"
              onClick={() => router.push(`/workspace/${id}/board/${boardId}`)}
            >
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to Board
            </Button>

            {/* Header */}
            <div className="mb-8">
              <h1 className="text-3xl font-bold mb-2 text-foreground">
                Monthly Statement Generator
              </h1>
              <p className="text-muted-foreground">
                Manage participants&apos; budget and service records, and generate the Support at Home monthly statement.
              </p>
            </div>

            <MonthlyStatementFilterCard
              selectedParticipant={selectedParticipant}
              setSelectedParticipant={setSelectedParticipant}
              loadingParticipants={loadingParticipants}
              uniqueParticipants={uniqueParticipants}
              selectedMonth={selectedMonth}
              setSelectedMonth={setSelectedMonth}
              selectedYear={selectedYear}
              setSelectedYear={setSelectedYear}
              syncStatuses={syncStatuses}
              boardId={boardId}
              isManualSyncing={isManualSyncing}
              handleManualSync={handleManualSync}
              setShowHelpDialog={setShowHelpDialog}
              fetchStatementData={fetchStatementData}
              loading={loading}
              isStatementPdfExporting={exportingSection === "statement-pdf"}
            />
          </>
        )}

        {/* Statement Content */}
        {statementData && (
          <MonthlyStatementLoadedContent
            statementData={statementData}
            businessDetails={businessDetails}
            exportingSection={exportingSection}
            loading={loading}
            loadingServiceItems={loadingServiceItems}
            chartConfigs={chartConfigs}
            chartContainerRef={chartContainerRef}
            chartCardRefs={chartCardRefs}
            categorizedBudgetSections={categorizedBudgetSections}
            serviceItems={serviceItems}
            serviceSortBy={serviceSortBy}
            serviceSortOrder={serviceSortOrder}
            servicePagination={servicePagination}
            serviceTotalPages={serviceTotalPages}
            distinctTransactionStatuses={distinctTransactionStatuses}
            distinctFundingSources={distinctFundingSources}
            serviceTransactionStatusFilter={serviceTransactionStatusFilter}
            serviceFundingSourceFilter={serviceFundingSourceFilter}
            setServiceSortBy={setServiceSortBy}
            setServiceSortOrder={setServiceSortOrder}
            setServiceTransactionStatusFilter={setServiceTransactionStatusFilter}
            setServiceFundingSourceFilter={setServiceFundingSourceFilter}
            handleSaHMonthlyStatement={handleSaHMonthlyStatement}
            handleBudgetCategoryExportCSV={handleBudgetCategoryExportCSV}
            handleServiceExportCSV={handleServiceExportCSV}
            formatCurrency={formatCurrency}
            formatDate={formatDate}
            formatBudgetCellDisplay={formatBudgetCellDisplay}
            getServiceProviderLabel={getServiceProviderLabel}
            sanitizeNotesHtml={sanitizeNotesHtml}
            fetchServiceItems={fetchServiceItems}
            handleServicePageChange={handleServicePageChange}
          />
        )}

                {/* Empty State */}
        {!statementData && !loading && (
          <Card className="p-12 text-center shadow-lg">
            <div className="flex flex-col items-center gap-4">
              <div className="bg-primary/10 w-16 h-16 rounded-full flex items-center justify-center">
                <Calendar className="h-8 w-8 text-primary" />
              </div>
              <div>
                <h3 className="text-xl font-semibold mb-2">No Statement Loaded</h3>
                <p className="text-muted-foreground">
                  Select a participant, month, and year above to generate the monthly statement
                </p>
              </div>
            </div>
          </Card>
        )}
      </div>

      <Dialog open={showHelpDialog} onOpenChange={setShowHelpDialog}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <HelpCircle className="h-5 w-5" />
              Resync Data
            </DialogTitle>
            <DialogDescription>
              Understanding how resync works
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <div className="flex items-start gap-3">
                <Download className="h-5 w-5 text-primary mt-0.5 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-sm">Resync Data</h3>
                  <p className="text-sm text-muted-foreground">
                    It downloads brand-new data from the server, including any edits and new records. The button will be disabled while a sync is in progress.
                  </p>
                </div>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button onClick={() => setShowHelpDialog(false)}>Got it</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Business Details Dialog */}
      <Dialog open={showBusinessDialog} onOpenChange={setShowBusinessDialog}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Business Details Configuration</DialogTitle>
            <DialogDescription>
              Configure your business details for PDF generation. These will appear on the monthly statement.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-4 py-4">
            {businessDetailsErrors.length > 0 && (
              <div className="col-span-2 mb-2 p-4 bg-destructive/10 border border-destructive rounded-md">
                <h4 className="text-sm font-medium text-destructive mb-2">Please correct the following errors:</h4>
                <ul className="list-disc list-inside space-y-1">
                  {businessDetailsErrors.map((error, index) => (
                    <li key={index} className="text-sm text-destructive">
                      {error}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="companyName">Company Name *</Label>
              <Input
                id="companyName"
                value={businessDetails.companyName}
                onChange={(e) => setBusinessDetails({ ...businessDetails, companyName: e.target.value })}
                placeholder="Enter company name"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="companyRegistrationId">Company Registration ID *</Label>
              <Input
                id="companyRegistrationId"
                value={businessDetails.companyRegistrationId}
                onChange={(e) => setBusinessDetails({ ...businessDetails, companyRegistrationId: e.target.value })}
                placeholder="Enter provider registration ID"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="phoneNumber">Phone Number *</Label>
              <Input
                id="phoneNumber"
                value={businessDetails.phoneNumber}
                onChange={(e) => setBusinessDetails({ ...businessDetails, phoneNumber: e.target.value })}
                placeholder="Enter phone number"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="businessEmail">Business Email *</Label>
              <Input
                id="businessEmail"
                type="email"
                value={businessDetails.businessEmail}
                onChange={(e) => setBusinessDetails({ ...businessDetails, businessEmail: e.target.value })}
                placeholder="Enter business email"
              />
            </div>

            <div className="space-y-2 col-span-2">
              <Label htmlFor="address">Street Address</Label>
              <Input
                id="address"
                value={businessDetails.address}
                onChange={(e) => setBusinessDetails({ ...businessDetails, address: e.target.value })}
                placeholder="Enter street address"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="suburb">Suburb</Label>
              <Input
                id="suburb"
                value={businessDetails.suburb}
                onChange={(e) => setBusinessDetails({ ...businessDetails, suburb: e.target.value })}
                placeholder="Enter suburb"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="country">Country</Label>
              <Select
                value={businessDetails.country}
                onValueChange={(value) =>
                  setBusinessDetails({
                    ...businessDetails,
                    country: value,
                    state: "", // Reset state when country changes
                  })
                }
              >
                <SelectTrigger id="country">
                  <SelectValue placeholder="Select country" />
                </SelectTrigger>
                <SelectContent>
                  {Object.keys(countryStates).map((country) => (
                    <SelectItem key={country} value={country}>
                      {country}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="state">State</Label>
              <Select
                value={businessDetails.state}
                onValueChange={(value) =>
                  setBusinessDetails({ ...businessDetails, state: value })
                }
                disabled={!businessDetails.country || countryStates[businessDetails.country]?.length === 0}
              >
                <SelectTrigger id="state">
                  <SelectValue placeholder={
                    !businessDetails.country
                      ? "Select country first"
                      : countryStates[businessDetails.country]?.length === 0
                        ? "No states available"
                        : "Select state"
                  } />
                </SelectTrigger>
                <SelectContent>
                  {businessDetails.country && countryStates[businessDetails.country]?.map((state: string) => (
                    <SelectItem key={state} value={state}>
                      {state}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="postcode">Postcode</Label>
              <Input
                id="postcode"
                value={businessDetails.postcode}
                onChange={(e) => setBusinessDetails({ ...businessDetails, postcode: e.target.value })}
                placeholder="Enter postcode"
                maxLength={8}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowBusinessDialog(false)}>
              Cancel
            </Button>
            <Button onClick={handleSaveBusinessDetails}>
              Save Details
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Print Styles */}
      <style jsx global>{`
        @media print {
          body {
            print-color-adjust: exact;
            -webkit-print-color-adjust: exact;
          }
          .print\\:hidden {
            display: none !important;
          }
          .print\\:shadow-none {
            box-shadow: none !important;
          }
          .print\\:break-inside-avoid {
            break-inside: avoid;
          }
          @page {
            margin: 1cm;
            size: A4;
          }
        }
      `}</style>
    </div>
  );
}
