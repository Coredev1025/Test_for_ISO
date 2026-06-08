import Loki from 'lokijs';
import { sanitizeToPlainText } from '../utils/sanitizeHtmlSafe.js';
import he from 'he';
import { tokenizeString } from '../utils/dynamicLinking.js';
import got from 'got';
import { getAllViews, getAutomation, getBoard, updateAutomation } from './isoplus.js';
import { toSafeIsoplusApiPathSegment as isoSeg } from '../utils/isoplusApiPathSafe.js';
import { sanitizeForLog } from '../utils/logInjectionSafe.js';

function trimTokenParts(parts) {
    return parts.map((x) => x.replace(/\s+/g, ' ').trim());
}

function sanitizeTemplateText(raw) {
    return he.decode(sanitizeToPlainText(raw));
}

function extractLinksFromText(text) {
    const links = [];
    let pos = 0;
    while (pos < text.length) {
        const open = text.indexOf('{{', pos);
        if (open === -1) break;
        const close = text.indexOf('}}', open + 2);
        if (close === -1) break;
        const inner = text.slice(open + 2, close);
        const originalMatch = text.slice(open, close + 2);
        const [label, targetBoardName, targetName] = trimTokenParts(
            tokenizeString(sanitizeTemplateText(inner))
        );
        links.push({ label, targetBoardName, targetName, originalMatch });
        pos = close + 2;
    }
    return links;
}

function applyLinkToAutomationTemplateItems(workflow, link, destination) {
    for (let index = 0; index < workflow.length; index++) {
        const value = workflow[index];
        if (!value?.config?.templateItemValues) continue;
        const templateItemValues = value.config.templateItemValues;
        for (let tIdx = 0; tIdx < templateItemValues.length; tIdx++) {
            const templateItemValue = templateItemValues[tIdx];
            if (templateItemValue.data.includes(link.originalMatch)) {
                templateItemValue.data = templateItemValue.data.replace(
                    link.originalMatch,
                    `<a href="${destination.selfLink}">${link.label}</a>`
                );
                workflow[index].config.templateItemValues[tIdx] = templateItemValue;
            }
        }
    }
}

function applyLinkToAutomationWorkflowText(workflow, link, destination) {
    for (let index = 0; index < workflow.length; index++) {
        const value = workflow[index];
        if (value?.config?.text?.includes(link.originalMatch)) {
            value.config.text = value.config.text.replace(
                link.originalMatch,
                `<a href="${destination.selfLink}">${link.label}</a>`
            );
            workflow[index] = value;
        }
    }
}

class DynamicLinkingService {
    async _processBoardForLinking(workspaceId, board) {
        const boardId = board.id;

        const resultViews = await getAllViews(this.authorization, workspaceId, boardId);
        const paginateViews = resultViews.views;
        console.log({
            phase: 'board-views-scan',
            viewCount: paginateViews.length,
            boardName: sanitizeForLog(board.name),
        });

        for await (const view of paginateViews) {
            this.destinations.insert({
                boardName: board.name,
                name: view.name,
                selfLink: `${this.host}/b/${isoSeg(boardId, 'boardId')}/${isoSeg(view.folder_id, 'folderId')}?view=${isoSeg(view.id, 'viewId')}`
            });
            if (view.type === 'form' && view.settings?.formSettings?.enabled) {
                this.destinations.insert({
                    boardName: board.name,
                    name: `public ${view.name}`,
                    selfLink: `${this.host}/form/${isoSeg(view.id, 'viewId')}`
                });
            }
        }

        const paginateItems = await this.api().paginate.all(`workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/items`, {
            searchParams: { limit: 50, sort_by: 'created_at', sort_direction: 'desc', ['expand[]']: 'values' },
            pagination: { transform: (res) => JSON.parse(res.body).data }
        }).catch(err => {
            console.error({
                phase: 'fetch-board-items-failed',
                boardName: sanitizeForLog(board.name),
                message: sanitizeForLog(err.message),
            });
            throw new Error(`Failed to fetch items: ${sanitizeForLog(err.message)}`);
        });

        console.log({
            phase: 'board-items-scan',
            itemCount: paginateItems.length,
            boardName: sanitizeForLog(board.name),
        });
        for await (const item of paginateItems) {
            this._indexItemValues(item, boardId, board.name);
        }

        const paginateAutomations = await getAutomation(workspaceId, boardId, this.authorization);
        for await (const automation of paginateAutomations) {
            this._indexAutomationLinks(automation, boardId);
        }
    }

    _indexItemValues(item, boardId, boardName) {
        for (const value of item.values) {
            const textAttributeValue = value.data;
            if (typeof textAttributeValue !== 'string') continue;
            this.destinations.insert({
                name: textAttributeValue,
                boardName,
                selfLink: `${this.host}/b/${isoSeg(boardId, 'boardId')}/${isoSeg(item.folder_id, 'folderId')}/${isoSeg(item.id, 'itemId')}`
            });
            const links = extractLinksFromText(textAttributeValue);
            if (links.length > 0) {
                this.sources.insert({ boardId, item, value, links });
            }
        }
    }

    _indexAutomationWorkflowValue(value, boardId, automation) {
        if (value.config.text) {
            const links = extractLinksFromText(value.config.text);
            if (links.length > 0) {
                this.sources.insert({ boardId, item: automation, value, links, automation: true, templateItemValues: false });
            }
        }
        if (value.config.templateItemValues) {
            for (const templateItemValue of value.config.templateItemValues) {
                const links = extractLinksFromText(templateItemValue.data);
                if (links.length > 0) {
                    this.sources.insert({ boardId, item: automation, value, links, automation: true, templateItemValues: true });
                }
            }
        }
    }

    _indexAutomationLinks(automation, boardId) {
        for (const value of automation.workflow) {
            if (!value?.config) continue;
            this._indexAutomationWorkflowValue(value, boardId, automation);
        }
    }

    constructor(authorization, host) {
        if (!authorization || typeof authorization !== 'string') {
            throw new Error('Invalid authorization parameter. Expected a string authorization token.');
        }

        if (!host || typeof host !== 'string') {
            throw new Error('Invalid host parameter. Expected a string host URL.');
        }

        this.host = host.endsWith('/') ? host.slice(0, -1) : host;
        this.authorization = authorization.startsWith('Bearer ') ? authorization : `Bearer ${authorization}`;

        console.log({ phase: 'dynamic-linking-service-init', host: sanitizeForLog(this.host) });

        this.db = new Loki('entries');
        this.sources = this.db.addCollection('links');
        this.destinations = this.db.addCollection('items', { indices: ['boardName', 'name'] });
        this.api = () => {
            return got.extend({
                prefixUrl: `${this.host}/api/v2/`,
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `${this.authorization}`
                }
            });
        };
    }

    async main(workspaceId, update) {
        try {
            if (!workspaceId || typeof workspaceId !== 'string') {
                throw new Error('Invalid workspaceId parameter. Expected a string workspace ID.');
            }

            if (workspaceId.includes('http') || workspaceId.includes('://')) {
                throw new Error(`Invalid workspaceId: "${sanitizeForLog(workspaceId)}". Expected a workspace ID, not a full URL.`);
            }

            console.log({
                phase: 'dynamic-linking-start',
                host: sanitizeForLog(this.host),
                workspaceId: sanitizeForLog(workspaceId),
            });

            const resultBoards = await getBoard(this.authorization, workspaceId);
            const boards = resultBoards.board;

            console.log({ phase: 'board-list-scan', boardCount: boards.length });

            const fetchingItems = boards.map(async board => {
                try {
                    await this._processBoardForLinking(workspaceId, board);
                } catch (boardError) {
                    console.error({
                        phase: 'board-processing-error',
                        boardName: sanitizeForLog(board?.name || 'unknown'),
                        message: sanitizeForLog(boardError instanceof Error ? boardError.message : String(boardError)),
                    });
                }
            });

            await Promise.all(fetchingItems);
            let totalLinksCreated = [];
            await Promise.all(this.sources.chain().data().map(async source => {
                try {
                    let _originItem = `${this.host}/b/${isoSeg(source.boardId, 'boardId')}/${isoSeg(source.item.folder_id, 'folderId')}/${isoSeg(source.item.id, 'itemId')}`;
                    const linksCreated = [];

                    if (source && source?.automation) {
                        _originItem = `${this.host}/b/${isoSeg(source.boardId, 'boardId')}/?automations=true&t=manage&aid=${isoSeg(source.item.id, 'itemId')}`;
                    }

                    source.links.forEach(link => {
                        const destination = this.destinations.findOne({ name: link.targetName, boardName: link.targetBoardName });

                        if (!destination) {
                            if (!update) {
                                console.warn({
                                    phase: 'link-destination-missing',
                                    originItem: sanitizeForLog(_originItem),
                                    template: sanitizeForLog(he.decode(link.originalMatch)),
                                });
                            }
                            return;
                        }
                        if (source && source?.automation) {
                            if (source?.templateItemValues) {
                                applyLinkToAutomationTemplateItems(source.item.workflow, link, destination);
                            } else {
                                applyLinkToAutomationWorkflowText(source.item.workflow, link, destination);
                            }
                        } else {
                            source.value.data = source.value.data.replace(link.originalMatch, `<a href="${destination.selfLink}">${link.label}</a>`);
                        }
                        linksCreated.push(destination.selfLink);
                        totalLinksCreated.push({ link, originItem: _originItem, originalMatch: link.originalMatch });
                    });

                    if (linksCreated.length > 0) {
                        if (update) {
                            if (source && source?.automation) {
                                updateAutomation(workspaceId, source.boardId, source.item.id, source.item, this.authorization);
                            } else {
                                this.api().put(`workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(source.boardId, 'boardId')}/items/${isoSeg(source.item.id, 'itemId')}`, {
                                    json: {
                                        "values": [{
                                            attribute_id: source.value.attribute_id,
                                            data: source.value.data
                                        }],
                                    }
                                });
                            }
                        }
                    }
                } catch (sourceError) {
                    console.error({
                        phase: 'source-processing-error',
                        message: sanitizeForLog(sourceError instanceof Error ? sourceError.message : String(sourceError)),
                    });
                }
            }));
            return totalLinksCreated;
        } catch (error) {
            console.error({
                phase: 'dynamic-linking-main-error',
                message: sanitizeForLog(error instanceof Error ? error.message : String(error)),
            });
            throw error;
        }
    }
}

export default DynamicLinkingService;
