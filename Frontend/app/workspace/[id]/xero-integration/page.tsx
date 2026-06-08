"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  ArrowLeft,
  AlertTriangle,
  ScrollText,
} from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useState, useEffect, useCallback, useRef } from "react";
import axios from "@/app/utils/axiosConfig";
import { Header } from "@/components/ui/header";
import { showSuccessToast, showErrorToast } from "@/lib/toast-utils";
import { logXeroOAuthResult } from "@/lib/xero-oauth-result";
import { RedirectProcessingOverlay } from "@/components/ui/redirect-processing-overlay";
import { XeroIntegrationConnectCard } from "./xero-integration-connect-card";
import {
  XeroLineItemMappingCard,
  EMPTY_LINE_ITEM_MAPPING,
  type XeroLineItemMapping,
} from "./xero-line-item-mapping-card";
import {
  applyBusinessProfileToXeroUi,
  EMPTY_XERO_ORG,
  type XeroConnectionLogEntry,
  type XeroOrganizationInfo,
} from "./xero-integration-profile";

export default function XeroIntegrationPage() {
  const router = useRouter();
  const pathname = usePathname();
  const id = pathname.split("/")[2];
  const [resultContent, setResultContent] = useState("");
  const [isConnecting, setIsConnecting] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [isFinalizingConnection, setIsFinalizingConnection] = useState(false);
  const [isExpired, setIsExpired] = useState(false);
  const [isRefreshingOrganization, setIsRefreshingOrganization] = useState(false);
  const [xeroAuthStatus, setXeroAuthStatus] = useState<"ok" | "needs_reconnect">("ok");
  const [connectionLogs, setConnectionLogs] = useState<XeroConnectionLogEntry[]>([]);
  const hasAutoRefreshedOrganization = useRef(false);
  const [organizationInfo, setOrganizationInfo] = useState<XeroOrganizationInfo>(EMPTY_XERO_ORG);
  const [lineItemMapping, setLineItemMapping] = useState<XeroLineItemMapping>(EMPTY_LINE_ITEM_MAPPING);

  const isResultError =
    resultContent.toLowerCase().includes("error") || resultContent.toLowerCase().includes("failed");

  const loadXeroProfile = useCallback(
    async (signal?: AbortSignal) => {
      const response = await axios.get(
        `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/business/profile`,
        {
          params: { workspaceId: id },
          signal
        }
      );

      const d = response.data as Record<string, unknown>;
      applyBusinessProfileToXeroUi(
        d,
        setIsExpired,
        setOrganizationInfo,
        setIsConnected,
        setXeroAuthStatus,
        setConnectionLogs
      );
      setLineItemMapping(
        (d.xeroLineItemMapping as XeroLineItemMapping) || EMPTY_LINE_ITEM_MAPPING
      );
    },
    [id]
  );

  useEffect(() => {
    const abortController = new AbortController();

    const run = async () => {
      try {
        await loadXeroProfile(abortController.signal);
      } catch (error: unknown) {
        const err = error as { name?: string };
        if (err.name !== "CanceledError" && err.name !== "AbortError") {
          console.error("Error checking Xero connection:", error);
        }
      }
    };

    run();

    return () => {
      abortController.abort();
    };
  }, [id, loadXeroProfile]);

  const sortedLogs = [...connectionLogs]
    .filter((entry) => entry.level !== "DEBUG")
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

  const getActivityBadgeStyles = (entry: XeroConnectionLogEntry) => {
    if (entry.outcome === "success") {
      return {
        label: "Success",
        className: "bg-green-600 text-white hover:bg-green-600/90 border-green-600",
        variant: "outline" as const
      };
    }
    if (entry.level === "WARN") {
      return {
        label: "Warn",
        className: "border-amber-500 text-amber-700 bg-amber-50 dark:bg-amber-950/30 dark:text-amber-300",
        variant: "outline" as const
      };
    }
    return {
      label: "Fatal",
      className: "",
      variant: "destructive" as const
    };
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const xero = params.get("xero");
    if (!logXeroOAuthResult("connection", "xero", xero)) return;
    window.history.replaceState({}, "", window.location.pathname);

    if (xero === "success") {
      setResultContent("Successfully connected to Xero!");
      showSuccessToast("Connected to Xero", {
        description: "Your Xero account is now linked to this workspace.",
      });
      setIsFinalizingConnection(true);
      loadXeroProfile()
        .catch(() => {})
        .finally(() => setIsFinalizingConnection(false));
    } else {
      setResultContent("Error completing Xero connection. Please try again.");
      showErrorToast("Xero connection failed", {
        description: "We couldn't complete the Xero connection. Please try again.",
      });
    }
  }, [loadXeroProfile]);

  const handleConnectXero = async () => {
    try {
      setIsConnecting(true);
      const response = await axios.get(
        `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/xero/redirect`,
        { params: { workspaceId: id } }
      );

      if (response.data?.url) {
        // Full-page, same-tab redirect (no pop-up) per Xero certification. Xero returns
        // the browser to this page with ?xero=success|error, handled on mount below.
        window.location.href = response.data.url;
        return;
      }

      // No URL means the backend could not initiate the connection — surface its reason.
      const fallbackMessage =
        response.data?.error ||
        response.data?.message ||
        "Failed to initiate Xero connection. Check Connection activity for details.";
      setResultContent(fallbackMessage);
      await loadXeroProfile();
      setIsConnecting(false);
    } catch (error: any) {
      if (error.name != "CanceledError" && error.name != "AbortError") {
        console.error(error);
        setResultContent("Error initiating Xero connection. Please try again.");
      }
      setIsConnecting(false);
    }
  };

  const handleDisconnectXero = async () => {
    const abortController = new AbortController();

    try {
      await axios.post(
        `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/business/xero/disconnect`,
        {
          workspaceId: id
        },
        {
          signal: abortController.signal
        }
      );
      setIsConnected(false);
      setOrganizationInfo({ ...EMPTY_XERO_ORG });
      setResultContent("Successfully disconnected from Xero!");
      await loadXeroProfile();
    } catch (error: unknown) {
      const err = error as { name?: string };
      if (err.name !== "CanceledError" && err.name !== "AbortError") {
        console.error("Error disconnecting from Xero:", error);
        setResultContent("Error disconnecting from Xero. Please try again.");
      }
    } finally {
      abortController.abort();
    }
  };

  const handleReconnectXero = async () => {
    try {
      setIsConnecting(true);
      await handleDisconnectXero();
      const response = await axios.get(
        `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/xero/redirect`,
        { params: { workspaceId: id } }
      );

      if (response.data?.url) {
        // Full-page, same-tab redirect (no pop-up) per Xero certification.
        window.location.href = response.data.url;
        return;
      }

      const fallbackMessage =
        response.data?.error ||
        response.data?.message ||
        "Failed to initiate Xero connection. Check Connection activity for details.";
      setResultContent(fallbackMessage);
      await loadXeroProfile();
      setIsConnecting(false);
    } catch (error: any) {
      if (error.name != "CanceledError" && error.name != "AbortError") {
        console.error(error);
        setResultContent("Error initiating Xero connection. Please try again.");
      }
      setIsConnecting(false);
    }
  };

  const handleRefreshOrganization = useCallback(async () => {
    try {
      setIsRefreshingOrganization(true);
      const response = await axios.post(
        `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/business/xero/update-organization`,
        {
          workspaceId: id
        }
      );

      if (response.data.success) {
        setOrganizationInfo(response.data.organization);
        setResultContent("Organization information updated successfully!");
        await loadXeroProfile();
      } else {
        setResultContent("Failed to update organization information.");
      }
    } catch (error: unknown) {
      console.error("Error updating organization info:", error);
      setResultContent("Error updating organization information. Please try again.");
    } finally {
      setIsRefreshingOrganization(false);
    }
  }, [id, loadXeroProfile]);

  useEffect(() => {
    if (!isConnected || hasAutoRefreshedOrganization.current) return;
    hasAutoRefreshedOrganization.current = true;
    handleRefreshOrganization().catch((error: unknown) => {
      console.error("Auto organization refresh failed:", error);
    });
  }, [isConnected, handleRefreshOrganization]);

  return (
    <div className="min-h-screen bg-background">
      {isFinalizingConnection && (
        <RedirectProcessingOverlay message="Finalizing your Xero connection…" />
      )}
      <Header />
      <div className="container mx-auto py-8">
        <Button variant="ghost" className="mb-6" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back to Workspace
        </Button>

        {(xeroAuthStatus === "needs_reconnect" || isExpired) && (
          <Alert variant="destructive" className="mb-6 max-w-6xl mx-auto">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Reconnect to Xero required</AlertTitle>
            <AlertDescription>
              {isExpired
                ? "Your Xero access token has expired. Use Reconnect to Xero to restore the integration."
                : "Your Xero authorization failed or was revoked (for example invalid credentials or an expired refresh token). Use Connect or Reconnect below to restore access."}
            </AlertDescription>
          </Alert>
        )}

        <div className="max-w-6xl mx-auto grid gap-8 lg:grid-cols-2 items-start">
          <XeroIntegrationConnectCard
            isConnected={isConnected}
            organizationInfo={organizationInfo}
            isRefreshingOrganization={isRefreshingOrganization}
            onRefreshOrganization={handleRefreshOrganization}
            isExpired={isExpired}
            xeroAuthStatus={xeroAuthStatus}
            isConnecting={isConnecting}
            onConnect={handleConnectXero}
            onDisconnect={handleDisconnectXero}
            onReconnect={handleReconnectXero}
            resultContent={resultContent}
            isResultError={isResultError}
          />

          <Card className="p-6 shadow-sm">
            <div className="flex items-center gap-2 mb-4">
              <ScrollText className="h-5 w-5 text-muted-foreground" />
              <h2 className="text-lg font-semibold">Connection activity</h2>
            </div>
            <p className="text-sm text-muted-foreground mb-4">
              Recent Xero connection attempts and outcomes. Authentication failures are recorded as
              FATAL and mean you should reconnect.
            </p>
            {sortedLogs.length === 0 ? (
              <p className="text-sm text-muted-foreground py-8 text-center border border-dashed rounded-lg">
                No connection events yet.
              </p>
            ) : (
              <ul className="max-h-[min(480px,70vh)] overflow-y-auto space-y-3 pr-1">
                {sortedLogs.map((entry, idx) => (
                  <li
                    key={`${entry.createdAt}-${idx}`}
                    className="rounded-lg border bg-card p-3 text-sm space-y-2 hover:bg-muted/30 transition-colors"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant={getActivityBadgeStyles(entry).variant}
                        className={getActivityBadgeStyles(entry).className}
                      >
                        {getActivityBadgeStyles(entry).label}
                      </Badge>
                      <span className="text-xs text-muted-foreground ml-auto">
                        {entry.createdAt
                          ? new Date(entry.createdAt).toLocaleString()
                          : "—"}
                      </span>
                    </div>
                    <p className="text-foreground leading-snug break-words">{entry.message}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="max-w-6xl mx-auto mt-8">
          <XeroLineItemMappingCard
            workspaceId={id}
            isConnected={isConnected}
            canConfigure={xeroAuthStatus === "ok" && !isExpired}
            initialMapping={lineItemMapping}
          />
        </div>
      </div>
    </div>
  );
}
