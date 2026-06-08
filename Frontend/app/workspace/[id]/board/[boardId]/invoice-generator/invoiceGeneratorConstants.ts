export const TRANSACTION_STATUS_FILTERS = [
  { value: "all", label: "All Transaction Status", isoValue: "" },
  {
    value: "delivered",
    label: "Delivered - To be claimed and invoiced.",
    description: "To be claimed and invoiced.",
    isoValue: "Delivered - To be claimed and invoiced.",
  },
  {
    value: "cancelled",
    label: "Cancelled - To be claimed and invoiced if applicable.",
    description: "To be claimed and invoiced if applicable.",
    isoValue: "Cancelled - To be claimed and invoiced if applicable.",
  },
  {
    value: "adjustment-refund",
    label: "Adjustment (Refund) - To be claimed and invoiced.",
    description: "To be claimed and invoiced.",
    isoValue: "Adjustment (Refund) - To be claimed and invoiced.",
  },
  {
    value: "adjustment-charge",
    label: "Adjustment (Charge) - To be claimed and invoiced.",
    description: "To be claimed and invoiced.",
    isoValue: "Adjustment (Charge) - To be claimed and invoiced.",
  },
];

export const PAYMENT_STATUS_FILTERS = [
  { value: "all", label: "All Payment Status" },
  { value: "Gov Claim Submitted", label: "Gov Claim Submitted" },
  { value: "Gov Claim Paid", label: "Gov Claim Paid" },
  { value: "Participant Invoiced", label: "Participant Invoiced" },
  { value: "Participant Paid", label: "Participant Paid" },
];

export const NDIS_PAYMENT_STATUS_OPTIONS = [
  "Awaiting Payment",
  "Paid",
  "Partially Paid",
  "Overdue",
  "Void",
  "Disputed",
  "Refunded",
];

export const FUNDING_SOURCE_CODE_MAP: Record<string, string> = {
  "Home Support(HS) Quarterly": "ON",
  "Home Support Care Management": "CM",
  "Restorative Care Pathway": "RC",
  "Assistive Technology - Short-term": "AT",
  "End-of-Life Pathway": "EL",
  "Assistive Technology": "AT",
  "Assistive Technology - Ongoing": "AS",
  "Home Modification": "HM",
  "Primary Supplements": "PS",
  "Unspent Home Care Package (HCP) Funds": "HCP",
};

export const SYDNEY_TIME_ZONE = "Australia/Sydney";
