const TAG = '[Xero OAuth]';

export type XeroOAuthFlow = 'connection' | 'signup';

const SUCCESS_STATUSES = new Set(['success', 'duplicate']);

export function logXeroOAuthResult(
  flow: XeroOAuthFlow,
  param: string,
  status: string | null | undefined,
): boolean {
  if (!status) return false;

  const context = `${TAG} ${flow} result: ${param}=${status}`;
  if (SUCCESS_STATUSES.has(status)) {
    console.info(`${context} → showing success toast`);
  } else {
    console.error(`${context} → showing error toast`);
  }
  return true;
}
