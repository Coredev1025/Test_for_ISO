import { useEffect, useState } from "react";
import axios from "@/app/utils/axiosConfig";
import {
  type AuditTrailItem,
  filterAuditRowsClient,
  mapApiItemsToAuditRows,
} from "./auditTrailUtils";

const ITEMS_PER_PAGE = 50;

function mergeKnownActions(prev: string[], auditData: AuditTrailItem[]): string[] {
  const combined = new Set(prev);
  for (const item of auditData) {
    if (item.action) combined.add(item.action);
  }
  return Array.from(combined);
}

function mergeKnownUsers(prev: string[], auditData: AuditTrailItem[]): string[] {
  const combined = new Set(prev);
  for (const item of auditData) {
    if (item.user) combined.add(item.user);
  }
  return Array.from(combined);
}

export function useAuditTrailPage(workspaceId: string) {
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [actionFilter, setActionFilter] = useState<string>("all");
  const [userFilter, setUserFilter] = useState<string>("all");
  const [auditTrail, setAuditTrail] = useState<AuditTrailItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [totalItems, setTotalItems] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [knownActions, setKnownActions] = useState<string[]>([]);
  const [knownUsers, setKnownUsers] = useState<string[]>([]);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(searchQuery);
      setCurrentPage(1);
    }, 400);

    return () => clearTimeout(handler);
  }, [searchQuery]);

  useEffect(() => {
    const abortController = new AbortController();

    const fetchAuditTrailData = async () => {
      setLoading(true);
      try {
        const params: Record<string, string | number> = {
          workspaceId,
          page: currentPage,
          limit: ITEMS_PER_PAGE,
          sortBy: "createdAt",
          sortOrder: "desc",
        };

        const response = await axios.get(`${process.env.NEXT_PUBLIC_BACKEND_URL}/api/audit/`, {
          params,
          signal: abortController.signal,
        });

        const { items, total, page, totalPages: apiTotalPages } = response.data;

        let auditData = mapApiItemsToAuditRows(items || []);

        if (debouncedSearch || actionFilter !== "all" || userFilter !== "all") {
          auditData = filterAuditRowsClient(auditData, debouncedSearch, actionFilter, userFilter);
        }

        setAuditTrail(auditData);
        setTotalItems(total);
        setTotalPages(apiTotalPages || Math.ceil(total / ITEMS_PER_PAGE) || 1);

        setKnownActions((prev) => mergeKnownActions(prev, auditData));
        setKnownUsers((prev) => mergeKnownUsers(prev, auditData));

        if (page !== currentPage) {
          setCurrentPage(page);
        }
      } catch (error: any) {
        if (error.name != "CanceledError" && error.name != "AbortError") {
          console.error("Error fetching audit trail:", error);
        }
      } finally {
        setLoading(false);
      }
    };

    fetchAuditTrailData();

    return () => {
      abortController.abort();
    };
  }, [workspaceId, currentPage, debouncedSearch, actionFilter, userFilter]);

  const uniqueActions = knownActions.length
    ? knownActions
    : Array.from(new Set(auditTrail.map((item) => item.action)));
  const uniqueUsers = knownUsers.length
    ? knownUsers
    : Array.from(new Set(auditTrail.map((item) => item.user)));

  const filteredAuditTrail = filterAuditRowsClient(
    auditTrail,
    debouncedSearch,
    actionFilter,
    userFilter,
  );

  return {
    searchQuery,
    setSearchQuery,
    currentPage,
    setCurrentPage,
    actionFilter,
    setActionFilter,
    userFilter,
    setUserFilter,
    auditTrail,
    loading,
    totalItems,
    totalPages,
    uniqueActions,
    uniqueUsers,
    filteredAuditTrail,
    currentItems: filteredAuditTrail,
  };
}
