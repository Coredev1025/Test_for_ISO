import mongoose from 'mongoose';
import { toSafeMongoScalar } from './mongoQuerySafe.js';

const OPTIONAL_FILE_ATTRIBUTES = [
    'Invoice File URL',
    'Invoice PDF Link',
    'Generated Invoice File URL',
    'Generated Invoice Link',
];

export function resolveInvoiceIssuedValue(status) {
    const normalizedStatus = typeof status === 'string' ? status.toLowerCase() : null;
    if (normalizedStatus === 'invoiced') return true;
    if (normalizedStatus === 'pending' || normalizedStatus === 'not invoiced') return false;
    return undefined;
}

function createFlatDataAttributeUpdater(item) {
    let changed = false;

    const updateAttribute = (attributeName, newData) => {
        const currentData = item.data[attributeName];
        const nextData = typeof newData === 'function' ? newData(currentData) : newData;
        if (nextData !== undefined && nextData !== currentData) {
            item.data[attributeName] = nextData;
            changed = true;
            return true;
        }
        return false;
    };

    return { updateAttribute, isChanged: () => changed };
}

function applyOptionalInvoiceFileAttributes(updateAttribute, fileUrl, meta) {
    const { itemId, workspaceId, boardId, info, req } = meta;
    let fileAttrUpdated = false;
    for (let i = 0; i < OPTIONAL_FILE_ATTRIBUTES.length; i++) {
        if (updateAttribute(OPTIONAL_FILE_ATTRIBUTES[i], fileUrl)) fileAttrUpdated = true;
    }
    if (!fileAttrUpdated) {
        info('Items-Service', 'No matching attribute found for invoice file URL', {
            itemId,
            workspaceId,
            boardId,
        }, req ?? null);
    }
}

async function updateOneItemInvoiceStatus(deps) {
    const {
        workspaceId,
        boardId,
        itemId,
        invoiceIssuedValue,
        invoiceNumber,
        fileUrl,
        Item,
        info,
        error,
        req,
        invalidateCacheForItem,
        invalidateMSCacheForItem,
    } = deps;

    try {
        const safeWorkspaceId = toSafeMongoScalar(workspaceId, 'workspaceId');
        const safeBoardId = toSafeMongoScalar(boardId, 'boardId');
        const safeItemId = toSafeMongoScalar(itemId, 'itemId');

        const item = await Item.findOne(
            mongoose.sanitizeFilter({
                workspaceId: safeWorkspaceId,
                boardId: safeBoardId,
                itemId: safeItemId,
            }),
        );
        if (!item) {
            return { itemId: safeItemId, updated: false, reason: 'ITEM_NOT_FOUND' };
        }
        if (!item.data || typeof item.data !== 'object') {
            return { itemId: safeItemId, updated: false, reason: 'NO_DATA_ON_ITEM' };
        }

        const { updateAttribute, isChanged } = createFlatDataAttributeUpdater(item);

        if (invoiceIssuedValue !== undefined) {
            updateAttribute('Invoice Issued and Sent', invoiceIssuedValue);
        }
        if (invoiceNumber) {
            updateAttribute('Generated Invoice Number', invoiceNumber);
        }
        if (fileUrl) {
            applyOptionalInvoiceFileAttributes(updateAttribute, fileUrl, {
                itemId: safeItemId,
                workspaceId: safeWorkspaceId,
                boardId: safeBoardId,
                info,
                req,
            });
        }

        if (!isChanged()) {
            return { itemId: safeItemId, updated: false, reason: 'NO_CHANGES_REQUIRED' };
        }

        item.markModified('data');
        await item.save();
        invalidateCacheForItem(safeWorkspaceId, safeBoardId, safeItemId);
        invalidateMSCacheForItem(safeWorkspaceId, safeBoardId, safeItemId);
        return { itemId: safeItemId, updated: true };
    } catch (itemErr) {
        error(
            'Items-Service',
            'Failed to update invoice status for item',
            {
                message: itemErr.message,
                itemId: itemId ?? '',
                workspaceId,
                boardId,
            },
            req ?? null,
        );
        return { itemId, updated: false, reason: 'UPDATE_FAILED', error: itemErr.message };
    }
}

function countUpdated(results) {
    let n = 0;
    for (let i = 0; i < results.length; i++) {
        if (results[i].updated) n++;
    }
    return n;
}

/**
 * Applies invoice-status / invoice-number / PDF link updates to SaH invoice items.
 */
export async function executeInvoiceStatusesUpdateBatch(ctx) {
    const {
        workspaceId,
        boardId,
        itemIds,
        invoiceNumber,
        status,
        fileUrl,
        Item,
        info,
        error,
        invalidateCacheForItem,
        invalidateMSCacheForItem,
        req,
    } = ctx;

    const invoiceIssuedValue = resolveInvoiceIssuedValue(status);
    const results = [];

    for (let i = 0; i < itemIds.length; i++) {
        const itemId = itemIds[i];
        const row = await updateOneItemInvoiceStatus({
            workspaceId,
            boardId,
            itemId,
            invoiceIssuedValue,
            invoiceNumber,
            fileUrl,
            Item,
            info,
            error,
            req,
            invalidateCacheForItem,
            invalidateMSCacheForItem,
        });
        results.push(row);
    }

    const updatedCount = countUpdated(results);

    info('Items-Service', 'Invoice statuses updated', {
        workspaceId,
        boardId,
        updatedCount,
        failedCount: results.length - updatedCount,
    }, req ?? null);

    return {
        updatedCount,
        failedCount: results.length - updatedCount,
        results,
    };
}
