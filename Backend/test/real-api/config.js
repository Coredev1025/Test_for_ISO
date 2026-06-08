import dotenv from "dotenv";

dotenv.config();

/** Defaults for `npm run test:api:live`; override with API_TEST_* env vars. */
const DEFAULT_WORKSPACE_ID = "55369";
const DEFAULT_BOARD_ID = "83TDn2eCuYc";
const DEFAULT_ITEM_ID = "451ffda0-1349-4797-8123-6de6eeaa86d8";
const DEFAULT_TEST_EMAIL = "test@test.com";
const DEFAULT_TEST_PASSWORD = "support";

export function isLiveApiRun() {
  return process.env.RUN_REAL_API_TESTS === "1" || process.env.RUN_REAL_API_TESTS === "true";
}

export function getBaseUrl() {
  const raw = process.env.API_TEST_BASE_URL;
  if (!raw) {
    throw new Error(
      "API_TEST_BASE_URL is required (e.g. http://127.0.0.1:3001 — no trailing slash)"
    );
  }
  return raw.replace(/\/$/, "");
}

export function getWorkspaceId() {
  return process.env.API_TEST_WORKSPACE_ID?.trim() || DEFAULT_WORKSPACE_ID;
}

export function getBoardId() {
  return process.env.API_TEST_BOARD_ID?.trim() || DEFAULT_BOARD_ID;
}

export function getItemId() {
  return process.env.API_TEST_ITEM_ID?.trim() || DEFAULT_ITEM_ID;
}

export function getTestEmail() {
  return process.env.API_TEST_EMAIL?.trim() || DEFAULT_TEST_EMAIL;
}

export function getTestPassword() {
  const p = process.env.API_TEST_PASSWORD;
  if (p === undefined || p === null || p === "") return DEFAULT_TEST_PASSWORD;
  return String(p);
}
