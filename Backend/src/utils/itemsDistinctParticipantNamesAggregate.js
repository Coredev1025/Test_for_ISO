import Item from '../models/Item.js';

/**
 * Distinct participant names from items in 📋 Participants Intake (aggregation).
 */
export async function aggregateDistinctParticipantsFromParticipantsIntake(
    workspaceId,
    boardId,
    getFolderIds,
    participantFlatDataFieldName,
) {
    const pipeline = [];
    const baseMatch = { workspaceId, boardId };
    const folderIds = await getFolderIds('📋 Participants Intake', workspaceId, boardId);
    if (folderIds?.length > 0) {
        baseMatch.folderId = { $in: folderIds };
    }
    pipeline.push({ $match: baseMatch });
    pipeline.push({
        $addFields: {
            participantName: { $ifNull: [`$data.${participantFlatDataFieldName}`, null] },
        },
    });
    pipeline.push({
        $match: {
            participantName: { $ne: null, $ne: '', $exists: true },
        },
    });
    pipeline.push({ $group: { _id: '$participantName' } });
    pipeline.push({ $project: { _id: 0, participant: '$_id' } });
    pipeline.push({ $sort: { participant: 1 } });

    const result = await Item.aggregate(pipeline, {
        allowDiskUse: true,
        batchSize: 1000,
        maxTimeMS: 30000,
    });

    return result.map((r) => r.participant).filter((p) => p && String(p).trim() !== '');
}
