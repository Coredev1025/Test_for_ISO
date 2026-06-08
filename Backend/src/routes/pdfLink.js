import express from 'express';
import PDFLink from '../models/PDFLink.js';
import { info, error } from '../utils/logger.js';

const router = express.Router();

/**
 * @openapi
 * /api/pdf-links:
 *   get:
 *     tags: [PDF Links]
 *     summary: List PDF links for a workspace
 *     security: []
 *     parameters:
 *       - { in: query, name: workspaceId, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Array of PDF links }
 *       400: { description: Invalid workspaceId }
 *       500: { description: Server error }
 *   post:
 *     tags: [PDF Links]
 *     summary: Create a PDF link
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [itemId, workspaceId, pdfLink]
 *             properties:
 *               itemId: { type: string }
 *               workspaceId: { type: string }
 *               pdfLink: { type: string }
 *               SignatureStatus: { type: string }
 *               type: { type: string }
 *               createdBy: { type: string }
 *     responses:
 *       201: { description: PDF link created }
 *       400: { description: Validation error }
 *   put:
 *     tags: [PDF Links]
 *     summary: Soft-delete a PDF link (marks isDeleted)
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [workspaceId, itemId, pdfLink]
 *             properties:
 *               workspaceId: { type: string }
 *               itemId: { type: string }
 *               pdfLink: { type: string }
 *     responses:
 *       200: { description: PDF link marked deleted }
 *       400: { description: Invalid input }
 *       404: { description: PDF not found }
 *       500: { description: Server error }
 */
router.get('/', async (req, res) => {
    try {
        const workspaceId = req.query.workspaceId?.toString();
        if (!workspaceId) return res.status(400).json({ message: 'Invalid workspaceId' });
        const pdfLinks = await PDFLink.find({ workspaceId });
        info('PDFLink-Service', 'PDF links fetched', { workspaceId, count: pdfLinks.length }, req ?? null);
        res.json(pdfLinks);
    } catch (err) {
        error('PDFLink-Service', 'Failed to fetch PDF links', { err }, req);
        res.status(500).json({ message: err.message });
    }
});

/**
 * @openapi
 * /api/pdf-links/{id}:
 *   get:
 *     tags: [PDF Links]
 *     summary: List PDF links for a specific item
 *     security: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string }, description: Item ID }
 *       - { in: query, name: workspaceId, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Array of PDF links for the item }
 *       400: { description: Invalid workspaceId or itemId }
 *       500: { description: Server error }
 */
router.get('/:id', async (req, res) => {
    try {
        const workspaceId = req.query.workspaceId?.toString();
        const itemId = req.params.id?.toString();
        if (!workspaceId || !itemId) return res.status(400).json({ message: 'Invalid workspaceId or itemId' });
        const pdfLinks = await PDFLink.find({ workspaceId, itemId });
        info('PDFLink-Service', 'PDF links fetched by item', { workspaceId, itemId, count: pdfLinks.length }, req ?? null);
        res.json(pdfLinks);
    } catch (err) {
        error('PDFLink-Service', 'Failed to fetch PDF links by item', { err }, req);
        res.status(500).json({ message: err.message });
    }
});

router.post('/', async (req, res) => {
    const pdfLink = new PDFLink({
        itemId: req.body.itemId?.toString(),
        workspaceId: req.body.workspaceId?.toString(),
        pdfLink: req.body.pdfLink?.toString(),
        SignatureStatus: req.body.SignatureStatus?.toString(),
        type: req.body.type?.toString(),
        createdBy: req.body.createdBy?.toString() || "xxx"
    });

    try {
        const newPDFLink = await pdfLink.save();
        info('PDFLink-Service', 'PDF link created', { pdfLinkId: newPDFLink._id, workspaceId: newPDFLink.workspaceId, itemId: newPDFLink.itemId }, req ?? null);
        res.status(201).json(newPDFLink);
    } catch (err) {
        error('PDFLink-Service', 'Failed to create PDF link', { err, body: req.body }, req);
        res.status(400).json({ message: err.message });
    }
});

router.put('/', async (req, res) => {
    try {
        const workspaceId = req.body.workspaceId?.toString();
        const itemId = req.body.itemId?.toString();
        const pdfLinkStr = req.body.pdfLink?.toString();
        if (!workspaceId || !itemId || !pdfLinkStr) return res.status(400).json({ message: 'Invalid input' });
        const pdfLink = await PDFLink.findOne({ itemId, workspaceId, pdfLink: pdfLinkStr });
        if (!pdfLink) {
            return res.status(404).json({ message: 'PDF not found' });
        }

        pdfLink.isDeleted = true;

        const updatedPDFLink = await pdfLink.save();
        info('PDFLink-Service', 'PDF link marked deleted', { pdfLinkId: updatedPDFLink._id, workspaceId, itemId }, req ?? null);
        res.json(updatedPDFLink);
    } catch (err) {
        error('PDFLink-Service', 'Failed to update PDF link', { err, body: req.body }, req);
        res.status(500).json({ message: err.message });
    }
});

export default router;