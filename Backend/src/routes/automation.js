import express from 'express';
import axios from 'axios';
import { authenticateToken } from '../middleware/auth.js';
import { v4 as uuidv4 } from 'uuid';
import { info, error, warn, debug } from '../utils/logger.js';
import { getAutomation, updateAutomation } from '../services/isoplus.js';
import {
    toSafeIsoplusApiPathSegment as isoSeg,
    ISOPLUS_LEGACY_API_ORIGIN,
} from '../utils/isoplusApiPathSafe.js';
import { sanitizeForLog } from '../utils/logInjectionSafe.js';

const SAFE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function assertSafeId(value, fieldName) {
    if (typeof value !== 'string' || !SAFE_ID_PATTERN.test(value)) {
        const err = new Error(`Invalid ${fieldName} format`);
        err.statusCode = 400;
        throw err;
    }
    return value;
}

function rewriteWorkflowWebhookUrl(workflow, workspaceId, boardId, automationIdForLog, req) {
    if (!workflow.config || !workflow.config.url) {
        return workflow;
    }
    let updatedUrl = workflow.config.url;
    const urlPattern = /https?:\/\/([^\/]+)\/api\/([^\/]+)\/([^\/]+)\/([^\/\?]+)/;
    const match = updatedUrl.match(urlPattern);
    if (match) {
        if (process.env.BACKEND_URL) {
            const backendUrl = match[1];
            const apiPath = match[2];
            const currentWorkspaceId = match[3];
            const currentBoardId = match[4];
            const backendUrlWithoutProtocol = process.env.BACKEND_URL.replace(/^https?:\/\//, '');
            updatedUrl = updatedUrl.replace(
                new RegExp(`${backendUrl}/api/${apiPath}/${currentWorkspaceId}/${currentBoardId}`),
                `${backendUrlWithoutProtocol}/api/${apiPath}/${isoSeg(workspaceId, 'workspaceId')}/${isoSeg(boardId, 'boardId')}`
            );
        } else {
            warn('Automation-Service', 'BACKEND_URL not found in your environment variables', sanitizeForLog({ workspaceId, boardId, automationId: automationIdForLog }), req ?? null);
        }
    }
    return {
        ...workflow,
        config: {
            ...workflow.config,
            url: updatedUrl
        }
    };
}

const router = express.Router();

/**
 * @openapi
 * /api/automation/{workspaceId}/{boardId}:
 *   get:
 *     tags: [Automation]
 *     summary: Get automations for a board
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: List of automations }
 *   post:
 *     tags: [Automation]
 *     summary: Create an automation on a board (owner/support admin only)
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             description: ISO+ automation definition (name, workflow, etc.)
 *     responses:
 *       200: { description: Created automation (from ISO+) }
 *       403: { description: Owner or Support Admin permission required }
 *       500: { description: Failed to create automation }
 */
router.get('/:workspaceId/:boardId', authenticateToken, async (req, res) => {
    const automation = await getAutomation(req.params.workspaceId, req.params.boardId, req.session.Authorization);
    res.json(automation);
});

router.post('/:workspaceId/:boardId', authenticateToken, async (req, res) => {
    try {
        // Only Support Admin / Owner can create automations via the portal
        if (req.user.role !== 'owner' && req.user.role !== 'support_admin') {
            return res.status(403).json({ message: 'Access denied. Owner or Support Admin permission required.' });
        }

        const safeWorkspaceId = assertSafeId(req.params.workspaceId, 'workspaceId');
        const safeBoardId = assertSafeId(req.params.boardId, 'boardId');

        const automation = req.body;
        let automationId = uuidv4();
        const existingAutomation = await getAutomation(safeWorkspaceId, safeBoardId, req.session.Authorization);
        if (existingAutomation) {
            let existingAutomationIndex = existingAutomation.findIndex(a => a.id === automationId);
            while (existingAutomationIndex >= 0) {
                automationId = uuidv4();
                existingAutomationIndex = existingAutomation.findIndex(a => a.id === automationId);
            }
        }
        const safeAutomationId = assertSafeId(automationId, 'automationId');

        const automationPayload = {
            ...automation,
            id: safeAutomationId,
        };

        const response = await axios({
            method: 'put',
            baseURL: ISOPLUS_LEGACY_API_ORIGIN,
            url: `/api/${encodeURIComponent(safeWorkspaceId)}/automations/${encodeURIComponent(safeAutomationId)}`,
            data: automationPayload,
            maxRedirects: 0,
            headers: {
                'Authorization': `Bearer ${req.session.Authorization}`
            }
        });

        info('Automation-Service', 'Automation created via ISO+ API', sanitizeForLog({ workspaceId: safeWorkspaceId, boardId: safeBoardId, automationId: safeAutomationId }), req ?? null);
        res.json(response.data);
    } catch (err) {
        error('Automation-Service', 'Failed to create automation', sanitizeForLog({ err, workspaceId: req.params.workspaceId, boardId: req.params.boardId }), req);
        res.status(err.statusCode || 500).json({ error: 'Failed to update data', message: err.message });
    }
});

async function runPortalAutomationBulkUpdate(automation, workspaceId, boardId, authorization, req) {
    const updatedAutomations = [];
    for (const automationItem of automation) {
        const updatedAutomation = { ...automationItem };
        const needsUpdate = automationItem.name.startsWith('Portal - ');

        if (needsUpdate) {
            debug('Automation-Service', 'Automation requires URL update', sanitizeForLog({ name: automationItem.name, automationId: updatedAutomation.id }), req ?? null);
        }

        if (needsUpdate && updatedAutomation.workflow && Array.isArray(updatedAutomation.workflow)) {
            updatedAutomation.workflow = updatedAutomation.workflow.map((workflow) =>
                rewriteWorkflowWebhookUrl(workflow, workspaceId, boardId, updatedAutomation.id, req)
            );
        }

        if (!needsUpdate) {
            continue;
        }

        const result = await updateAutomation(workspaceId, boardId, automationItem.id, updatedAutomation, authorization);
        if (result) {
            info('Automation-Service', 'Automation updated', sanitizeForLog({ workspaceId, boardId, automationId: updatedAutomation.id }), req ?? null);
            updatedAutomations.push(result);
        } else {
            error('Automation-Service', 'Failed to update Automation', sanitizeForLog({ workspaceId, boardId, automationId: updatedAutomation.id }), req ?? null);
        }
    }
    return updatedAutomations;
}

/**
 * @openapi
 * /api/automation/{workspaceId}/{boardId}:
 *   put:
 *     tags: [Automation]
 *     summary: Bulk-update portal-managed automations on a board (owner/support admin only)
 *     description: Rewrites webhook URLs of automations named "Portal - ..." to the current backend.
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Updated automations }
 *       403: { description: Owner or Support Admin permission required }
 *       404: { description: Automation not found }
 *       500: { description: Failed to update Automations }
 */
router.put('/:workspaceId/:boardId', authenticateToken, async (req, res) => {
    // Only Support Admin / Owner can update portal automations
    if (req.user.role !== 'owner' && req.user.role !== 'support_admin') {
        return res.status(403).json({ message: 'Access denied. Owner or Support Admin permission required.' });
    }
    const { workspaceId, boardId } = req.params;
    const automation = await getAutomation(workspaceId, boardId, req.session.Authorization);
    if (!automation) {
        res.status(404).json({ error: 'Automation not found' });
        return;
    }
    
    try {
        const updatedAutomations = await runPortalAutomationBulkUpdate(
            automation,
            workspaceId,
            boardId,
            req.session.Authorization,
            req
        );
        res.status(200).json(updatedAutomations);
    } catch (err) {
        error('Automation-Service', 'Failed to update Automations', sanitizeForLog({ err, workspaceId, boardId }), req);
        res.status(500).json({ error: 'Failed to update Automations' });
    }
});

export default router;