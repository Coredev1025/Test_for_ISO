import type { Dispatch, SetStateAction } from "react";

export type XeroConnectionLogEntry = {
  createdAt?: string;
  outcome: "success" | "failure";
  level?: "DEBUG" | "INFO" | "WARN" | "ERROR" | "FATAL";
  message: string;
};

export type XeroOrganizationInfo = {
  name: string;
  legalName: string;
  shortCode: string;
  baseCurrency: string;
  countryCode: string;
};

export const EMPTY_XERO_ORG: XeroOrganizationInfo = {
  name: "",
  legalName: "",
  shortCode: "",
  baseCurrency: "",
  countryCode: "",
};

function isXeroAccessExpired(expiresAt: number): boolean {
  return (expiresAt + 60 * 60 * 24 * 60 - 30 * 60) * 1000 < Date.now();
}

export function applyBusinessProfileToXeroUi(
  d: Record<string, unknown>,
  setIsExpired: Dispatch<SetStateAction<boolean>>,
  setOrganizationInfo: Dispatch<SetStateAction<XeroOrganizationInfo>>,
  setIsConnected: Dispatch<SetStateAction<boolean>>,
  setXeroAuthStatus: Dispatch<SetStateAction<"ok" | "needs_reconnect">>,
  setConnectionLogs: Dispatch<SetStateAction<XeroConnectionLogEntry[]>>
): void {
  const emptyOrg = EMPTY_XERO_ORG;
  const integrated = Boolean(d.xeroIntegrated);

  if (integrated) {
    const expiresAt = (d.xeroTokens as { expiresAt?: number } | undefined)?.expiresAt;
    const expired = typeof expiresAt === "number" && isXeroAccessExpired(expiresAt);
    setIsExpired(expired);
    setOrganizationInfo((d.xeroOrganization as XeroOrganizationInfo) || emptyOrg);
  } else {
    setIsExpired(false);
    setOrganizationInfo(emptyOrg);
  }

  setIsConnected(integrated);
  setXeroAuthStatus(d.xeroAuthStatus === "needs_reconnect" ? "needs_reconnect" : "ok");
  setConnectionLogs(Array.isArray(d.xeroConnectionLogs) ? (d.xeroConnectionLogs as XeroConnectionLogEntry[]) : []);
}
