export type XeroAccountOption = {
  code: string;
  name: string;
  type: string;
  class: string;
  status: string;
};

export type XeroTaxRateOption = {
  taxType: string;
  name: string;
  status: string;
  canApplyToRevenue: boolean;
  canApplyToExpenses: boolean;
};

export type XeroDocMapping = {
  accountCode: string;
  taxType: string;
  taxFreeType: string;
};

export type XeroLineItemMapping = {
  quote: XeroDocMapping;
  purchaseOrder: XeroDocMapping;
  invoice: XeroDocMapping;
};

const EMPTY_DOC: XeroDocMapping = { accountCode: "", taxType: "", taxFreeType: "" };

export const EMPTY_LINE_ITEM_MAPPING: XeroLineItemMapping = {
  quote: { ...EMPTY_DOC },
  purchaseOrder: { ...EMPTY_DOC },
  invoice: { ...EMPTY_DOC },
};

export function normalizeMapping(raw: unknown): XeroLineItemMapping {
  const m = (raw ?? {}) as Partial<Record<keyof XeroLineItemMapping, Partial<XeroDocMapping>>>;
  const pick = (d?: Partial<XeroDocMapping>): XeroDocMapping => ({
    accountCode: d?.accountCode ?? "",
    taxType: d?.taxType ?? "",
    taxFreeType: d?.taxFreeType ?? "",
  });
  return {
    quote: pick(m.quote),
    purchaseOrder: pick(m.purchaseOrder),
    invoice: pick(m.invoice),
  };
}

export function accountClass(account: XeroAccountOption): string {
  return (account.class ?? "").toUpperCase();
}

export function taxRatesForAccount(
  taxRates: XeroTaxRateOption[],
  account: XeroAccountOption | undefined
): XeroTaxRateOption[] {
  if (!account) return [];
  const isExpense = accountClass(account) === "EXPENSE";
  return taxRates.filter((rate) =>
    isExpense ? rate.canApplyToExpenses : rate.canApplyToRevenue
  );
}
