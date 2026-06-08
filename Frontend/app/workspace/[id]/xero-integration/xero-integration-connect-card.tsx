"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FileSpreadsheet, KeyRound, Building2, Loader2 } from "lucide-react";
import type { XeroOrganizationInfo } from "./xero-integration-profile";

function XeroOrgDetailsGreen({
  organizationInfo,
  isRefreshingOrganization,
  onRefreshOrganization,
}: {
  organizationInfo: XeroOrganizationInfo;
  isRefreshingOrganization: boolean;
  onRefreshOrganization: () => void;
}) {
  return (
    <div className="bg-green-50 border border-green-200 rounded-lg p-4 dark:bg-green-950/30 dark:border-green-800 transition-colors">
      <div className="flex items-start gap-3">
        <Building2 className="h-5 w-5 text-green-600 mt-0.5" />
        <div className="space-y-2 flex-1">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-green-800 dark:text-green-200">Connected Organization</p>
            <Button
              variant="outline"
              size="sm"
              onClick={onRefreshOrganization}
              className="text-xs"
              disabled={isRefreshingOrganization}
            >
              {isRefreshingOrganization ? (
                <span className="inline-flex items-center gap-1">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Refreshing...
                </span>
              ) : (
                "Refresh"
              )}
            </Button>
          </div>
          <div className="space-y-1">
            <p className="text-sm text-green-700 dark:text-green-300">
              <span className="font-medium">Name:</span> {organizationInfo.name}
            </p>
            {organizationInfo.legalName ? (
              <p className="text-sm text-green-700 dark:text-green-300">
                <span className="font-medium">Legal Name:</span> {organizationInfo.legalName}
              </p>
            ) : null}
            {organizationInfo.shortCode ? (
              <p className="text-sm text-green-700 dark:text-green-300">
                <span className="font-medium">Short Code:</span> {organizationInfo.shortCode}
              </p>
            ) : null}
            {organizationInfo.baseCurrency ? (
              <p className="text-sm text-green-700 dark:text-green-300">
                <span className="font-medium">Currency:</span> {organizationInfo.baseCurrency}
              </p>
            ) : null}
            {organizationInfo.countryCode ? (
              <p className="text-sm text-green-700 dark:text-green-300">
                <span className="font-medium">Country:</span> {organizationInfo.countryCode}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function XeroOrgMissingYellow({
  isRefreshingOrganization,
  onRefreshOrganization,
}: {
  isRefreshingOrganization: boolean;
  onRefreshOrganization: () => void;
}) {
  return (
    <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4 dark:bg-yellow-950/30 dark:border-yellow-800 transition-colors">
      <div className="flex items-start gap-3">
        <Building2 className="h-5 w-5 text-yellow-600 mt-0.5" />
        <div className="space-y-2 flex-1">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-yellow-800 dark:text-yellow-200">Connected to Xero</p>
            <Button
              variant="outline"
              size="sm"
              onClick={onRefreshOrganization}
              className="text-xs"
              disabled={isRefreshingOrganization}
            >
              {isRefreshingOrganization ? (
                <span className="inline-flex items-center gap-1">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Refreshing...
                </span>
              ) : (
                "Get Organization Info"
              )}
            </Button>
          </div>
          <p className="text-sm text-yellow-700 dark:text-yellow-300">
            Your Xero account is connected, but organization information is not available. Click &quot;Get
            Organization Info&quot; to retrieve your organization details.
          </p>
        </div>
      </div>
    </div>
  );
}

export function XeroIntegrationConnectCard(props: {
  isConnected: boolean;
  organizationInfo: XeroOrganizationInfo;
  isRefreshingOrganization: boolean;
  onRefreshOrganization: () => void;
  isExpired: boolean;
  xeroAuthStatus: "ok" | "needs_reconnect";
  isConnecting: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  onReconnect: () => void;
  resultContent: string;
  isResultError: boolean;
}) {
  const {
    isConnected,
    organizationInfo,
    isRefreshingOrganization,
    onRefreshOrganization,
    isExpired,
    xeroAuthStatus,
    isConnecting,
    onConnect,
    onDisconnect,
    onReconnect,
    resultContent,
    isResultError,
  } = props;

  return (
    <Card className="p-6 shadow-sm">
      <div className="space-y-6">
        <div className="text-center space-y-4">
          <div className="bg-primary/10 w-16 h-16 rounded-full flex items-center justify-center mx-auto">
            <FileSpreadsheet className="h-8 w-8 text-primary" />
          </div>
          <h1 className="text-2xl font-bold">Connect with Xero</h1>
          <p className="text-muted-foreground max-w-md mx-auto">
            Link your Xero account to automatically sync your accounting data and streamline your financial
            management.
          </p>
        </div>

        {isConnected && organizationInfo.name ? (
          <XeroOrgDetailsGreen
            organizationInfo={organizationInfo}
            isRefreshingOrganization={isRefreshingOrganization}
            onRefreshOrganization={onRefreshOrganization}
          />
        ) : null}
        {isConnected && !organizationInfo.name ? (
          <XeroOrgMissingYellow
            isRefreshingOrganization={isRefreshingOrganization}
            onRefreshOrganization={onRefreshOrganization}
          />
        ) : null}

        <div className="bg-muted/50 rounded-lg p-4">
          <div className="flex items-start gap-3">
            <KeyRound className="h-5 w-5 text-muted-foreground mt-0.5" />
            <div className="space-y-1 flex-1">
              <p className="text-sm font-medium">Connect to Xero</p>
              <p className="text-sm text-muted-foreground">Click the button below to connect your Xero account.</p>
            </div>
          </div>
        </div>

        {isConnected ? (
          !isExpired && xeroAuthStatus === "ok" ? (
            <Button size="lg" variant="destructive" className="w-full gap-2" onClick={onDisconnect}>
              <FileSpreadsheet className="h-5 w-5" />
              Disconnect from Xero
            </Button>
          ) : (
            <Button size="lg" variant="destructive" className="w-full gap-2" onClick={onReconnect}>
              <FileSpreadsheet className="h-5 w-5" />
              Reconnect to Xero
            </Button>
          )
        ) : (
          <Button size="lg" className="w-full gap-2" onClick={onConnect} disabled={isConnecting}>
            <FileSpreadsheet className="h-5 w-5" />
            {isConnecting ? "Connecting..." : "Connect to Xero"}
          </Button>
        )}

        {resultContent ? (
          <div
            className={`mt-2 rounded-md border px-3 py-2 text-sm ${
              isResultError
                ? "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300"
                : "border-green-200 bg-green-50 text-green-700 dark:border-green-900 dark:bg-green-950/30 dark:text-green-300"
            }`}
          >
            {resultContent}
          </div>
        ) : null}

        <div className="pt-4 border-t text-sm text-muted-foreground">
          <p>
            By connecting your Xero account, you agree to share your accounting data according to our privacy policy
            and terms of service.
          </p>
        </div>
      </div>
    </Card>
  );
}
