import axios from "axios";
import Board from '../models/Board.js';
import FormData from 'form-data';
import http from 'http';
import https from 'https';
import crypto from 'crypto';
import { info, warn, error, logAttributeError, logApiError, logOperationStart, logOperationEnd } from '../utils/logger.js';
import { toSafeIsoplusApiPathSegment as isoSeg, trustedIsoplusLegacyAutomationsHref } from '../utils/isoplusApiPathSafe.js';

const DEFAULT_ITEM_PAGE_SIZE = parseInt(process.env.ISOPLUS_ITEM_PAGE_SIZE || '100', 10);
const DEFAULT_PAGE_DELAY_MS = parseInt(process.env.ISOPLUS_PAGE_DELAY_MS || '0', 10);
const DEFAULT_COLLECTION_PAGE_SIZE = parseInt(process.env.ISOPLUS_COLLECTION_PAGE_SIZE || '100', 10);
const LOGO_ITEMS_PAGE_SIZE = parseInt(process.env.LOGO_ITEMS_PAGE_SIZE || '50', 10);
const DEFAULT_WORKSPACE_DETAIL_CONCURRENCY = Math.max(parseInt(process.env.ISOPLUS_WORKSPACE_DETAIL_CONCURRENCY || '8', 10), 1);
const CACHE_TTL_MS = Math.max(parseInt(process.env.ISOPLUS_COLLECTION_CACHE_TTL_MS || '30000', 10), 0);
const CACHE_MAX_ENTRIES = Math.max(parseInt(process.env.ISOPLUS_COLLECTION_CACHE_MAX_ENTRIES || '500', 10), 50);

const isoPlusClient = axios.create({
    timeout: Math.max(parseInt(process.env.ISOPLUS_HTTP_TIMEOUT_MS || '30000', 10), 1000),
    httpAgent: new http.Agent({ keepAlive: true, maxSockets: 100 }),
    httpsAgent: new https.Agent({ keepAlive: true, maxSockets: 100 }),
});

const responseCache = new Map();
const inflightCache = new Map();

const sleep = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const withAfterParam = (params, after) => (after ? { ...params, after } : params);

function readFromCache(key) {
    if (CACHE_TTL_MS <= 0) return null;
    const entry = responseCache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
        responseCache.delete(key);
        return null;
    }
    return entry.value;
}

function writeToCache(key, value) {
    if (CACHE_TTL_MS <= 0) return;
    if (responseCache.size >= CACHE_MAX_ENTRIES) {
        const oldestKey = responseCache.keys().next().value;
        if (oldestKey) responseCache.delete(oldestKey);
    }
    responseCache.set(key, {
        value,
        expiresAt: Date.now() + CACHE_TTL_MS,
    });
}

async function getOrSetCache(key, fetcher) {
    const cached = readFromCache(key);
    if (cached !== null) {
        return cached;
    }

    const inFlight = inflightCache.get(key);
    if (inFlight) {
        return inFlight;
    }

    const promise = (async () => {
        try {
            const value = await fetcher();
            writeToCache(key, value);
            return value;
        } finally {
            inflightCache.delete(key);
        }
    })();

    inflightCache.set(key, promise);
    return promise;
}

async function mapWithConcurrency(items, concurrency, mapper) {
    const results = new Array(items.length);
    let nextIndex = 0;

    const worker = async () => {
        while (true) {
            const currentIndex = nextIndex;
            nextIndex += 1;

            if (currentIndex >= items.length) {
                return;
            }

            results[currentIndex] = await mapper(items[currentIndex], currentIndex);
        }
    };

    const poolSize = Math.min(Math.max(concurrency, 1), items.length || 1);
    await Promise.all(Array.from({ length: poolSize }, () => worker()));
    return results;
}

function createPaginator(fetchPage, options = {}) {
    const pageDelayMs = options.pageDelayMs ?? DEFAULT_PAGE_DELAY_MS;
    const selectData = options.selectData || ((response) => response.data?.data || []);
    const selectHasMore = options.selectHasMore || ((response) => Boolean(response.data?.has_more));
    const selectAfter = options.selectAfter || ((response) => response.data?.after);
    const debugKey = options.debugKey ? String(options.debugKey) : 'unknown';
    const maxPagesRaw = options.maxPages ?? process.env.ISOPLUS_PAGINATION_MAX_PAGES ?? '1000';
    const maxPages = Math.max(parseInt(maxPagesRaw, 10), 1);

    let after = null;
    let hasMore = true;
    let pageCount = 0;

    return {
        async next() {
            if (!hasMore) {
                return { value: undefined, done: true };
            }

            pageCount += 1;
            if (pageCount > maxPages) {
                throw new Error(`Pagination exceeded max pages (${maxPages}) for ${debugKey}`);
            }

            const previousAfter = after;
            const response = await fetchPage(after);
            const batch = selectData(response) || [];
            hasMore = selectHasMore(response);
            after = selectAfter(response);

            if (hasMore && (after === null || after === undefined || after === '' || after === previousAfter)) {
                warn('ISO+™ Service', 'Paginator cursor missing/unchanged; stopping to avoid hang', {
                    debugKey,
                    hasMore,
                    previousAfter: previousAfter ?? null,
                    after: after ?? null,
                    batchSize: Array.isArray(batch) ? batch.length : undefined,
                });
                throw new Error(`Pagination cursor missing/unchanged for ${debugKey}`);
            }

            if (hasMore && pageDelayMs > 0) {
                await sleep(pageDelayMs);
            }

            return { value: batch, done: false };
        },
        [Symbol.asyncIterator]() {
            return this;
        }
    };
}

async function collectPaginated(iterator) {
    const results = [];
    while (true) {
        const { value, done } = await iterator.next();
        if (done) {
            break;
        }
        if (Array.isArray(value)) {
            results.push(...value);
        }
    }
    return results;
}

function iterateWorkspaces(authorization, options = {}) {
    const url = "https://app.isoplus.online/api/v2/workspaces";
    const headers = {
        "Authorization": authorization,
        "Content-Type": "application/json",
        "Accept": "application/json",
    };
    const baseParams = {
        "limit": String(options.limit || DEFAULT_COLLECTION_PAGE_SIZE),
        "sort_by": "created_at",
        "sort_direction": "desc",
    };

    return createPaginator(
        (after) => isoPlusClient.get(url, { headers, params: withAfterParam(baseParams, after) }),
        { pageDelayMs: options.pageDelayMs, debugKey: 'workspaces' }
    );
}

export async function listWorkspacesForAuthorization(authorization) {
    try {
        const workspaces = await collectPaginated(iterateWorkspaces(authorization));
        return { workspaces, status: 200 };
    } catch (err) {
        return { workspaces: [], status: 500, message: err.message };
    }
}

export async function getWorkspacePage(authorization, options = {}) {
    try {
        const limit = Math.min(Math.max(parseInt(options.limit ?? DEFAULT_COLLECTION_PAGE_SIZE, 10), 1), 100);
        const after = options.after ?? null;

        const url = "https://app.isoplus.online/api/v2/workspaces";
        const headers = {
            "Authorization": authorization,
            "Content-Type": "application/json",
            "Accept": "application/json",
        };
        const params = withAfterParam(
            {
                limit: String(limit),
                sort_by: "created_at",
                sort_direction: "desc",
            },
            after
        );

        const response = await isoPlusClient.get(url, { headers, params });
        const data = response?.data || {};
        return {
            workspace: Array.isArray(data.data) ? data.data : [],
            has_more: Boolean(data.has_more),
            after: data.after ?? null,
            status: response.status || 200,
        };
    } catch (err) {
        const status = err?.response?.status || 500;
        const message = err?.response?.data?.message || err?.message || 'Failed to fetch workspaces';
        return { workspace: [], has_more: false, after: null, status, message };
    }
}

function iterateBoards(authorization, workspaceId, options = {}) {
    const url = `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards`;
    const headers = {
        "Authorization": authorization,
        "Content-Type": "application/json",
        "Accept": "application/json",
    };
    const baseParams = {
        "limit": String(options.limit || DEFAULT_COLLECTION_PAGE_SIZE),
        "sort_by": "created_at",
        "sort_direction": "desc",
    };

    return createPaginator(
        (after) => isoPlusClient.get(url, { headers, params: withAfterParam(baseParams, after) }),
        { pageDelayMs: options.pageDelayMs, debugKey: `boards:${workspaceId}` }
    );
}

export async function getBoardPage(authorization, workspaceId, options = {}) {
    try {
        // ISO+ API enforces limit <= 100
        const limit = Math.min(Math.max(parseInt(options.limit ?? DEFAULT_COLLECTION_PAGE_SIZE, 10), 1), 100);
        const after = options.after ?? null;

        const url = `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards`;
        const headers = {
            "Authorization": authorization,
            "Content-Type": "application/json",
            "Accept": "application/json",
        };
        const params = withAfterParam(
            {
                limit: String(limit),
                sort_by: "created_at",
                sort_direction: "desc",
            },
            after
        );

        const response = await isoPlusClient.get(url, { headers, params });
        const data = response?.data || {};
        return {
            board: Array.isArray(data.data) ? data.data : [],
            has_more: Boolean(data.has_more),
            after: data.after ?? null,
            status: response.status || 200,
        };
    } catch (err) {
        const status = err?.response?.status || 500;
        const message = err?.response?.data?.message || err?.message || 'Failed to fetch boards';
        return { board: [], has_more: false, after: null, status, message };
    }
}

export async function getMemberRole(authorization, workspaceId, userEmail, options = {}) {
    try {
        const email = userEmail ? String(userEmail).toLowerCase() : null;
        if (!email) return { role: null, status: 400, message: 'userEmail is required' };

        const memberOptions = { limit: Math.max(parseInt(options.limit ?? '100', 10), 1), pageDelayMs: options.pageDelayMs };
        const iterator = iterateMembers(authorization, workspaceId, memberOptions);
        while (true) {
            const { value: members, done } = await iterator.next();
            if (done) break;
            const match = (members || []).find((m) => m?.email && String(m.email).toLowerCase() === email);
            if (match?.role) return { role: match.role, status: 200 };
        }
        return { role: null, status: 200 };
    } catch (err) {
        const status = err?.response?.status || 500;
        const message = err?.response?.data?.message || err?.message || 'Failed to fetch members';
        return { role: null, status, message };
    }
}

function iterateFolders(workspaceId, boardId, options = {}) {
    const url = `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/folders/`;
    const headers = {
        "Authorization": `Bearer ${process.env.PERSONAL_ACCESS_TOKEN}`,
        "Content-Type": "application/json",
        "Accept": "application/json",
        "X-API-Version": "2025-02-26.morava",
    };
    const baseParams = {
        "limit": String(options.limit || DEFAULT_COLLECTION_PAGE_SIZE),
        "sort_by": "id",
        "sort_direction": "desc",
    };

    return createPaginator(
        (after) => isoPlusClient.get(url, { headers, params: withAfterParam(baseParams, after) }),
        { pageDelayMs: options.pageDelayMs, debugKey: `folders:${workspaceId}:${boardId}` }
    );
}

function iterateMembers(authorization, workspaceId, options = {}) {
    const membersUrl = `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/members`;
    const membersHeaders = {
        "Authorization": authorization,
        "Content-Type": "application/json",
        "Accept": "application/json",
        "X-API-Version": "2025-02-26.morava",
    };
    const baseParams = {
        "limit": String(options.limit || 10),
        "sort_by": "created_at",
        "sort_direction": "desc",
    };

    return createPaginator(
        (after) => isoPlusClient.get(membersUrl, { headers: membersHeaders, params: withAfterParam(baseParams, after) }),
        { pageDelayMs: options.pageDelayMs, debugKey: `members:${workspaceId}` }
    );
}

function iterateViews(authorization, workspaceId, boardId, options = {}) {
    const url = `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/views`;
    const headers = {
        "Authorization": authorization,
        "Content-Type": "application/json",
        "Accept": "application/json",
        "X-API-Version": "2025-02-26.morava",
    };
    const baseParams = {
        "limit": String(options.limit || DEFAULT_COLLECTION_PAGE_SIZE),
        "sort_by": "created_at",
        "sort_direction": "desc",
    };

    return createPaginator(
        (after) => isoPlusClient.get(url, { headers, params: withAfterParam(baseParams, after) }),
        { pageDelayMs: options.pageDelayMs, debugKey: `views:${workspaceId}:${boardId}` }
    );
}

export async function getWorkspace(authorization, userEmail = null, options = {}) {
    try {
        const includeBoards = options.includeBoards !== false;
        const workspaceRolesById = options.workspaceRolesById || null;
        const normalizedEmail = userEmail ? userEmail.toLowerCase() : null;
        const cacheKey = `workspace:${authorization}:${normalizedEmail || ''}:${includeBoards ? 'with-boards' : 'no-boards'}`;

        const workspaceResults = await getOrSetCache(cacheKey, async () => {
            const workspaces = await collectPaginated(iterateWorkspaces(authorization));

            return mapWithConcurrency(
                workspaces,
                DEFAULT_WORKSPACE_DETAIL_CONCURRENCY,
                async (item) => {
                    const workspaceId = item.id?.toString();
                    const roleFromToken = workspaceRolesById && workspaceId
                        ? workspaceRolesById[workspaceId]
                        : null;

                    const tasks = [
                        includeBoards ? getBoard(authorization, item.id) : Promise.resolve({ board: [], status: 200 }),
                    ];

                    const shouldFetchMembers = !roleFromToken && normalizedEmail;
                    if (shouldFetchMembers) {
                        tasks.push(getMember(authorization, item.id));
                    }

                    const [board, member] = await Promise.all(tasks);

                    let userRole = roleFromToken || 'restricted_member';
                    if (!roleFromToken && member?.status === 200 && normalizedEmail) {
                        userRole = member.members.find(
                            (m) => m.email && m.email.toLowerCase() === normalizedEmail
                        )?.role || userRole;
                    }

                    return {
                        id: item.id,
                        name: item.name,
                        label: item.label,
                        board: board.board,
                        user_role: userRole,
                    };
                }
            );
        });

        return { workspace: workspaceResults, status: 200 };
    } catch (err) {
        return {
            message: err.message,
            status: 500,
            upstreamStatus: err?.response?.status,
            errorCode: err?.code,
        };
    }
}

export async function getMyWorkspace(authorization) {
    try {
        const url = "https://app.isoplus.online/api/me/workspaces";

        const headers = {
            Authorization: authorization,
            "Content-Type": "application/json",
            Accept: "application/json",
        };

        let workspace = [];

        const response = await axios.get(url, { headers })
        if (response.status === 200) {
            workspace = workspace.concat(response.data);
        } else {
            return { message: 'Error fetching workspaces', status: 500 };
        }
        return { workspace: workspace, status: 200 };
    } catch (err) {
        return { message: 'Server error', status: 500 };
    }
}

export async function getBoard(authorization, workspaceId) {
    try {
        const cacheKey = `board:${authorization}:${workspaceId}`;
        const boards = await getOrSetCache(cacheKey, async () => collectPaginated(iterateBoards(authorization, workspaceId)));
        return { board: boards, status: 200 };
    } catch (err) {
        return { message: err.message, status: 500 };
    }
}

export async function getFolder(workspaceId, boardId) {
    try {
        const folders = await collectPaginated(iterateFolders(workspaceId, boardId));
        return { folder: folders, status: 200 };
    } catch (err) {
        return { message: err.message, status: 500 };
    }
}

async function buildItemRequest(workspaceId, boardId, folderId, limit, after) {
    const url = `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/items/`;
    const headers = {
        "Authorization": `Bearer ${process.env.PERSONAL_ACCESS_TOKEN}`,
        "Content-Type": "application/json",
        "Accept": "application/json",
        "X-API-Version": "2025-02-26.morava",
    };
    const params = {
        "limit": String(limit),
        "sort_by": "created_at",
        "sort_direction": "desc",
        "expand[0]": "values.attribute",
    };
    if (folderId) {
        params["folder_id"] = isoSeg(folderId, 'folderId');
    }
    return { url, headers, params: withAfterParam(params, after) };
}

export function iterateBoardItems(workspaceId, boardId, folderId, options = {}) {
    const limit = options.limit || DEFAULT_ITEM_PAGE_SIZE;
    return createPaginator(
        async (after) => {
            const requestConfig = await buildItemRequest(workspaceId, boardId, folderId, limit, after);
            return axios.get(requestConfig.url, { headers: requestConfig.headers, params: requestConfig.params });
        },
        { pageDelayMs: options.pageDelayMs, debugKey: `items:${workspaceId}:${boardId}:${folderId || 'all'}` }
    );
}

export async function getItem(workspaceId, boardId, folderId) {
    try {
        const items = [];
        const iterator = iterateBoardItems(workspaceId, boardId, folderId);
        while (true) {
            const { value, done } = await iterator.next();
            if (done) {
                break;
            }
            items.push(...value);
        }
        return { item: items, status: 200 };
    } catch (err) {
        return { message: err.message, status: 500 };
    }
}

export async function getMember(authorization, workspaceId) {
    try {
        const cacheKey = `member:${authorization}:${workspaceId}`;
        const members = await getOrSetCache(cacheKey, async () => collectPaginated(iterateMembers(authorization, workspaceId)));
        return { members: members, status: 200 };
    } catch (err) {
        return { message: err.message, status: 500 };
    }
}

export async function getAllViews(authorization, workspaceId, boardId) {
    try {
        const cacheKey = `views:${authorization}:${workspaceId}:${boardId}`;
        const views = await getOrSetCache(cacheKey, async () => collectPaginated(iterateViews(authorization, workspaceId, boardId)));
        return { views: views, status: 200 };
    } catch (err) {
        return { message: err.message, status: 500 };
    }
}

export async function getViewsById(authorization, workspaceId, boardId, viewId) {
    try {
        const url = `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/views/${isoSeg(viewId, 'viewId')}`;
        const headers = {
            "Authorization": authorization,
            "Content-Type": "application/json",
            "Accept": "application/json",
        };

        const result = await axios.get(url, { headers });

        return result.status === 200 ? result.data : null;
    } catch (err) {
        return { message: err.message, status: 500 };
    }
}


export async function setIntegrationMessage(workspaceId, boardId, itemId, message) {
    try {
        const board = await Board.findOne({ boardId: boardId.toString() })
            .select('attribute')
            .lean();
        const attributeId = board?.attribute?.id
            || process.env.INTEGRATION_MESSAGE_ATTRIBUTE_ID
            || "b84bf475-b4f7-4e35-891a-72c24631468f";
        await axios.put(
            `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/items/${isoSeg(itemId, 'itemId')}`,
            {
                "values": [
                    {
                        "attribute_id": attributeId,
                        "data": `<p>${message}</p>`
                    }
                ]
            },
            {
                headers: {
                    "Authorization": `Bearer ${process.env.PERSONAL_ACCESS_TOKEN}`,
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                    "X-API-Version": "2025-02-26.morava",
                }
            }
        );
        return true;
    } catch (err) {
        error('ISO+™ Service', 'Error putting internal message: ', err.message);
        return false;
    }
}

function toISoPlusDatetime(date) {
    return new Date(date).toISOString().replace(/\.(\d{3})Z$/, '.$1000Z');
}

export async function putTimeTracking(workspaceId, boardId, itemId, startTime, endTime, nativeAttributeId, existingEntries = [], description = '') {
    if (!nativeAttributeId || !startTime || !endTime) {
        warn('ISO+™ Service', 'putTimeTracking skipped — missing required params', {
            workspaceId, boardId, itemId,
            hasAttrId: !!nativeAttributeId, hasStart: !!startTime, hasEnd: !!endTime
        });
        return false;
    }

    const newEntry = {
        started_at: toISoPlusDatetime(startTime),
        ended_at: toISoPlusDatetime(endTime),
        description: description || '',
    };

    const cleanExisting = (Array.isArray(existingEntries) ? existingEntries : [])
        .map(({ _portal_pending, ...rest }) => rest); 

    const updatedEntries = [...cleanExisting, newEntry];

    try {
        await isoPlusClient.put(
            `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/items/${isoSeg(itemId, 'itemId')}`,
            { values: [{ attribute_id: nativeAttributeId, data: updatedEntries }] },
            {
                headers: {
                    Authorization: `Bearer ${process.env.PERSONAL_ACCESS_TOKEN}`,
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    'X-API-Version': '2025-02-26.morava',
                }
            }
        );
        return true;
    } catch (err) {
        error('ISO+™ Service', 'putTimeTracking failed', {
            workspaceId, boardId, itemId,
            message: err.message
        });
        return false;
    }
}

export const ITEM_DELETED = Symbol('ITEM_DELETED');

function isRateLimitErr(err) {
    return err.response?.status === 429 ||
        err.message?.includes('429') ||
        err.message?.toLowerCase().includes('rate limit') ||
        err.message?.toLowerCase().includes('too many requests');
}

function computeBackoffDelay(retryDelay, attempt) {
    const jitter = 1 + (crypto.randomBytes(4).readUInt32BE(0) / 0xFFFFFFFF) * 0.3;
    return Math.min(retryDelay * Math.pow(2, attempt) * jitter, 30000);
}

export async function getItemValues(workspaceId, boardId, itemId) {
    const maxRetries = 5;
    const retryDelay = 2000;

    for (let attempt = 0; attempt < maxRetries; attempt++) {
        try {
            const url = `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/items/${isoSeg(itemId, 'itemId')}?expand[]=values.attribute`;
            const headers = {
                "Authorization": `Bearer ${process.env.PERSONAL_ACCESS_TOKEN}`,
                "Content-Type": "application/json",
                "Accept": "application/json",
                "X-API-Version": "2025-02-26.morava",
            };
            const result = await axios.get(url, { headers });
            return result.status === 200 ? result.data : null;
        } catch (err) {
            if (err.response?.status === 404) {
                info('ISO+™ Service', 'Item not found (404) - item was deleted in ISO+', { workspaceId, boardId, itemId });
                return ITEM_DELETED;
            }
            const isRateLimit = isRateLimitErr(err);
            if (isRateLimit && attempt < maxRetries - 1) {
                const backoffDelay = computeBackoffDelay(retryDelay, attempt);
                warn('ISO+™ Service', `Rate limit hit, retrying after ${Math.floor(backoffDelay)}ms`, {
                    workspaceId, boardId, itemId, attempt: attempt + 1, maxRetries
                });
                await sleep(Math.floor(backoffDelay));
                continue;
            }
            error('ISO+™ Service', `Error getting item values: ${err.message}`, {
                workspaceId, boardId, itemId, status: err.response?.status, isRateLimit
            });
            return null;
        }
    }
    return null;
}

export async function validateItemBelongsToTenant(workspaceId, boardId, itemId) {
    const validatedItemOwnership = await getItemValues(workspaceId, boardId, itemId);
    if (!validatedItemOwnership) {
        const errorMessage = "CRITICAL: Item does not exist. This may be a result of an intrusion attempt or misconfiguration of the tenant!";
        warn('ISO+™ Service', errorMessage);
        throw new Error(errorMessage);
    }
}

export async function getReferences(workspaceId, boardId, itemId) {
    try {
        const url = `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/references?from_item_id=${isoSeg(itemId, 'itemId')}`;
        const headers = {
            "Authorization": `Bearer ${process.env.PERSONAL_ACCESS_TOKEN}`,
            "Content-Type": "application/json",
            "Accept": "application/json"
        };

        const result = await axios.get(url, { headers });
        return result.status === 200 ? result.data : null;
    } catch (err) {
        error('ISO+™ Service', 'Error getting references:', err);
        return null;
    }
}

export async function getAttribute(workspaceId, boardId, attributeId) {
    try {
        const url = `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/attributes/${isoSeg(attributeId, 'attributeId')}`;
        const headers = {
            "Authorization": `Bearer ${process.env.PERSONAL_ACCESS_TOKEN}`,
            "Content-Type": "application/json",
            "Accept": "application/json",
            "X-API-Version": "2025-02-26.morava",
        };

        const result = await axios.get(url, { headers });
        return result.status === 200 ? result.data : null;
    } catch (err) {
        error('ISO+™ Service', 'Error getting attribute:', err);
        return null;
    }
}

function requireAttr(values, attrName, message) {
    if (!values.some(v => v.attribute.name === attrName)) {
        throw new Error(message);
    }
}

function findAttrData(values, attrName) {
    return values.find(v => v.attribute.name === attrName)?.data?.toString() ?? '';
}

function findOptionalAttrData(values, attrName) {
    return values.some(v => v.attribute.name === attrName)
        ? values.find(v => v.attribute.name === attrName).data.toString()
        : '';
}

function extractStateLabelName(values) {
    const stateValue = values.find(v => v.attribute.name === "State");
    const stateData = stateValue?.data;
    const stateId = (stateData && stateData[0]) ? stateData[0].toString() : '';
    const stateLabel = stateId && stateValue?.attribute?.settings?.labels?.find(l => l.id === stateId);
    return stateLabel ? stateLabel.name : '';
}

function extractContactEntity(values, entityAttrName, emailErrMsg) {
    requireAttr(values, entityAttrName, `${entityAttrName} is required`);
    requireAttr(values, "Email Address", emailErrMsg);
    requireAttr(values, "Phone Number", `${entityAttrName} phone number is required`);
    requireAttr(values, "Address", `${entityAttrName} address is required`);
    requireAttr(values, "Suburb", `${entityAttrName} suburb is required`);
    requireAttr(values, "State", `${entityAttrName} state is required`);
    requireAttr(values, "Postcode", `${entityAttrName} postcode is required`);
    const entityKey = entityAttrName.toLowerCase();
    return {
        [entityKey]: findAttrData(values, entityAttrName),
        emailAddress: findAttrData(values, "Email Address"),
        phoneNumber: findAttrData(values, "Phone Number"),
        address: findAttrData(values, "Address"),
        suburb: findAttrData(values, "Suburb"),
        state: extractStateLabelName(values),
        postcode: parseInt(findAttrData(values, "Postcode")),
        contactPersonsFirstName: findOptionalAttrData(values, "Contact Person's First Name"),
        contactPersonsLastName: findOptionalAttrData(values, "Contact Person's Last Name"),
        updatedAt: findOptionalAttrData(values, "Updated At"),
    };
}

async function resolveJobTypeRef(workspaceId, boardId, reference) {
    const itemValues = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (!itemValues) return null;
    const values = itemValues.values;
    requireAttr(values, "Job Type", "Job Type is required");
    requireAttr(values, "Job Code", "Job Code is required");
    return {
        jobType: findAttrData(values, "Job Type"),
        jobCode: findAttrData(values, "Job Code"),
    };
}

async function resolveJobReportingJobNumberRef(workspaceId, boardId, reference) {
    const itemValues = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (!itemValues) return null;
    const values = itemValues.values;
    requireAttr(values, "Job Number", "Job Number is required");
    requireAttr(values, "Client's Order Number", "Client's Order Number is required");
    requireAttr(values, "Job Title", "Job Title is required");
    return {
        id: itemValues.id,
        jobNumber: findAttrData(values, "Job Number"),
        clientOrderNumber: findAttrData(values, "Client's Order Number"),
        jobTitle: findAttrData(values, "Job Title"),
    };
}

async function resolveJobReportingServiceFeeTypeRef(workspaceId, boardId, reference) {
    const itemValues = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (!itemValues) return null;
    const values = itemValues.values;
    requireAttr(values, "Fee Type", "Fee Type is required");
    return {
        feeType: findAttrData(values, "Fee Type"),
        rate: parseFloat(findAttrData(values, "Rate($) - GST Excl.")),
    };
}

async function resolveJobPlanningClientRef(workspaceId, boardId, reference) {
    const itemValues = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (!itemValues) return null;
    return extractContactEntity(itemValues.values, "Client", "Client email address is required");
}

async function resolveQuoteClientRef(workspaceId, boardId, reference) {
    const itemValues = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (!itemValues) return null;
    return extractContactEntity(itemValues.values, "Client", "Client email Address is required");
}

async function resolvePOContractorRef(workspaceId, boardId, reference) {
    const itemValues = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (!itemValues) return null;
    return extractContactEntity(itemValues.values, "Contractor", "Contractor email Address is required");
}

export async function getJobReportingReferencedItems(workspaceId, boardId, itemId) {
    let serviceFeeTypeValues = null;
    let jobPlanningValues = null;

    const referenceResponse = await getReferences(workspaceId, boardId, itemId);
    if (!referenceResponse) return [null, null];

    for (const reference of referenceResponse.data) {
        const attribute = await getAttribute(workspaceId, boardId, reference.attribute_id);
        if (!attribute) continue;

        switch (attribute.name) {
            case "Job Number":
                jobPlanningValues = await resolveJobReportingJobNumberRef(workspaceId, boardId, reference);
                break;
            case "Service Fee Type":
                serviceFeeTypeValues = await resolveJobReportingServiceFeeTypeRef(workspaceId, boardId, reference);
                break;
        }
    }

    return [jobPlanningValues, serviceFeeTypeValues];
}

export async function getJobPlanningReferencedItems(workspaceId, boardId, itemId) {
    let contactValues = null;
    let jobTypeValues = null;

    const referenceResponse = await getReferences(workspaceId, boardId, itemId);
    if (!referenceResponse) return [null, null];

    for (const reference of referenceResponse.data) {
        const attribute = await getAttribute(workspaceId, boardId, reference.attribute_id);
        if (!attribute) continue;

        switch (attribute.name) {
            case "Client":
                contactValues = await resolveJobPlanningClientRef(workspaceId, boardId, reference);
                break;
            case "Job Type":
                jobTypeValues = await resolveJobTypeRef(workspaceId, boardId, reference);
                break;
        }
    }

    return [contactValues, jobTypeValues];
}

export async function getQuoteReferencedItems(workspaceId, boardId, itemId) {
    let contactValues = null;
    let jobTypeValues = null;

    const referenceResponse = await getReferences(workspaceId, boardId, itemId);
    if (!referenceResponse) return [null, null];

    for (const reference of referenceResponse.data) {
        const attribute = await getAttribute(workspaceId, boardId, reference.attribute_id);
        if (!attribute) continue;

        switch (attribute.name) {
            case "Client":
                contactValues = await resolveQuoteClientRef(workspaceId, boardId, reference);
                break;
            case "Job Type":
                jobTypeValues = await resolveJobTypeRef(workspaceId, boardId, reference);
                break;
        }
    }

    return [contactValues, jobTypeValues];
}

export async function getPurchaseOrderReferencedItems(workspaceId, boardId, itemId) {
    let contractorValues = null;
    let jobTypeValues = null;

    const referenceResponse = await getReferences(workspaceId, boardId, itemId);
    if (!referenceResponse) return [null, null];

    for (const reference of referenceResponse.data) {
        const attribute = await getAttribute(workspaceId, boardId, reference.attribute_id);
        if (!attribute) continue;

        switch (attribute.name) {
            case "Contractor":
                contractorValues = await resolvePOContractorRef(workspaceId, boardId, reference);
                break;
            case "Job Type":
                jobTypeValues = await resolveJobTypeRef(workspaceId, boardId, reference);
                break;
        }
    }

    return [contractorValues, jobTypeValues];
}

export async function getBoardAttributes(workspaceId, boardId) {
    try {
        const url = `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/attributes`;
        const headers = {
            "Authorization": `Bearer ${process.env.PERSONAL_ACCESS_TOKEN}`,
            "Content-Type": "application/json",
            "Accept": "application/json",
        };
        const params = {
            "limit": "100",
            "sort_by": "created_at",
            "sort_direction": "desc",
        };

        let attribute = [];
        const result = await axios.get(url, { headers, params });

        if (result.status === 200) {
            attribute = attribute.concat(result.data.data);
            let has_more = result.data.has_more, after = result.data.after;

            while (has_more) {
                const response = await axios.get(url, { headers, params: { ...params, after } });
                if (response.status === 200) {
                    attribute = attribute.concat(response.data.data);
                    has_more = response.data.has_more;
                    after = response.data.after;
                } else {
                    has_more = false;
                }
            }
        }
        return { attribute: attribute, status: 200 };
    } catch (err) {
        return { message: err.message, status: 500 };
    }
}

const NETWORK_ERROR_MESSAGES = {
    ECONNABORTED: 'Request timeout',
    ENOTFOUND: 'DNS lookup failed',
    ECONNREFUSED: 'Connection refused',
    ETIMEDOUT: 'Connection timed out',
};

function extractMessageFromResponseData(data) {
    if (typeof data === 'string') return data;
    if (typeof data !== 'object') return String(data);
    if (data.message) return String(data.message);
    if (data.error) return String(data.error);
    if (data.errors && Array.isArray(data.errors)) {
        return data.errors.map(e => typeof e === 'string' ? e : e.message || JSON.stringify(e)).join(', ');
    }
    try { return JSON.stringify(data); } catch { return String(data); }
}

function getErrorMessage(err) {
    if (!err) return 'Unknown error';
    if (err.response?.data != null) return extractMessageFromResponseData(err.response.data);
    const networkMsg = NETWORK_ERROR_MESSAGES[err.code];
    if (networkMsg) return networkMsg;
    if (err.message) return err.message;
    try { return String(err); } catch { return 'Unknown error occurred'; }
}

// Helper function to safely check if error message contains a specific string
function errorMessageIncludes(err, searchString) {
    if (!err || !searchString) return false;
    const errorMsg = getErrorMessage(err);
    return typeof errorMsg === 'string' && errorMsg.includes(searchString);
}

// Function to validate board attributes before logo processing
async function validateBoardAttributes(workspaceId, boardId, viewId, coverAttributeId, req) {
    try {
        info('ISO+™ Service', 'Validating board attributes', { 
            workspaceId, 
            boardId, 
            viewId, 
            coverAttributeId 
        }, req);
        
        // Get board attributes to validate the cover attribute exists
        const attributesResponse = await axios.get(
            `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/attributes`,
            {
                headers: {
                    "Authorization": `Bearer ${process.env.PERSONAL_ACCESS_TOKEN}`,
                    "Accept": "application/json",
                    "X-API-Version": "2025-02-26.morava",
                }
            }
        );
        
        if (attributesResponse.status === 200) {
            const attributes = Array.isArray(attributesResponse.data?.data)
                ? attributesResponse.data.data
                : Array.isArray(attributesResponse.data?.attributes)
                    ? attributesResponse.data.attributes
                    : [];
            const coverAttribute = attributes.find(attr => attr.id === coverAttributeId);
            
            if (!coverAttribute) {
                const fallbackAttribute = findFallbackCoverAttribute(attributes);
                if (fallbackAttribute) {
                    warn('ISO+™ Service', 'Cover attribute not found; assigning fallback attribute', {
                        workspaceId,
                        boardId,
                        viewId,
                        requestedCoverAttributeId: coverAttributeId,
                        fallbackAttributeId: fallbackAttribute.id,
                        fallbackAttributeName: fallbackAttribute.name,
                        fallbackAttributeType: fallbackAttribute.type
                    }, req);
                    return { status: 'fallback', attribute: fallbackAttribute };
                }

                warn('ISO+™ Service', 'Cover attribute not found and no fallback available', {
                    workspaceId,
                    boardId,
                    viewId,
                    coverAttributeId,
                    availableAttributes: attributes.map(attr => ({ id: attr.id, name: attr.name, type: attr.type }))
                }, req);
                return { status: 'missing', attribute: null };
            }
            
            info('ISO+™ Service', 'Cover attribute validation successful', {
                workspaceId,
                boardId,
                viewId,
                coverAttributeId,
                attributeName: coverAttribute.name,
                attributeType: coverAttribute.type
            }, req);
            return { status: 'valid', attribute: coverAttribute };
        }
        
        return { status: 'error', attribute: null };
    } catch (err) {
        error('ISO+™ Service', 'Error validating board attributes', {
            workspaceId,
            boardId,
            viewId,
            coverAttributeId,
            error: err.message,
            statusCode: err.response?.status
        }, req);
        return { status: 'error', attribute: null };
    }
}

function findFallbackCoverAttribute(attributes = []) {
    if (!Array.isArray(attributes) || attributes.length === 0) {
        return null;
    }

    const preferredTypes = [
        'file',
        'files',
        'image',
        'images',
        'attachment',
        'attachments',
        'media',
        'media_file',
        'file_upload'
    ];

    const normalize = value => (typeof value === 'string' ? value.toLowerCase() : '');
    const hasPreferredType = attribute => {
        const typeMatches = preferredTypes.includes(normalize(attribute?.type));
        const fieldTypeMatches = preferredTypes.includes(normalize(attribute?.field_type));
        return typeMatches || fieldTypeMatches;
    };

    let fallbackAttribute = attributes.find(hasPreferredType);
    if (fallbackAttribute) {
        return fallbackAttribute;
    }

    fallbackAttribute = attributes.find(attr => normalize(attr?.name).includes('cover'));
    return fallbackAttribute || null;
}

function validateLogoParams(authorization, workspaceId, logo, type) {
    if (!authorization) throw new Error('Authorization token is required');
    if (!workspaceId) throw new Error('Workspace ID is required');
    if (!logo) throw new Error('Logo file is required');
    if (!logo.buffer) throw new Error('Logo buffer is required');
    if (!logo.originalname) throw new Error('Logo filename is required');
    if (!type || (type !== 'form' && type !== 'document')) {
        throw new Error('Logo type must be either "form" or "document"');
    }
}

function validateUploadResponse(uploadImageURL, type) {
    if (!uploadImageURL || uploadImageURL.status !== 201) {
        throw new Error(`Logo upload failed with status ${uploadImageURL?.status || 'unknown'}`);
    }
    if (!uploadImageURL.data || !uploadImageURL.data.id) {
        throw new Error('Logo upload response missing required data (id)');
    }
    if (!uploadImageURL.data.link && type === 'form') {
        throw new Error('Logo upload response missing required data (link) for form type');
    }
}

function logSetLogoError(err, type, workspaceId, requestId, logo, req) {
    const S = 'ISO+™ Service';
    const r = req ?? null;
    const errorContext = {
        workspaceId, logoType: type, requestId,
        errorDetails: getErrorMessage(err), statusCode: err?.response?.status,
        stackTrace: err?.stack, operation: 'setLogo',
        logoFileName: logo?.originalname, logoSize: logo?.size, logoMimeType: logo?.mimetype
    };
    if (errorMessageIncludes(err, 'required') || errorMessageIncludes(err, 'missing')) {
        error(S, 'Error setting logo: Missing required parameter', errorContext, r);
        return;
    }
    if (errorMessageIncludes(err, 'unauthorized') || err?.response?.status === 401) {
        error(S, 'Error setting logo: Unauthorized', errorContext, r);
        return;
    }
    if (errorMessageIncludes(err, 'forbidden') || err?.response?.status === 403) {
        error(S, 'Error setting logo: Forbidden', errorContext, r);
        return;
    }
    if (errorMessageIncludes(err, 'timeout') || err?.code === 'ECONNABORTED' || err?.code === 'ETIMEDOUT') {
        error(S, 'Error setting logo: Request timeout', errorContext, r);
        return;
    }
    if (errorMessageIncludes(err, 'network') || err?.code === 'ENOTFOUND' || err?.code === 'ECONNREFUSED') {
        error(S, 'Error setting logo: Network error', errorContext, r);
        return;
    }
    if (errorMessageIncludes(err, 'Failed to fetch boards')) {
        error(S, 'Error setting logo: Failed to fetch boards', errorContext, r);
        return;
    }
    error(S, 'Error setting logo:', errorContext, r);
}

function logViewsFetchError(err, errorContext, req) {
    const boardId = errorContext.boardId;
    if (errorMessageIncludes(err, 'timeout') || err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
        warn('ISO+™ Service', `Request timeout when fetching views for board ${boardId}`, errorContext, req);
        return;
    }
    if (errorMessageIncludes(err, 'network') || err.code === 'ENOTFOUND' || err.code === 'ECONNREFUSED') {
        warn('ISO+™ Service', `Network error when fetching views for board ${boardId}`, errorContext, req);
        return;
    }
    warn('ISO+™ Service', `Failed to fetch views for board ${boardId}`, errorContext, req);
}

function logItemValuesFetchError(err, errorContext, req) {
    if (errorMessageIncludes(err, 'timeout') || err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
        warn('ISO+™ Service', 'Request timeout when fetching item values', errorContext, req);
        return;
    }
    if (errorMessageIncludes(err, 'network') || err.code === 'ENOTFOUND' || err.code === 'ECONNREFUSED') {
        warn('ISO+™ Service', 'Network error when fetching item values', errorContext, req);
        return;
    }
    warn('ISO+™ Service', 'Error fetching item values', errorContext, req);
}

function logDocItemUpdateError(err, coverAttrId, errorContext, req) {
    const S = 'ISO+™ Service';
    if (errorMessageIncludes(err, 'Attribute(s) not recognized')) {
        logAttributeError(S, 'Error updating item for document logo: Attribute not recognized', coverAttrId, errorContext, req);
        return;
    }
    const status = err.response?.status;
    if (errorMessageIncludes(err, 'not found') || status === 404) {
        logApiError(S, 'Error updating item for document logo: Item or attribute not found', errorContext, req);
        return;
    }
    if (errorMessageIncludes(err, 'unauthorized') || status === 401) {
        logApiError(S, 'Error updating item for document logo: Unauthorized', errorContext, req);
        return;
    }
    if (errorMessageIncludes(err, 'forbidden') || status === 403) {
        logApiError(S, 'Error updating item for document logo: Forbidden', errorContext, req);
        return;
    }
    if (errorMessageIncludes(err, 'timeout') || err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
        logApiError(S, 'Error updating item for document logo: Request timeout', errorContext, req);
        return;
    }
    logApiError(S, 'Error updating item for document logo:', errorContext, req);
}

function logDocViewUpdateError(err, errorContext, req) {
    const S = 'ISO+™ Service';
    const status = err.response?.status;
    if (errorMessageIncludes(err, 'not found') || status === 404) {
        logApiError(S, 'View not found when setting document logo:', errorContext, req);
        return;
    }
    if (errorMessageIncludes(err, 'unauthorized') || status === 401) {
        logApiError(S, 'Unauthorized when setting document logo:', errorContext, req);
        return;
    }
    if (errorMessageIncludes(err, 'forbidden') || status === 403) {
        logApiError(S, 'Forbidden when setting document logo:', errorContext, req);
        return;
    }
    if (errorMessageIncludes(err, 'timeout') || err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
        logApiError(S, 'Request timeout when setting document logo:', errorContext, req);
        return;
    }
    logApiError(S, 'Error setting document logo for view:', errorContext, req);
}

function updateEditorItemsCover(viewItem, itemId, coverId) {
    if (!viewItem.settings) viewItem.settings = {};
    if (!viewItem.settings.editorItems) viewItem.settings.editorItems = {};
    if (itemId in viewItem.settings.editorItems) {
        viewItem.settings.editorItems[itemId].cover = coverId;
    } else {
        viewItem.settings.editorItems[itemId] = { cover: coverId };
    }
}

async function uploadLogoFile(authorization, workspaceId, logo, req, requestId) {
    const body = new FormData();
    body.append('file', logo.buffer, logo.originalname);
    try {
        return await axios.post(
            `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/attachments/file`,
            body,
            { headers: { "Authorization": authorization, ...body.getHeaders(), "Accept": "application/json" } }
        );
    } catch (err) {
        const ctx = {
            workspaceId, requestId, errorDetails: getErrorMessage(err),
            statusCode: err.response?.status, stackTrace: err.stack,
            logoFileName: logo?.originalname, logoSize: logo?.size, logoMimeType: logo?.mimetype
        };
        if (errorMessageIncludes(err, 'unauthorized') || err.response?.status === 401) {
            error('ISO+™ Service', 'Error uploading logo: Unauthorized', ctx, req ?? null);
        } else if (errorMessageIncludes(err, 'forbidden') || err.response?.status === 403) {
            error('ISO+™ Service', 'Error uploading logo: Forbidden', ctx, req ?? null);
        } else if (errorMessageIncludes(err, 'timeout') || err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
            error('ISO+™ Service', 'Error uploading logo: Request timeout', ctx, req ?? null);
        } else {
            error('ISO+™ Service', 'Error uploading logo file:', ctx, req ?? null);
        }
        throw err;
    }
}

async function applyFormLogoToSingleView(authorization, workspaceId, boardId, viewItem, logoUrl, req, requestId) {
    const updateView = {
        ...viewItem,
        settings: { ...viewItem.settings, formSettings: { ...viewItem.settings.formSettings, logoImageUrl: logoUrl } },
    };
    try {
        await axios.put(
            `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/views/${isoSeg(viewItem.id, 'viewId')}`,
            updateView,
            { headers: { "Authorization": authorization, "Content-Type": "application/json", "Accept": "application/json" } }
        );
        info('ISO+™ Service', `Logo set successfully for view: ${viewItem.id}`);
    } catch (err) {
        const errorContext = {
            workspaceId, boardId, viewId: viewItem.id, viewName: viewItem.name,
            viewType: viewItem.type, requestId, errorDetails: getErrorMessage(err),
            statusCode: err.response?.status, stackTrace: err.stack, requestPayload: updateView
        };
        if (errorMessageIncludes(err, 'not found') || err.response?.status === 404) {
            logApiError('ISO+™ Service', 'View not found when setting form logo:', errorContext, req);
        } else if (errorMessageIncludes(err, 'unauthorized') || err.response?.status === 401) {
            logApiError('ISO+™ Service', 'Unauthorized when setting form logo:', errorContext, req);
        } else if (errorMessageIncludes(err, 'forbidden') || err.response?.status === 403) {
            logApiError('ISO+™ Service', 'Forbidden when setting form logo:', errorContext, req);
        } else {
            logApiError('ISO+™ Service', 'Error setting form logo for view:', errorContext, req);
        }
    }
    await sleep(2000);
}

async function applyDocLogoToSingleItem(authorization, workspaceId, boardId, item, viewItem, coverAttrId, uploadData, req, requestId, logo) {
    let itemValues;
    try {
        itemValues = await getItemValues(workspaceId, boardId, item.id);
    } catch (err) {
        logItemValuesFetchError(err, {
            workspaceId, requestId, boardId, viewId: viewItem.id, itemId: item.id,
            itemName: item.name, coverAttributeId: coverAttrId,
            errorDetails: getErrorMessage(err), statusCode: err.response?.status, stackTrace: err.stack
        }, req);
        return;
    }

    if (!itemValues) return;

    const coverData = [{ id: uploadData.id }];
    const existingDoc = itemValues.values.find(v => v.attribute.id == coverAttrId);
    const doc = existingDoc
        ? Object.assign({}, existingDoc, { data: coverData })
        : { data: coverData, attribute: { id: coverAttrId } };

    try {
        const itemUpdateResponse = await axios.put(
            `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/items/${isoSeg(item.id, 'itemId')}`,
            { values: [{ data: doc.data, attribute_id: doc.attribute.id }] },
            { headers: { "Authorization": authorization, "Content-Type": "application/json", "Accept": "application/json" } }
        );
        if (itemUpdateResponse.status === 200) {
            updateEditorItemsCover(viewItem, item.id, uploadData.id);
        }
    } catch (err) {
        logDocItemUpdateError(err, coverAttrId, {
            workspaceId, boardId, itemId: item.id, itemName: item.name,
            viewId: viewItem.id, viewName: viewItem.name, viewType: viewItem.type,
            folderId: viewItem.folder_id, coverAttributeId: coverAttrId, requestId,
            errorDetails: getErrorMessage(err), statusCode: err.response?.status,
            stackTrace: err.stack, viewSettings: viewItem.settings,
            uploadDetails: { uploadId: uploadData?.id, fileName: logo?.originalname, fileSize: logo?.size, mimeType: logo?.mimetype }
        }, req);
    }
    await sleep(2000);
}

async function processDocViewItemPages(authorization, workspaceId, boardItem, viewItem, coverAttrId, uploadImageURL, logo, req, requestId) {
    let totalItemsProcessed = 0;
    const itemIterator = iterateBoardItems(workspaceId, boardItem.id, viewItem.folder_id, { limit: LOGO_ITEMS_PAGE_SIZE });
    while (true) {
        const { value: itemsPage, done } = await itemIterator.next();
        if (done) break;
        totalItemsProcessed += itemsPage.length;
        for (const item of itemsPage) {
            await applyDocLogoToSingleItem(authorization, workspaceId, boardItem.id, item, viewItem, coverAttrId, uploadImageURL.data, req, requestId, logo);
        }
        await sleep(2000);
    }
    return totalItemsProcessed;
}

async function applyDocLogoToSingleView(authorization, workspaceId, boardItem, viewItem, uploadImageURL, logo, req, requestId) {
    let coverAttrId = viewItem.settings?.editorCoverAttributeId;
    if (!coverAttrId) {
        warn('ISO+™ Service', `No cover attribute id found for view ${viewItem.id}; attempting fallback`, {
            workspaceId, requestId, boardId: boardItem.id, viewId: viewItem.id,
            viewName: viewItem.name, viewSettings: viewItem.settings,
            availableSettings: Object.keys(viewItem.settings || {})
        }, req);
    }

    const attrValidation = await validateBoardAttributes(workspaceId, boardItem.id, viewItem.id, coverAttrId, req);
    const resolvedId = attrValidation?.attribute?.id;
    if (!resolvedId) {
        warn('ISO+™ Service', 'Skipping view due to invalid cover attribute', {
            workspaceId, requestId, boardId: boardItem.id, viewId: viewItem.id, coverAttributeId: coverAttrId
        }, req);
        return;
    }

    if (!coverAttrId || coverAttrId !== resolvedId) {
        const previousId = coverAttrId;
        if (!viewItem.settings) viewItem.settings = {};
        viewItem.settings.editorCoverAttributeId = resolvedId;
        coverAttrId = resolvedId;
        info('ISO+™ Service', 'Assigned fallback cover attribute for view', {
            workspaceId, requestId, boardId: boardItem.id, viewId: viewItem.id,
            previousCoverAttributeId: previousId, newCoverAttributeId: resolvedId,
            assignmentStatus: attrValidation?.status
        }, req);
    } else {
        coverAttrId = resolvedId;
    }

    let totalItemsProcessed = 0;
    try {
        totalItemsProcessed = await processDocViewItemPages(authorization, workspaceId, boardItem, viewItem, coverAttrId, uploadImageURL, logo, req, requestId);
    } catch (err) {
        logDocViewItemsError(err, {
            workspaceId, requestId, boardId: boardItem.id, viewId: viewItem.id,
            folderId: viewItem.folder_id, coverAttributeId: coverAttrId,
            errorDetails: getErrorMessage(err), statusCode: err.response?.status, stackTrace: err.stack
        }, req);
        return;
    }

    if (totalItemsProcessed === 0) {
        warn('ISO+™ Service', 'No items found for document view', {
            workspaceId, requestId, boardId: boardItem.id, viewId: viewItem.id, folderId: viewItem.folder_id
        }, req);
    }

    try {
        await axios.put(
            `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardItem.id, 'boardId')}/views/${isoSeg(viewItem.id, 'viewId')}`,
            viewItem,
            { headers: { "Authorization": authorization, "Content-Type": "application/json", "Accept": "application/json" } }
        );
        info('ISO+™ Service', `Logo set successfully for view: ${viewItem.id}`);
    } catch (err) {
        logDocViewUpdateError(err, {
            workspaceId, boardId: boardItem.id, boardName: boardItem.name,
            viewId: viewItem.id, viewName: viewItem.name, viewType: viewItem.type,
            folderId: viewItem.folder_id, requestId, errorDetails: getErrorMessage(err),
            statusCode: err.response?.status, requestPayload: viewItem,
            stackTrace: err.stack, viewSettings: viewItem.settings,
            editorItems: viewItem.settings?.editorItems || {}
        }, req);
    }
    await sleep(2000);
}

function logDocViewItemsError(err, errorContext, req) {
    if (errorMessageIncludes(err, 'timeout') || err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
        warn('ISO+™ Service', 'Request timeout when fetching items for document view', errorContext, req);
        return;
    }
    if (errorMessageIncludes(err, 'network') || err.code === 'ENOTFOUND' || err.code === 'ECONNREFUSED') {
        warn('ISO+™ Service', 'Network error when fetching items for document view', errorContext, req);
        return;
    }
    warn('ISO+™ Service', 'Error fetching items for document view', errorContext, req);
}

async function processBoardForLogo(authorization, workspaceId, boardItem, type, uploadImageURL, logo, req, requestId) {
    info('ISO+™ Service', 'Processing board for logo update', {
        workspaceId, requestId, boardId: boardItem.id, boardName: boardItem.name, boardDescription: boardItem.description
    }, req);

    let response;
    try {
        response = await getAllViews(authorization, workspaceId, boardItem.id);
    } catch (err) {
        logViewsFetchError(err, {
            workspaceId, requestId, boardId: boardItem.id, boardName: boardItem.name,
            errorDetails: getErrorMessage(err), statusCode: err.response?.status, stackTrace: err.stack
        }, req);
        return;
    }

    if (!response || response.status !== 200) {
        warn('ISO+™ Service', `Failed to fetch views for board ${boardItem.id}`, {
            workspaceId, requestId, boardId: boardItem.id, responseStatus: response?.status
        }, req);
        return;
    }

    const views = response.views.filter(item => item.type.toLowerCase() === type);
    if (!views || views.length === 0) {
        warn('ISO+™ Service', `No views found for board ${boardItem.id}`, {
            workspaceId, requestId, boardId: boardItem.id, requestedType: type,
            availableTypes: response.views?.map(v => v.type) || []
        }, req);
        return;
    }

    if (type === "form") {
        for (const viewItem of views) {
            await applyFormLogoToSingleView(authorization, workspaceId, boardItem.id, viewItem, uploadImageURL.data.link, req, requestId);
        }
    } else if (type === "document") {
        for (const viewItem of views) {
            await applyDocLogoToSingleView(authorization, workspaceId, boardItem, viewItem, uploadImageURL, logo, req, requestId);
        }
    }
}

export async function setLogo(authorization, workspaceId, logo, type, req) {
    const requestId = req?.headers?.['x-request-id'] || `logo_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
    const operationContext = {
        workspaceId, logoType: type, requestId,
        logoFileName: logo?.originalname, logoSize: logo?.size, logoMimeType: logo?.mimetype
    };
    logOperationStart('ISO+™ Service', 'setLogo', operationContext, req);

    try {
        validateLogoParams(authorization, workspaceId, logo, type);

        info('ISO+™ Service', 'Validating workspace access', { workspaceId, requestId }, req ?? null);
        const boards = await getBoard(authorization, workspaceId);
        if (!boards || boards.status !== 200) {
            throw new Error(`Failed to fetch boards: ${getErrorMessage(boards?.error || { message: 'Unknown error' })}`);
        }

        const uploadImageURL = await uploadLogoFile(authorization, workspaceId, logo, req, requestId);
        validateUploadResponse(uploadImageURL, type);

        if (!(boards.board?.length > 0)) {
            throw new Error("Failed to fetch boards");
        }

        info('ISO+™ Service', 'Logo uploaded successfully, processing boards', {
            workspaceId, requestId, uploadId: uploadImageURL.data.id,
            boardCount: boards.board.length, boards: boards.board.map(b => ({ id: b.id, name: b.name }))

        }, req);

        for (const boardItem of boards.board) {
            await processBoardForLogo(authorization, workspaceId, boardItem, type, uploadImageURL, logo, req, requestId);
        }

        logOperationEnd('ISO+™ Service', 'setLogo', { workspaceId, logoType: type, success: true }, req);
    } catch (err) {
        logSetLogoError(err, type, workspaceId, requestId, logo, req);
        logOperationEnd('ISO+™ Service', 'setLogo', { workspaceId, logoType: type, success: false, error: getErrorMessage(err) }, req);
        return null;
    }
}

export async function setGeneratedField(workspaceId, boardId, itemId, message) {
    try {
        const itemValues = await getItemValues(workspaceId, boardId, itemId);
        if (!itemValues) {
            throw new Error("Failed to update item with integration message");
        }
        const values = itemValues.values;
        const generatedField = values.find(v => v.attribute.name.includes("Generated") && v.attribute.name.includes("Number") && v.attribute.type === "text");
        if (generatedField) {
            const response = await axios.put(`https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/items/${isoSeg(itemId, 'itemId')}`,
                { values: [{ data: message, attribute_id: generatedField.attribute.id }] },
                {
                    headers: {
                        "Authorization": `Bearer ${process.env.PERSONAL_ACCESS_TOKEN}`,
                        "Content-Type": "application/json",
                        "Accept": "application/json",
                        "X-API-Version": "2025-02-26.morava",
                    }
                });
            if (response.status === 200) {
                return true;
            }
        }
        return false;
    } catch (err) {
        error('ISO+™ Service', 'Error setting generated field:', err);
        throw err;
    }
}

export async function setPDFLinkAttribute(workspaceId, boardId, itemId, pdfUrl, docType) {
    try {
        // Get the board to find the PDF attribute ID
        const board = await Board.findOne({ boardId: boardId.toString() })
            .select('pdfAttribute')
            .lean();
        if (!board || !board.pdfAttribute || !board.pdfAttribute.id) {
            error('ISO+™ Service', 'PDF attribute not found in board configuration', { boardId, workspaceId });
            return false;
        }
        let payload = {}
        if (docType && docType.toLowerCase().includes("ndis")) {
            payload = {
                values: [{ data: `<p>Click <a href="${pdfUrl}">here</a> to download.</p>`, attribute_id: board.pdfAttribute.id }]
            }
        } else {
            payload = {
                values: [{ data: `<a href="${pdfUrl}">${pdfUrl}</a>`, attribute_id: board.pdfAttribute.id }]
            }
        }

        const response = await axios.put(`https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/items/${isoSeg(itemId, 'itemId')}`,
            payload,
            {
                headers: {
                    "Authorization": `Bearer ${process.env.PERSONAL_ACCESS_TOKEN}`,
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                    "X-API-Version": "2025-02-26.morava",
                }
            });
        if (response.status === 200) {
            return true;
        }
        return false;
    } catch (err) {
        error('ISO+™ Service', 'Error setting PDF link attribute:', err);
        throw err;
    }
}

const NDIS_SERVICE_AREA_MAP = {
    'Non-Remote (ACT)': 'ACT($)',
    'Non-Remote (NSW)': 'NSW($)',
    'Non-Remote (NT)': 'NT($)',
    'Non-Remote (QLD)': 'QLD($)',
    'Non-Remote (SA)': 'SA($)',
    'Non-Remote (TAS)': 'TAS($)',
    'Non-Remote (VIC)': 'VIC($)',
    'Non-Remote (WA)': 'WA($)',
    'Remote': 'Remote($)',
    'Very Remote': 'Very Remote($)',
    '': 'ACT($)'
};

function extractNDISSupportItemRates(itemValues) {
    const values = Array.isArray(itemValues.values) ? itemValues.values : [];
    if (!values.some(v => v.attribute.name === "Support Item Number")) {
        throw new Error("Support Item Number is required");
    }
    const get = (name) => values.find(v => v.attribute.name === name)?.data?.toString() ?? '';
    return {
        id: itemValues.id,
        itemName: get("Support Item Name"),
        unit: get("Unit"),
        "ACT($)": get("ACT($)"),
        "NSW($)": get("NSW($)"),
        "NT($)": get("NT($)"),
        "QLD($)": get("QLD($)"),
        "SA($)": get("SA($)"),
        "TAS($)": get("TAS($)"),
        "VIC($)": get("VIC($)"),
        "WA($)": get("WA($)"),
        "Remote($)": get("Remote($)"),
        "Very Remote($)": get("Very Remote($)"),
    };
}

async function resolveNDISSupportItemRateRef(workspaceId, boardId, reference) {
    const itemValues = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (itemValues === ITEM_DELETED || !itemValues) return null;
    return extractNDISSupportItemRates(itemValues);
}

async function resolveNDISLabourTravelTimeRef(workspaceId, boardId, reference) {
    const itemValues = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (itemValues === ITEM_DELETED || !itemValues) return null;
    const values = Array.isArray(itemValues.values) ? itemValues.values : [];
    if (!values.some(v => v.attribute.name === "Labour Travel Time Costs")) {
        throw new Error("Labour Travel Time Costs is required");
    }
    return {
        id: itemValues.id,
        itemName: values.find(v => v.attribute.name === "Labour Travel Time Costs")?.data?.toString() ?? '',
    };
}

async function resolveNDISServiceAreaRef(workspaceId, boardId, reference, serviceAreaMap) {
    const itemValues = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (itemValues === ITEM_DELETED || !itemValues) return null;
    const values = Array.isArray(itemValues.values) ? itemValues.values : [];
    if (!values.some(v => v.attribute.name === "Service Area")) {
        throw new Error("Service Area is required");
    }
    const serviceArea = values.find(v => v.attribute.name === "Service Area")?.data?.toString() ?? '';
    return { serviceArea, serviceAreaType: serviceAreaMap[serviceArea] || 'ACT($)' };
}

function extractNDISSupportItemRatesWithExtras(itemValues) {
    const values = Array.isArray(itemValues.values) ? itemValues.values : [];
    const safe = (name, def = '') => values.find(v => v?.attribute?.name === name)?.data?.toString?.() ?? def;
    const itemNumber = safe("Support Item Number");
    if (!itemNumber) throw new Error("Support Item Number is required");
    return {
        id: itemValues.id,
        itemName: safe("Support Item Name"),
        itemNumber,
        unit: safe("Unit"),
        "ACT($)": safe("ACT($)"),
        "NSW($)": safe("NSW($)"),
        "NT($)": safe("NT($)"),
        "QLD($)": safe("QLD($)"),
        "SA($)": safe("SA($)"),
        "TAS($)": safe("TAS($)"),
        "VIC($)": safe("VIC($)"),
        "WA($)": safe("WA($)"),
        "Remote($)": safe("Remote($)"),
        "Very Remote($)": safe("Very Remote($)"),
        providerTravel: safe("Provider Travel", 'NA'),
        ndiaRequestedReports: safe("NDIA Requested Reports", 'NA'),
        nonFaceToFaceSupportProvision: safe("Non-Face-to-Face Support Provision", 'NA'),
        shortNoticeCancellations: safe("Short Notice Cancellations", 'NA'),
    };
}

async function loadNDISReferencedItem(workspaceId, boardId, referencedItemId, referenceName, ctx) {
    const referenced = await getItemValues(workspaceId, boardId, referencedItemId);
    if (referenced === ITEM_DELETED) {
        warn('ISO+™ Service', 'Referenced item deleted in ISO+', { ...ctx, referenceName, referencedItemId });
        return null;
    }
    if (!referenced) {
        warn('ISO+™ Service', 'Referenced item not found or failed to load', { ...ctx, referenceName, referencedItemId });
        return null;
    }
    if (!Array.isArray(referenced.values)) {
        warn('ISO+™ Service', 'Referenced item values missing/invalid', { ...ctx, referenceName, referencedItemId, valuesType: typeof referenced.values });
        return null;
    }
    return referenced;
}

async function resolveNDISSupportItemWithExtras(workspaceId, boardId, reference, ctx) {
    const itemValues = await loadNDISReferencedItem(workspaceId, boardId, reference.to_item_id, reference._attrName, ctx);
    if (!itemValues) return null;
    return extractNDISSupportItemRatesWithExtras(itemValues);
}

function getAttrValue(values, name) {
    return values.find(v => v.attribute.name === name)?.data?.toString() ?? null;
}

function buildNDISServicePlanValues(values, dsvs, ptvs, abvs, ccvs) {
    return {
        directSupportItemNumber: dsvs?.itemNumber || '',
        directSupportItemName: dsvs?.itemName || '',
        directSupportUnit: getAttrValue(values, "Unit (Direct Support)"),
        directSupportUnitPrice: getAttrValue(values, "Agreed Unit Price for Direct Support ($)"),
        providerTravelItemNumber: ptvs?.itemNumber || '',
        providerTravelItemName: ptvs?.itemName || '',
        nonLabourTravelUnit: getAttrValue(values, "Unit (Provider Travel - Non-Labour Cost)"),
        nonLabourTravelUnitPrice: getAttrValue(values, "Agreed Unit Price for Non-Labour Travel ($)"),
        activityBasedTransportItemNumber: abvs?.itemNumber || '',
        activityBasedTransportItemName: abvs?.itemName || '',
        activityBasedTransportUnit: getAttrValue(values, "Unit (Activity Based Transport)"),
        activityBasedTransportUnitPrice: getAttrValue(values, "Agreed Price for Activity Based Transport ($)"),
        centreCapitalCostsItemNumber: ccvs?.itemNumber || '',
        centreCapitalCostsItemName: ccvs?.itemName || '',
        centreCapitalCostsUnit: getAttrValue(values, "Unit (Centre Capital Costs)"),
        centreCapitalCostsUnitPrice: getAttrValue(values, "Agreed Unit Price for Centre Capital Costs($)"),
        labourTravelTimeUnit: getAttrValue(values, "Unit (Labour Travel Time)"),
        labourTravelTimeUnitPrice: getAttrValue(values, "Agreed Unit Price for Labour Travel Time ($)"),
        usedAllowanceUnit: getAttrValue(values, "Unit (Allowances)"),
        usedAllowanceAmount: getAttrValue(values, "Agreed Price for Allowances($)"),
        nonFaceToFaceSupportUnit: getAttrValue(values, "Unit (Non-Face-to-Face Support)"),
        nonFaceToFaceSupportUnitPrice: getAttrValue(values, "Agreed Unit Price for Non-Face-to-Face Support($)"),
        directSupportShortNoticeCancellations: dsvs?.shortNoticeCancellations || '',
        providerTravelShortNoticeCancellations: ptvs?.shortNoticeCancellations || '',
        activityBasedTransportShortNoticeCancellations: abvs?.shortNoticeCancellations || '',
        centreCapitalCostsShortNoticeCancellations: ccvs?.shortNoticeCancellations || '',
    };
}

async function resolveNDISCancellationTypeRef(workspaceId, boardId, reference) {
    const itemValues = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (itemValues === ITEM_DELETED || !itemValues) return null;
    const values = Array.isArray(itemValues.values) ? itemValues.values : [];
    return {
        definition: values.find(v => v.attribute.name === "Definition")?.data?.toString() || '',
        billableToClient: values.find(v => v.attribute.name === "Billable to Client %")?.data?.toString() || '',
        payableToWorker: values.find(v => v.attribute.name === "Payable to Worker %")?.data?.toString() || '',
    };
}

async function resolveNDISFundRef(workspaceId, boardId, reference) {
    const fund = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (fund === ITEM_DELETED || !fund) return null;
    const values = Array.isArray(fund.values) ? fund.values : [];
    const fundAmount = Number(values.find(v => v.attribute.name === "Fund Amount($)")?.data || 0);
    const previouslyUsed = Number(values.find(v => v.attribute.name === "Previously Used ($)")?.data || 0);
    const invoicedAndReceived = Number(values.find(v => v.attribute.name === "Invoiced and Received Amount($)")?.data || 0);
    const availableFund = fundAmount - previouslyUsed - invoicedAndReceived;
    const budgetSpent = fundAmount !== 0 ? (availableFund * 100 / fundAmount) : 0;
    const fundingBudgetStatus = budgetSpent > 0 ? "👍 Within Budget" : budgetSpent < 0 ? "👎 Over Budget" : "👌 On Budget";
    return { fundingBudgetStatus };
}

async function resolveNDISMasterParticipantProfileRef(workspaceId, boardId, reference) {
    const itemValues = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (itemValues === ITEM_DELETED || !itemValues) return null;
    const values = Array.isArray(itemValues.values) ? itemValues.values : [];
    return {
        billingContact: values.find(v => v.attribute.name === "Billing Contact")?.data?.toString() || '',
        billingAddress: values.find(v => v.attribute.name === "Billing Address")?.data?.toString() || '',
        Phone: values.find(v => v.attribute.name === "Primary Phone Number")?.data?.toString() || '',
        email: values.find(v => v.attribute.name === "Email")?.data?.toString() || '',
        address: values.find(v => v.attribute.name === "Address")?.data?.toString() || '',
        firstName: values.find(v => v.attribute.name === "First Name")?.data?.toString() || '',
        lastName: values.find(v => v.attribute.name === "Last Name")?.data?.toString() || '',
        fullName: values.find(v => v.attribute.name === "Full Name/Preferred Name")?.data?.toString() || '',
    };
}

async function resolveNDISParticipationTypeRef(workspaceId, boardId, reference) {
    const itemValues = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (itemValues === ITEM_DELETED || !itemValues) return null;
    const values = Array.isArray(itemValues.values) ? itemValues.values : [];
    return {
        participationType: values.find(v => v.attribute.name === "Participation Type")?.data?.toString() || '',
        definition: values.find(v => v.attribute.name === "Definition")?.data?.toString() || '',
    };
}

export async function getQuoteNDISReferencedItems(workspaceId, boardId, itemId) {
    let serviceAreaValues = null, directSupportValues = null, providerTravelValues = null;
    let activityBasedTransportValues = null, centreCapitalCostsValues = null, providerTravelLabourTravelTime = null;

    const referenceResponse = await getReferences(workspaceId, boardId, itemId);
    if (!referenceResponse) return [null, null];

    for (const reference of (referenceResponse?.data ?? [])) {
        const attribute = await getAttribute(workspaceId, boardId, reference.attribute_id);
        if (!attribute) continue;

        switch (attribute.name) {
            case 'Service Area':
                serviceAreaValues = await resolveNDISServiceAreaRef(workspaceId, boardId, reference, NDIS_SERVICE_AREA_MAP);
                break;
            case 'Direct Support Item Number':
                directSupportValues = await resolveNDISSupportItemRateRef(workspaceId, boardId, reference);
                break;
            case 'Provider Travel - Non-Labour Cost Item Number':
                providerTravelValues = await resolveNDISSupportItemRateRef(workspaceId, boardId, reference);
                break;
            case 'Activity Based Transport Item Number':
                activityBasedTransportValues = await resolveNDISSupportItemRateRef(workspaceId, boardId, reference);
                break;
            case 'Centre Capital Costs Item':
                centreCapitalCostsValues = await resolveNDISSupportItemRateRef(workspaceId, boardId, reference);
                break;
            case 'Provider Travel - Labour Travel Time Costs':
                providerTravelLabourTravelTime = await resolveNDISLabourTravelTimeRef(workspaceId, boardId, reference);
                break;
        }
    }
    return [serviceAreaValues, directSupportValues, providerTravelValues, activityBasedTransportValues, centreCapitalCostsValues, providerTravelLabourTravelTime];
}

export async function getNDISParticipantsServicePlanReferencedItems(workspaceId, boardId, itemId) {
    const ctx = { workspaceId, boardId, itemId };
    let serviceAreaValues = null, directSupportValues = null, providerTravelValues = null;
    let activityBasedTransportValues = null, centreCapitalCostsValues = null, participantProfileValues = null;

    const referenceResponse = await getReferences(workspaceId, boardId, itemId);
    const refs = Array.isArray(referenceResponse?.data) ? referenceResponse.data : [];
    if (!refs.length) {
        warn('ISO+™ Service', 'Missing references for Participants Service Plan item', { ...ctx });
        return [null, null, null, null, null, null];
    }

    for (const reference of refs) {
        const attribute = await getAttribute(workspaceId, boardId, reference.attribute_id);
        if (!attribute) continue;

        switch (attribute.name) {
            case 'Service Area':
                serviceAreaValues = await resolveNDISServiceAreaRef(workspaceId, boardId, reference, NDIS_SERVICE_AREA_MAP);
                break;
            case 'Direct Support Item Number':
                directSupportValues = await resolveNDISSupportItemWithExtras(workspaceId, boardId, reference, ctx);
                break;
            case 'Provider Travel - Non-Labour Cost Item Number':
                providerTravelValues = await resolveNDISSupportItemWithExtras(workspaceId, boardId, reference, ctx);
                break;
            case 'Activity Based Transport Item Number':
                activityBasedTransportValues = await resolveNDISSupportItemWithExtras(workspaceId, boardId, reference, ctx);
                break;
            case 'Centre Capital Costs Item':
                centreCapitalCostsValues = await resolveNDISSupportItemWithExtras(workspaceId, boardId, reference, ctx);
                break;
            case 'Participant Intake Form': {
                const participantIntake = await loadNDISReferencedItem(workspaceId, boardId, reference.to_item_id, attribute.name, ctx);
                if (!participantIntake) break;
                const safe = (name) => participantIntake.values.find(v => v?.attribute?.name === name)?.data?.toString?.() || '';
                participantProfileValues = {
                    fullName: safe("Full Name/Preferred Name"),
                    firstName: safe("First Name"),
                    lastName: safe("Last Name"),
                };
                break;
            }
        }
    }

    return [serviceAreaValues, directSupportValues, providerTravelValues, activityBasedTransportValues, centreCapitalCostsValues, participantProfileValues];
}

export async function getNDISMasterPlanReferencedItems(workspaceId, boardId, itemId) {
    let servicePlanValues = null, cancellationTypeValues = null, fundValues = null;
    let participantProfileValues = null, participationTypeValues = null;

    const referenceResponse = await getReferences(workspaceId, boardId, itemId);
    if (!referenceResponse) return [null, null];

    for (const reference of (referenceResponse?.data ?? [])) {
        const attribute = await getAttribute(workspaceId, boardId, reference.attribute_id);
        if (!attribute) continue;

        switch (attribute.name) {
            case 'Service Plan': {
                const servicePlan = await getItemValues(workspaceId, boardId, reference.to_item_id);
                if (servicePlan === ITEM_DELETED || !servicePlan) continue;
                const [, dsvs, ptvs, abvs, ccvs] = await getNDISParticipantsServicePlanReferencedItems(workspaceId, boardId, reference.to_item_id);
                const values = Array.isArray(servicePlan.values) ? servicePlan.values : [];
                servicePlanValues = buildNDISServicePlanValues(values, dsvs, ptvs, abvs, ccvs);
                break;
            }
            case 'Cancellation Type':
                cancellationTypeValues = await resolveNDISCancellationTypeRef(workspaceId, boardId, reference);
                break;
            case 'Fund':
                fundValues = await resolveNDISFundRef(workspaceId, boardId, reference);
                break;
            case 'Participant Profile':
                participantProfileValues = await resolveNDISMasterParticipantProfileRef(workspaceId, boardId, reference);
                break;
            case 'Participation Type':
                participationTypeValues = await resolveNDISParticipationTypeRef(workspaceId, boardId, reference);
                break;
        }
    }

    return [servicePlanValues, cancellationTypeValues, fundValues, participantProfileValues, participationTypeValues];
}

function extractAgeCareServiceValues(item) {
    const values = item.values;
    if (!values.some(v => v.attribute.name === "Service")) throw new Error("Service is required");
    const get = (name) => values.find(v => v.attribute.name === name)?.data?.toString() || '';
    return {
        id: item.id,
        service: get("Service"),
        serviceType: get("Service Type"),
        unit: get("Unit Type"),
        unitPrice: get("Price ($)").replace('$', '') || '0',
        participantContributionGuideline: get("Participant Contribution Guideline (%)"),
        wraparound: get("Wraparound"),
        serviceIDItemID: get("Service ID /  Item ID"),
        itemID: get("Item ID"),
        item: get("Item"),
    };
}

async function resolveAgeCareServiceRef(workspaceId, boardId, reference) {
    const item = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (!item) return null;
    return extractAgeCareServiceValues(item);
}

async function resolveAgeCareHealthProfessionalRef(workspaceId, boardId, reference) {
    const item = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (!item) return null;
    const base = extractAgeCareServiceValues(item);
    const values = item.values;
    return {
        ...base,
        healthProfessionalTypeCode: values.find(v => v.attribute.name === "Health Professional Type Code")?.data?.toString() || '',
        healthProfessionalTypeOther: values.find(v => v.attribute.name === "Health Professional Type")?.data?.toString() || '',
    };
}

async function resolveAgeCareParticipantProfileRef(workspaceId, boardId, reference) {
    const item = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (!item) return null;
    const values = item.values;
    if (!values.some(v => v.attribute.name === "Full Name/Preferred Name")) throw new Error("Full Name/Preferred Name is required");
    const get = (name) => values.find(v => v.attribute.name === name)?.data?.toString() || '';
    return {
        id: item.id,
        fullName: get("Full Name/Preferred Name"),
        firstName: get("First Name"),
        lastName: get("Last Name"),
        email: get("Email"),
        phone: get("Primary Phone Number"),
        address: get("Address"),
        suburb: get("Suburb"),
        state: get("State"),
        postcode: get("Postcode"),
        billingContact: get("Billing Contact"),
        billingAddress: get("Billing Address"),
    };
}

async function resolveAgeCareWraparoundRef(workspaceId, boardId, reference) {
    const item = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (!item) return null;
    const values = item.values;
    if (!values.some(v => v.attribute.name === "Wraparound Description")) throw new Error("Wraparound Description is required");
    const get = (name) => values.find(v => v.attribute.name === name)?.data?.toString() || '';
    return {
        id: item.id,
        itemID: get("Wraparound Item ID"),
        wraparoundDescription: get("Wraparound Description"),
        unit: get("Unit Type"),
        unitPrice: get("Price ($)").replace('$', '') || '0',
        participantContributionGuideline: get("Participant Contribution Guideline (%)"),
    };
}

export async function getAgeCareParticipantsServicePlanReferencedItems(workspaceId, boardId, itemId) {
    let participantsProfileValues = null, homeSupportValues = null, assistiveTechnologyShortTermValues = null;
    let assistiveTechnologyOngoingValues = null, homeModificationValues = null, healthProfessionalValues = null, wraparoundValues = null;

    const referenceResponse = await getReferences(workspaceId, boardId, itemId);
    if (!referenceResponse) return [null, null];

    for (const reference of referenceResponse.data) {
        const attribute = await getAttribute(workspaceId, boardId, reference.attribute_id);
        if (!attribute) continue;

        switch (attribute.name) {
            case 'Participant Profile':
                participantsProfileValues = await resolveAgeCareParticipantProfileRef(workspaceId, boardId, reference);
                break;
            case 'Home Support (HS)':
                homeSupportValues = await resolveAgeCareServiceRef(workspaceId, boardId, reference);
                break;
            case 'Assistive Technology (AT) - Short Term':
                assistiveTechnologyShortTermValues = await resolveAgeCareServiceRef(workspaceId, boardId, reference);
                break;
            case 'Assistive Technology (AT) - Ongoing':
                assistiveTechnologyOngoingValues = await resolveAgeCareServiceRef(workspaceId, boardId, reference);
                break;
            case 'Home Modification (HM)':
                homeModificationValues = await resolveAgeCareServiceRef(workspaceId, boardId, reference);
                break;
            case 'Health Professional':
                healthProfessionalValues = await resolveAgeCareHealthProfessionalRef(workspaceId, boardId, reference);
                break;
            case 'Wraparound':
                wraparoundValues = await resolveAgeCareWraparoundRef(workspaceId, boardId, reference);
                break;
        }
    }

    return [participantsProfileValues, homeSupportValues, assistiveTechnologyShortTermValues, assistiveTechnologyOngoingValues, homeModificationValues, healthProfessionalValues, wraparoundValues];
}

function getBudgetAttrValue(values, attrName) {
    const val = values.find(v => v.attribute.name === attrName);
    if (!val) return null;
    const data = val.data;
    if (attrName.includes('Date') && data) return data.toString();
    if (typeof data === 'number') return data;
    if (typeof data === 'string' && data.includes('$')) return parseFloat(data.replace(/[^0-9.-]/g, '')) || 0;
    return parseFloat(data) || 0;
}

function buildHomeSupportBudget(get) {
    return {
        totalAvailableBudget: get('Total Available Budget for Home Support ($)') || get('Remaining Home Support Balance as at the End of the Month ($)') || 0,
        remainingBalance: get('Remaining Home Support Balance as at the End of the Month ($)') || 0,
        fundingEndDate: get('Funding End Date') || null,
    };
}

function buildRestorativeCareBudget(get) {
    return {
        totalAvailableBudget: get('Total Available Budget for Restorative Care ($)') || 0,
        remainingBalance: get('Remaining Balance for Allocation Period ($)') || 0,
        fundingEndDate: get('Funding End Date') || null,
    };
}

function buildEndOfLifeBudget(get) {
    return {
        totalAvailableBudget: get('Total Available Budget for End-of-Life Care ($)') || 0,
        remainingBalance: get('Remaining Balance for Allocation Period ($)') || 0,
        fundingEndDate: get('Funding End Date') || null,
    };
}

function buildATShortTermBudget(get) {
    return {
        totalAvailableBudget: get('Total Available Budget for Assistive Technology - Short-term ($)') || 0,
        remainingBalance: get('Remaining AT - Short-term Balance for Allocation Period ($)') || 0,
        fundingEndDate: get('Funding End Date') || null,
        committedFunds: get('Committed AT Short-term Funds - to be delivered ($-)') || 0,
    };
}

function buildATOngoingBudget(get) {
    return {
        totalAvailableBudget: get('Total Available Budget for Assistive Technology - Ongoing ($)') || 0,
        remainingBalance: get('Remaining AT - Ongoing Balance for Allocation Period ($)') || 0,
        fundingEndDate: get('Funding End Date') || null,
        committedFunds: get('Committed AT Ongoing Funds - to be delivered ($-)') || 0,
    };
}

function buildHomeModificationBudget(get) {
    return {
        totalAvailableBudget: get('Total Available Budget for Home Modification ($)') || 0,
        remainingBalance: get('Remaining HM Balance for Allocation Period ($)') || 0,
        fundingEndDate: get('Funding End Date') || null,
        committedFunds: get('Committed HM Funds - to be delivered ($-)') || 0,
    };
}

function applyBudgetStreamValues(budgetData, attrName, values) {
    const get = (name) => getBudgetAttrValue(values, name);
    switch (attrName) {
        case 'Home Support (HS)':
        case 'Home Support':
            budgetData.homeSupport = buildHomeSupportBudget(get);
            break;
        case 'Restorative Care Pathway':
        case 'Restorative Care':
            budgetData.restorativeCare = buildRestorativeCareBudget(get);
            break;
        case 'End-of-Life Pathway':
        case 'End-of-Life Care':
        case 'End of Life':
            budgetData.endOfLife = buildEndOfLifeBudget(get);
            break;
        case 'Assistive Technology (AT) - Short Term':
        case 'Assistive Technology - Short-term':
            budgetData.assistiveTechShortTerm = buildATShortTermBudget(get);
            break;
        case 'Assistive Technology (AT) - Ongoing':
        case 'Assistive Technology - Ongoing':
            budgetData.assistiveTechOngoing = buildATOngoingBudget(get);
            break;
        case 'Home Modification (HM)':
        case 'Home Modification':
            budgetData.homeModification = buildHomeModificationBudget(get);
            break;
    }
}

/**
 * Fetch budget data from participant profile funding streams
 * Returns budget information for all funding categories
 */
export async function getMonthlyStatementBudgetData(workspaceId, boardId, participantProfileItemId) {
    const budgetData = { homeSupport: null, restorativeCare: null, endOfLife: null, assistiveTechShortTerm: null, assistiveTechOngoing: null, homeModification: null };

    if (!participantProfileItemId) return budgetData;

    try {
        const references = await getReferences(workspaceId, boardId, participantProfileItemId);
        if (!references?.data?.length) return budgetData;

        for (const reference of references.data) {
            const attribute = await getAttribute(workspaceId, boardId, reference.attribute_id);
            if (!attribute) continue;
            const fundingStreamItem = await getItemValues(workspaceId, boardId, reference.to_item_id);
            if (!fundingStreamItem?.values) continue;
            applyBudgetStreamValues(budgetData, attribute.name, fundingStreamItem.values);
        }
    } catch (err) {
        error('ISO+™ Service', 'Error fetching budget data', { message: err.message, participantProfileItemId });
    }

    return budgetData;
}

async function resolveAgeCareServicePlanRef(workspaceId, boardId, reference) {
    const servicePlan = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (!servicePlan) return null;
    const values = servicePlan.values;
    const get = (name) => values.find(v => v.attribute.name === name)?.data?.toString() || '';
    return {
        unit: get("Unit"),
        unitPrice: get("Agreed Unit Price ($)").replace('$', '') || '0',
        participantContribution: get("Participant Contribution (%)"),
    };
}

async function resolveAgeCareCancellationTypeRef(workspaceId, boardId, reference) {
    const item = await getItemValues(workspaceId, boardId, reference.to_item_id);
    if (!item) return null;
    const values = item.values;
    const get = (name) => values.find(v => v.attribute.name === name)?.data?.toString() || '';
    return {
        definition: get("Definition"),
        billableToClient: get("Billable to Client %"),
        payableToWorker: get("Payable to Worker %"),
    };
}

export async function getAgeCareMasterPlanReferencedItems(workspaceId, boardId, itemId) {
    let servicePlanValues = null, cancellationTypeValues = null, participantProfileValues = null;

    const referenceResponse = await getReferences(workspaceId, boardId, itemId);
    if (!referenceResponse) return [null, null];

    for (const reference of referenceResponse.data) {
        const attribute = await getAttribute(workspaceId, boardId, reference.attribute_id);
        if (!attribute) continue;

        switch (attribute.name) {
            case 'Service Plan':
                servicePlanValues = await resolveAgeCareServicePlanRef(workspaceId, boardId, reference);
                break;
            case 'Cancellation Type':
                cancellationTypeValues = await resolveAgeCareCancellationTypeRef(workspaceId, boardId, reference);
                break;
            case 'Participant Profile':
                participantProfileValues = await resolveAgeCareParticipantProfileRef(workspaceId, boardId, reference);
                break;
        }
    }

    return [servicePlanValues, cancellationTypeValues, participantProfileValues];
}


export const getAutomation = async (workspaceId, boardId, authorization) => {
    try {
        const response = await isoPlusClient.get(trustedIsoplusLegacyAutomationsHref(workspaceId, boardId, 'boardId'), {
            headers: {
                'Authorization': `${authorization}`
            }
        });
        return response.data;
    } catch (error) {
        return null;
    }
}

export const updateAutomation = async (workspaceId, boardId, automationId, automation, authorization) => {
    try {
        console.log("updateAutomation", automation);
        let existingAutomation = await getAutomation(workspaceId, boardId, authorization);
        if (!existingAutomation) {
            return null;
        }
        let existingAutomationIndex = existingAutomation.findIndex(automation => automation.id === automationId);
        if (existingAutomationIndex < 0) {
            return null;
        }

        const response = await isoPlusClient.put(trustedIsoplusLegacyAutomationsHref(workspaceId, automationId, 'automationId'), {
            name: automation.name,
            workflow: automation.workflow,
            active: automation.active,
            board_id: automation.board_id
        }, {
            headers: {
                'Authorization': `${authorization}`
            }
        });
        console.log("updateAutomation response", response.data);
        return response.data;
    } catch (error) {
        return null;
    }
}
