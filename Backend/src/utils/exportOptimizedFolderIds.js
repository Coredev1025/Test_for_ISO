import { getFolder } from '../services/isoplus.js';
import { warn } from './logger.js';

/**
 * Resolve ISO+ folder ids whose names match any segment in a comma-separated folderName string.
 */
export async function getExportFolderIds(folderName, workspaceId, boardId, providedFolders = null) {
    let folders = providedFolders;
    if (!Array.isArray(folders)) {
        try {
            const { folder } = await getFolder(workspaceId, boardId);
            folders = folder || [];
        } catch (err) {
            warn('Export-Service', 'Failed to fetch folders from ISO+ API (falling back to empty)', { err, workspaceId, boardId });
            return [];
        }
    }

    const folderNames = folderName.toLowerCase().split(',').map(n => n.trim());
    return folders
        .filter(f => f.name && folderNames.some(name => f.name.toLowerCase().includes(name)))
        .map(f => f.id);
}
