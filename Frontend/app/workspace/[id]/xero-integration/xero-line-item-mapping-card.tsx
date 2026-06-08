"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Receipt, Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import axios from "@/app/utils/axiosConfig";
import {
  EMPTY_LINE_ITEM_MAPPING,
  normalizeMapping,
  taxRatesForAccount,
  type XeroAccountOption,
  type XeroDocMapping,
  type XeroLineItemMapping,
  type XeroTaxRateOption,
} from "./xero-line-item-mapping-options";

type MappingStatus = { type: "success" | "error"; message: string } | null;

type SelectOption = { value: string; label: string };

export { EMPTY_LINE_ITEM_MAPPING };
export type {
  XeroAccountOption,
  XeroDocMapping,
  XeroLineItemMapping,
  XeroTaxRateOption,
};

const USE_DEFAULT = "__default__";

const DOC_SECTIONS: {
  key: keyof XeroLineItemMapping;
  title: string;
  description: string;
}[] = [
  { key: "quote", title: "Quote", description: "Account and tax applied to quote line items." },
  { key: "purchaseOrder", title: "Purchase Order", description: "Account and tax applied to purchase order line items." },
  { key: "invoice", title: "Invoice", description: "Account and tax applied to invoice line items." },
];

function MappingSelect({
  label,
  value,
  placeholder,
  onChange,
  options,
  disabled = false,
}: {
  label: string;
  value: string;
  placeholder: string;
  onChange: (next: string) => void;
  options: SelectOption[];
  disabled?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <Select
        disabled={disabled}
        value={value === "" ? USE_DEFAULT : value}
        onValueChange={(next) => onChange(next === USE_DEFAULT ? "" : next)}
      >
        <SelectTrigger>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={USE_DEFAULT}>Use Xero default</SelectItem>
          {options.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function PlaceholderNote({ children }: { children: ReactNode }) {
  return (
    <p className="text-sm text-muted-foreground py-8 text-center border border-dashed rounded-lg">
      {children}
    </p>
  );
}

function MappingDocSection({
  section,
  docMapping,
  accounts,
  taxRates,
  onFieldChange,
}: {
  section: (typeof DOC_SECTIONS)[number];
  docMapping: XeroDocMapping;
  accounts: XeroAccountOption[];
  taxRates: XeroTaxRateOption[];
  onFieldChange: (field: keyof XeroDocMapping, value: string) => void;
}) {
  const selectedAccount = useMemo(
    () => accounts.find((account) => account.code === docMapping.accountCode),
    [accounts, docMapping.accountCode]
  );

  const availableTaxRates = useMemo(
    () => taxRatesForAccount(taxRates, selectedAccount),
    [taxRates, selectedAccount]
  );

  const accountOptions: SelectOption[] = accounts.map((account) => ({
    value: account.code,
    label: account.name ? `${account.code} – ${account.name}` : account.code,
  }));

  const taxOptions: SelectOption[] = availableTaxRates.map((rate) => ({
    value: rate.taxType,
    label: rate.name || rate.taxType,
  }));

  const taxDisabled = !selectedAccount;
  const taxPlaceholder = taxDisabled ? "Select an account first" : "Select tax rate";

  return (
    <div className="rounded-lg border p-4 space-y-3">
      <div>
        <p className="text-sm font-medium">{section.title}</p>
        <p className="text-xs text-muted-foreground">{section.description}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <MappingSelect
          label="Account"
          placeholder={accountOptions.length ? "Select account" : "No accounts available"}
          value={docMapping.accountCode}
          onChange={(v) => onFieldChange("accountCode", v)}
          options={accountOptions}
        />
        <MappingSelect
          label="Tax rate (GST)"
          placeholder={taxPlaceholder}
          value={docMapping.taxType}
          onChange={(v) => onFieldChange("taxType", v)}
          options={taxOptions}
          disabled={taxDisabled}
        />
        <MappingSelect
          label="Tax rate (GST free)"
          placeholder={taxPlaceholder}
          value={docMapping.taxFreeType}
          onChange={(v) => onFieldChange("taxFreeType", v)}
          options={taxOptions}
          disabled={taxDisabled}
        />
      </div>
    </div>
  );
}

function StatusMessage({ status }: { status: MappingStatus }) {
  if (!status) return null;
  const color =
    status.type === "error"
      ? "text-red-600 dark:text-red-400"
      : "text-green-600 dark:text-green-400";
  return <span className={`text-sm ${color}`}>{status.message}</span>;
}

function MappingEditor({
  mapping,
  accounts,
  taxRates,
  onFieldChange,
  isSaving,
  status,
  onSave,
}: {
  mapping: XeroLineItemMapping;
  accounts: XeroAccountOption[];
  taxRates: XeroTaxRateOption[];
  onFieldChange: (doc: keyof XeroLineItemMapping, field: keyof XeroDocMapping, value: string) => void;
  isSaving: boolean;
  status: MappingStatus;
  onSave: () => void;
}) {
  return (
    <div className="space-y-6">
      {DOC_SECTIONS.map((section) => (
        <MappingDocSection
          key={section.key}
          section={section}
          docMapping={mapping[section.key]}
          accounts={accounts}
          taxRates={taxRates}
          onFieldChange={(field, value) => onFieldChange(section.key, field, value)}
        />
      ))}

      <div className="flex items-center gap-3">
        <Button onClick={onSave} disabled={isSaving}>
          {isSaving ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              Saving…
            </span>
          ) : (
            "Save mapping"
          )}
        </Button>
        <StatusMessage status={status} />
      </div>
    </div>
  );
}

function MappingCardBody({
  isConnected,
  canConfigure,
  isLoadingOptions,
  mapping,
  accounts,
  taxRates,
  onFieldChange,
  isSaving,
  status,
  onSave,
}: {
  isConnected: boolean;
  canConfigure: boolean;
  isLoadingOptions: boolean;
  mapping: XeroLineItemMapping;
  accounts: XeroAccountOption[];
  taxRates: XeroTaxRateOption[];
  onFieldChange: (doc: keyof XeroLineItemMapping, field: keyof XeroDocMapping, value: string) => void;
  isSaving: boolean;
  status: MappingStatus;
  onSave: () => void;
}) {
  if (!isConnected) {
    return <PlaceholderNote>Connect to Xero to configure account and tax mapping.</PlaceholderNote>;
  }
  if (!canConfigure) {
    return <PlaceholderNote>Reconnect to Xero to load account codes and tax rates.</PlaceholderNote>;
  }
  if (isLoadingOptions) {
    return (
      <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading account codes and tax rates…
      </div>
    );
  }
  return (
    <MappingEditor
      mapping={mapping}
      accounts={accounts}
      taxRates={taxRates}
      onFieldChange={onFieldChange}
      isSaving={isSaving}
      status={status}
      onSave={onSave}
    />
  );
}

export function XeroLineItemMappingCard({
  workspaceId,
  isConnected,
  canConfigure,
  initialMapping,
}: {
  workspaceId: string;
  isConnected: boolean;
  canConfigure: boolean;
  initialMapping?: XeroLineItemMapping | null;
}) {
  const [accounts, setAccounts] = useState<XeroAccountOption[]>([]);
  const [taxRates, setTaxRates] = useState<XeroTaxRateOption[]>([]);
  const [mapping, setMapping] = useState<XeroLineItemMapping>(EMPTY_LINE_ITEM_MAPPING);
  const [isLoadingOptions, setIsLoadingOptions] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [status, setStatus] = useState<MappingStatus>(null);

  useEffect(() => {
    setMapping(normalizeMapping(initialMapping));
  }, [initialMapping]);

  const loadOptions = useCallback(
    async (signal?: AbortSignal) => {
      if (!isConnected || !canConfigure) return;
      try {
        setIsLoadingOptions(true);
        const response = await axios.get(
          `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/business/xero/account-tax-options`,
          { params: { workspaceId }, signal }
        );
        setAccounts(Array.isArray(response.data?.accounts) ? response.data.accounts : []);
        setTaxRates(Array.isArray(response.data?.taxRates) ? response.data.taxRates : []);
      } catch (error: unknown) {
        const err = error as { name?: string };
        if (err.name !== "CanceledError" && err.name !== "AbortError") {
          setStatus({
            type: "error",
            message: "Could not load account codes and tax rates from Xero.",
          });
        }
      } finally {
        setIsLoadingOptions(false);
      }
    },
    [workspaceId, isConnected, canConfigure]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadOptions(controller.signal);
    return () => controller.abort();
  }, [loadOptions]);

  const updateField = (doc: keyof XeroLineItemMapping, field: keyof XeroDocMapping, value: string) => {
    setMapping((prev) => {
      const nextDoc = { ...prev[doc], [field]: value };
      if (field === "accountCode") {
        nextDoc.taxType = "";
        nextDoc.taxFreeType = "";
      }
      return { ...prev, [doc]: nextDoc };
    });
    setStatus(null);
  };

  const handleSave = async () => {
    try {
      setIsSaving(true);
      setStatus(null);
      const response = await axios.put(
        `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/business/xero/line-item-mapping`,
        { workspaceId, mapping }
      );
      setMapping(normalizeMapping(response.data?.xeroLineItemMapping));
      setStatus({ type: "success", message: "Account and tax mapping saved." });
    } catch {
      setStatus({ type: "error", message: "Failed to save mapping. Please try again." });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card className="p-6 shadow-sm">
      <div className="flex items-center gap-2 mb-2">
        <Receipt className="h-5 w-5 text-muted-foreground" />
        <h2 className="text-lg font-semibold">Account &amp; tax mapping</h2>
      </div>
      <p className="text-sm text-muted-foreground mb-4">
        Choose the Xero account code and tax rate used on generated Quote, Purchase Order and Invoice line
        items. Select an account first, then pick from the tax rates valid for that account. &quot;Use Xero
        default&quot; keeps the existing behaviour. The GST-free tax rate is used when a line has no GST.
      </p>

      <MappingCardBody
        isConnected={isConnected}
        canConfigure={canConfigure}
        isLoadingOptions={isLoadingOptions}
        mapping={mapping}
        accounts={accounts}
        taxRates={taxRates}
        onFieldChange={updateField}
        isSaving={isSaving}
        status={status}
        onSave={handleSave}
      />
    </Card>
  );
}
