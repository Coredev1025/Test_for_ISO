import express from 'express';
import mongoose from 'mongoose';
import { authenticateToken } from '../middleware/auth.js';
import { warn, error } from '../utils/logger.js';

const router = express.Router();

function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const SORT_FIELDS = new Set(['timestamp', 'level', 'message']);

// Build the MongoDB time-range filter (UTC). Returns null when neither bound is valid.
function buildTimeRange(from, to) {
    const fromDate = from ? new Date(from) : null;
    const toDate = to ? new Date(to) : null;
    const range = {};
    if (fromDate && !Number.isNaN(fromDate.getTime())) range.$gte = fromDate;
    if (toDate && !Number.isNaN(toDate.getTime())) range.$lte = toDate;
    return Object.keys(range).length > 0 ? range : null;
}

// Translate the query-string filters into a MongoDB query document.
function buildLogFilter({ search, level, source, from, to }) {
    const query = {};

    if (level && level !== 'all') {
        query.level = { $regex: new RegExp(`^${escapeRegex(level)}$`, 'i') };
    }

    if (source && source !== 'all') {
        query['metadata.source'] = { $regex: new RegExp(escapeRegex(source), 'i') };
    }

    if (search) {
        const regex = new RegExp(escapeRegex(search), 'i');
        query.$or = [
            { message: regex },
            { 'metadata.source': regex }
        ];
    }

    const range = buildTimeRange(from, to);
    if (range) {
        query.timestamp = range;
    }

    return query;
}

// Map sort params to a Mongo sort object; defaults to newest-first by timestamp.
function buildSortObject(sortBy, sortOrder) {
    const sortField = SORT_FIELDS.has(sortBy) ? sortBy : 'timestamp';
    const sortDirection = sortOrder === 'asc' ? 1 : -1;
    return { [sortField]: sortDirection };
}

// Define your Log schema
const logSchema = new mongoose.Schema({
    message: String,
    level: String,
    timestamp: Date,
    metadata: Object,
});

// Log retention TTL (default 90 days, override with LOG_TTL_DAYS). The distinct index
// name avoids colliding with the timestamp index winston-mongodb creates.
const ttlDays = parseInt(process.env.LOG_TTL_DAYS) || 90;
const ttlSeconds = ttlDays * 24 * 60 * 60;

logSchema.index({ timestamp: 1 }, { name: 'log_ttl', expireAfterSeconds: ttlSeconds });
logSchema.index({ timestamp: -1, level: 1 });
logSchema.index({ 'metadata.source': 1, timestamp: -1 });

const Log = mongoose.model('Log', logSchema);

// Reconcile indexes at startup so a changed retention replaces a stale TTL index.
Log.syncIndexes().catch((err) => {
  error('Log-Service', 'Failed to sync log indexes', { message: err?.message });
});

/**
 * @openapi
 * /api/log:
 *   get:
 *     tags: [Logs]
 *     summary: List application logs (paginated, filterable)
 *     description: Not available to `isoplus_user` accounts.
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: query, name: page, schema: { type: integer, default: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 50, maximum: 200 } }
 *       - { in: query, name: search, schema: { type: string }, description: Matches message or metadata.source }
 *       - { in: query, name: level, schema: { type: string }, description: "Log level, or 'all'" }
 *       - { in: query, name: source, schema: { type: string }, description: "metadata.source, or 'all'" }
 *       - { in: query, name: sortBy, schema: { type: string, enum: [timestamp, level, message], default: timestamp } }
 *       - { in: query, name: sortOrder, schema: { type: string, enum: [asc, desc], default: desc } }
 *       - { in: query, name: from, schema: { type: string, format: date-time }, description: "Only logs at/after this time (UTC ISO 8601). Timestamps are stored in UTC." }
 *       - { in: query, name: to, schema: { type: string, format: date-time }, description: "Only logs at/before this time (UTC ISO 8601)." }
 *     responses:
 *       200:
 *         description: Paginated log entries
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 items: { type: array, items: { type: object } }
 *                 total: { type: integer }
 *                 page: { type: integer }
 *                 limit: { type: integer }
 *                 totalPages: { type: integer }
 *       403: { description: Unauthorized access (isoplus_user) }
 *       500: { description: Server error }
 */
router.get('/', authenticateToken, async (req, res) => {
    try {
        if(req.user.role == 'isoplus_user') {
            warn('Log-Service', 'Unauthorized access', { email: req.user.email }, req ?? null);
            return res.status(403).json({ message: 'Unauthorized access' });
        }

        const {
            page = '1',
            limit = '50',
            search = '',
            level = '',
            source = '',
            sortBy = 'timestamp',
            sortOrder = 'desc',
            from = '',
            to = ''
        } = req.query;

        const pageNumber = Math.max(parseInt(page, 10) || 1, 1);
        const limitNumber = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
        const skip = (pageNumber - 1) * limitNumber;

        const query = buildLogFilter({ search, level, source, from, to });
        const sortObject = buildSortObject(sortBy, sortOrder);

        const [total, logs] = await Promise.all([
            Log.countDocuments(query),
            Log.find(query)
                .sort(sortObject)
                .skip(skip)
                .limit(limitNumber)
                .lean() // Use lean() for better performance
        ]);

        res.json({
            items: logs,
            total,
            page: pageNumber,
            limit: limitNumber,
            totalPages: Math.ceil(total / limitNumber) || 1
        });
    } catch (err) {
        error('Log-Service', 'Error fetching logs', { err }, req);
        res.status(500).json({ message: err.message });
    }
});

export default router;