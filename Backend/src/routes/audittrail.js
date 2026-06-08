import express from 'express';
import { authenticateToken } from '../middleware/auth.js';
import AuditTrail from '../models/AuditTrail.js';
import { info, error } from '../utils/logger.js';

const router = express.Router();

/**
 * @openapi
 * /api/audit:
 *   get:
 *     tags: [Audit]
 *     summary: List audit-trail entries for a workspace (paginated)
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: query, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: query, name: page, schema: { type: integer, default: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 50, maximum: 200 } }
 *       - { in: query, name: sortBy, schema: { type: string, enum: [createdAt, updatedAt, action, userEmail], default: createdAt } }
 *       - { in: query, name: sortOrder, schema: { type: string, enum: [asc, desc], default: desc } }
 *     responses:
 *       200:
 *         description: Paginated audit-trail entries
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
 *       400: { description: Invalid workspaceId }
 *       500: { description: Server error }
 *   post:
 *     tags: [Audit]
 *     summary: Create an audit-trail entry
 *     description: userEmail and userIp are taken from the authenticated session/request.
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [workspaceId, action]
 *             properties:
 *               workspaceId: { type: string }
 *               action: { type: string }
 *               detail: { type: string }
 *     responses:
 *       201: { description: Audit trail created }
 *       400: { description: Validation error }
 */
router.get('/', authenticateToken, async (req, res) => {
    try {
        const workspaceId = req.query.workspaceId?.toString();
        if (!workspaceId) return res.status(400).json({ message: 'Invalid workspaceId' });
        
        // Add pagination to reduce memory usage
        const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
        const skip = (page - 1) * limit;
        
        // Add sorting (default: newest first)
        const ALLOWED_SORT_FIELDS = ['createdAt', 'updatedAt', 'action', 'userEmail'];
        const rawSortBy = req.query.sortBy?.toString();
        const sortBy = ALLOWED_SORT_FIELDS.includes(rawSortBy) ? rawSortBy : 'createdAt';
        const sortOrder = req.query.sortOrder === 'asc' ? 1 : -1;
        const sort = { [sortBy]: sortOrder };
        
        const [total, auditTrails] = await Promise.all([
            AuditTrail.countDocuments({ workspaceId }),
            AuditTrail.find({ workspaceId })
                .sort(sort)
                .skip(skip)
                .limit(limit)
                .lean() // Use lean() for better performance
        ]);
        
        info('AuditTrail-Service', 'Audit trails fetched successfully', { 
            count: auditTrails.length, 
            total,
            page,
            limit 
        }, req ?? null);
        
        res.json({
            items: auditTrails,
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit) || 1
        });
    } catch (err) {
        error('AuditTrail-Service', 'Error fetching audit trails', { err }, req);
        res.status(500).json({ message: err.message });
    }
});

router.post('/', authenticateToken, async (req, res) => {
    const auditTrail = new AuditTrail({
        workspaceId: req.body.workspaceId?.toString(),
        action: req.body.action?.toString(),
        detail: req.body.detail?.toString(),
        userEmail: req.user.email,
        userIp: req.ip?.split(':').pop()
    });

    try {
        const newAuditTrail = await auditTrail.save();
        info('AuditTrail-Service', 'New Audit trail created', { auditTrailId: newAuditTrail._id }, req ?? null);
        res.status(201).json(newAuditTrail);
    } catch (err) {
        error('AuditTrail-Service', 'Error creating new Audit trail', { err, body: req.body }, req);
        res.status(400).json({ message: err.message });
    }
});

/**
 * @openapi
 * /api/audit/{id}:
 *   put:
 *     tags: [Audit]
 *     summary: Update an audit-trail entry
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [workspaceId]
 *             properties:
 *               workspaceId: { type: string }
 *               action: { type: string }
 *               detail: { type: string }
 *               userEmail: { type: string }
 *               userIp: { type: string }
 *     responses:
 *       200: { description: Updated audit trail }
 *       400: { description: Invalid id or workspaceId }
 *       404: { description: AuditTrail not found }
 */
router.put('/:id', authenticateToken, async (req, res) => {
    try {
        const id = req.params.id?.toString();
        const workspaceId = req.body.workspaceId?.toString();
        if (!id || !workspaceId) return res.status(400).json({ message: 'Invalid id or workspaceId' });
        const auditTrail = await AuditTrail.findOne({ _id: id, workspaceId });
        if (!auditTrail) {
            return res.status(404).json({ message: 'AuditTrail not found' });
        }

        auditTrail.action = req.body.action?.toString() || auditTrail.action;
        auditTrail.detail = req.body.detail?.toString() || auditTrail.detail;
        auditTrail.userEmail = req.body.userEmail?.toString() || auditTrail.userEmail;
        auditTrail.userIp = req.body.userIp?.toString() || auditTrail.userIp;

        const updatedAuditTrail = await auditTrail.save();
        info('AuditTrail-Service', 'Audit trail updated', { auditTrailId: updatedAuditTrail._id }, req ?? null);
        res.json(updatedAuditTrail);
    } catch (err) {
        error('AuditTrail-Service', 'Error updating Audit trail', { err, params: req.params, body: req.body }, req);
        res.status(400).json({ message: err.message });
    }
});

export default router;