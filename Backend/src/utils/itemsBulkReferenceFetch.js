import Item from '../models/Item.js';
import { info, warn } from '../utils/logger.js';

/**
 * Bulk-fetch reference items by itemId within a workspace (optionally crossing boards).
 */
export const bulkFetchReferenceItemsFromDB = async (workspaceId, boardId, itemIds) => {
    if (!itemIds || itemIds.length === 0) return new Map();

    const uniqueIds = [...new Set(itemIds.filter(Boolean).map(id => {
        if (typeof id === 'object' && id.id) return id.id.toString();
        if (typeof id === 'object' && id) return id.toString();
        return id?.toString();
    }).filter(Boolean))];

    if (uniqueIds.length === 0) return new Map();

    let items = await Item.find({
        workspaceId,
        boardId,
        itemId: { $in: uniqueIds }
    }).lean();

    const itemMap = new Map();
    for (const item of items) {
        itemMap.set(item.itemId, item);
    }

    const sameBoardCount = items.length;

    const foundIds = new Set(items.map(i => i.itemId));
    const missingIds = uniqueIds.filter(id => !foundIds.has(id));

    let crossBoardCount = 0;
    if (missingIds.length > 0) {
        const crossBoardItems = await Item.find({
            workspaceId,
            itemId: { $in: missingIds }
        }).lean();

        for (const item of crossBoardItems) {
            if (!itemMap.has(item.itemId)) {
                itemMap.set(item.itemId, item);
                crossBoardCount++;
            }
        }

        const stillMissingIds = missingIds.filter(id => !itemMap.has(id));
        if (stillMissingIds.length > 0 && stillMissingIds.length <= 5) {
            warn('Items-Service', 'Reference items not found in database', {
                missingCount: stillMissingIds.length,
                missingIds: stillMissingIds.slice(0, 5)
            });
        } else if (stillMissingIds.length > 5) {
            warn('Items-Service', 'Reference items not found in database', {
                missingCount: stillMissingIds.length,
                sampleMissingIds: stillMissingIds.slice(0, 3)
            });
        }
    }

    info('Items-Service', 'Bulk fetch reference items completed', {
        requested: uniqueIds.length,
        foundInSameBoard: sameBoardCount,
        foundInOtherBoards: crossBoardCount,
        totalFound: itemMap.size
    });

    return itemMap;
};
