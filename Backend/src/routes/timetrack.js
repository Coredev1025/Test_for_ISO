import express from 'express';
import { authenticateToken, requirePortalOwnerOrSupport } from '../middleware/auth.js';
import { putTimeTracking, getItemValues, ITEM_DELETED } from '../services/isoplus.js';
import { transformItemData } from '../utils/itemTransform.js';
import { info, error, warn } from '../utils/logger.js';
import TimeTrack from '../models/TimeTrack.js';
import Item from '../models/Item.js';

const router = express.Router();

function computeDuration(start, end) {
    return Math.floor((end - start) / 1000);
}

async function pushTimeEntryToIsoPlus(workspaceId, boardId, itemId, startTime, endTime, description = '') {
    const raw = await getItemValues(workspaceId, boardId, itemId);
    if (!raw || raw === ITEM_DELETED) {
        warn('TimeTrack-Service', 'Could not re-fetch item for ISO+ sync', {
            workspaceId,
            boardId,
            itemId,
            deleted: raw === ITEM_DELETED
        });
        return false;
    }
    const flat = transformItemData(raw);
    const ttKey = flat._timeTrackingKey;
    const ttAttrId = flat._timeTrackingAttributeId;
    if (!ttAttrId) {
        warn('TimeTrack-Service', 'No time tracking attribute ID found, skipping ISO+ sync', { itemId });
        return false;
    }
    const existingEntries = ttKey && Array.isArray(flat[ttKey]) ? flat[ttKey] : [];
    return putTimeTracking(
        workspaceId,
        boardId,
        itemId,
        startTime,
        endTime,
        ttAttrId,
        existingEntries,
        description
    );
}

function resolveItemName(itemData, fallbackId) {
    if (!itemData) return fallbackId;
    if (typeof itemData._primaryValue === 'string' && itemData._primaryValue) return itemData._primaryValue;
    const nameFields = ['Name', 'Task Name', 'Title', 'Participant Full Name', 'Client', 'Worker'];
    for (const key of nameFields) {
        const v = itemData[key];
        if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return fallbackId;
}

function validateQueryParams(query, required = ['workspaceId', 'boardId']) {
    for (const param of required) {
        if (typeof query[param] !== 'string' || !query[param]) {
            return null;
        }
    }
    return Object.fromEntries(required.map(p => [p, String(query[p])]));
}

function validateBodyParams(body, required = ['workspaceId', 'boardId', 'itemId']) {
    for (const param of required) {
        if (typeof body?.[param] !== 'string' || !body[param]) {
            return null;
        }
    }
    return Object.fromEntries(required.map(p => [p, String(body[p])]));
}

/**
 * @openapi
 * /api/timetracks/tasks:
 *   get:
 *     tags: [TimeTracks]
 *     summary: List time-trackable task items for a board (owner/support admin only)
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: query, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: query, name: boardId, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Tasks with optional location }
 *       400: { description: workspaceId and boardId are required }
 *       500: { description: Server error }
 */
router.get('/tasks', authenticateToken, requirePortalOwnerOrSupport, async (req, res) => {
    const params = validateQueryParams(req.query, ['workspaceId', 'boardId']);
    if (!params) {
        return res.status(400).json({ message: 'workspaceId and boardId are required as strings' });
    }
    const { workspaceId, boardId } = params;
    try {
        const items = await Item.find(
            {
                workspaceId,
                boardId,
                $or: [
                    { 'data._hasTimeTracking': true },
                    { 'data._timeTrackingAttributeId': { $exists: true } },
                    { 'data.Time Tracking': { $exists: true } }
                ]
            },
            { itemId: 1, data: 1 }
        ).lean();

        const tasks = items.map(item => {
            const lat = item.data?.['Job Location Lat'];
            const lng = item.data?.['Job Location Lng'];
            return {
                id: item.itemId,
                name: resolveItemName(item.data, item.itemId),
                location: lat && lng
                    ? {
                        latitude: parseFloat(lat),
                        longitude: parseFloat(lng),
                        address: item.data?.['Job Location'] || ''
                    }
                    : undefined
            };
        });

        res.status(200).json({ tasks });
    } catch (err) {
        error('TimeTrack-Service', 'Failed to fetch time-tracking tasks', { err }, req);
        res.status(500).json({ message: err.message });
    }
});

/**
 * @openapi
 * /api/timetracks/status:
 *   get:
 *     tags: [TimeTracks]
 *     summary: Get the current user's active time-tracking session (owner/support admin only)
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: query, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: query, name: boardId, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Active session or null }
 *       400: { description: workspaceId and boardId are required }
 *       500: { description: Server error }
 */
router.get('/status', authenticateToken, requirePortalOwnerOrSupport, async (req, res) => {
    const params = validateQueryParams(req.query, ['workspaceId', 'boardId']);
    if (!params) {
        return res.status(400).json({ message: 'workspaceId and boardId are required as strings' });
    }
    const { workspaceId, boardId } = params;
    try {
        const active = await TimeTrack.findOne({
            workspaceId,
            boardId,
            User: req.user.email,
            ended_at: null
        }).lean();

        if (!active) {
            return res.status(200).json({ active: null });
        }

        let taskName = active.Task;
        if (active.itemId) {
            const item = await Item.findOne({ itemId: active.itemId }, { data: 1 }).lean();
            if (item) {
                taskName = resolveItemName(item.data, taskName);
            }
        }

        const activeStartLoc = active.StartLocation?.lat
            ? { lat: active.StartLocation.lat, lng: active.StartLocation.lng, address: active.StartLocation.address }
            : (active.Location?.lat ? { lat: active.Location.lat, lng: active.Location.lng, address: active.Location.address } : null);

        res.status(200).json({
            active: {
                id: active._id,
                taskName,
                itemId: active.itemId,
                startTime: active.started_at ?? active.StartTime,
                location: activeStartLoc,
                startLocation: activeStartLoc,
                notes: active.notes
            }
        });
    } catch (err) {
        error('TimeTrack-Service', 'Failed to fetch active status', { err }, req);
        res.status(500).json({ message: err.message });
    }
});

/**
 * @openapi
 * /api/timetracks:
 *   get:
 *     tags: [TimeTracks]
 *     summary: List time entries for a board (owner/support admin only)
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: query, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: query, name: boardId, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Time entries }
 *       400: { description: workspaceId and boardId are required }
 *       500: { description: Server error }
 *   put:
 *     tags: [TimeTracks]
 *     summary: Push a time entry directly to ISO+ (owner/support admin only)
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [workspaceId, boardId, itemId]
 *             properties:
 *               workspaceId: { type: string }
 *               boardId: { type: string }
 *               itemId: { type: string }
 *               startTime: { type: string, format: date-time }
 *               endTime: { type: string, format: date-time }
 *               description: { type: string }
 *     responses:
 *       200: { description: "{ success: boolean }" }
 *       400: { description: workspaceId, boardId and itemId are required }
 *       500: { description: Server error }
 */
router.get('/', authenticateToken, requirePortalOwnerOrSupport, async (req, res) => {
    const params = validateQueryParams(req.query, ['workspaceId', 'boardId']);
    if (!params) {
        return res.status(400).json({ message: 'workspaceId and boardId are required as strings' });
    }
    const { workspaceId, boardId } = params;
    try {
        const entries = await TimeTrack.find(
            { workspaceId, boardId },
            null,
            { sort: { started_at: -1 } }
        ).lean();

        const itemIds = [...new Set(entries.map(e => e.itemId).filter(Boolean))];
        const items = itemIds.length > 0
            ? await Item.find({ itemId: { $in: itemIds } }, { itemId: 1, data: 1 }).lean()
            : [];
        const itemMap = Object.fromEntries(items.map(i => [i.itemId, i.data]));

        const tasks = entries.map(entry => {
            const itemData = itemMap[entry.itemId];
            const taskName = resolveItemName(itemData, entry.Task);
            const startLoc = entry.StartLocation?.lat
                ? { lat: entry.StartLocation.lat, lng: entry.StartLocation.lng, address: entry.StartLocation.address }
                : (entry.Location?.lat ? { lat: entry.Location.lat, lng: entry.Location.lng, address: entry.Location.address } : null);
            const endLoc = entry.EndLocation?.lat
                ? { lat: entry.EndLocation.lat, lng: entry.EndLocation.lng, address: entry.EndLocation.address }
                : null;
            return {
                id: entry._id,
                taskName,
                itemId: entry.itemId,
                startTime: entry.started_at ?? entry.StartTime,
                endTime: entry.ended_at ?? entry.EndTime,
                duration: entry.Duration,
                location: startLoc,
                startLocation: startLoc,
                endLocation: endLoc,
                userId: entry.UserId,
                userName: entry.UserName,
                notes: entry.notes,
                isoPlusSynced: entry.isoPlusSynced,
                source: entry.source || 'portal'
            };
        });

        res.status(200).json({ tasks });
    } catch (err) {
        error('TimeTrack-Service', 'Failed to fetch time entries', { err }, req);
        res.status(500).json({ message: err.message });
    }
});

/**
 * @openapi
 * /api/timetracks/start:
 *   post:
 *     tags: [TimeTracks]
 *     summary: Clock in / start a time-tracking session (owner/support admin only)
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [workspaceId, boardId, itemId]
 *             properties:
 *               workspaceId: { type: string }
 *               boardId: { type: string }
 *               itemId: { type: string }
 *               notes: { type: string }
 *               location:
 *                 type: object
 *                 properties:
 *                   lat: { type: number }
 *                   lng: { type: number }
 *                   address: { type: string }
 *     responses:
 *       201: { description: Session started }
 *       400: { description: workspaceId, boardId and itemId are required }
 *       404: { description: Task item not found for this board }
 *       409: { description: An active session already exists on this board }
 *       500: { description: Server error }
 */
router.post('/start', authenticateToken, requirePortalOwnerOrSupport, async (req, res) => {
    const params = validateBodyParams(req.body);
    if (!params) {
        return res.status(400).json({ message: 'workspaceId, boardId, and itemId are required as strings' });
    }
    const { workspaceId, boardId, itemId } = params;
    const notes = typeof req.body?.notes === 'string' ? req.body.notes : null;
    const location = (req.body?.location && typeof req.body.location === 'object' && !Array.isArray(req.body.location)) ? req.body.location : null;
    try {
        const item = await Item.findOne({ itemId, boardId, workspaceId }, { data: 1 }).lean();
        if (!item) {
            return res.status(404).json({ message: 'Task item not found for this board' });
        }
        const taskName = resolveItemName(item.data, itemId);

        const existing = await TimeTrack.findOne({
            workspaceId,
            boardId,
            User: req.user.email,
            ended_at: null
        });
        if (existing) {
            return res.status(409).json({
                message: 'You already have an active time tracking session on this board',
                activeItemId: existing.itemId
            });
        }

        const startTimeStamp = new Date();
        const locationData = location && typeof location.lat === 'number' && typeof location.lng === 'number'
            ? { lat: location.lat, lng: location.lng, address: typeof location.address === 'string' ? location.address : '' }
            : {};
        const hasLocation = !!(location?.lat && location?.lng && typeof location.lat === 'number' && typeof location.lng === 'number');

        const entry = await TimeTrack.create({
            workspaceId,
            boardId,
            itemId,
            Task: taskName,
            started_at: startTimeStamp,
            ended_at: null,
            User: req.user.email,
            UserId: req.user.id || req.user._id || null,
            UserName: req.user.name || req.user.email,
            Location: hasLocation ? locationData : {},
            StartLocation: hasLocation ? locationData : {},
            notes: notes || null,
            isoPlusSynced: false,
            source: 'portal'
        });

        info('TimeTrack-Service', 'Clock-in started', { workspaceId, boardId, itemId, user: req.user.email }, req);

        res.status(201).json({
            id: entry._id,
            taskName,
            itemId,
            startTime: entry.started_at,
            location: entry.Location?.lat ? entry.Location : null
        });
    } catch (err) {
        error('TimeTrack-Service', 'Failed to start time tracking', { err }, req);
        res.status(500).json({ message: err.message });
    }
});

/**
 * @openapi
 * /api/timetracks/stop:
 *   post:
 *     tags: [TimeTracks]
 *     summary: Clock out / stop the active session (owner/support admin only)
 *     description: Computes duration and pushes the entry to ISO+ asynchronously.
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [workspaceId, boardId, itemId]
 *             properties:
 *               workspaceId: { type: string }
 *               boardId: { type: string }
 *               itemId: { type: string }
 *               notes: { type: string }
 *               location:
 *                 type: object
 *                 properties:
 *                   lat: { type: number }
 *                   lng: { type: number }
 *                   address: { type: string }
 *     responses:
 *       200: { description: Session stopped with duration }
 *       400: { description: workspaceId, boardId and itemId are required }
 *       404: { description: No active session found for this task }
 *       500: { description: Server error }
 */
router.post('/stop', authenticateToken, requirePortalOwnerOrSupport, async (req, res) => {
    const params = validateBodyParams(req.body);
    if (!params) {
        return res.status(400).json({ message: 'workspaceId, boardId, and itemId are required as strings' });
    }
    const { workspaceId, boardId, itemId } = params;
    const notes = typeof req.body?.notes === 'string' ? req.body.notes : null;
    const location = (req.body?.location && typeof req.body.location === 'object' && !Array.isArray(req.body.location)) ? req.body.location : null;
    try {
        const entry = await TimeTrack.findOne({
            workspaceId, boardId, itemId,
            User: req.user.email,
            ended_at: null
        }).lean();
        if (!entry) {
            return res.status(404).json({ message: 'No active session found for this task' });
        }

        const endTimeStamp = new Date();
        const startedAt = entry.started_at ?? entry.StartTime;
        const duration = computeDuration(startedAt, endTimeStamp);

        const updateFields = { ended_at: endTimeStamp, Duration: duration };
        if (location && typeof location.lat === 'number' && typeof location.lng === 'number') {
            updateFields.EndLocation = {
                lat: location.lat,
                lng: location.lng,
                address: typeof location.address === 'string' ? location.address : ''
            };
        }
        if (notes && typeof notes === 'string') updateFields.notes = notes;
        await TimeTrack.updateOne({ _id: entry._id }, { $set: updateFields });

        info('TimeTrack-Service', 'Clock-out completed', { workspaceId, boardId, itemId, duration, user: req.user.email }, req);

        pushTimeEntryToIsoPlus(
            workspaceId,
            boardId,
            itemId,
            startedAt,
            endTimeStamp,
            notes || entry.notes || ''
        )
            .then(synced => {
                TimeTrack.updateOne({ _id: entry._id }, { $set: { isoPlusSynced: !!synced } }).catch(() => {});
                if (!synced) warn('TimeTrack-Service', 'ISO+ sync failed on clock-out', { itemId, entryId: entry._id });
            })
            .catch(() => {});

        const startLoc = entry.StartLocation?.lat
            ? { lat: entry.StartLocation.lat, lng: entry.StartLocation.lng, address: entry.StartLocation.address }
            : (entry.Location?.lat ? { lat: entry.Location.lat, lng: entry.Location.lng, address: entry.Location.address } : null);
        const endLoc = updateFields.EndLocation ?? null;

        res.status(200).json({
            id: entry._id,
            taskName: entry.Task,
            itemId,
            startTime: startedAt,
            endTime: endTimeStamp,
            duration,
            location: startLoc,
            startLocation: startLoc,
            endLocation: endLoc
        });
    } catch (err) {
        error('TimeTrack-Service', 'Failed to stop time tracking', { err }, req);
        res.status(500).json({ message: err.message });
    }
});

router.put('/', authenticateToken, requirePortalOwnerOrSupport, async (req, res) => {
    try {
        const params = validateBodyParams(req.body);
        if (!params) {
            return res.status(400).json({ message: 'workspaceId, boardId, and itemId are required as strings' });
        }
        const { workspaceId, boardId, itemId } = params;
        const startTime = req.body?.startTime instanceof Date || typeof req.body?.startTime === 'string' ? req.body.startTime : null;
        const endTime = req.body?.endTime instanceof Date || typeof req.body?.endTime === 'string' ? req.body.endTime : null;
        const description = typeof req.body?.description === 'string' ? req.body.description : '';
        const synced = await pushTimeEntryToIsoPlus(
            workspaceId,
            boardId,
            itemId,
            startTime,
            endTime,
            description || ''
        );
        info('TimeTrack-Service', 'Time tracking updated (direct)', { workspaceId, boardId, itemId }, req ?? null);
        res.status(200).json({ success: synced });
    } catch (err) {
        error('TimeTrack-Service', 'Failed to update time tracking', { err }, req);
        res.status(500).json({ success: false, message: err.message });
    }
});

export default router;