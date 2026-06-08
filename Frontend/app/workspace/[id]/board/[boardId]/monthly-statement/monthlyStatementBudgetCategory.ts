import { CATEGORY_ORDER } from "./monthlyStatementConstants";

const FOLDER_NAME_TO_CODE: { when: (fn: string) => boolean; code: string }[] = [
  { when: (fn) => fn.includes("care management"), code: "HSCM" },
  { when: (fn) => fn.includes("restorative"), code: "RCP" },
  { when: (fn) => fn.includes("end-of-life") || fn.includes("end of life"), code: "EOL" },
  { when: (fn) => fn.includes("short-term") || fn.includes("short term"), code: "ATS" },
  { when: (fn) => fn.includes("ongoing"), code: "ATO" },
  { when: (fn) => fn.includes("home modification"), code: "HMB" },
];

/**
 * Maps folder / item metadata to a budget category code for Monthly Statement tables.
 */
export function resolveBudgetCategoryCodeFromFolder(
  folderName: string,
  items: { categoryCode?: string }[],
): string {
  const itemCode = items[0]?.categoryCode;
  if (itemCode && (CATEGORY_ORDER as readonly string[]).includes(itemCode)) {
    return itemCode;
  }
  const fn = (folderName || "").toLowerCase();
  for (const rule of FOLDER_NAME_TO_CODE) {
    if (rule.when(fn)) {
      return rule.code;
    }
  }
  return "HSQ";
}
