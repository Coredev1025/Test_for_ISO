import express from 'express';
import { authenticateToken } from '../middleware/auth.js';
import Workspace from '../models/Workspace.js';
import Board from '../models/Board.js';
import { info, error, warn } from '../utils/logger.js';
import { sanitizeForLog } from '../utils/logInjectionSafe.js';
import { getWorkspace, getBoard, getWorkspacePage, getBoardPage, getMemberRole } from '../services/isoplus.js';
import DynamicLinkingService from '../services/dynamicLinking.js';
import { logAuditTrail } from '../utils/auditLogger.js';

const router = express.Router();

function normalizeQuery(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim().toLowerCase();
}

function clampInt(value, min, max, fallback) {
  const n = parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

const ISOPLUS_MAX_LIMIT = 100;

async function mapWithConcurrency(items, concurrency, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;

  const worker = async () => {
    while (true) {
      const i = nextIndex;
      nextIndex += 1;
      if (i >= items.length) return;
      results[i] = await mapper(items[i], i);
    }
  };

  const poolSize = Math.min(Math.max(concurrency, 1), items.length || 1);
  await Promise.all(Array.from({ length: poolSize }, () => worker()));
  return results;
}

function workspaceMatchesQuery(w, q) {
  if (!q) return true;
  const id = (w?.id?.toString?.() ?? w?.id ?? '').toString().toLowerCase();
  const name = (w?.name ?? '').toString().toLowerCase();
  return id.includes(q) || name.includes(q);
}

function boardMatchesQuery(b, q) {
  if (!q) return true;
  const id = (b?.id?.toString?.() ?? b?.id ?? '').toString().toLowerCase();
  const name = (b?.name ?? '').toString().toLowerCase();
  const label = (b?.label ?? '').toString().toLowerCase();
  return id.includes(q) || name.includes(q) || label.includes(q);
}

class TimeoutError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TimeoutError';
  }
}

function withTimeout(promise, timeoutMs, message) {
  const ms = Number(timeoutMs);
  if (!Number.isFinite(ms) || ms <= 0) return promise;

  let timeoutId;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new TimeoutError(message)), ms);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timeoutId));
}

async function persistBoardsInBackground(boards, req) {
  try {
    const operations = boards
      .map((board) => {
        const boardId = board.id?.toString();
        if (!boardId || !board.name) {
          warn('Workspace-Service', 'Skipping board with missing id or name', { board }, req ?? null);
          return null;
        }

        return {
          updateOne: {
            filter: { boardId },
            update: {
              $setOnInsert: {
                boardId,
                name: board.name,
                color: board.color || '',
                description: board.description || '',
                og_image: board.og_image || '',
                label: 'No Label',
                createdAt: new Date(),
              },
            },
            upsert: true,
          },
        };
      })
      .filter(Boolean);

    if (!operations.length) return;

    const result = await Board.bulkWrite(operations, { ordered: false });
    info('Workspace-Service', 'Auto-stored boards in database', {
      total: boards.length,
      inserted: result?.upsertedCount || 0,
      matched: result?.matchedCount || 0,
      modified: result?.modifiedCount || 0,
    }, req ?? null);
  } catch (err) {
    error('Workspace-Service', 'Failed to persist boards in background', {
      error: err.message,
      stack: err.stack,
    }, req ?? null);
  }
}

function mapHttpStatusFromMessage(rawMessage) {
  const normalized = String(rawMessage).toLowerCase();
  if (normalized.includes('status code 401') || normalized.includes('unauthorized')) return 401;
  if (normalized.includes('status code 403') || normalized.includes('forbidden')) return 403;
  return 500;
}

function shouldContinuePaging({ q, limit, collected, scanHasMore, pagesScanned, maxScanPages, scanAfter }) {
  if (!q && limit <= ISOPLUS_MAX_LIMIT) return false;
  if (collected.length >= limit) return false;
  if (!scanHasMore) return false;
  if (pagesScanned >= maxScanPages) return false;
  return Boolean(scanAfter);
}

function dedupeById(items) {
  return Array.from(new Map(items.map((x) => [String(x?.id?.toString?.() ?? x?.id), x])).values());
}

async function scanWorkspacePages(authorization, { limit, q, maxScanPages, after, isoLimit, timeoutMs }) {
  let collected = [];
  let scanAfter = after;
  let scanHasMore = false;
  let nextAfter = null;
  let pagesScanned = 0;

  do {
    const page = await withTimeout(
      getWorkspacePage(authorization, { limit: isoLimit, after: scanAfter }),
      timeoutMs,
      'Workspace fetch timed out'
    );
    if (page.status !== 200 || !Array.isArray(page.workspace)) {
      return { error: page.message || 'Failed to fetch workspaces', status: page.status };
    }
    const batch = q ? page.workspace.filter((w) => workspaceMatchesQuery(w, q)) : page.workspace;
    collected = dedupeById([...collected, ...batch]).slice(0, limit);
    nextAfter = page.after ?? null;
    scanHasMore = Boolean(page.has_more);
    scanAfter = nextAfter;
    pagesScanned += 1;
  } while (shouldContinuePaging({ q, limit, collected, scanHasMore, pagesScanned, maxScanPages, scanAfter }));

  return { collected, nextAfter, scanHasMore };
}

async function scanBoardPages(authorization, workspaceId, { limit, q, maxScanPages, after, isoLimit, timeoutMs }) {
  let collected = [];
  let scanAfter = after;
  let scanHasMore = false;
  let nextAfter = null;
  let pagesScanned = 0;

  do {
    const page = await withTimeout(
      getBoardPage(authorization, workspaceId, { limit: isoLimit, after: scanAfter }),
      timeoutMs,
      'Board fetch timed out'
    );
    if (page.status !== 200 || !Array.isArray(page.board)) {
      return { error: page.message || 'Failed to fetch boards' };
    }
    const enrichedPage = await enrichBoardPageWithLabels(page.board, workspaceId);
    const batch = q ? enrichedPage.filter((b) => boardMatchesQuery(b, q)) : enrichedPage;
    collected = dedupeById([...collected, ...batch]).slice(0, limit);
    nextAfter = page.after ?? null;
    scanHasMore = Boolean(page.has_more);
    scanAfter = nextAfter;
    pagesScanned += 1;
    setImmediate(() => { persistBoardsInBackground(page.board, null); });
  } while (shouldContinuePaging({ q, limit, collected, scanHasMore, pagesScanned, maxScanPages, scanAfter }));

  return { collected, nextAfter, scanHasMore };
}

function buildWorkspaceMetaById(userWorkspaces) {
  if (!Array.isArray(userWorkspaces)) return null;
  return userWorkspaces.reduce((acc, workspace) => {
    const id = workspace?.id?.toString();
    if (!id) return acc;
    acc[id] = {
      user_role: workspace?.user_role || 'restricted_member',
      board: Array.isArray(workspace?.board) ? workspace.board : undefined,
    };
    return acc;
  }, {});
}

function resolveWorkspaceUserRole(w, workspaceMetaById, userRole) {
  const id = w?.id?.toString?.() ?? w?.id;
  const metaFromToken = workspaceMetaById && id ? workspaceMetaById[id] : null;
  const roleFromToken = metaFromToken?.user_role || null;
  const role =
    roleFromToken ||
    (userRole === 'owner' ? 'owner' : null) ||
    (userRole === 'support_admin' ? 'admin' : null) ||
    'restricted_member';
  return { role, board: metaFromToken?.board };
}

async function enrichWorkspaceDetail(w, authorization, req, opts) {
  const { wantBoardsPreview, detailTimeoutMs } = opts;
  const workspaceId = w?.id?.toString?.() ?? w?.id;
  if (!workspaceId) return w;
  const detail = { ...w };

  if (req.user?.email && (!detail.user_role || detail.user_role === 'restricted_member')) {
    const roleRes = await withTimeout(
      getMemberRole(authorization, workspaceId, req.user.email, { limit: 100 }),
      detailTimeoutMs,
      'Member role fetch timed out'
    );
    if (roleRes?.status === 200 && roleRes?.role) detail.user_role = roleRes.role;
  }

  if (wantBoardsPreview) {
    const boardsPage = await withTimeout(
      getBoardPage(authorization, workspaceId, { limit: 10, after: null }),
      detailTimeoutMs,
      'Boards preview fetch timed out'
    );
    if (boardsPage?.status === 200 && Array.isArray(boardsPage.board)) {
      detail.boardsPreview = boardsPage.board.map((b) => ({ id: b?.id, name: b?.name }));
      detail.boardsPreviewHasMore = Boolean(boardsPage.has_more);
    }
  }
  return detail;
}

function parseWorkspaceListQuery(req) {
  const limit = clampInt(req.query?.limit || '50', 1, 200, 50);
  const after = req.query?.after ? String(req.query.after) : null;
  const q = normalizeQuery(req.query?.q);
  const maxScanPages = clampInt(process.env.ISOPLUS_SEARCH_SCAN_MAX_PAGES || '20', 1, 200, 20);
  const includeDetailsRaw = String(req.query?.includeDetails || '').toLowerCase();
  const includeDetails = includeDetailsRaw === 'true' || includeDetailsRaw === '1'
    || (Boolean(q) && includeDetailsRaw !== 'false');
  const boardsPreviewRaw = String(req.query?.boardsPreview || '').toLowerCase();
  const boardsPreviewExplicit = boardsPreviewRaw === 'true' || boardsPreviewRaw === '1';
  const wantBoardsPreview = includeDetails && (!q || boardsPreviewExplicit);
  return { limit, after, q, maxScanPages, includeDetails, wantBoardsPreview };
}

async function buildEnrichedWorkspaceList(collected, { authorization, req, workspaceMetaById, timeoutMs, includeDetails, wantBoardsPreview }) {
  const mapped = collected.map((w) => {
    const { role, board } = resolveWorkspaceUserRole(w, workspaceMetaById, req.user?.role);
    return { ...w, user_role: role, ...(board ? { board } : {}) };
  });
  const sorted = [...mapped].sort((a, b) => (a?.name || '').localeCompare(b?.name || ''));
  if (!includeDetails || !sorted.length) return sorted;
  const detailConcurrency = clampInt(process.env.WORKSPACE_DETAILS_CONCURRENCY || '4', 1, 10, 4);
  const detailTimeoutMs = process.env.WORKSPACE_DETAILS_TIMEOUT_MS || timeoutMs;
  return mapWithConcurrency(sorted, detailConcurrency,
    (w) => enrichWorkspaceDetail(w, authorization, req, { wantBoardsPreview, detailTimeoutMs }));
}

/**
 * @openapi
 * /api/workspaces:
 *   get:
 *     tags: [Workspaces]
 *     summary: List workspaces (from ISO+, enriched with portal metadata)
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: query, name: limit, schema: { type: integer } }
 *       - { in: query, name: after, schema: { type: string }, description: Pagination cursor }
 *       - { in: query, name: q, schema: { type: string }, description: Search term }
 *       - { in: query, name: maxScanPages, schema: { type: integer } }
 *       - { in: query, name: includeDetails, schema: { type: boolean } }
 *       - { in: query, name: wantBoardsPreview, schema: { type: boolean } }
 *     responses:
 *       200:
 *         description: Workspace list with pagination cursor
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 workspace: { type: array, items: { type: object } }
 *                 nextAfter: { type: string, nullable: true }
 *                 hasMore: { type: boolean }
 *       401: { description: Session missing OAuth credentials }
 *       500: { description: Server error }
 *       504: { description: Workspace fetch timed out }
 *   post:
 *     tags: [Workspaces]
 *     summary: Create a workspace
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name]
 *             properties:
 *               name: { type: string }
 *               businessId: { type: string }
 *     responses:
 *       201: { description: Workspace created }
 *       500: { description: Server error }
 */
router.get('/', authenticateToken, async (req, res) => {
  try {
    const authorization = req.session?.Authorization;
    if (!authorization) {
      warn('Workspace-Service', 'Missing OAuth authorization in session',
        { hasSession: Boolean(req.session), hasToken: Boolean(req.session?.token) }, req ?? null);
      return res.status(401).json({
        message: 'Authentication session is missing OAuth credentials. Please login again.',
        error_type: 'oauth',
      });
    }

    const { limit, after, q, maxScanPages, includeDetails, wantBoardsPreview } = parseWorkspaceListQuery(req);
    const workspaceMetaById = buildWorkspaceMetaById(req.user?.workspace);
    const timeoutMs = process.env.WORKSPACE_FETCH_TIMEOUT_MS || process.env.ISOPLUS_HTTP_TIMEOUT_MS || '30000';
    const isoLimit = Math.min(ISOPLUS_MAX_LIMIT, q ? ISOPLUS_MAX_LIMIT : limit);

    const scanResult = await scanWorkspacePages(authorization, { limit, q, maxScanPages, after, isoLimit, timeoutMs });
    if (scanResult.error) {
      const mappedStatus = mapHttpStatusFromMessage(scanResult.error);
      warn('Workspace-Service', 'Failed to fetch workspaces', { message: scanResult.error }, req ?? null);
      return res.status(mappedStatus).json({
        message: scanResult.error,
        ...(mappedStatus === 401 ? { error_type: 'oauth' } : {}),
      });
    }

    const { collected, nextAfter, scanHasMore } = scanResult;
    const enriched = await buildEnrichedWorkspaceList(collected, {
      authorization, req, workspaceMetaById, timeoutMs, includeDetails, wantBoardsPreview
    });

    return res.status(200).json({ workspace: enriched, nextAfter, hasMore: Boolean(scanHasMore) });
  } catch (err) {
    const status = err?.name === 'TimeoutError' ? 504 : 500;
    error('Workspace-Service', 'Unhandled error in workspaces endpoint',
      { message: err?.message, stack: err?.stack, status }, req ?? null);
    return res.status(status).json({ message: status === 504 ? 'Workspace fetch timed out' : 'Server error' });
  }
});

async function enrichBoardPageWithLabels(boardPage, workspaceId) {
  const boardIds = boardPage
    .map((b) => b?.id?.toString?.() ?? b?.id)
    .filter(Boolean)
    .map((id) => String(id));
  const dbBoards = boardIds.length
    ? await Board.find({ boardId: { $in: boardIds }, workspaceId: workspaceId.toString() })
        .select('boardId label').lean()
    : [];
  const labelById = new Map(dbBoards.map((b) => [String(b.boardId), b.label]));
  return boardPage.map((b) => {
    const id = b?.id?.toString?.() ?? b?.id;
    const label = id ? labelById.get(String(id)) : undefined;
    return { ...b, label: label || b?.label || 'No Label' };
  });
}

/**
 * @openapi
 * /api/workspaces/boards:
 *   get:
 *     tags: [Workspaces]
 *     summary: List boards for a workspace (from ISO+)
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: query, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: query, name: limit, schema: { type: integer, default: 200, maximum: 200 } }
 *       - { in: query, name: after, schema: { type: string }, description: Pagination cursor }
 *       - { in: query, name: q, schema: { type: string }, description: Search term }
 *     responses:
 *       200:
 *         description: Boards list with pagination cursor
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 board: { type: array, items: { type: object } }
 *                 nextAfter: { type: string, nullable: true }
 *                 hasMore: { type: boolean }
 *       400: { description: workspaceId query param is required }
 *       500: { description: Server error }
 *       504: { description: Board fetch timed out }
 */
router.get('/boards', authenticateToken, async (req, res) => {
  try {
    const workspaceId = req.query.workspaceId?.toString();
    if (!workspaceId) {
      return res.status(400).json({ message: 'workspaceId query param is required' });
    }

    const limit = clampInt(req.query?.limit || '200', 1, 200, 200);
    const after = req.query?.after ? String(req.query.after) : null;
    const q = normalizeQuery(req.query?.q);
    const maxScanPages = clampInt(process.env.ISOPLUS_SEARCH_SCAN_MAX_PAGES || '20', 1, 200, 20);
    const timeoutMs = process.env.BOARD_FETCH_TIMEOUT_MS || process.env.ISOPLUS_HTTP_TIMEOUT_MS || '30000';

    const isoLimit = Math.min(ISOPLUS_MAX_LIMIT, q ? ISOPLUS_MAX_LIMIT : limit);

    const scanResult = await scanBoardPages(req.session.Authorization, workspaceId, { limit, q, maxScanPages, after, isoLimit, timeoutMs });
    if (scanResult.error) {
      return res.status(500).json({ message: scanResult.error });
    }

    const { collected, nextAfter, scanHasMore } = scanResult;
    const sortedBoard = [...collected].sort((a, b) => (a?.name || '').localeCompare(b?.name || ''));
    res.status(200).json({ board: sortedBoard, nextAfter, hasMore: Boolean(scanHasMore) });
  } catch (err) {
    error('Workspace-Service', 'Error in boards endpoint', { message: err.message, stack: err.stack }, req ?? null);
    const status = err?.name === 'TimeoutError' ? 504 : 500;
    res.status(status).json({ message: status === 504 ? 'Board fetch timed out' : 'Server error' });
  }
});

router.post('/', authenticateToken, async (req, res) => {
  try {
    const { name, businessId } = req.body;
    const workspace = new Workspace({
      name,
      businessId,
      userId: req.user.userId
    });
    await workspace.save();
    info('Workspace-Service', 'New Workspace created', { workspaceId: workspace._id }, req ?? null);
    const workspaceId = workspace._id?.toString();
    await logAuditTrail({
      workspaceId,
      action: 'Created new Workspace',
      detail: `New Workspace created: ${workspaceId}`,
      req,
      entityType: 'Workspace',
      entityId: workspaceId,
      success: true,
      statusCode: 201
    });
    res.status(201).json(workspace);
  } catch (err) {
    error('Workspace-Service', 'Server error', { message: err.message, stack: err.stack }, req ?? null);
    res.status(500).json({ message: 'Server error' });
  }
});

/**
 * @openapi
 * /api/workspaces/{workspaceId}/check-links:
 *   post:
 *     tags: [Workspaces]
 *     summary: Check dynamic links for a workspace (owner/support admin only)
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Link check results }
 *       403: { description: Owner or Support Admin permission required }
 *       500: { description: Failed to check links }
 */
router.post('/:workspaceId/check-links', authenticateToken, async (req, res) => {
  try {
    const { workspaceId } = req.params;
    const host = 'https://app.isoplus.online';
    
    // Check if user has permission (owner or support_admin)
    if (req.user.role !== 'owner' && req.user.role !== 'support_admin') {
      return res.status(403).json({ message: 'Access denied. Owner or Support Admin permission required.' });
    }

    const dynamicLinkingService = new DynamicLinkingService(req.session.Authorization, host);
    info('Workspace-Service', 'Checking links', sanitizeForLog({ workspaceId }), req ?? null);
    const results = await dynamicLinkingService.main(workspaceId, false);

    info('Workspace-Service', 'Links checked', sanitizeForLog({ workspaceId, results }), req ?? null);
    res.status(200).json(results);
  } catch (err) {
    error('Workspace-Service', 'Failed to check links', sanitizeForLog({
      workspaceId: req.params.workspaceId,
      error: err.message,
      stack: err.stack,
    }), req ?? null);
    res.status(500).json({ message: 'Failed to check links', error: err.message });
  }
});

/**
 * @openapi
 * /api/workspaces/{workspaceId}/create-links:
 *   post:
 *     tags: [Workspaces]
 *     summary: Create dynamic links for a workspace (owner/support admin only)
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Link creation results }
 *       403: { description: Owner or Support Admin permission required }
 *       500: { description: Failed to create links }
 */
router.post('/:workspaceId/create-links', authenticateToken, async (req, res) => {
  try {
    const { workspaceId } = req.params;
    const host = 'https://app.isoplus.online';
    
    // Check if user has permission (owner or support_admin)
    if (req.user.role !== 'owner' && req.user.role !== 'support_admin') {
      return res.status(403).json({ message: 'Access denied. Owner or Support Admin permission required.' });
    }

    const dynamicLinkingService = new DynamicLinkingService(req.session.Authorization, host);
    info('Workspace-Service', 'Creating links', sanitizeForLog({ workspaceId }), req ?? null);
    const results = await dynamicLinkingService.main(workspaceId, true);

    info('Workspace-Service', 'Links created', sanitizeForLog({ workspaceId, results }), req ?? null);
    res.status(200).json(results);
  } catch (err) {
    error('Workspace-Service', 'Failed to create links', sanitizeForLog({
      workspaceId: req.params.workspaceId,
      error: err.message,
      stack: err.stack,
    }), req ?? null);
    res.status(500).json({ message: 'Failed to create links', error: err.message });
  }
});

export default router;