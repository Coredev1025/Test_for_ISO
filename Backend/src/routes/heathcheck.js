import express from 'express';

const router = express.Router();

/**
 * @openapi
 * /api/healthcheck:
 *   get:
 *     tags: [System]
 *     summary: Health check
 *     description: Returns 200 when the API is up. No authentication required.
 *     security: []
 *     responses:
 *       200:
 *         description: Service is healthy
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: OK
 */
router.get('/', (_req, res) => {
    res.status(200).json({ status: 'OK' });
});

export default router;