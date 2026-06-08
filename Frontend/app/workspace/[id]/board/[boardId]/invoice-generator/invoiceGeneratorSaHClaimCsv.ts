import type { ServiceRecord } from "./invoiceGeneratorTypes";
import { formatDateForCsv, formatNumberForCsv, escapeForCsvCell } from "./invoiceGeneratorCsvFormat";
import { getFundingSourceCode } from "./invoiceGeneratorFundingUtils";

export const SAH_INVOICE_CSV_HEADERS = [
  "Item External Reference Identifier",
  "Care Recipient Identifier",
  "Service Identifier",
  "Delivery Date",
  "Unit Type",
  "Quantity",
  "Price Per Unit",
  "Funding Source",
  "Delivered By Third Party",
  "Item or Wraparound",
  "Item Description Code",
  "Item Description",
  "Wraparound Description Code",
  "Wraparound Description",
  "Prescribed Item",
  "Purchased Method Type",
  "Loaned by Organisation Name",
  "Loaned By Invoice Number",
  "Health Professional Type Code",
  "Health Professional Type Other",
  "Item First Payment",
] as const;

function escape(value: unknown): string {
  return escapeForCsvCell(value);
}

function resolveItemWrapDescriptions(item: ServiceRecord): {
  itemDescriptionCode: string;
  itemDescription: string;
  wraparoundDescriptionCode: string;
  wraparoundDescription: string;
} {
  const itemOrWraparound = item.itemOrWraparound || "";
  let itemDescriptionCode = "";
  let itemDescription = "";
  if (itemOrWraparound === "Item") {
    itemDescriptionCode = item.itemDescriptionCode || "";
    itemDescription = item.itemDescription || "";
  }

  let wraparoundDescriptionCode = "";
  let wraparoundDescription = "";
  if (itemOrWraparound === "Wraparound") {
    wraparoundDescriptionCode = item.wraparoundDescriptionCode || "";
    wraparoundDescription = item.wraparoundDescription || "";
  }

  return { itemDescriptionCode, itemDescription, wraparoundDescriptionCode, wraparoundDescription };
}

function resolveServiceIdentifierForCsv(item: ServiceRecord): string {
  let serviceIdentifier = item.serviceIdentifier || "";
  if (serviceIdentifier.includes("/")) {
    serviceIdentifier = serviceIdentifier.split("/")[0].trim();
  }
  return serviceIdentifier;
}

export function buildSaHInvoiceCsvContent(allItems: ServiceRecord[]): string {
  const csvRows: string[] = [SAH_INVOICE_CSV_HEADERS.join(",")];

  for (const item of allItems) {
    const invoiceNumber = item.id;
    const careRecipientIdentifier = item.careRecipientIdentifier || "";
    const serviceIdentifier = resolveServiceIdentifierForCsv(item);
    const deliveredByThirdParty = item.deliveredByThirdParty || "";
    const itemOrWraparound = item.itemOrWraparound || "";
    const { itemDescriptionCode, itemDescription, wraparoundDescriptionCode, wraparoundDescription } =
      resolveItemWrapDescriptions(item);
    const prescribedItem = item.prescribedItem || "N";
    const purchasedMethodType = item.itemPurchasedMethod || "";
    const loanedByOrganisationName = purchasedMethodType === "LOANED" ? item.loanedByOrganisationName || "" : "";
    const loanedByInvoiceNumber = purchasedMethodType === "LOANED" ? item.loanedByInvoiceNumber || "" : "";
    const healthProfessionalTypeCode = item.healthProfessionalTypeCode || "";
    const healthProfessionalTypeOther = item.healthProfessionalTypeOther || "";
    const serviceDeliveryDateCsv = formatDateForCsv(item.serviceDeliveryDate);
    const fundingSourceCode = getFundingSourceCode(item.fundingSource);
    const itemFirstPayment = item.itemFirstPayment || "False";

    csvRows.push(
      [
        escape(invoiceNumber),
        escape(careRecipientIdentifier),
        escape(serviceIdentifier),
        escape(serviceDeliveryDateCsv),
        escape(item.unit || ""),
        escape(item.quantity ?? ""),
        escape(formatNumberForCsv(item.unitPrice)),
        escape(fundingSourceCode || ""),
        escape(deliveredByThirdParty),
        escape(itemOrWraparound),
        escape(itemDescriptionCode),
        escape(itemDescription),
        escape(wraparoundDescriptionCode),
        escape(wraparoundDescription),
        escape(prescribedItem),
        escape(purchasedMethodType),
        escape(loanedByOrganisationName),
        escape(loanedByInvoiceNumber),
        escape(healthProfessionalTypeCode),
        escape(healthProfessionalTypeOther),
        escape(itemFirstPayment),
      ].join(",")
    );
  }

  return csvRows.join("\n");
}

function randomSaHExportFilenameSegment(length: number): string {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.getRandomValues) {
    throw new Error("Web Crypto API (getRandomValues) is required to build export filenames");
  }
  const bytes = new Uint8Array(length);
  cryptoObj.getRandomValues(bytes);
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
  let s = "";
  for (let i = 0; i < length; i++) {
    s += alphabet[bytes[i]! % alphabet.length]!;
  }
  return s.toUpperCase();
}

export function buildSaHClaimExportFilename(participantFilter: string): string {
  const uniqueCode = randomSaHExportFilenameSegment(5);
  const currentDate = new Date();
  const timestamp = `${currentDate.getFullYear().toString().slice(2)}${(currentDate.getMonth() + 1)
    .toString()
    .padStart(2, "0")}${currentDate.getDate().toString().padStart(2, "0")}${currentDate
    .getHours()
    .toString()
    .padStart(2, "0")}${currentDate.getMinutes().toString().padStart(2, "0")}${currentDate
    .getSeconds()
    .toString()
    .padStart(2, "0")}`;
  const participantName = participantFilter && participantFilter !== "all" ? participantFilter : "(Multiple)";
  return `CLAIM~${timestamp}~${participantName}~${uniqueCode}.csv`;
}
