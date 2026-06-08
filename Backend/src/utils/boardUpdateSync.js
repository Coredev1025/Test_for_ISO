import { info, warn, error } from './logger.js';
import Board from '../models/Board.js';
import { enableBoardSync, disableBoardSync } from '../services/sync.js';
import { logAuditTrail } from './auditLogger.js';

export async function applyBoardSyncDataSideEffects({
    boardId,
    workspaceId,
    wasSyncEnabled,
    willSyncBeEnabled,
    authorization,
    req,
}) {
    let syncResult = null;

    if (!wasSyncEnabled && willSyncBeEnabled) {
        info(
            'Board-Service',
            'Sync enabled in board configuration, triggering sync job',
            { boardId, workspaceId },
            req ?? null,
        );

        try {
            syncResult = await enableBoardSync(authorization, workspaceId, boardId);

            if (syncResult.success) {
                info(
                    'Board-Service',
                    'Sync job queued successfully',
                    { boardId, workspaceId, jobId: syncResult.jobId },
                    req ?? null,
                );

                await logAuditTrail({
                    workspaceId,
                    boardId,
                    action: 'Enabled Board Sync',
                    detail: `Board sync enabled and validation job queued (Job ID: ${syncResult.jobId})`,
                    req,
                    category: 'Sync',
                    entityType: 'Board',
                    entityId: boardId,
                    success: true,
                });
            } else {
                warn(
                    'Board-Service',
                    'Sync job queue failed',
                    { boardId, workspaceId, reason: syncResult.message },
                    req ?? null,
                );
            }
        } catch (syncErr) {
            error(
                'Board-Service',
                'Failed to enable sync',
                { boardId, workspaceId, error: syncErr.message, stack: syncErr.stack },
                req ?? null,
            );

            await Board.updateOne({ boardId }, { $set: { syncData: false } });

            return {
                kind: 'enable_failed',
                body: {
                    message: 'Board updated but sync enablement failed',
                    error: syncErr.message,
                    board: await Board.findOne({ boardId }).lean(),
                },
            };
        }
    }

    if (wasSyncEnabled && !willSyncBeEnabled) {
        info('Board-Service', 'Sync disabled in board configuration', { boardId, workspaceId }, req ?? null);

        try {
            syncResult = await disableBoardSync(boardId);

            info('Board-Service', 'Sync disabled successfully', { boardId, workspaceId }, req ?? null);

            await logAuditTrail({
                workspaceId,
                boardId,
                action: 'Disabled Board Sync',
                detail: 'Board sync disabled and pending jobs cancelled',
                req,
                category: 'Sync',
                entityType: 'Board',
                entityId: boardId,
                success: true,
            });
        } catch (syncErr) {
            error(
                'Board-Service',
                'Failed to disable sync',
                { boardId, workspaceId, error: syncErr.message, stack: syncErr.stack },
                req ?? null,
            );
        }
    }

    return { kind: 'ok', syncResult };
}

export function buildBoardUpdateAllowlist(body) {
    const ALLOWED_BOARD_FIELDS = [
        'name',
        'color',
        'description',
        'og_image',
        'label',
        'attribute',
        'pdfAttribute',
        'syncData',
        'workspaceId',
    ];
    const updateData = {};
    for (const field of ALLOWED_BOARD_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(body, field)) {
            updateData[field] = body[field];
        }
    }
    return updateData;
}

export function buildBoardUpdateAuditDetail(body) {
    const parts = [];
    if (body.label) parts.push(`Label: ${body.label}`);
    if (body.attribute?.id) parts.push(`Attribute ID: ${body.attribute.id}`);
    if (body.pdfAttribute?.id) parts.push(`PDF Attribute ID: ${body.pdfAttribute.id}`);
    return `Changed Board detail: ${parts.join(', ')}`;
}
