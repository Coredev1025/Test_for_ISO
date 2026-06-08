import Business from '../models/Business.js';
import { fatal } from './logger.js';
import { verifyOAuthState } from './helpers.js';

const MAX_LOGS = 50;

export function parseXeroOAuthState(requestUrl) {
  if (!requestUrl || typeof requestUrl !== 'string') return { workspaceId: null, origin: null };
  try {
    const u = new URL(requestUrl, 'https://placeholder.local');
    const state = u.searchParams.get('state');
    const decoded = verifyOAuthState(state);
    if (!decoded) return { workspaceId: null, origin: null };
    return {
      workspaceId: decoded.workspaceId != null ? String(decoded.workspaceId) : null,
      origin: decoded.origin != null ? String(decoded.origin) : null
    };
  } catch {
    return { workspaceId: null, origin: null };
  }
}

export async function appendXeroConnectionLog(workspaceId, entry) {
  if (!workspaceId) return;
  const ws = String(workspaceId);
  const doc = {
    createdAt: new Date(),
    outcome: entry.outcome,
    level: entry.level || 'INFO',
    message: String(entry.message || '').slice(0, 500)
  };
  await Business.findOneAndUpdate(
    { workspaceId: ws },
    {
      $push: {
        xeroConnectionLogs: {
          $each: [doc],
          $slice: -MAX_LOGS
        }
      }
    },
    { upsert: true }
  );
}

export async function setXeroAuthStatus(workspaceId, status) {
  if (!workspaceId) return;
  await Business.updateOne(
    { workspaceId: String(workspaceId) },
    { $set: { xeroAuthStatus: status } },
    { upsert: true }
  );
}

export async function recordXeroOAuthCallbackFailure(workspaceId, message, err) {
  if (err) {
    fatal('Xero-Service', message, err instanceof Error ? err : { message: String(err) });
  } else {
    fatal('Xero-Service', message, { workspaceId: workspaceId || undefined });
  }
  if (!workspaceId) return;
  await appendXeroConnectionLog(workspaceId, {
    outcome: 'failure',
    level: 'FATAL',
    message
  });
  await setXeroAuthStatus(workspaceId, 'needs_reconnect');
}

export async function recordXeroTokenAuthFatal(workspaceId, message, err) {
  if (err) {
    fatal('Xero-Service', message, err instanceof Error ? err : { message: String(err) });
  } else {
    fatal('Xero-Service', message, { workspaceId: workspaceId || undefined });
  }
  if (!workspaceId) return;
  await appendXeroConnectionLog(workspaceId, {
    outcome: 'failure',
    level: 'FATAL',
    message
  });
  await Business.updateOne(
    { workspaceId: String(workspaceId) },
    {
      $set: {
        xeroIntegrated: false,
        xeroAuthStatus: 'needs_reconnect',
        xeroTokens: {
          accessToken: null,
          refreshToken: null,
          expiresAt: null,
          refreshTokenExpiresAt: null
        },
        xeroOrganization: null
      }
    }
  );
}
