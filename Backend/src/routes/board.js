import express from 'express';
import { authenticateToken } from '../middleware/auth.js';
import Board from '../models/Board.js';
import TimeTrack from '../models/TimeTrack.js';
import { info, error, warn } from '../utils/logger.js';
import { getBoardAttributes, getAllViews, getItemValues, ITEM_DELETED } from '../services/isoplus.js';

function collapseHyphens(s) {
    let out = '';
    let prevHyphen = false;
    for (let idx = 0; idx < s.length; idx++) {
        const c = s[idx];
        if (c === '-') {
            if (!prevHyphen) {
                out += '-';
                prevHyphen = true;
            }
        } else {
            out += c;
            prevHyphen = false;
        }
    }
    return out;
}

const slugify = (str) => {
    let s = (str || '').toString().toLowerCase().trim().replace(/\s+/g, '-').replace(/[^\w-]+/g, '');
    s = collapseHyphens(s);
    while (s.startsWith('-')) s = s.slice(1);
    while (s.endsWith('-')) s = s.slice(0, -1);
    return s;
};

const getValueFromItem = (item, attrName) => {
    const entry = item?.values?.find(v => v?.attribute?.name === attrName);
    if (!entry || entry.data == null) return null;
    const d = entry.data;
    if (typeof d === 'object' && d?.name) return String(d.name);
    return String(d);
};
import { logAuditTrail } from '../utils/auditLogger.js';
import {
    applyBoardSyncDataSideEffects,
    buildBoardUpdateAllowlist,
    buildBoardUpdateAuditDetail,
} from '../utils/boardUpdateSync.js';

const router = express.Router();

/**
 * @openapi
 * /api/boards:
 *   get:
 *     tags: [Boards]
 *     summary: Get a board by id
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: query, name: id, required: true, schema: { type: string }, description: Board ID }
 *     responses:
 *       200: { description: Board (or a not-found message) }
 *       400: { description: Invalid boardId }
 *       500: { description: Server error }
 *   post:
 *     tags: [Boards]
 *     summary: Create a board in the portal DB (owner/support admin only)
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [id]
 *             properties:
 *               id: { type: string, description: Board ID }
 *               name: { type: string }
 *               color: { type: string }
 *               description: { type: string }
 *               og_image: { type: string }
 *               workspaceId: { type: string }
 *     responses:
 *       200: { description: Created (or existing) board }
 *       400: { description: Invalid boardId }
 *       403: { description: Owner or Support Admin permission required }
 *       500: { description: Server error }
 *   put:
 *     tags: [Boards]
 *     summary: Update board configuration (label, sync, attributes) (owner/support admin only)
 *     description: Upserts the board; toggling syncData triggers sync side effects.
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [boardId, workspaceId]
 *             properties:
 *               boardId: { type: string }
 *               workspaceId: { type: string }
 *               label: { type: string }
 *               syncData: { type: boolean }
 *               attribute: { type: object }
 *               pdfAttribute: { type: object }
 *     responses:
 *       200: { description: Updated board and sync result }
 *       400: { description: Invalid boardId or workspaceId }
 *       403: { description: Owner or Support Admin permission required }
 *       404: { description: Board not found }
 *       500: { description: Server error }
 */
router.post('/', authenticateToken, async (req, res) => {
    try {
        // Only Support Admin / Owner can create boards in portal DB
        if (req.user.role !== 'support_admin' && req.user.role !== 'owner') {
            warn('Board-Service', 'Access denied creating board', { userId: req.user.userId, role: req.user.role }, req ?? null);
            return res.status(403).json({ message: 'Access denied. Owner or Support Admin permission required.' });
        }
        const boardId = req.body.id?.toString();
        if (!boardId) return res.status(400).json({ message: 'Invalid boardId' });
        const existingBoard = await Board.findOne({ boardId }).lean();
        if (existingBoard) {
            warn('Board-Service', 'Board already exists', { boardId: req.body.boardId }, req ?? null);
            res.status(200).json({ board: existingBoard });
        } else {
            const newBoard = new Board({
                boardId: boardId,
                name: req.body.name || '',
                color: req.body.color || '',
                description: req.body.description || '',
                og_image: req.body.og_image || '',
            });
            await newBoard.save();
            await logAuditTrail({
                workspaceId: req.body.workspaceId?.toString(),
                boardId,
                action: 'Created new Board',
                detail: `Resource ID: ${newBoard._id}`,
                req,
                entityType: 'Board',
                entityId: newBoard._id?.toString(),
                success: true,
                statusCode: 200
            });
            info('Board-Service', 'New board created', { boardId: req.body.id }, req ?? null);
            res.status(200).json({ board: newBoard });
        }
    } catch (err) {
        error('Board-Service', 'Server error', { message: err.message, stack: err.stack }, req ?? null);
        res.status(500).json({ message: 'Server error' });
    }
});

router.get('/', authenticateToken, async (req, res) => {
    try {
        const boardId = req.query.id?.toString();
        if (!boardId) return res.status(400).json({ message: 'Invalid boardId' });
        const existingBoard = await Board.findOne({ boardId }).lean();

        if (existingBoard) {
            info('Board-Service', 'Successfully fetching board detail data', { boardId: req.query.id }, req ?? null);
            res.status(200).json({ board: existingBoard });
        } else {
            warn('Board-Service', 'Failed fetching board detail data', { boardId: req.query.id }, req ?? null);
            res.status(200).json({ message: 'Board not found' });
        }
    } catch (err) {
        error('Board-Service', 'Server error', { message: err.message, stack: err.stack }, req ?? null);
        res.status(500).json({ message: 'Server error' });
    }
});

router.put('/', authenticateToken, async (req, res) => {
    try {
        // Only Support Admin / Owner can update board configuration (label, sync, attributes)
        if (req.user.role !== 'support_admin' && req.user.role !== 'owner') {
            warn('Board-Service', 'Access denied updating board', { userId: req.user.userId, role: req.user.role, boardId: req.body.boardId }, req ?? null);
            return res.status(403).json({ message: 'Access denied. Owner or Support Admin permission required.' });
        }
        const boardId = req.body.boardId?.toString();
        const workspaceId = req.body.workspaceId?.toString();
        if (!boardId || !workspaceId) return res.status(400).json({ message: 'Invalid boardId or workspaceId' });
        
        const existingBoard = await Board.findOne({ boardId }).select('syncData').lean();
        const wasSyncEnabled = existingBoard?.syncData || false;
        const willSyncBeEnabled = req.body.syncData === true || req.body.syncData === 'true';

        const updateData = buildBoardUpdateAllowlist(req.body);
        const result = await Board.updateOne({ boardId }, { $set: updateData }, { upsert: true });

        if (result.matchedCount === 0 && result.upsertedCount === 0) {
            warn('Board-Service', 'Board not found and not created', { boardId: req.body.boardId }, req ?? null);
            return res.status(404).json({ message: 'Board not found' });
        }

        const syncOutcome = await applyBoardSyncDataSideEffects({
            boardId,
            workspaceId,
            wasSyncEnabled,
            willSyncBeEnabled,
            authorization: req.session.Authorization,
            req,
        });

        if (syncOutcome.kind === 'enable_failed') {
            return res.status(500).json(syncOutcome.body);
        }

        const { syncResult } = syncOutcome;

        const updatedBoard = await Board.findOne({ boardId }).lean();

        info('Board-Service', 'Board updated', {
            boardId: req.body.boardId,
            label: req.body.label,
            attributeId: req.body.attribute?.id,
            pdfAttributeId: req.body.pdfAttribute?.id,
            syncData: updatedBoard.syncData,
            syncStatus: updatedBoard.syncStatus,
        }, req ?? null);

        await logAuditTrail({
            workspaceId,
            boardId,
            action: 'Updated Board',
            detail: buildBoardUpdateAuditDetail(req.body),
            req,
            entityType: 'Board',
            entityId: boardId,
            success: true,
        });

        res.status(200).json({
            board: updatedBoard,
            syncResult: syncResult,
        });
    } catch (err) {
        error('Board-Service', 'Server error', { message: err.message, stack: err.stack }, req ?? null);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * @openapi
 * /api/boards/attribute:
 *   get:
 *     tags: [Boards]
 *     summary: Get text/longtext attributes for a board
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: query, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: query, name: boardId, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Filtered board attributes }
 *       404: { description: Attribute not found }
 *       500: { description: Server error }
 */
router.get('/attribute', authenticateToken, async (req, res) => {
    try {
        const attributes = await getBoardAttributes(req.query.workspaceId, req.query.boardId);
        const data = attributes.attribute.filter(item => item.type == "text" || item.type == "longtext");
        if (!data) {
            warn('Board-Service', 'Failed fetching board attribute data', { boardId: req.query.boardId }, req ?? null);
            return res.status(404).json({ message: 'Attribute not found' });
        }
        res.status(attributes.status).json({ attributes: data || [] });
    } catch (err) {
        error('Board-Service', 'Server error', { message: err.message, stack: err.stack }, req ?? null);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * @openapi
 * /api/boards/views-for-qr:
 *   get:
 *     tags: [Boards]
 *     summary: List shareable form/document views (for QR codes)
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: query, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: query, name: boardId, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Shared forms and public documents with their URLs }
 *       500: { description: Server error }
 */
router.get('/views-for-qr', authenticateToken, async (req, res) => {
    try {
        const views = await getAllViews(req.session.Authorization, req.query.workspaceId, req.query.boardId);
        const sharedForms = (views.views || [])
            .filter(item => item.type === 'form' && item.settings?.formSettings?.enabled)
            .map(item => ({
                id: item.id,
                name: item.name,
                url: `https://app.isoplus.online/form/${item.id}`,
                type: item.type
            }));
        let sharedDocuments = [];
        const publicDocumentIds = (views.views || [])
            .filter(item => item.type === 'document')
            .flatMap(item =>
                Object.entries(item.settings?.editorItems || {})
                    .filter(([, entry]) => entry?.public === true)
                    .map(([editorItemKey]) => ({
                        id: editorItemKey,
                        viewId: item.id,
                        type: item.type
                    }))
            );
        
        for (const documentId of publicDocumentIds) {
            const documentValues = await getItemValues(req.query.workspaceId, req.query.boardId, documentId.id);
            if (documentValues && documentValues !== ITEM_DELETED) {
                const name = getValueFromItem(documentValues, 'Name') || getValueFromItem(documentValues, 'Document') || getValueFromItem(documentValues, 'Documents') || getValueFromItem(documentValues, 'Document Title') || getValueFromItem(documentValues, 'Communication Topic');
                const slug = slugify(name) || '';
                const last5 = documentId.id.toString().slice(-5);
                sharedDocuments.push({
                    id: documentId.id,
                    name: name || 'Unnamed',
                    url: `https://app.isoplus.online/p/i${req.query.workspaceId}-${documentId.viewId}/${slug? slug + '-' : ''}${last5}`,
                    type: documentId.type,
                });
            }
        }

        const combined = [...sharedForms, ...sharedDocuments].sort((a, b) =>
            (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' })
        );

        res.status(200).json({ views: combined });
    } catch (err) {
        error('Board-Service', 'Server error', { message: err.message, stack: err.stack }, req ?? null);
        res.status(500).json({ message: 'Server error' });
    }
});

export default router;