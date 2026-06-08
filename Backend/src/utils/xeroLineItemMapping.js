export const XERO_DOC_TYPES = ['quote', 'purchaseOrder', 'invoice'];

export const XERO_LINE_ITEM_TAX_DEFAULTS = {
  quote: { taxType: 'OUTPUT', taxFreeType: 'EXEMPTOUTPUT' },
  purchaseOrder: { taxType: 'INPUT', taxFreeType: 'EXEMPTEXPENSES' },
  invoice: { taxType: 'OUTPUT', taxFreeType: 'EXEMPTOUTPUT' }
};

export function isGstApplied(gstValue) {
  return String(gstValue ?? '').trim() === '10%';
}

export function resolveLineItemTax(business, docType, gstValue) {
  const mapping = business?.xeroLineItemMapping?.[docType] || {};
  const defaults = XERO_LINE_ITEM_TAX_DEFAULTS[docType] || {};
  const taxType = isGstApplied(gstValue)
    ? (mapping.taxType || defaults.taxType)
    : (mapping.taxFreeType || defaults.taxFreeType);
  return {
    accountCode: mapping.accountCode || undefined,
    taxType
  };
}

function cleanString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function normalizeLineItemMapping(input) {
  const out = {};
  for (const docType of XERO_DOC_TYPES) {
    const src = (input && typeof input === 'object' && input[docType]) || {};
    out[docType] = {
      accountCode: cleanString(src.accountCode),
      taxType: cleanString(src.taxType),
      taxFreeType: cleanString(src.taxFreeType)
    };
  }
  return out;
}
