import { FUNDING_SOURCE_CODE_MAP, TRANSACTION_STATUS_FILTERS } from "./invoiceGeneratorConstants";

export function getFundingSourceCode(fundingSource?: string) {
  if (!fundingSource) {
    return "";
  }

  const fundingSourceLower = fundingSource.toLowerCase();

  for (const [key, code] of Object.entries(FUNDING_SOURCE_CODE_MAP)) {
    if (fundingSourceLower.includes(key.toLowerCase())) {
      return code;
    }
  }

  if (fundingSourceLower.includes("primary supplement")) {
    return "PS";
  }
  if (
    fundingSourceLower.includes("unspent home care package") ||
    fundingSourceLower.includes("hcp fund") ||
    fundingSourceLower.includes("home care package")
  ) {
    return "HCP";
  }

  return fundingSource.substring(0, 4).toUpperCase();
}

export function getTransactionStatusSearchValue(filterValue: string) {
  return TRANSACTION_STATUS_FILTERS.find((option) => option.value === filterValue)?.isoValue || "";
}
