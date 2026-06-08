import express from 'express';
import { info, error, warn } from '../utils/logger.js';
import fs from 'fs/promises';
import { generate } from '@pdfme/generator';
import { text, table, line, image, multiVariableText } from '@pdfme/schemas';
import path from 'path';
import { fileURLToPath } from 'url';
import Business from '../models/Business.js';
import PDFLink from '../models/PDFLink.js';
import Item from '../models/Item.js';
import InvoiceNumber from '../models/InvoiceNumber.js';
import Board from '../models/Board.js';
import { getS3FileUrl, uploadFileToS3 } from '../utils/uploadS3.js';
import { isEmpty, stripHtmlTags } from '../utils/helpers.js';
import {
    validateItemBelongsToTenant,
    setIntegrationMessage,
    getJobReportingReferencedItems,
    getJobPlanningReferencedItems,
    getQuoteReferencedItems,
    getPurchaseOrderReferencedItems,
    setGeneratedField,
    setPDFLinkAttribute,
    getQuoteNDISReferencedItems,
    getNDISMasterPlanReferencedItems,
    getItemValues
} from '../services/isoplus.js';
import { logAuditTrail } from '../utils/auditLogger.js';
import { fetchBudgetItems, fetchServiceItems } from '../services/monthlyStatementData.js';
import {
    NDIS_MASTERPLAN_ATTR as NDIS_MASTERPLAN_ATTR_DB,
    NDIS_SERVICEPLAN_ATTR as NDIS_SERVICEPLAN_ATTR_DB,
    buildNdisMasterPlanServiceRows,
    extractRefId as extractNdisRefId,
    formatDdMmYyyy,
} from '../utils/ndisServiceRecords.js';
import {
    getNdisInvoiceGeneratorContextFromMasterItems,
    getParticipantProfileFields,
} from '../utils/ndisInvoiceGeneratorInvoicing.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const router = express.Router();

function enableRepeatHeadOnTables(template) {
    if (!template || !Array.isArray(template.schemas)) {
        return;
    }
    for (const pageSchemas of template.schemas) {
        if (!Array.isArray(pageSchemas)) {
            continue;
        }
        for (const schema of pageSchemas) {
            if (schema && schema.type === 'table') {
                schema.repeatHead = true;
            }
        }
    }
}

function clampValue(n, min, max) {
    return Math.max(min, Math.min(max, n));
}

function buildEmptyTableContentRows(rowCount, colCount) {
    return JSON.stringify(Array.from({ length: rowCount }, () => Array.from({ length: colCount }, () => '')));
}

function parseBaseTableMeta(baseTableSchema) {
    let rowsPerPage = 0;
    let baseTableCols = 0;
    try {
        const parsed = JSON.parse(baseTableSchema.content ?? '[]');
        if (Array.isArray(parsed)) {
            rowsPerPage = parsed.length;
            const firstRow = parsed[0];
            if (Array.isArray(firstRow)) {
                baseTableCols = firstRow.length;
            }
        }
    } catch { }
    if (!rowsPerPage || rowsPerPage <= 0) rowsPerPage = 10;
    if (!baseTableCols || baseTableCols <= 0) {
        baseTableCols = Array.isArray(baseTableSchema.head) ? baseTableSchema.head.length : 1;
    }
    return { rowsPerPage, baseTableCols };
}

function findFooterMinY(basePageSchemas, tableBottomY, pageHeight, bottomPadding, EPS) {
    let footerMinY = pageHeight - bottomPadding;
    for (const s of basePageSchemas) {
        if (!s || s.type === 'table') continue;
        const y = s.position?.y;
        if (typeof y === 'number' && y > (tableBottomY + EPS)) {
            footerMinY = Math.min(footerMinY, y);
        }
    }
    return footerMinY;
}

function buildPaginationChunks(safeRows, rowsPerPage, rowsPerPageNoFooter, rowsPerPageLastWithFooter) {
    const chunks = [];
    let cursor = 0;
    chunks.push(safeRows.slice(cursor, cursor + rowsPerPage));
    cursor += rowsPerPage;
    while (cursor < safeRows.length) {
        const remaining = safeRows.length - cursor;
        if (remaining <= rowsPerPageLastWithFooter) {
            chunks.push(safeRows.slice(cursor));
            break;
        }
        chunks.push(safeRows.slice(cursor, cursor + rowsPerPageNoFooter));
        cursor += rowsPerPageNoFooter;
    }
    return chunks;
}

function selectFirstPageSchema(pageSchemasClone, pageTableName, isLast, tableBottomY, EPS) {
    if (isLast) return pageSchemasClone;
    return pageSchemasClone.filter(s => {
        if (s?.type === 'table' && s?.name === pageTableName) return true;
        const y = s?.position?.y;
        if (typeof y !== 'number') return true;
        return y <= (tableBottomY + EPS);
    });
}

function selectLastPageSchema(pageSchemasClone, pageTableName, tableTopY, EPS) {
    return pageSchemasClone.filter(s => {
        if (s?.type === 'table' && s?.name === pageTableName) return true;
        const y = s?.position?.y;
        if (typeof y !== 'number') return true;
        return y >= (tableTopY - EPS);
    });
}

function selectPageSchemas(pageIndex, isLast, pageSchemasClone, pageTableName, tableBottomY, tableTopY, EPS) {
    if (pageIndex === 0) return selectFirstPageSchema(pageSchemasClone, pageTableName, isLast, tableBottomY, EPS);
    if (!isLast) return pageSchemasClone.filter(s => s?.type === 'table' && s?.name === pageTableName);
    return selectLastPageSchema(pageSchemasClone, pageTableName, tableTopY, EPS);
}

function buildPaginatedPageEntry(pageIndex, chunks, basePageSchemas, tableSchemaName, topPadding, availableHeightWithFooter, availableHeightNoFooter, rowsPerPageLastWithFooter, rowsPerPageNoFooter, baseTableCols, tableBottomY, tableTopY, EPS) {
    const isLast = pageIndex === chunks.length - 1;
    const pageSchemasClone = JSON.parse(JSON.stringify(basePageSchemas));
    const pageTableName = `${tableSchemaName}_${pageIndex + 1}`;
    const tableClone = pageSchemasClone.find(s => s?.type === 'table' && s?.name === tableSchemaName);

    if (tableClone) {
        tableClone.name = pageTableName;
        if (pageIndex > 0 && tableClone.position) {
            tableClone.position.y = topPadding;
            tableClone.height = isLast ? availableHeightWithFooter : availableHeightNoFooter;
            const pageRowCapacity = isLast ? rowsPerPageLastWithFooter : rowsPerPageNoFooter;
            tableClone.content = buildEmptyTableContentRows(pageRowCapacity, baseTableCols);
        }
    }

    const pageRows = Array.isArray(chunks[pageIndex]) ? chunks[pageIndex] : [];
    const pageSchema = selectPageSchemas(pageIndex, isLast, pageSchemasClone, pageTableName, tableBottomY, tableTopY, EPS);
    return { pageSchema, pageTableName, tableRowsJson: JSON.stringify(pageRows) };
}

function paginatePdfmeTemplateTableByRows(template, tableSchemaName, rows) {
    const safeRows = Array.isArray(rows) ? rows : [];
    const pages = template?.schemas;
    if (!template || !Array.isArray(pages) || pages.length === 0) {
        return { template, tableInputs: { [tableSchemaName]: JSON.stringify(safeRows) } };
    }

    const basePageSchemas = pages[0];
    if (!Array.isArray(basePageSchemas)) {
        return { template, tableInputs: { [tableSchemaName]: JSON.stringify(safeRows) } };
    }

    const baseTableSchema = basePageSchemas.find(s => s?.type === 'table' && s?.name === tableSchemaName);
    if (!baseTableSchema) {
        return { template, tableInputs: { [tableSchemaName]: JSON.stringify(safeRows) } };
    }

    const { rowsPerPage, baseTableCols } = parseBaseTableMeta(baseTableSchema);

    if (safeRows.length <= rowsPerPage) {
        return { template, tableInputs: { [tableSchemaName]: JSON.stringify(safeRows) } };
    }

    const tableTopY = Number(baseTableSchema.position?.y) || 0;
    const tableHeight = Number(baseTableSchema.height) || 0;
    const tableBottomY = tableTopY + tableHeight;

    const padding = template?.basePdf?.padding;
    const topPadding = Array.isArray(padding) ? (Number(padding[0]) || 20) : 20;
    const bottomPadding = Array.isArray(padding) ? (Number(padding[2]) || 20) : 20;
    const pageHeight = Number(template?.basePdf?.height) || 297;
    const EPS = 0.5;

    // Estimate row height from the base template.
    // We intentionally apply a safety factor because if we over-estimate how many rows fit,
    // pdfme will auto-paginate the table inside our "manual" pages, creating extra pages
    // with only a few rows (the large blank blocks you were seeing).
    const approxRowHeightBase = (tableHeight > 0 && rowsPerPage > 0) ? (tableHeight / rowsPerPage) : 12;
    const ROW_HEIGHT_SAFETY_FACTOR = 1.3;
    const approxRowHeight = approxRowHeightBase * ROW_HEIGHT_SAFETY_FACTOR;

    const availableHeightNoFooter = clampValue(pageHeight - topPadding - bottomPadding, 40, pageHeight);
    const footerMinY = findFooterMinY(basePageSchemas, tableBottomY, pageHeight, bottomPadding, EPS);
    const availableHeightWithFooter = clampValue((footerMinY - topPadding - EPS), 40, availableHeightNoFooter);

    const rowsPerPageNoFooter = clampValue(Math.floor(availableHeightNoFooter / approxRowHeight), rowsPerPage, 200);
    const rowsPerPageLastWithFooter = clampValue(Math.floor(availableHeightWithFooter / approxRowHeight), rowsPerPage, 200);

    const chunks = buildPaginationChunks(safeRows, rowsPerPage, rowsPerPageNoFooter, rowsPerPageLastWithFooter);

    const newSchemas = [];
    const tableInputs = {};

    for (let pageIndex = 0; pageIndex < chunks.length; pageIndex++) {
        const { pageSchema, pageTableName, tableRowsJson } = buildPaginatedPageEntry(
            pageIndex, chunks, basePageSchemas, tableSchemaName,
            topPadding, availableHeightWithFooter, availableHeightNoFooter,
            rowsPerPageLastWithFooter, rowsPerPageNoFooter, baseTableCols,
            tableBottomY, tableTopY, EPS
        );
        newSchemas.push(pageSchema);
        tableInputs[pageTableName] = tableRowsJson;
    }

    const newTemplate = { ...template, schemas: newSchemas };
    return { template: newTemplate, tableInputs };
}

// Attribute names constants (matching items.js)
const ATTRIBUTE_NAMES = {
    SCHEDULED_START: 'Scheduled Shift Start Date & Time',
    ACTUAL_START: 'Actual Shift Start Date & Time',
    ACTUAL_END: 'Actual Shift End Date & Time',
    PARTICIPANT_FULL_NAME: 'Participant Full Name',
    WORKER_PLANNER: 'Worker/Planner',
    DELIVERED_BY: 'Delivered by',
    ASSOCIATED_PROVIDER: 'Associated Provider (If Applicable)',
    SERVICE_PROVIDER: 'Service Provider',
    UNIT: 'Unit',
    QUANTITY: 'Quantity',
    UNIT_PRICE: 'Unit Price ($)',
    TOTAL_AMOUNT: 'Total Amount ($)',
    GOV_SUBSIDY: 'Government Subsidy ($)',
    PARTICIPANT_CONTRIBUTION: 'Participant Contribution ($)',
    SERVICE_PLAN: 'Service Plan',
    SERVICE_PLAN_ID: 'Service Plan ID',
    SERVICE_CATEGORY: 'Service Category',
    TASK_NAME: 'Task Name',
    ADDITIONAL_NOTES: 'Additional Notes',
    TRANSACTION_STATUS: 'Transaction Status',
    FUNDING_SOURCE: 'Funding Source',
    PARTICIPANT_PROFILE: 'Participant Profile',
    FULL_NAME: 'Full Name/Preferred Name',
    ADDRESS: 'Address',
    SUBURB: 'Suburb',
    POSTCODE: 'Postcode',
    POST_CODE: 'Post Code',
    STATE: 'State'
};

async function getValidatedBusiness(workspaceId) {
    return Business.findOneAndUpdate(
        { workspaceId: workspaceId.toString() },
        { $setOnInsert: { workspaceId: workspaceId.toString() } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
    );
}

async function handlePDFError(err, workspaceId, boardId, itemId, action, req, res) {
    const errorMessage = (err && err.message) ? err.message : 'Server error: An unknown error occurred. Please contact support via ISO+™ Portal.';
    await setIntegrationMessage(workspaceId, boardId, itemId, errorMessage);
    error('Webhook-Service', 'PDF generation error', { err, errorMessage, workspaceId, boardId, itemId, action }, req);
    logAuditTrail({
        workspaceId,
        action,
        detail: `Resource ID: ${itemId}, Error: ${errorMessage}`,
        req
    });
    return res.status(200).json({ message: errorMessage });
}

async function getLogoData(business, req = null) {
    const logoKey = business.defaultLogo;
    if (!logoKey) return '';

    const logoUrl = await getS3FileUrl(logoKey, 3600, false);
    if (!logoUrl) throw new Error('Failed to retrieve logo from S3');

    const response = await fetch(logoUrl);
    if (!response.ok) throw new Error('Failed to fetch logo from URL');

    const buffer = await response.arrayBuffer();
    // Persist diagnostic info without dumping the whole object
    info('Webhook-Service', 'Embedding default logo for PDF generation', {
      workspaceId: business?.workspaceId,
      hasDefaultLogo: !!business?.defaultLogo
    }, req ?? null);
    const type = business.defaultLogo.split('.').pop();
    return `data:image/${type};base64,${Buffer.from(buffer).toString('base64')}`;
}

async function fetchImageUrlAsBase64(url) {
    if (!url || typeof url !== 'string' || (!url.startsWith('http://') && !url.startsWith('https://'))) {
        return '';
    }
    try {
        const response = await fetch(url);
        if (!response.ok) return '';
        const buffer = await response.arrayBuffer();
        const contentType = response.headers.get('content-type') || '';
        const type = contentType.includes('png') ? 'png' : 'jpeg';
        return `data:image/${type};base64,${Buffer.from(buffer).toString('base64')}`;
    } catch (e) {
        console.warn('[fetchImageUrlAsBase64]', url, e.message);
        return '';
    }
}

async function resolveSchemaImageUrl(schema, templateInputs) {
    if (schema.type !== 'image' || !schema.name) return;
    const content = schema.content;
    if (typeof content !== 'string') return;
    if (!content.startsWith('http://') && !content.startsWith('https://')) return;
    const base64 = await fetchImageUrlAsBase64(content);
    if (base64) templateInputs[schema.name] = base64;
}

async function resolveTemplateImageUrls(template, templateInputs) {
    const pages = template.schemas;
    if (!Array.isArray(pages)) return;
    for (const pageSchemas of pages) {
        if (!Array.isArray(pageSchemas)) continue;
        for (const schema of pageSchemas) {
            await resolveSchemaImageUrl(schema, templateInputs);
        }
    }
}

function applySchemaTextDefault(schema, templateInputs) {
    if (!schema?.name) return;
    if (templateInputs[schema.name] !== undefined) return;
    if (schema.type === 'text') {
        templateInputs[schema.name] = typeof schema.content === 'string' ? schema.content : '';
    } else if (schema.type === 'multiVariableText') {
        templateInputs[schema.name] = typeof schema.content === 'string' ? schema.content : '{}';
    }
}

function applyTemplateTextDefaults(template, templateInputs) {
    const pages = template?.schemas;
    if (!Array.isArray(pages)) return;
    for (const pageSchemas of pages) {
        if (!Array.isArray(pageSchemas)) continue;
        for (const schema of pageSchemas) {
            applySchemaTextDefault(schema, templateInputs);
        }
    }
}

function getTemplateImageContentByName(template, schemaName) {
    const pages = template?.schemas;
    if (!Array.isArray(pages)) return '';
    for (const pageSchemas of pages) {
        if (!Array.isArray(pageSchemas)) continue;
        const match = pageSchemas.find((s) => s?.type === 'image' && s?.name === schemaName);
        if (match && typeof match.content === 'string' && match.content.length > 0) {
            return match.content;
        }
    }
    return '';
}

function ensureMonthlyStatementHeaderFromPage2(template) {
    const pages = template?.schemas;
    if (!Array.isArray(pages) || pages.length < 2) return;

    const headerTextSchemaBase = {
        type: 'text',
        content: 'Monthly Statement',
        position: { x: 20, y: 13.8 },
        width: 120,
        height: 6,
        rotate: 0,
        alignment: 'left',
        verticalAlignment: 'middle',
        fontSize: 20,
        lineHeight: 1,
        characterSpacing: 0,
        fontColor: '#000000',
        backgroundColor: '',
        opacity: 1,
        strikethrough: false,
        underline: false,
        required: false,
        readOnly: true,
        fontName: 'Roboto'
    };

    const logoHeaderSchemaBase = {
        type: 'image',
        content: '',
        position: { x: 174, y: 8 },
        width: 16,
        height: 15.53,
        rotate: 0,
        opacity: 1,
        required: false,
        readOnly: false
    };

    for (let pageIndex = 1; pageIndex < pages.length; pageIndex++) {
        const pageSchemas = pages[pageIndex];
        if (!Array.isArray(pageSchemas)) continue;

        const pageNo = pageIndex + 1;
        const headerName = `headerMonthlyStatement_p${pageNo}`;
        const logoName = `logoHeader_p${pageNo}`;

        const filtered = pageSchemas.filter((s) => s?.name !== headerName && s?.name !== logoName);
        filtered.push(
            { ...headerTextSchemaBase, name: headerName },
            { ...logoHeaderSchemaBase, name: logoName }
        );
        pages[pageIndex] = filtered;
    }
}

// Attribute names for referenced item types
const REF_ATTRIBUTE_NAMES = {
    // Participant Profile attributes
    PROFILE_FULL_NAME: 'Full Name/Preferred Name',
    PROFILE_PREFERRED_NAME: 'Preferred Name',
    PROFILE_FIRST_NAME: 'First Name',
    PROFILE_LAST_NAME: 'Last Name',
    PROFILE_EMAIL: 'Email',
    PROFILE_PRIMARY_PHONE: 'Primary Phone Number',
    PROFILE_MY_AGED_CARE_ID: 'My Aged Care ID Number',
    PROFILE_MY_AGED_CARE_ID_ALT: 'My Aged Care ID',
    PROFILE_ADDRESS: 'Address',
    PROFILE_SUBURB: 'Suburb',
    PROFILE_STATE: 'State',
    PROFILE_POSTCODE: 'Postcode',
    PROFILE_POST_CODE: 'Post Code',
    PROFILE_BILLING_CONTACT: 'Billing Contact',
    PROFILE_BILLING_ADDRESS: 'Billing Address',

    // Client/Contractor attributes
    CLIENT: 'Client',
    CLIENT_EMAIL: 'Email Address',
    CLIENT_PHONE: 'Phone Number',
    CLIENT_ADDRESS: 'Address',
    CLIENT_SUBURB: 'Suburb',
    CLIENT_STATE: 'State',
    CLIENT_POSTCODE: 'Postcode',
    CLIENT_CONTACT_FIRST_NAME: 'Contact Person\'s First Name',
    CLIENT_CONTACT_LAST_NAME: 'Contact Person\'s Last Name',
    CLIENT_UPDATED_AT: 'Updated At',
    CONTRACTOR: 'Contractor',

    // Job Planning/Type attributes
    JOB_NUMBER: 'Job Number',
    JOB_TITLE: 'Job Title',
    JOB_TYPE: 'Job Type',
    JOB_CODE: 'Job Code',
    CLIENT_ORDER_NUMBER: 'Client\'s Order Number',

    // Service Fee Type attributes
    FEE_TYPE: 'Fee Type',
    RATE_GST_EXCL: 'Rate($) - GST Excl.',

    // Service Plan attributes
    SERVICE_PLAN_ID: 'Service Plan ID',
    SERVICE_ID_ITEM_ID: 'Service ID /  Item ID',
    SERVICE_ID_ITEM_ID_ALT: 'Service ID/Item ID',
    SERVICE: 'Service',
    SERVICE_TYPE: 'Service Type',
    UNIT_TYPE: 'Unit Type',
    UNIT: 'Unit',
    PRICE: 'Price ($)',
    AGREED_UNIT_PRICE: 'Agreed Unit Price ($)',
    PARTICIPANT_CONTRIBUTION: 'Participant Contribution (%)',
    PARTICIPANT_CONTRIBUTION_GUIDELINE: 'Participant Contribution Guideline (%)',

    // Item attributes
    ITEM_DESCRIPTION_CODE: 'Item Description Code',
    ITEM_ID: 'Item ID',
    ITEM_DESCRIPTION: 'Item Description',
    ITEM: 'Item',

    // Wraparound attributes
    WRAPAROUND: 'Wraparound',
    WRAPAROUND_DESCRIPTION_CODE: 'Wraparound Description Code',
    WRAPAROUND_ITEM_ID: 'Wraparound Item ID',
    WRAPAROUND_DESCRIPTION: 'Wraparound Description',

    // Health Professional attributes
    HEALTH_PROFESSIONAL_TYPE_CODE: 'Health Professional Type Code',
    HEALTH_PROFESSIONAL_TYPE_OTHER: 'Health Professional Type',

    // NDIS Support Item attributes
    SUPPORT_ITEM_NUMBER: 'Support Item Number',
    SUPPORT_ITEM_NAME: 'Support Item Name',
    SHORT_NOTICE_CANCELLATIONS: 'Short Notice Cancellations',
    LABOUR_TRAVEL_TIME_COSTS: 'Labour Travel Time Costs',

    // NDIS State-based pricing attributes
    ACT_PRICE: 'ACT($)',
    NSW_PRICE: 'NSW($)',
    NT_PRICE: 'NT($)',
    QLD_PRICE: 'QLD($)',
    SA_PRICE: 'SA($)',
    TAS_PRICE: 'TAS($)',
    VIC_PRICE: 'VIC($)',
    WA_PRICE: 'WA($)',
    REMOTE_PRICE: 'Remote($)',
    VERY_REMOTE_PRICE: 'Very Remote($)',

    // NDIS Service Area attributes
    SERVICE_AREA: 'Service Area',

    // NDIS Service Plan specific attributes
    UNIT_DIRECT_SUPPORT: 'Unit (Direct Support)',
    AGREED_PRICE_DIRECT_SUPPORT: 'Agreed Unit Price for Direct Support ($)',
    UNIT_NON_LABOUR_TRAVEL: 'Unit (Provider Travel - Non-Labour Cost)',
    AGREED_PRICE_NON_LABOUR_TRAVEL: 'Agreed Unit Price for Non-Labour Travel ($)',
    UNIT_ACTIVITY_TRANSPORT: 'Unit (Activity Based Transport)',
    AGREED_PRICE_ACTIVITY_TRANSPORT: 'Agreed Price for Activity Based Transport ($)',
    UNIT_CENTRE_CAPITAL: 'Unit (Centre Capital Costs)',
    AGREED_PRICE_CENTRE_CAPITAL: 'Agreed Unit Price for Centre Capital Costs($)',
    UNIT_LABOUR_TRAVEL_TIME: 'Unit (Labour Travel Time)',
    AGREED_PRICE_LABOUR_TRAVEL_TIME: 'Agreed Unit Price for Labour Travel Time ($)',
    UNIT_ALLOWANCES: 'Unit (Allowances)',
    AGREED_PRICE_ALLOWANCES: 'Agreed Price for Allowances($)',
    UNIT_NON_FACE_TO_FACE: 'Unit (Non-Face-to-Face Support)',
    AGREED_PRICE_NON_FACE_TO_FACE: 'Agreed Unit Price for Non-Face-to-Face Support($)',

    // Cancellation Type attributes
    CANCELLATION_DEFINITION: 'Definition',
    BILLABLE_TO_CLIENT: 'Billable to Client %',
    PAYABLE_TO_WORKER: 'Payable to Worker %',

    // Fund attributes
    FUND_AMOUNT: 'Fund Amount($)',
    PREVIOUSLY_USED: 'Previously Used ($)',
    INVOICED_AND_RECEIVED: 'Invoiced and Received Amount($)',

    // Participation Type attributes
    PARTICIPATION_TYPE: 'Participation Type',
    PARTICIPATION_DEFINITION: 'Definition',

    // Aged Care Budget attributes
    TOTAL_BUDGET_HOME_SUPPORT: 'Total Available Budget for Home Support ($)',
    REMAINING_HOME_SUPPORT: 'Remaining Home Support Balance as at the End of the Month ($)',
    TOTAL_BUDGET_RESTORATIVE: 'Total Available Budget for Restorative Care ($)',
    REMAINING_RESTORATIVE: 'Remaining Balance for Allocation Period ($)',
    TOTAL_BUDGET_END_OF_LIFE: 'Total Available Budget for End-of-Life Care ($)',
    TOTAL_BUDGET_AT_SHORT_TERM: 'Total Available Budget for Assistive Technology - Short-term ($)',
    REMAINING_AT_SHORT_TERM: 'Remaining AT - Short-term Balance for Allocation Period ($)',
    COMMITTED_AT_SHORT_TERM: 'Committed AT Short-term Funds - to be delivered ($-)',
    TOTAL_BUDGET_AT_ONGOING: 'Total Available Budget for Assistive Technology - Ongoing ($)',
    REMAINING_AT_ONGOING: 'Remaining AT - Ongoing Balance for Allocation Period ($)',
    COMMITTED_AT_ONGOING: 'Committed AT Ongoing Funds - to be delivered ($-)',
    TOTAL_BUDGET_HOME_MOD: 'Total Available Budget for Home Modification ($)',
    REMAINING_HOME_MOD: 'Remaining HM Balance for Allocation Period ($)',
    COMMITTED_HOME_MOD: 'Committed HM Funds - to be delivered ($-)',
    FUNDING_END_DATE: 'Funding End Date',

    // Funding Source attributes
    FS_NAME: 'Funding Stream',
    FS_DEFINITION: 'Definition'
};

async function bulkFetchReferenceItemsFromDB(workspaceId, boardId, itemIds) {
    if (!itemIds || itemIds.length === 0) return new Map();

    // Remove duplicates and nulls
    const uniqueIds = [...new Set(itemIds.filter(Boolean).map(id => {
        if (typeof id === 'object' && id.id) return id.id.toString();
        if (typeof id === 'object' && id) return id.toString();
        return id?.toString();
    }).filter(Boolean))];

    if (uniqueIds.length === 0) return new Map();

    // First try to fetch from the same board
    let items = await Item.find({
        workspaceId,
        boardId,
        itemId: { $in: uniqueIds }
    }).lean();

    // Build lookup map
    const itemMap = new Map();
    for (const item of items) {
        itemMap.set(item.itemId, item);
    }

    // Check if we're missing any items - they might be in other boards
    const foundIds = new Set(items.map(i => i.itemId));
    const missingIds = uniqueIds.filter(id => !foundIds.has(id));

    if (missingIds.length > 0) {
        // Fetch missing items from ANY board in the workspace
        const crossBoardItems = await Item.find({
            workspaceId,
            itemId: { $in: missingIds }
        }).lean();

        for (const item of crossBoardItems) {
            if (!itemMap.has(item.itemId)) {
                itemMap.set(item.itemId, item);
            }
        }

        // Log items that are still missing after cross-board search
        const stillMissingIds = missingIds.filter(id => !itemMap.has(id));
        if (stillMissingIds.length > 0) {
            console.warn(`[Webhook] ${stillMissingIds.length} reference items not found in database`);
        }
    }

    info('Webhook-Service', 'Bulk fetch reference items (webhook)', {
      requested: uniqueIds.length,
      found: itemMap.size
    });
    return itemMap;
}

function extractRefId(value) {
    if (!value) return null;
    if (Array.isArray(value) && value.length > 0) {
        const first = value[0];
        if (typeof first === 'object' && first.id) return first.id.toString();
        if (typeof first === 'string') return first;
        return first?.toString();
    }
    if (typeof value === 'object' && value.id) return value.id.toString();
    if (typeof value === 'string') return value;
    return value?.toString();
}

function getValueFromFlatData(item, attributeName) {
    if (!item?.data) return null;

    // Handle array of attribute names (try each until one is found)
    const attributeNames = Array.isArray(attributeName) ? attributeName : [attributeName];

    for (const attrName of attributeNames) {
        // Check flat format (data.key)
        if (item.data[attrName] !== undefined && item.data[attrName] !== null) {
            return item.data[attrName];
        }
    }

    // Check values array format (data.values) - for older format support
    if (Array.isArray(item.data.values)) {
        for (const attrName of attributeNames) {
            const entry = item.data.values.find(v => v.attribute?.name === attrName);
            if (entry?.data !== undefined && entry?.data !== null) {
                return entry.data;
            }
        }
    }

    return null;
}

function getParticipantNameFromProfile(profileItem) {
    if (!profileItem) return null;

    // Try different name attributes
    const nameAttrs = [
        REF_ATTRIBUTE_NAMES.PROFILE_PREFERRED_NAME,
        REF_ATTRIBUTE_NAMES.PROFILE_FULL_NAME,
        'Full Name',
        'Preferred Name',
        'Name'
    ];

    const name = getValueFromFlatData(profileItem, nameAttrs);
    if (!name) return null;

    // Handle object format
    if (typeof name === 'object' && name.name) return name.name;
    return String(name);
}

function getAddressFromProfile(profileItem) {
    if (!profileItem) return { address: '', suburb: '', state: '', postcode: '' };

    const address = getValueFromFlatData(profileItem, [
        REF_ATTRIBUTE_NAMES.PROFILE_ADDRESS,
        'Address'
    ]) || '';

    const suburb = getValueFromFlatData(profileItem, [
        REF_ATTRIBUTE_NAMES.PROFILE_SUBURB,
        'Suburb'
    ]) || '';

    const stateValue = getValueFromFlatData(profileItem, [
        REF_ATTRIBUTE_NAMES.PROFILE_STATE,
        'State'
    ]);
    const state = stateValue ? (typeof stateValue === 'object' && stateValue.name ? stateValue.name : String(stateValue)) : '';

    const postcode = getValueFromFlatData(profileItem, [
        REF_ATTRIBUTE_NAMES.PROFILE_POSTCODE,
        REF_ATTRIBUTE_NAMES.PROFILE_POST_CODE,
        'Postcode',
        'Post Code'
    ]) || '';

    return { address, suburb, state, postcode };
}

function getServiceFromServicePlan(servicePlanItem) {
    if (!servicePlanItem) return null;

    const servicePlanIdValue = getValueFromFlatData(servicePlanItem, REF_ATTRIBUTE_NAMES.SERVICE_PLAN_ID);
    if (!servicePlanIdValue) return null;

    const servicePlanIdStr = String(servicePlanIdValue).trim();
    if (servicePlanIdStr.includes(' - ')) {
        const parts = servicePlanIdStr.split(' - ');
        return parts.length >= 2 ? parts[1].trim() : servicePlanIdStr;
    } else if (servicePlanIdStr.includes('-')) {
        const parts = servicePlanIdStr.split('-');
        return parts.length >= 2 ? parts.slice(1).join('-').trim() : servicePlanIdStr;
    }
    return servicePlanIdStr;
}

function formatLabelValue(value, labels = []) {
    if (!value) return '';
    if (Array.isArray(value) && value.length > 0) {
        return value.map(id => {
            if (typeof id === 'object' && id.name) return id.name;
            const label = labels.find(l => l.id === id || (typeof id === 'object' && l.id === id.id));
            return label ? label.name : (typeof id === 'object' ? id.name : String(id));
        }).filter(Boolean).join(', ');
    }
    if (typeof value === 'object' && value.name) return value.name;
    if (typeof value === 'object' && value.id) {
        const label = labels.find(l => l.id === value.id);
        return label ? label.name : (value.name || String(value.id));
    }
    if (typeof value === 'string') {
        const label = labels.find(l => l.id === value);
        return label ? label.name : value;
    }
    return String(value);
}

async function saveInvoiceNumber(workspaceId, boardId, itemId, invoiceNumber, type, pdfLink = null) {
    try {
        await InvoiceNumber.findOneAndUpdate(
            {
                itemId: itemId,
                workspaceId: workspaceId,
                boardId: boardId,
                type: type
            },
            {
                $set: {
                    itemId: itemId,
                    workspaceId: workspaceId,
                    boardId: boardId,
                    invoiceNumber: invoiceNumber,
                    type: type,
                    pdfLink: pdfLink,
                    updatedAt: new Date()
                },
                $setOnInsert: {
                    createdAt: new Date()
                }
            },
            {
                upsert: true,
                new: true
            }
        );
    } catch (err) {
        // Log error but don't fail the invoice generation if saving fails
        warn('Webhook-Service', 'Failed to save invoice number to database', {
            workspaceId,
            boardId,
            itemId,
            invoiceNumber,
            type,
            error: err.message
        }, {});
    }
}

function formatValue(val) {
    const num = Number(val);
    if (!isNaN(num)) {
        const factor = Math.pow(10, 2);
        const result = Math.round(num * factor) / factor;

        return result.toFixed(2);
    } else {
        return val;
    }
}

function parseNumberValue(value) {
    if (value === null || value === undefined) return 0;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    const stringValue = value.toString();
    if (!stringValue) return 0;
    let s = stringValue.trim();
    if (!s) return 0;

    // Normalize unicode minus to ASCII hyphen-minus.
    s = s.replace(/[\u2212\u2012\u2013\u2014]/g, '-');

    let negative = false;
    // Parentheses mean negative in many exports.
    const openParen = s.indexOf('(');
    if (openParen !== -1 && s.indexOf(')', openParen + 1) !== -1) {
        negative = true;
        s = s.replace(/[()]/g, '');
    }
    // Trailing minus means negative.
    if (/-\s*$/.test(s)) {
        negative = true;
        s = s.replace(/-\s*$/, '');
    }

    const cleaned = s.replace(/[^0-9.+-]/g, '');
    const parsed = parseFloat(cleaned);
    if (!Number.isFinite(parsed)) return 0;
    if (negative && parsed > 0) return -Math.abs(parsed);
    return parsed;
}

function formatCurrencyValue(value) {
    const num = parseNumberValue(value);
    const formatted = formatValue(num);
    return num < 0 ? `-$${formatted.replace(/^-/, '')}` : `$${formatted}`;
}

function formatDateToAU(value, timezone) {
    if (!value) return '';
    // If the value is already a dd/MM/yyyy formatted string, return it as-is
    if (typeof value === 'string' && /^\d{2}\/\d{2}\/\d{4}$/.test(value.trim())) {
        return value.trim();
    }
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) {
        return '';
    }
    const effectiveTimezone = timezone || 'Australia/Sydney';
    const options = {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        timeZone: effectiveTimezone
    };
    return new Intl.DateTimeFormat('en-AU', options).format(date);
}

function safeString(value) {
    if (!value) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'object') return value.name || value.id || '';
    return String(value);
}

function initializeBudgetAggregate() {
    return {
        availableFundStart: 0,
        quarterlyAdjustment: 0,
        primarySupplementAmount: 0,
        carryoverFunding: 0,
        unspentReturned: 0,
        commonwealthUnspent: 0,
        providerUnspent: 0,
        participantUnspent: 0,
        previousMonthSpending: 0,
        totalAvailableBudget: 0,
        deliveredAmount: 0,
        adjustmentAmount: 0,
        remainingBalance: 0,
        committedFunds: 0,
        remainingBalanceEndOfMonth: 0,
        remainingBalanceAllocationPeriod: 0,
        fundAmount: 0,
        additionalAmountApproved: 0,
        govSubsidyAmount: 0,
        participantContributionAmount: 0,
        fund: '',
        fundClassification: '',
        primarySupplementLabel: '',
        quarterLabel: '',
        months: new Set(),
        fundingStartDate: null,
        fundingEndDate: null,
        hscmTotalAllocatedTime: 0,
        hscmTotalReceivedAmount: 0,
        hscmTotalAllocatedAmount: 0,
        hscmItemCount: 0
    };
}

function calculateBudgetAggregates(items = []) {
    const getItemTime = (item) => {
        const v = item?.updatedAt || item?.createdAt || null;
        if (!v) return 0;
        const d = v instanceof Date ? v : new Date(v);
        const t = d.getTime();
        return Number.isFinite(t) ? t : 0;
    };

    const latestByCode = {};
    items.forEach((item) => {
        const code = item?.categoryCode || 'HSQ';
        const t = getItemTime(item);
        if (!latestByCode[code] || t >= latestByCode[code].t) {
            latestByCode[code] = { t, item };
        }
    });

    const aggregates = {};
    Object.entries(latestByCode).forEach(([code, entry]) => {
        const item = entry?.item || {};
        const aggregate = initializeBudgetAggregate();

        aggregate.availableFundStart = parseNumberValue(item.availableFundStart);
        aggregate.quarterlyAdjustment = parseNumberValue(item.quarterlyAdjustment);
        aggregate.primarySupplementAmount = parseNumberValue(item.primarySupplementAmount);
        aggregate.carryoverFunding = parseNumberValue(item.carryoverFunding);
        aggregate.unspentReturned = parseNumberValue(item.unspentReturned);
        aggregate.commonwealthUnspent = parseNumberValue(item.commonwealthUnspent);
        aggregate.providerUnspent = parseNumberValue(item.providerUnspent);
        aggregate.participantUnspent = parseNumberValue(item.participantUnspent);
        aggregate.previousMonthSpending = parseNumberValue(item.previousMonthSpending);
        aggregate.totalAvailableBudget = parseNumberValue(item.totalAvailableBudget);
        aggregate.deliveredAmount = parseNumberValue(item.deliveredAmount);
        aggregate.adjustmentAmount = parseNumberValue(item.adjustmentAmount);
        aggregate.remainingBalance = parseNumberValue(item.remainingBalance);
        aggregate.committedFunds = parseNumberValue(item.committedFunds);
        aggregate.remainingBalanceEndOfMonth = parseNumberValue(item.remainingBalanceEndOfMonth);
        aggregate.remainingBalanceAllocationPeriod = parseNumberValue(item.remainingBalanceAllocationPeriod);
        aggregate.fundAmount = parseNumberValue(item.fundAmount);
        aggregate.additionalAmountApproved = parseNumberValue(item.additionalAmountApproved);
        aggregate.govSubsidyAmount = parseNumberValue(item.govSubsidyAmount);
        aggregate.participantContributionAmount = parseNumberValue(item.participantContributionAmount);

        // Track HSCM-specific snapshot fields (not summed)
        if (code === 'HSCM') {
            aggregate.hscmTotalAllocatedTime = parseNumberValue(item.hscmAllocatedTime);
            aggregate.hscmTotalReceivedAmount = parseNumberValue(item.hscmReceivedAmount);
            aggregate.hscmTotalAllocatedAmount = parseNumberValue(item.hscmAllocatedAmount);
            aggregate.hscmItemCount = 1;
        }

        aggregate.primarySupplementLabel =
            safeString(item.primarySupplementLabel) || safeString(item.fundClassification) || safeString(item.fund) || '';
        aggregate.fund = safeString(item.fund) || '';
        aggregate.fundClassification = safeString(item.fundClassification) || '';
        aggregate.quarterLabel = item.quarter ? safeString(item.quarter) : '';

        aggregate.fundingStartDate = item.fundingStartDate || null;
        aggregate.fundingEndDate = item.fundingEndDate || null;

        aggregates[code] = aggregate;
    });

    return aggregates;
}

function enrichSameNamedFieldsFromCategory(aggregate, category, numericFields) {
    for (const [aggKey, catKey] of Object.entries(numericFields)) {
        if (Math.abs(aggregate[aggKey] || 0) < 0.001) {
            const catVal = parseNumberValue(category[catKey]);
            if (Math.abs(catVal) >= 0.001) {
                aggregate[aggKey] = catVal;
            }
        }
    }
}

function enrichMappedFieldsFromCategory(aggregate, category, mappedFields) {
    for (const { aggField, catFields } of mappedFields) {
        if (Math.abs(aggregate[aggField] || 0) < 0.001) {
            for (const catField of catFields) {
                const catVal = parseNumberValue(category[catField]);
                if (Math.abs(catVal) >= 0.001) {
                    aggregate[aggField] = catVal;
                    break;
                }
            }
        }
    }
}

function enrichLabelDateFieldsFromCategory(aggregate, category) {
    if (!aggregate.primarySupplementLabel) aggregate.primarySupplementLabel = safeString(category.primarySupplementLabel) || '';
    if (!aggregate.fund) aggregate.fund = safeString(category.fund) || '';
    if (!aggregate.fundClassification) aggregate.fundClassification = safeString(category.fundClassification) || '';
    if (!aggregate.fundingStartDate && category.fundingStartDate) aggregate.fundingStartDate = category.fundingStartDate;
    if (!aggregate.fundingEndDate && category.fundingEndDate) aggregate.fundingEndDate = category.fundingEndDate;
}

/**
 * Enrich a budget aggregate with values from a frontend budgetCategory object.
 * The budgetCategories (from the items endpoint) include profile-data fallbacks,
 * so they always reflect the correct values shown on the web page.
 * For each numeric field, if the aggregate value is 0, the category value is used.
 * For label/date fields, the category value is used if the aggregate value is empty.
 */
function enrichAggregateFromCategory(aggregate, category) {
    if (!category || !aggregate) return;

    const numericFields = {
        availableFundStart: 'availableFundStart',
        quarterlyAdjustment: 'quarterlyAdjustment',
        primarySupplementAmount: 'primarySupplementAmount',
        carryoverFunding: 'carryoverFunding',
        unspentReturned: 'unspentReturned',
        commonwealthUnspent: 'commonwealthUnspent',
        providerUnspent: 'providerUnspent',
        participantUnspent: 'participantUnspent',
        previousMonthSpending: 'previousMonthSpending',
        fundAmount: 'fundAmount',
        additionalAmountApproved: 'additionalAmountApproved',
        adjustmentAmount: 'adjustmentAmount',
        committedFunds: 'committedFunds',
        govSubsidyAmount: 'govSubsidyAmount',
        participantContributionAmount: 'participantContributionAmount',
        remainingBalanceAllocationPeriod: 'remainingBalanceAllocationPeriod'
    };

    const mappedFields = [
        { aggField: 'totalAvailableBudget', catFields: ['totalAvailableBudget', 'availableFunds'] },
        { aggField: 'deliveredAmount', catFields: ['deliveredAmount', 'serviceDeliveredAmount'] },
        { aggField: 'remainingBalance', catFields: ['remainingBalance', 'remainingBudget'] }
    ];

    enrichSameNamedFieldsFromCategory(aggregate, category, numericFields);
    enrichMappedFieldsFromCategory(aggregate, category, mappedFields);
    enrichLabelDateFieldsFromCategory(aggregate, category);
}

function getQuarterMetadata(monthNumber, year, fallbackQuarterLabel, timezone) {
    const monthIndex = Number(monthNumber) || 1;
    const effectiveYear = Number(year) || new Date().getFullYear();
    const monthNo = ((monthIndex - 1) % 3) + 1;
    const quarterNumber = Math.floor((monthIndex - 1) / 3) + 1;
    const firstDay = new Date(Date.UTC(effectiveYear, monthIndex - 1, 1));
    const lastDay = new Date(Date.UTC(effectiveYear, monthIndex, 0));

    return {
        monthNo,
        quarterLabel: fallbackQuarterLabel || `Q${quarterNumber}`,
        firstDay: formatDateToAU(firstDay, timezone),
        lastDay: formatDateToAU(lastDay, timezone)
    };
}

const SERVICE_BUCKET_TEMPLATES = {
    HSQ: { delivered: [], adjustment: [] },
    RCP: { delivered: [], adjustment: [] },
    EOL: { delivered: [], adjustment: [] },
    ATS: { delivered: [], adjustment: [], committed: [] },
    ATO: { delivered: [], adjustment: [], committed: [] },
    HMB: { delivered: [], adjustment: [], committed: [] }
};

function hasFundingHmToken(s) {
    return /(^|[^a-z])hm([^a-z]|$)/.test(s) || s.includes('(hm)') || s.includes('home mod');
}

function isFundingAtShort(s) {
    return ((s.includes('assistive') || /(^|[^a-z])at([^a-z]|$)/.test(s)) && (s.includes('short-term') || s.includes('short term') || s.includes('short'))) ||
        (s.includes('at - short') || s.includes('at short'));
}

function isFundingAtOngoing(s) {
    return ((s.includes('assistive') || /(^|[^a-z])at([^a-z]|$)/.test(s)) && s.includes('ongoing')) ||
        (s.includes('at - ongoing') || s.includes('at ongoing'));
}

function isFundingHomeModification(s) {
    return s.includes('home modification') || s.includes('modification') || hasFundingHmToken(s);
}

function matchFundingCodeByString(s) {
    if (s.includes('home support')) return 'HSQ';
    if (s.includes('restorative')) return 'RCP';
    if (s.includes('end-of-life') || s.includes('end of life')) return 'EOL';
    if (isFundingAtShort(s)) return 'ATS';
    if (isFundingAtOngoing(s)) return 'ATO';
    if (isFundingHomeModification(s)) return 'HMB';
    return null;
}

function determineFundingCode(service = {}) {
    const source = (service.fundingSource || '').toString().toLowerCase().replace(/\s+/g, ' ').trim();
    const category = (service.serviceCategory || '').toString().toLowerCase().replace(/\s+/g, ' ').trim();
    const notes = (service.notes || service.taskName || service.service || '').toString().toLowerCase();

    return matchFundingCodeByString(source)
        || matchFundingCodeByString(category)
        || (isFundingAtShort(notes) ? 'ATS' : null)
        || (isFundingAtOngoing(notes) ? 'ATO' : null)
        || (isFundingHomeModification(notes) ? 'HMB' : null)
        || 'HSQ';
}

function createServiceBuckets() {
    return {
        HSQ: { delivered: [], adjustment: [] },
        RCP: { delivered: [], adjustment: [] },
        EOL: { delivered: [], adjustment: [] },
        ATS: { delivered: [], adjustment: [], committed: [] },
        ATO: { delivered: [], adjustment: [], committed: [] },
        HMB: { delivered: [], adjustment: [], committed: [] }
    };
}

function truncateText(text, length) {
    if (!text) return '';
    const stringValue = text.toString();
    return stringValue.length > length ? `${stringValue.substring(0, length)}` : stringValue;
}

function setCurrencyField(target, fieldName, value) {
    if (!fieldName) return;
    target[fieldName] = formatCurrencyValue(value);
}

function applyServiceTableTotals(templateInputs, config, totalValues) {
    for (let index = 0; index < config.totals.length; index++) {
        const fieldName = config.totals[index];
        const value = totalValues[Math.min(index, totalValues.length - 1)] || 0;
        if (Array.isArray(fieldName)) {
            for (const f of fieldName) {
                setCurrencyField(templateInputs, f, value);
            }
        } else {
            setCurrencyField(templateInputs, fieldName, value);
        }
    }
}

function setMultiValueField(target, fieldName, payload) {
    if (!fieldName || payload === undefined) return;
    target[fieldName] = JSON.stringify(payload);
}

function cleanRichText(value) {
    if (!value) return '';
    // Convert common HTML formatting into plain text with sensible spacing/line breaks.
    // This is used for PDF output (pdfme) where HTML cannot be rendered.
    let t = value
        .toString()
        .replace(/\r\n|\r/g, '\n')
        .replace(/<\s*br\s*\/?>/gi, '\n')
        .replace(/<\/\s*(p|div|li|tr|h[1-6])\s*>/gi, '\n')
        .replace(/<\s*li\s*>/gi, '• ');
    t = stripHtmlTags(t, ' ');
    return t
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/[ \t]+/g, ' ')
        .replace(/\n[ \t]+/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function normalizeTableCell(value) {
    if (value === null || value === undefined || value === '') {
        return '';
    }
    if (typeof value === 'string') {
        // Ensure it's a valid string that pdfme can handle
        return value.trim();
    }
    if (typeof value === 'number') {
        return value.toString();
    }
    if (typeof value === 'boolean') {
        return value ? 'Yes' : 'No';
    }
    if (Array.isArray(value)) {
        return value.map((entry) => normalizeTableCell(entry)).filter(Boolean).join(', ');
    }
    if (typeof value === 'object' && value !== null) {
        const normalized = Object.values(value)
            .map((entry) => normalizeTableCell(entry))
            .filter((entry) => entry)
            .join(', ');
        return normalized || '';
    }
    // Fallback for any other type
    try {
        return String(value) || '';
    } catch {
        return '';
    }
}

// SERVICE_TABLE_CONFIG: Maps funding codes to template table field names (must match monthlyStatement.json exactly)
const SERVICE_TABLE_CONFIG = {
    HSQ: {
        delivered: {
            tableName: 'Table P6-1 copy',
            columns: ['date', 'service', 'unit', 'quantity', 'unitPrice', 'totalAmount', 'govSubsidy', 'participantContribution'],
            totals: [['$P6-1  copy', '$P3-3'], ['$P6-2 copy', '$P3-4'], ['$P6-3 copy', '$P3-5']],
            rowType: 'delivered'
        },
        adjustment: {
            tableName: 'Table P7-1 copy',
            columns: ['date', 'service', 'unit', 'quantity', 'unitPrice', 'totalAmount', 'govSubsidy', 'participantContribution'],
            totals: ['$P7-1 copy', '$P7-2 copy', '$P7-3 copy'],
            rowType: 'adjustment'
        }
    },
    RCP: {
        // RCP uses Table P12-1 copy copy and Table P12-3 copy copy in the template for service tables
        delivered: {
            tableName: 'Table P12-1  copy copy',
            columns: ['date', 'service', 'unit', 'quantity', 'unitPrice', 'totalAmount', 'govSubsidy', 'participantContribution'],
            totals: ['$P12-1  copy copy', '$P11-3   copy copy', '$P12-3  copy copy'],
            rowType: 'delivered'
        },
        adjustment: {
            tableName: 'Table P12-3  copy copy',
            columns: ['date', 'service', 'unit', 'quantity', 'unitPrice', 'totalAmount', 'govSubsidy', 'participantContribution'],
            totals: ['$P12-7  copy copy', '$P11-8 copy copy copy', '$P11-9 1 copy copy copy'],
            rowType: 'adjustment'
        }
    },
    EOL: {
        delivered: {
            tableName: 'Table P9-1',
            // Provider column removed per spec; ", by {Associated Provider}" is shown in Service when Delivered by = Associated Providers
            columns: ['date', 'service', 'unit', 'quantity', 'unitPrice', 'totalAmount', 'govSubsidy', 'participantContribution'],
            totals: ['$P9-1', '$P9-2', '$P9-3'],
            rowType: 'delivered'
        },
        adjustment: {
            tableName: 'Table P9-2',
            columns: ['date', 'service', 'unit', 'quantity', 'unitPrice', 'totalAmount', 'govSubsidy', 'participantContribution'],
            totals: ['$P9-4', '$P9-5', '$P9-6'],
            rowType: 'adjustment'
        }
    },
    ATS: {
        delivered: {
            tableName: 'Table P10-1  copy',
            columns: ['date', 'service', 'unit', 'quantity', 'unitPrice', 'totalAmount', 'govSubsidy', 'participantContribution'],
            totals: ['$P10-1  copy', '$P10-3 copy', '$P10-3  copy'],
            rowType: 'delivered'
        },
        adjustment: {
            tableName: 'Table P10-3 copy',
            columns: ['date', 'service', 'unit', 'quantity', 'unitPrice', 'totalAmount', 'govSubsidy', 'participantContribution'],
            totals: ['$P10-7 copy', '$P10-8 copy', '$P10-9 copy'],
            rowType: 'adjustment'
        },
        committed: {
            tableName: 'Table P10-2 copy',
            columns: ['date', 'service', 'unit', 'quantity', 'unitPrice', 'totalAmount', 'govSubsidy', 'participantContribution'],
            totals: ['$P10-4 copy', '$P10-5 copy', '$P10-6 copy'],
            rowType: 'committed'
        }
    },
    ATO: {
        delivered: {
            tableName: 'Table P11-1  copy',
            columns: ['date', 'service', 'unit', 'quantity', 'unitPrice', 'totalAmount', 'govSubsidy', 'participantContribution'],
            totals: ['$P11-1 copy', '$P11-3  copy', '$P11-3 copy'],
            rowType: 'delivered'
        },
        adjustment: {
            tableName: 'Table P11-3  copy',
            columns: ['date', 'service', 'unit', 'quantity', 'unitPrice', 'totalAmount', 'govSubsidy', 'participantContribution'],
            totals: ['$P11-7  copy', '$P11-8 copy', '$P11-9 1 copy'],
            rowType: 'adjustment'
        },
        committed: {
            tableName: 'Table P11-2 copy',
            columns: ['date', 'service', 'unit', 'quantity', 'unitPrice', 'totalAmount', 'govSubsidy', 'participantContribution'],
            totals: ['$P11-4 copy', '$P11-5 copy', '$P11-6 copy'],
            rowType: 'committed'
        }
    },
    HMB: {
        delivered: {
            tableName: 'Table P12-1  copy',
            columns: ['date', 'service', 'unit', 'quantity', 'unitPrice', 'totalAmount', 'govSubsidy', 'participantContribution'],
            totals: ['$P12-1  copy', '$P11-3   copy', '$P12-3  copy'],
            rowType: 'delivered'
        },
        adjustment: {
            tableName: 'Table P12-3  copy',
            columns: ['date', 'service', 'unit', 'quantity', 'unitPrice', 'totalAmount', 'govSubsidy', 'participantContribution'],
            totals: ['$P12-7  copy', '$P11-8 copy copy', '$P11-9 1 copy copy'],
            rowType: 'adjustment'
        },
        committed: {
            tableName: 'Table P11-2 copy copy',
            columns: ['date', 'service', 'unit', 'quantity', 'unitPrice', 'totalAmount', 'govSubsidy', 'participantContribution'],
            totals: ['$P12-4  copy', '$P11-5 copy copy', '$P11-6  copy'],
            rowType: 'committed'
        }
    }
};

const SERVICE_TABLE_TOTAL_ORDER = ['amount', 'gov', 'participant'];

function normalizeStatus(value) {
    if (!value) return '';
    if (typeof value === 'string') {
        return value.toLowerCase();
    }
    if (typeof value === 'object' && value !== null) {
        return (value.name || value.toString()).toLowerCase();
    }
    return value.toString().toLowerCase();
}

function resolveServiceProviderName(service = {}, business) {
    const deliveredByStr = (service.deliveredBy || '').toString().toLowerCase();
    if (deliveredByStr.includes('associated')) {
        return service.serviceProvider || service.associatedProvider || '';
    }
    if (deliveredByStr.includes('company workforce')) {
        return business?.name || service.serviceProvider || '';
    }
    return '';
}

/** Only append ", by {Associated Provider}" when Delivered by is Associated Providers (per spec; provider column removed). */
function isDeliveredByAssociatedProviders(service = {}) {
    const deliveredByStr = (service.deliveredBy || '').toString().toLowerCase();
    return deliveredByStr.includes('associated');
}

function resolveServiceDateValue(service = {}, rowType = 'delivered', timezone) {
    if (rowType === 'committed') {
        return 'To be delivered';
    }
    const status = normalizeStatus(service.transactionStatus);
    if (status.includes('adjust') || status.includes('refund') || status.includes('charge')) {
        const appliedAt = service.updatedAt || service.createdAt || service.serviceDeliveryDate || service.actualEnd || service.scheduledStart;
        return formatDateToAU(appliedAt, timezone);
    }
    if (status.includes('cancelled')) {
        return formatDateToAU(service.scheduledServiceDate || service.scheduledStart || service.scheduledShiftStart, timezone);
    }
    return formatDateToAU(
        service.serviceDeliveryDate ||
        service.actualEnd ||
        service.actualStart ||
        service.scheduledServiceDate ||
        service.scheduledStart,
        timezone
    );
}

function resolveServiceCellText(service, business) {
    const baseName = (service.service || service.taskName || '').toString().trim();
    const notesText = cleanRichText(service.notes);
    const providerName = isDeliveredByAssociatedProviders(service) ? resolveServiceProviderName(service, business) : '';
    if (!baseName && notesText) return truncateText(notesText, 2000);
    const serviceLine = baseName
        ? (providerName ? `${baseName}, by ${providerName}` : baseName)
        : 'Service';
    const shouldAppendNotes = !!notesText && (!baseName || !baseName.toLowerCase().includes(notesText.toLowerCase()));
    const enrichedName = shouldAppendNotes ? `${serviceLine}\n${notesText}` : serviceLine;
    return truncateText(enrichedName, 2000);
}

function mapServiceColumnValue(service, column, rowType, business, timezone) {
    switch (column) {
        case 'date':
            return resolveServiceDateValue(service, rowType, timezone);
        case 'provider': {
            const provider = resolveServiceProviderName(service, business) || service.worker || business?.name || '';
            return truncateText(provider, 20);
        }
        case 'service':
            return resolveServiceCellText(service, business);
        case 'unit':
            return service.unit || 'Unit';
        case 'quantity':
            return formatValue(parseNumberValue(service.quantity));
        case 'unitPrice':
            return formatCurrencyValue(parseNumberValue(service.unitPrice));
        case 'totalAmount':
            return formatCurrencyValue(parseNumberValue(service.totalAmount));
        case 'govSubsidy':
            return formatCurrencyValue(parseNumberValue(service.govSubsidy));
        case 'participantContribution':
            return formatCurrencyValue(parseNumberValue(service.participantContribution));
        default:
            return '';
    }
}

function createPlaceholderRow(columns, rowType) {
    return columns.map((column) => {
        if (column === 'service') {
            return rowType === 'committed' ? 'No committed services for this period' : 'No services recorded for this period';
        }
        if (column === 'date' && rowType === 'committed') {
            return 'To be delivered';
        }
        if (['totalAmount', 'govSubsidy', 'participantContribution', 'unitPrice'].includes(column)) {
            return '$0.00';
        }
        if (column === 'quantity') {
            return '0.00';
        }
        return '';
    });
}

function getAdjustmentRawDate(service) {
    return service.updatedAt || service.createdAt || service.serviceDeliveryDate || service.actualEnd || service.scheduledStart;
}

function getCancelledServiceDate(service) {
    return service.scheduledServiceDate || service.scheduledStart || service.scheduledShiftStart;
}

function getDeliveredServiceDate(service) {
    return service.serviceDeliveryDate || service.actualEnd || service.actualStart || service.scheduledServiceDate || service.scheduledStart;
}

function toValidDate(raw) {
    const d = raw instanceof Date ? raw : new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
}

function parseValidDate(dateStr) {
    if (!dateStr) return null;
    const d = new Date(dateStr);
    return Number.isNaN(d.getTime()) ? null : d;
}

function getServiceSortDate(service, rowType = 'delivered') {
    if (rowType === 'committed') return null;
    const status = normalizeStatus(service.transactionStatus);
    if (status.includes('adjust') || status.includes('refund') || status.includes('charge')) {
        const raw = getAdjustmentRawDate(service);
        if (!raw) return null;
        return toValidDate(raw);
    }
    const dateStr = status.includes('cancelled')
        ? getCancelledServiceDate(service)
        : getDeliveredServiceDate(service);
    return parseValidDate(dateStr);
}

function buildServiceTableRows(services = [], config = {}, business, timezone) {
    const { columns = [], rowType = 'delivered' } = config;
    const totals = { amount: 0, gov: 0, participant: 0 };

    const sortedServices = [...services].sort((a, b) => {
        const dateA = getServiceSortDate(a, rowType);
        const dateB = getServiceSortDate(b, rowType);
        if (!dateA && !dateB) return 0;
        if (!dateA) return 1;
        if (!dateB) return -1;
        return dateA.getTime() - dateB.getTime();
    });

    const rawRows = sortedServices.map((service) => {
        const totalAmount = parseNumberValue(service.totalAmount);
        const gov = parseNumberValue(service.govSubsidy);
        const participant = parseNumberValue(service.participantContribution);

        totals.amount += totalAmount;
        totals.gov += gov;
        totals.participant += participant;

        return columns.map((column) => mapServiceColumnValue(service, column, rowType, business, timezone));
    });

    const baseRows = rawRows.length > 0 ? rawRows : [createPlaceholderRow(columns, rowType)];

    const rows = baseRows.map((row) =>
        columns.map((_, colIndex) => normalizeTableCell(row?.[colIndex]))
    );

    return { rows, totals };
}

function applyBudgetMapping(templateInputs, aggregate, mappings = []) {
    mappings.forEach((entry) => {
        const value = typeof entry.value === 'function' ? entry.value(aggregate) : entry.value;
        const fields = Array.isArray(entry.field) ? entry.field : [entry.field];
        if (entry.type === 'currency') {
            fields.forEach((f) => setCurrencyField(templateInputs, f, value));
        } else if (entry.type === 'multi') {
            fields.forEach((f) => setMultiValueField(templateInputs, f, value));
        }
    });
}

function validateRequestParams(req) {
    const { workspaceId, boardId } = req.params;
    if (!req.body.items?.length) {
        error('Webhook-Service', 'Server error', { message: "There are no items." }, req ?? null);
        throw new Error('No items found in the payload');
    }
    return { workspaceId, boardId };
}

async function handlePDFSuccess(workspaceId, boardId, itemId, fileUrl, docType, req, res) {
    await setIntegrationMessage(workspaceId, boardId, itemId, `Your ${docType} has been successfully created.\n`);
    await setPDFLinkAttribute(workspaceId, boardId, itemId, fileUrl, docType);
    logAuditTrail({
        workspaceId,
        action: `Generate PDF ${docType}`,
        detail: `Resource ID: ${itemId}, Link: ${fileUrl}`,
        req
    });
    await PDFLink.insertOne({
        workspaceId,
        itemId,
        type: docType,
        pdfLink: fileUrl,
        createdBy: "",
        isDeleted: false,
        SignatureStatus: "Unsigned"
    });
    info('Webhook-Service', `Successfully generating PDF ${docType.toLowerCase()}`, { link: fileUrl }, req ?? null);
    return res.json({ pdfUrl: fileUrl });
}

function buildInvoiceOrderLines(invoiceValues, jobPlanningValues, serviceFeeTypeValues) {
    const gst = invoiceValues["GST"] == "10%" ? "10%" : "0%";
    const gstLabel = gst == "10%" ? "10%" : "GST Free";
    let subTotal = 0;
    let desc = `[["${jobPlanningValues.jobTitle}-${serviceFeeTypeValues.feeType}-${formatValue(invoiceValues["Job Duration (Hrs.)"])}Hrs.", "1", "${formatValue(invoiceValues["Payable Service Fee($) - GST Excl."])}", "${gstLabel}", "${formatValue(invoiceValues["Payable Service Fee($) - GST Excl."])}"]`;
    subTotal += parseFloat(invoiceValues["Payable Service Fee($) - GST Excl."]);
    if (invoiceValues["Payable Material Fee($) - GST Excl."] > 0) {
        desc += `,["Used Material/Part", "1", "${formatValue(invoiceValues["Payable Material Fee($) - GST Excl."])}", "${gstLabel}", "${formatValue(invoiceValues["Payable Material Fee($) - GST Excl."])}"]`;
        subTotal += parseFloat(invoiceValues["Payable Material Fee($) - GST Excl."]);
    }
    if (invoiceValues["Other Payable Fee($) - GST Excl."] > 0) {
        desc += `,["Other Payable Fee", "1", "${formatValue(invoiceValues["Other Payable Fee($) - GST Excl."])}", "${gstLabel}", "${formatValue(invoiceValues["Other Payable Fee($) - GST Excl."])}"]`;
        subTotal += parseFloat(invoiceValues["Other Payable Fee($) - GST Excl."]);
    }
    desc += "]";
    return { invoiceDescription: desc, subTotal: formatValue(subTotal), gst };
}

async function processInvoiceItem(item, workspaceId, boardId, business, req, res) {
    try {
        await validateItemBelongsToTenant(workspaceId, boardId, item.id);
        await setIntegrationMessage(workspaceId, boardId, item.id, "Running...");

        const [jobPlanningValues, serviceFeeTypeValues] = await getJobReportingReferencedItems(workspaceId, boardId, item.id);
        if (!jobPlanningValues) throw new Error("Job planning information is required. Job reporting is missing a job planning reference.");
        if (!serviceFeeTypeValues) throw new Error("Service fee type information is required. Job reporting is missing a service fee type reference.");

        const [contactValues] = await getJobPlanningReferencedItems(workspaceId, boardId, jobPlanningValues.id);
        if (!contactValues) throw new Error("Client information is required. Job planning is missing a client reference.");

        const templatePath = path.join(__dirname, '..', 'assets', 'invoice.json');
        const template = JSON.parse(await fs.readFile(templatePath, 'utf8'));
        enableRepeatHeadOnTables(template);

        const logoBase64 = await getLogoData(business);
        const invoiceNumber = business.documentNumbering.invoice.prefix + business.documentNumbering.invoice.nextNumber;
        const invoiceValues = item.values;
        const invoiceDate = invoiceValues["Issue Date"] ? invoiceValues["Issue Date"].replace('Z', '') : "";
        const dueDate = invoiceValues["Due Date"] ? invoiceValues["Due Date"].replace('Z', '') : "";

        const { invoiceDescription, subTotal, gst } = buildInvoiceOrderLines(invoiceValues, jobPlanningValues, serviceFeeTypeValues);
        const gstTotal = formatValue((subTotal * parseFloat(gst) / 100));
        const total = formatValue(parseFloat(subTotal) + parseFloat(gstTotal));

        const auLocale = { month: 'numeric', day: 'numeric', year: 'numeric' };
        const pdfBytes = await generate({
            template,
            inputs: [{
                logo: logoBase64,
                subtotal: subTotal,
                totalGST: gstTotal,
                total,
                clientDetails: JSON.stringify({ Address: contactValues.address, Suburb: contactValues.suburb, State: contactValues.state, Postcode: contactValues.postcode, Client: contactValues.client }),
                invoiceDetails: JSON.stringify({ Date: invoiceDate ? new Date(invoiceDate).toLocaleString('en-AU', auLocale) : new Date().toLocaleString('en-AU', auLocale), "Invoice Number": invoiceNumber }),
                companyName: JSON.stringify({ "Company Name": business.name }),
                companyDetails: JSON.stringify({ ABN: business.abn, "Street Address": business.address.street, Suburb: business.address.suburb, State: business.address.state, Postcode: business.address.postcode, Country: business.address.country }),
                orders: invoiceDescription,
                "dueDate": dueDate ? new Date(dueDate).toLocaleString('en-AU', auLocale) : new Date().toLocaleString('en-AU', auLocale),
                "Bank Details": JSON.stringify({ "Account Name": business.bankDetails.accountName, "Bank Name": business.bankDetails.bankName, BSB: business.bankDetails.bsb, "Account Number": business.bankDetails.accountNumber, "invoice Number": invoiceNumber })
            }],
            plugins: { text, image, line, table, multiVariableText }
        });

        const filename = `output/${workspaceId}/${boardId}/invoices/${invoiceNumber + '-ISO+™-' + item.id}.pdf`;
        const uploadResult = await uploadFileToS3(Buffer.from(pdfBytes), filename);
        if (uploadResult['$metadata'].httpStatusCode === 200) {
            const fileUrl = await getS3FileUrl(filename);
            await handlePDFSuccess(workspaceId, boardId, item.id, fileUrl, 'Invoice', req, res);
            await setGeneratedField(workspaceId, boardId, item.id, `${invoiceNumber} (ISO+™)`);
            await saveInvoiceNumber(workspaceId, boardId, item.id, `${invoiceNumber} (ISO+™)`, 'PDF', fileUrl);
            business.documentNumbering.invoice.nextNumber += 1;
            await business.save();
        } else {
            throw new Error('Upload of PDF failed, please provide correct information.');
        }
    } catch (err) {
        await handlePDFError(err, workspaceId, boardId, item.id, 'Generate PDF Invoice', req, res);
    }
}

/**
 * @openapi
 * /api/pdf/{workspaceId}/{boardId}/invoice:
 *   post:
 *     tags: [PDF]
 *     summary: Generate invoice PDF(s) from items (ISO+ automation target)
 *     description: Public endpoint. Processes each item in the payload and generates a PDF.
 *     security: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               items: { type: array, items: { type: object } }
 *     responses:
 *       200: { description: PDF(s) generated }
 *       500: { description: Server error }
 */
router.post('/:workspaceId/:boardId/invoice', async (req, res) => {
    try {
        const { workspaceId, boardId } = validateRequestParams(req);
        const business = await getValidatedBusiness(workspaceId);
        await Promise.all(req.body.items.map(item => processInvoiceItem(item, workspaceId, boardId, business, req, res)));
    } catch (err) {
        error('Webhook-Service', 'Server error', { message: err.message, stack: err.stack }, req ?? null);
        return res.status(200).json({ message: err.message });
    }
});

function stripDateZ(val) { return val ? val.replace('Z', '') : ''; }
function auDateStr(dateStr) {
    const auLocale = { month: 'numeric', day: 'numeric', year: 'numeric' };
    return dateStr ? new Date(dateStr).toLocaleString('en-AU', auLocale) : new Date().toLocaleString('en-AU', auLocale);
}
function calcGstAmounts(values) {
    const gst = values["GST"] == "10%" ? "10%" : "0%";
    const gstLabel = gst == "10%" ? "10%" : "GST Free";
    const qty = values.Quantity || 1;
    const unitPrice = values['Unit Price($) - GST Excl.'] || 1;
    const subTotal = formatValue(qty * unitPrice);
    const gstTotal = formatValue(subTotal * parseFloat(gst) / 100);
    const total = formatValue(parseFloat(subTotal) + parseFloat(gstTotal));
    return { gst, gstLabel, subTotal, gstTotal, total };
}
function buildCompanyDetails(business) {
    return JSON.stringify({ ABN: business.abn, "Street Address": business.address.street, Suburb: business.address.suburb, State: business.address.state, Postcode: business.address.postcode, Country: business.address.country });
}
async function uploadPdfAndFinalize(pdfBytes, filename, workspaceId, boardId, itemId, docLabel, docNumber, onSuccess) {
    const uploadResult = await uploadFileToS3(Buffer.from(pdfBytes), filename);
    if (uploadResult['$metadata'].httpStatusCode !== 200) throw new Error('Upload of PDF failed, please provide correct information.');
    const fileUrl = await getS3FileUrl(filename);
    await onSuccess(fileUrl);
}

async function processPurchaseOrderItem(item, workspaceId, boardId, business, req, res) {
    try {
        await validateItemBelongsToTenant(workspaceId, boardId, item.id);
        await setIntegrationMessage(workspaceId, boardId, item.id, "Running...");

        const [contractorValues, jobTypeValues] = await getPurchaseOrderReferencedItems(workspaceId, boardId, item.id);
        if (!contractorValues) throw new Error("Contractor information is required. Purchase order is missing Contractor.");
        if (!jobTypeValues) throw new Error("Job type information is required. Purchase order is missing Job Type.");

        const template = JSON.parse(await fs.readFile(path.join(__dirname, '..', 'assets', 'purchaseorder.json'), 'utf8'));
        enableRepeatHeadOnTables(template);
        const logoBase64 = await getLogoData(business);
        const poNumber = business.documentNumbering.purchaseOrder.prefix + business.documentNumbering.purchaseOrder.nextNumber;
        const vals = item.values;
        const { gstLabel, subTotal, gstTotal, total } = calcGstAmounts(vals);
        const issueDate = stripDateZ(vals["Issue Date"]);
        const deliveryDate = stripDateZ(vals["Delivery Date"]);
        const additionalNotes = vals['Additional Notes'] ? stripHtmlTags(vals['Additional Notes']) : '';
        const jobDesc = vals['Job Description'] ? ` - ${stripHtmlTags(vals['Job Description'])}` : '';

        const inputs = {
            logo: logoBase64,
            subtotal: subTotal,
            totalGST: gstTotal,
            total,
            clientDetails: JSON.stringify({ Address: contractorValues.address, Suburb: contractorValues.suburb, State: contractorValues.state, Postcode: contractorValues.postcode, Supplier: contractorValues.contractor }),
            companyDetails: buildCompanyDetails(business),
            quoteDetails: JSON.stringify({ "Issue Date": auDateStr(issueDate), "expiry Date": auDateStr(deliveryDate), "PO Number": poNumber }),
            companyName: JSON.stringify({ "Company Name": business.name }),
            termsInput: JSON.stringify({ "Delivery Address": `${contractorValues.address} ${contractorValues.suburb} ${contractorValues.state} ${contractorValues.postcode}`, "Additional Notes": additionalNotes || ' ', "Accounts Payable Payment Terms": business.bankDetails.accountsPayableTerms || ' ' }),
            orders: `[["${vals['Job Title']}${jobDesc}", "${formatValue(vals.Quantity || 1)}", "${formatValue(vals['Unit Price($) - GST Excl.'] || 1)}", "${gstLabel}", "${formatValue((vals.Quantity || 1) * (vals['Unit Price($) - GST Excl.'] || 1))}"]]`
        };

        const pdfBytes = await generate({ template, inputs: [inputs], plugins: { text, image, line, table, multiVariableText } });
        const filename = `output/${workspaceId}/${boardId}/purchaseorder/${poNumber + '-ISO+™-' + item.id}.pdf`;
        await uploadPdfAndFinalize(pdfBytes, filename, workspaceId, boardId, item.id, 'Purchase Order', poNumber, async (fileUrl) => {
            await handlePDFSuccess(workspaceId, boardId, item.id, fileUrl, 'Purchase Order', req, res);
            await setGeneratedField(workspaceId, boardId, item.id, `${poNumber} (ISO+™)`);
            business.documentNumbering.purchaseOrder.nextNumber += 1;
            await business.save();
        });
    } catch (err) {
        await handlePDFError(err, workspaceId, boardId, item.id, 'Generate PDF Purchase Order', req, res);
    }
}

/**
 * @openapi
 * /api/pdf/{workspaceId}/{boardId}/purchaseorder:
 *   post:
 *     tags: [PDF]
 *     summary: Generate a purchase order PDF (ISO+ automation target)
 *     security: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, description: Items/automation payload }
 *     responses:
 *       200: { description: PDF generated }
 *       500: { description: Server error }
 */
router.post('/:workspaceId/:boardId/purchaseorder', async (req, res) => {
    try {
        const { workspaceId, boardId } = validateRequestParams(req);
        const business = await getValidatedBusiness(workspaceId);
        await Promise.all(req.body.items.map(item => processPurchaseOrderItem(item, workspaceId, boardId, business, req, res)));
    } catch (err) {
        error('Webhook-Service', 'Server error', { message: err.message, stack: err.stack }, req ?? null);
        return res.status(200).json({ message: err.message });
    }
});

async function processQuoteItem(item, workspaceId, boardId, business, req, res) {
    try {
        await validateItemBelongsToTenant(workspaceId, boardId, item.id);
        await setIntegrationMessage(workspaceId, boardId, item.id, "Running...");

        const [contactValues, jobTypeValues] = await getQuoteReferencedItems(workspaceId, boardId, item.id);
        if (!contactValues) throw new Error("Client information is required.");
        if (!jobTypeValues) throw new Error("Job Type is required.");

        const template = JSON.parse(await fs.readFile(path.join(__dirname, '..', 'assets', 'quote.json'), 'utf8'));
        enableRepeatHeadOnTables(template);
        const logoBase64 = await getLogoData(business);
        const quoteNumber = business.documentNumbering.quote.prefix + business.documentNumbering.quote.nextNumber;
        const vals = item.values;
        const { gstLabel, subTotal, gstTotal, total } = calcGstAmounts(vals);
        const issueDate = stripDateZ(vals['Issue Date']);
        const expiryDate = stripDateZ(vals['Expiry Date']);
        const jobDesc = vals['Job Description'] ? stripHtmlTags(vals['Job Description']) : '';

        const pdfBytes = await generate({
            template,
            inputs: [{
                logo: logoBase64,
                subtotal: subTotal,
                totalGST: gstTotal,
                total,
                clientDetails: JSON.stringify({ Address: contactValues.address, Suburb: contactValues.suburb, State: contactValues.state, Postcode: contactValues.postcode, Client: contactValues.client }),
                quoteDetails: JSON.stringify({ "Issue Date": auDateStr(issueDate), "expiry Date": auDateStr(expiryDate), "Quote Number": quoteNumber }),
                companyName: JSON.stringify({ "Company Name": business.name }),
                companyDetails: buildCompanyDetails(business),
                orders: `[["${vals['Job Title']} - ${jobDesc}","${formatValue(vals.Quantity || 1)}","${formatValue(vals['Unit Price($) - GST Excl.'] || 1)}", "${gstLabel}", "${formatValue((vals.Quantity || 1) * (vals['Unit Price($) - GST Excl.'] || 1))}"]]`,
                termsInputs: JSON.stringify({ "Accounts Receivable Payment Terms": business.bankDetails.accountsReceivableTerms || ' ' })
            }],
            plugins: { text, image, line, table, multiVariableText }
        });

        const filename = `output/${workspaceId}/${boardId}/quote/${quoteNumber + '-ISO+™-' + item.id}.pdf`;
        await uploadPdfAndFinalize(pdfBytes, filename, workspaceId, boardId, item.id, 'Quote', quoteNumber, async (fileUrl) => {
            await handlePDFSuccess(workspaceId, boardId, item.id, fileUrl, 'Quote', req, res);
            await setGeneratedField(workspaceId, boardId, item.id, `${quoteNumber} (ISO+™)`);
            business.documentNumbering.quote.nextNumber += 1;
            await business.save();
        });
    } catch (err) {
        await handlePDFError(err, workspaceId, boardId, item.id, 'Generate PDF Quote', req, res);
    }
}

/**
 * @openapi
 * /api/pdf/{workspaceId}/{boardId}/quote:
 *   post:
 *     tags: [PDF]
 *     summary: Generate a quote PDF (ISO+ automation target)
 *     security: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, description: Items/automation payload }
 *     responses:
 *       200: { description: PDF generated }
 *       500: { description: Server error }
 */
router.post('/:workspaceId/:boardId/quote', async (req, res) => {
    try {
        const { workspaceId, boardId } = validateRequestParams(req);
        const business = await getValidatedBusiness(workspaceId);
        await Promise.all(req.body.items.map(item => processQuoteItem(item, workspaceId, boardId, business, req, res)));
    } catch (err) {
        error('Webhook-Service', 'Server error', { message: err.message, stack: err.stack }, req ?? null);
        return res.status(200).json({ message: err.message });
    }
});

function formatOptionalAUDate(dateStr) {
    const auLocale = { month: 'numeric', day: 'numeric', year: 'numeric' };
    return dateStr ? new Date(dateStr).toLocaleString('en-AU', auLocale) : new Date().toLocaleString('en-AU', auLocale);
}

function dateOnlyAU(d) {
    if (!d) return '';
    return new Date(d).toLocaleString('en-AU', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function getNdisQuoteDirectSupportRow(vals, directSupportValues, gstLabel) {
    if (!vals['Quantity (Direct Support)'] || !vals['Unit Price for Direct Support($)']) return null;
    const desc = `${vals['Direct Support Item Number'] || ''}${directSupportValues?.itemName ? '-' + directSupportValues.itemName : ''}`;
    const qty = Number(vals['Quantity (Direct Support)']) || 0;
    const unitPrice = Number(vals['Unit Price for Direct Support($)']) || 0;
    return { row: [desc || 'Direct Support', vals['Unit (Direct Support)'] || '', formatValue(qty), formatValue(unitPrice), gstLabel, formatValue(qty * unitPrice)], amount: qty * unitPrice };
}

function getNdisQuoteProviderTravelRow(vals, providerTravelValues, gstLabel) {
    if (!vals['Quantity (Provider Travel)'] || !vals['Unit Price for Provider Travel($)']) return null;
    const desc = `${vals['Provider Travel - Non-Labour Cost Item Number'] || ''}${providerTravelValues?.itemName ? '-' + providerTravelValues.itemName : ''}`;
    const qty = Number(vals['Quantity (Provider Travel)']) || 0;
    const unitPrice = Number(vals['Unit Price for Provider Travel($)']) || 0;
    return { row: [desc || 'Provider Travel - Non-Labour Cost', vals['Unit (Provider Travel - Non-Labour Cost)'] || '', formatValue(qty), formatValue(unitPrice), gstLabel, formatValue(qty * unitPrice)], amount: qty * unitPrice };
}

function getNdisQuoteActivityTransportRow(vals, activityBasedTransportValues, gstLabel) {
    if (!vals['Quantity (Activity Based Transport)'] || !vals['Unit Price for Activity Based Transport($)']) return null;
    const desc = `${vals['Activity Based Transport Item Number'] || ''}${activityBasedTransportValues?.itemName ? '-' + activityBasedTransportValues.itemName : ''}`;
    const qty = Number(vals['Quantity (Activity Based Transport)']) || 0;
    const unitPrice = Number(vals['Unit Price for Activity Based Transport($)']) || 0;
    return { row: [desc || 'Activity Based Transport', vals['Unit (Activity Based Transport)'] || '', formatValue(qty), formatValue(unitPrice), gstLabel, formatValue(qty * unitPrice)], amount: qty * unitPrice };
}

function getNdisQuoteCentreCapitalRow(vals, centreCapitalCostsValues, gstLabel) {
    if (!vals['Quantity (Centre Capital Costs)'] || !vals['Unit Price for Centre Capital Costs($)']) return null;
    const desc = `${vals['Centre Capital Costs Item'] || ''}${centreCapitalCostsValues?.itemName ? '-' + centreCapitalCostsValues.itemName : ''}`;
    const qty = Number(vals['Quantity (Centre Capital Costs)']) || 0;
    const unitPrice = Number(vals['Unit Price for Centre Capital Costs($)']) || 0;
    return { row: [desc || 'Centre Capital Costs', vals['Unit (Centre Capital Costs)'] || '', formatValue(qty), formatValue(unitPrice), gstLabel, formatValue(qty * unitPrice)], amount: qty * unitPrice };
}

function getNdisQuoteLabourTravelRow(vals, providerTravelLabourTravelTime, gstLabel) {
    if (!vals['Quantity (Labour Travel Time)']) return null;
    const desc = 'Provider Travel - Labour Travel Time Costs' + (providerTravelLabourTravelTime?.itemName ? '-' + providerTravelLabourTravelTime.itemName : '');
    const qty = Number(vals['Quantity (Labour Travel Time)']) || 0;
    const unitPrice = Number(vals['Unit Price for Labour Travel Time ($)']) || 1;
    return { row: [desc, vals['Unit (Labour Travel Time)'] || '', formatValue(qty), formatValue(unitPrice), gstLabel, formatValue(qty * unitPrice)], amount: qty * unitPrice };
}

function getNdisQuoteAllowancesRow(vals, gstLabel) {
    if (!vals['Allowances'] || !vals['Allowances Amount($)']) return null;
    const desc = isEmpty(vals['Allowances']) ? 'Allowances' : `Allowances - ${vals['Allowances']}`;
    const unitPrice = Number(vals['Allowances Amount($)']) || 0;
    return { row: [desc, vals['Unit (Allowances)'] || ' ', formatValue(1), formatValue(unitPrice), gstLabel, formatValue(unitPrice)], amount: unitPrice };
}

function getNdisQuoteNonFaceToFaceRow(vals, gstLabel) {
    if (!vals['Non-Face-to-Face Supports'] || !vals['Quantity (Non-Face-to-Face Support)']) return null;
    const desc = isEmpty(vals['Non-Face-to-Face Supports']) ? 'Non-Face-to-Face Support' : `Non-Face-to-Face Support - ${vals['Non-Face-to-Face Supports']}`;
    const qty = Number(vals['Quantity (Non-Face-to-Face Support)']) || 0;
    const unitPrice = Number(vals['Unit Price for Non-Face-to-Face Support ($)']) || 1;
    return { row: [desc, vals['Unit (Non-Face-to-Face Support)'] || ' ', formatValue(qty), formatValue(unitPrice), gstLabel, formatValue(qty * unitPrice)], amount: qty * unitPrice };
}

function buildNdisQuoteOrdersArr(NDISQuoteValues, directSupportValues, providerTravelValues, activityBasedTransportValues, centreCapitalCostsValues, providerTravelLabourTravelTime, gstLabel) {
    const ordersArr = [];
    let subTotal = 0;
    const rows = [
        getNdisQuoteDirectSupportRow(NDISQuoteValues, directSupportValues, gstLabel),
        getNdisQuoteProviderTravelRow(NDISQuoteValues, providerTravelValues, gstLabel),
        getNdisQuoteActivityTransportRow(NDISQuoteValues, activityBasedTransportValues, gstLabel),
        getNdisQuoteCentreCapitalRow(NDISQuoteValues, centreCapitalCostsValues, gstLabel),
        getNdisQuoteLabourTravelRow(NDISQuoteValues, providerTravelLabourTravelTime, gstLabel),
        getNdisQuoteAllowancesRow(NDISQuoteValues, gstLabel),
        getNdisQuoteNonFaceToFaceRow(NDISQuoteValues, gstLabel),
    ];
    for (const r of rows) {
        if (r) { ordersArr.push(r.row); subTotal += r.amount; }
    }
    return { ordersArr, subTotal };
}

async function processNdisQuoteItem(item, workspaceId, boardId, business, req, res) {
    try {
        await validateItemBelongsToTenant(workspaceId, boardId, item.id);
        await setIntegrationMessage(workspaceId, boardId, item.id, "Running...");

        const [serviceAreaValues, directSupportValues, providerTravelValues, activityBasedTransportValues, centreCapitalCostsValues, providerTravelLabourTravelTime] = await getQuoteNDISReferencedItems(workspaceId, boardId, item.id);
        if (!serviceAreaValues) throw new Error("Service Area value is required.");

        const template = JSON.parse(await fs.readFile(path.join(__dirname, '..', 'assets', 'NDISquote.json'), 'utf8'));
        enableRepeatHeadOnTables(template);
        const logoBase64 = await getLogoData(business);
        const quoteNumber = business.documentNumbering.quote.prefix + business.documentNumbering.quote.nextNumber;
        const vals = item.values;
        const gstLabel = "GST Free";
        const daysOfWeek = Array.isArray(vals["Days of the Week"]) && vals["Days of the Week"].length > 0 ? vals["Days of the Week"].join(', ') : " ";

        const { ordersArr, subTotal: rawSubTotal } = buildNdisQuoteOrdersArr(vals, directSupportValues, providerTravelValues, activityBasedTransportValues, centreCapitalCostsValues, providerTravelLabourTravelTime, gstLabel);
        const subTotal = formatValue(rawSubTotal);
        const gstTotal = formatValue(0);
        const total = formatValue(parseFloat(subTotal) + parseFloat(gstTotal));

        const pdfBytes = await generate({
            template,
            inputs: [{
                logo: logoBase64, subtotal: subTotal, totalGST: gstTotal, total,
                clientDetails: JSON.stringify({ Address: vals['Recipient Address'] || ' ', Suburb: vals['Suburb'] || ' ', State: vals['State'] || ' ', Postcode: vals['Postcode'] || ' ', Client: vals['Recipient of the Quote'] || ' ' }),
                quoteDetails: JSON.stringify({ "Issue Date": formatOptionalAUDate(stripDateZ(vals['Issue Date'])), "expiry Date": formatOptionalAUDate(stripDateZ(vals['Expiry Date'])), "Quote Number": quoteNumber }),
                companyName: JSON.stringify({ "Company Name": business.name }),
                companyDetails: buildCompanyDetails(business),
                orders: JSON.stringify(ordersArr),
                termsInputs: JSON.stringify({ "Accounts Receivable Payment Terms": business.bankDetails.accountsReceivableTerms || ' ' }),
                field17: JSON.stringify({ "From Date": formatOptionalAUDate(stripDateZ(vals['From Date'])), "To Date": formatOptionalAUDate(stripDateZ(vals['To Date'])), "Days of the week": daysOfWeek })
            }],
            plugins: { text, image, line, table, multiVariableText }
        });

        const filename = `output/${workspaceId}/${boardId}/NDIS-quote/${quoteNumber + '-ISO+™-' + item.id}.pdf`;
        await uploadPdfAndFinalize(pdfBytes, filename, workspaceId, boardId, item.id, 'NDIS Quote', quoteNumber, async (fileUrl) => {
            await handlePDFSuccess(workspaceId, boardId, item.id, fileUrl, 'NDIS Quote', req, res);
            await setGeneratedField(workspaceId, boardId, item.id, `${quoteNumber} (ISO+™)`);
            business.documentNumbering.quote.nextNumber += 1;
            await business.save();
        });
    } catch (err) {
        await handlePDFError(err, workspaceId, boardId, item.id, 'Generate PDF NDIS Quote', req, res);
    }
}

/**
 * @openapi
 * /api/pdf/{workspaceId}/{boardId}/quotendis:
 *   post:
 *     tags: [PDF]
 *     summary: Generate an NDIS quote PDF (ISO+ automation target)
 *     security: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, description: Items/automation payload }
 *     responses:
 *       200: { description: PDF generated }
 *       500: { description: Server error }
 */
router.post('/:workspaceId/:boardId/quotendis', async (req, res) => {
    try {
        const { workspaceId, boardId } = validateRequestParams(req);
        const business = await getValidatedBusiness(workspaceId);
        await Promise.all(req.body.items.map(item => processNdisQuoteItem(item, workspaceId, boardId, business, req, res)));
    } catch (err) {
        error('Webhook-Service', 'Server error', { message: err.message, stack: err.stack }, req ?? null);
        return res.status(200).json({ message: err.message });
    }
});

function buildNdisInvoiceDirectSupportHourLine(invoiceValues, servicePlanValues, groupSize, gstLabel) {
    if (servicePlanValues?.directSupportUnit !== "Hour(H)") return null;
    const unitPrice = Number(servicePlanValues?.directSupportUnitPrice) / groupSize || 0;
    const itemNumber = servicePlanValues?.directSupportItemNumber || '';
    const itemName = servicePlanValues?.directSupportItemName || '';
    const dtLocale = { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' };
    const startTime = invoiceValues["Actual Shift Start Date and Time"] ? new Date(invoiceValues["Actual Shift Start Date and Time"]).toLocaleString('en-AU', dtLocale) : '';
    const endTime = invoiceValues["Actual Shift End Date and Time"] ? new Date(invoiceValues["Actual Shift End Date and Time"]).toLocaleString('en-AU', dtLocale) : '';
    let qty = 0;
    const dur = Number(invoiceValues["Actual Shift Duration(Hr.)"]);
    if (typeof dur === 'number' && !isNaN(dur)) qty = Number(dur.toFixed(1));
    const amountValue = formatValue(Number(invoiceValues["Direct Support Value($) - Time Based Support"])) || 0;
    const amount = formatValue(qty * unitPrice);
    if (amountValue <= 0) return null;
    let desc = itemName;
    if (itemNumber) desc += ` - ${itemNumber}`;
    if (startTime && endTime) desc += ` - from ${startTime} to ${endTime}`;
    if (!desc) desc = 'Direct Support - Hour based';
    if (groupSize !== 1) desc += ` - Group Size: ${groupSize}`;
    if (parseFloat(formatValue(amountValue)) != parseFloat(formatValue(amount))) throw new Error("Before creating the invoice, please enter the values or click the automatic calculation button and wait for the amounts to be generated.");
    return { row: [desc, servicePlanValues?.directSupportUnit || ' ', formatValue(qty), formatValue(unitPrice), gstLabel, formatValue(amount)], amount: Number(amount) };
}

function buildNdisInvoiceDirectSupportNonHourLine(invoiceValues, servicePlanValues, gstLabel) {
    if (servicePlanValues?.directSupportUnit === "Hour(H)") return null;
    const unitPrice = Number(servicePlanValues?.directSupportUnitPrice) || 0;
    const itemNumber = servicePlanValues?.directSupportItemNumber || '';
    const itemName = servicePlanValues?.directSupportItemName || '';
    const quantity = invoiceValues["Quantity (Direct Support - Non Time Based Support)"] || 0;
    const unit = servicePlanValues?.directSupportUnit || '';
    const qty = Number(quantity) || 0;
    const amountValue = formatValue(Number(invoiceValues["Direct Support Value($) - Non Time Based Support"])) || 0;
    const amount = formatValue(qty * unitPrice);
    if (amountValue <= 0) return null;
    let desc = itemName;
    if (itemNumber) desc += ` - ${itemNumber}`;
    if (quantity && unit) desc += ` - ${quantity} ${unit}`;
    if (!desc) desc = 'Direct Support - NOT Hour based';
    if (parseFloat(formatValue(amountValue)) != parseFloat(formatValue(amount))) throw new Error("Before creating the invoice, please enter the values or click the automatic calculation button and wait for the amounts to be generated.");
    return { row: [desc, unit || ' ', formatValue(qty), formatValue(unitPrice), gstLabel, formatValue(amount)], amount: Number(amount) };
}

function buildNdisInvoiceProviderTravelLine(invoiceValues, servicePlanValues, gstLabel) {
    const qty = Number(invoiceValues["Provider Travel - Non-Labour Cost Amount($)"]) || 0;
    const amountValue = formatValue(Number(invoiceValues["Provider Travel - Non-Labour Cost Amount($)"])) || 0;
    const amount = formatValue(qty);
    if (amountValue <= 0) return null;
    const mileage = invoiceValues["Provider Travel - Non-Labour - Mileage (kms) as per the Service Plan, if a Vehicle is Used."] || '';
    const others = invoiceValues["Provider Travel - Non-Labour - as per the Service Plan, if other costs are applied."] || '';
    let desc = servicePlanValues?.providerTravelItemName || '';
    if (servicePlanValues?.providerTravelItemNumber) desc += ` - ${servicePlanValues.providerTravelItemNumber}`;
    if (mileage) desc += ` - ${mileage}km`;
    if (others) desc += ` - Others: ${others}`;
    if (!desc) desc = 'Provider Travel - Non-Labour Cost Item';
    if (parseFloat(formatValue(amountValue)) != parseFloat(formatValue(amount))) throw new Error("Before creating the invoice, please enter the values or click the automatic calculation button and wait for the amounts to be generated.");
    return { row: [desc, servicePlanValues?.nonLabourTravelUnit || ' ', formatValue(qty), formatValue(1), gstLabel, formatValue(amount)], amount: Number(amount) };
}

function buildNdisInvoiceActivityTransportLine(invoiceValues, servicePlanValues, gstLabel) {
    const qty = Number(invoiceValues["Activity Base Transport Amount($)"]) || 0;
    const amountValue = formatValue(Number(invoiceValues["Activity Base Transport Amount($)"])) || 0;
    const amount = formatValue(qty);
    if (amountValue <= 0) return null;
    const mileage = invoiceValues["Activity Base Transport Mileage(Kms) as per the Service Plan, if a Vehicle is Used."] || '';
    const others = invoiceValues["Activity Base Transport Costs as per the Service Plan, if other costs are applied."] || '';
    let desc = servicePlanValues?.activityBasedTransportItemName || '';
    if (servicePlanValues?.activityBasedTransportItemNumber) desc += ` - ${servicePlanValues.activityBasedTransportItemNumber}`;
    if (mileage) desc += ` - ${mileage}km`;
    if (others) desc += ` - Others: ${others}`;
    if (!desc) desc = 'Activity Based Transport Item';
    if (parseFloat(formatValue(amountValue)) != parseFloat(formatValue(amount))) throw new Error("Before creating the invoice, please enter the values or click the automatic calculation button and wait for the amounts to be generated.");
    return { row: [desc, servicePlanValues?.activityBasedTransportUnit || ' ', formatValue(qty), formatValue(1), gstLabel, formatValue(amount)], amount: Number(amount) };
}

function buildNdisInvoiceCentreCapitalLine(invoiceValues, servicePlanValues, gstLabel) {
    const unitPrice = Number(servicePlanValues?.centreCapitalCostsUnitPrice) || 0;
    let qty = 0;
    const dur = Number(invoiceValues["Actual Shift Duration(Hr.)"]);
    if (typeof dur === 'number' && !isNaN(dur)) qty = Number(dur.toFixed(1));
    const amountValue = formatValue(Number(invoiceValues["Centre Capital Costs Amount($)"])) || 0;
    const amount = formatValue(qty * unitPrice);
    if (amountValue <= 0) return null;
    let desc = servicePlanValues?.centreCapitalCostsItemName || '';
    if (servicePlanValues?.centreCapitalCostsItemNumber) desc += ` - ${servicePlanValues.centreCapitalCostsItemNumber}`;
    if (!desc) desc = 'Centre Capital Costs Item';
    if (parseFloat(formatValue(amountValue)) != parseFloat(formatValue(amount))) throw new Error("Before creating the invoice, please enter the values or click the automatic calculation button and wait for the amounts to be generated.");
    return { row: [desc, servicePlanValues?.centreCapitalCostsUnit || ' ', formatValue(qty), formatValue(unitPrice), gstLabel, formatValue(amount)], amount: Number(amount) };
}

function buildNdisInvoiceLabourTravelLine(invoiceValues, servicePlanValues, gstLabel) {
    const unitPrice = Number(servicePlanValues?.labourTravelTimeUnitPrice) || 0;
    const qty = Number(invoiceValues["Labour Travel Time (Min.) as per the Service Plan, regarding the Time Cap, if applicable."]) || 0;
    const amountValue = formatValue(Number(invoiceValues["Labour Travel Time Amount($)"])) || 0;
    const amount = formatValue(qty * unitPrice);
    if (amountValue <= 0) return null;
    if (parseFloat(formatValue(amountValue)) != parseFloat(formatValue(amount))) throw new Error("Before creating the invoice, please enter the values or click the automatic calculation button and wait for the amounts to be generated.");
    return { row: ['Provider Travel - Labour Travel Time Costs', servicePlanValues?.labourTravelTimeUnit || ' ', formatValue(qty), formatValue(unitPrice), gstLabel, formatValue(amount)], amount: Number(amount) };
}

function buildNdisInvoiceAllowancesLine(invoiceValues, servicePlanValues, gstLabel) {
    const unitPrice = Number(invoiceValues['Used Allowance Amount($) as per the Service Plan']) || 0;
    const amountValue = formatValue(Number(invoiceValues["Allowances Amount($)"])) || 0;
    const amount = formatValue(unitPrice);
    if (amountValue <= 0) return null;
    if (parseFloat(formatValue(amountValue)) != parseFloat(formatValue(amount))) throw new Error("Before creating the invoice, please enter the values or click the automatic calculation button and wait for the amounts to be generated.");
    return { row: [`Allowances - ${invoiceValues["Allowances"]}`, servicePlanValues?.usedAllowanceUnit || ' ', formatValue(1), formatValue(unitPrice), gstLabel, formatValue(amount)], amount: Number(amount) };
}

function buildNdisInvoiceNonFaceToFaceLine(invoiceValues, servicePlanValues, gstLabel) {
    const unitPrice = Number(servicePlanValues?.nonFaceToFaceSupportUnitPrice) || 0;
    const qty = Number(invoiceValues["Time spent in the Non-Face-to-Face Amount as per the Service Plan (Hr.)"]) || 0;
    const amountValue = formatValue(Number(invoiceValues["Non-Face-to-Face Amount($)"])) || 0;
    const amount = formatValue(qty * unitPrice);
    if (amountValue <= 0) return null;
    if (parseFloat(formatValue(amountValue)) != parseFloat(formatValue(amount))) throw new Error("Before creating the invoice, please enter the values or click the automatic calculation button and wait for the amounts to be generated.");
    return { row: [`Non-Face-to-Face Support - ${invoiceValues["Non-Face-to-Face Supports"]}`, servicePlanValues?.nonFaceToFaceSupportUnit || ' ', formatValue(qty), formatValue(unitPrice), gstLabel, formatValue(amount)], amount: Number(amount) };
}

function buildNdisInvoiceDeliveredLines(invoiceValues, servicePlanValues, groupSize, gstLabel) {
    const ordersArr = [];
    let subTotal = 0;
    const dsResult = servicePlanValues?.directSupportUnit === "Hour(H)"
        ? buildNdisInvoiceDirectSupportHourLine(invoiceValues, servicePlanValues, groupSize, gstLabel)
        : buildNdisInvoiceDirectSupportNonHourLine(invoiceValues, servicePlanValues, gstLabel);
    if (dsResult) { ordersArr.push(dsResult.row); subTotal += dsResult.amount; }
    const ptResult = buildNdisInvoiceProviderTravelLine(invoiceValues, servicePlanValues, gstLabel);
    if (ptResult) { ordersArr.push(ptResult.row); subTotal += ptResult.amount; }
    const abtResult = buildNdisInvoiceActivityTransportLine(invoiceValues, servicePlanValues, gstLabel);
    if (abtResult) { ordersArr.push(abtResult.row); subTotal += abtResult.amount; }
    const cccResult = buildNdisInvoiceCentreCapitalLine(invoiceValues, servicePlanValues, gstLabel);
    if (cccResult) { ordersArr.push(cccResult.row); subTotal += cccResult.amount; }
    const ltResult = buildNdisInvoiceLabourTravelLine(invoiceValues, servicePlanValues, gstLabel);
    if (ltResult) { ordersArr.push(ltResult.row); subTotal += ltResult.amount; }
    const alResult = buildNdisInvoiceAllowancesLine(invoiceValues, servicePlanValues, gstLabel);
    if (alResult) { ordersArr.push(alResult.row); subTotal += alResult.amount; }
    const nftResult = buildNdisInvoiceNonFaceToFaceLine(invoiceValues, servicePlanValues, gstLabel);
    if (nftResult) { ordersArr.push(nftResult.row); subTotal += nftResult.amount; }
    return { ordersArr, subTotal };
}

function buildCancellationDirectSupportLine(invoiceValues, servicePlanValues, cancellationPercentage, scheduledShiftDuration, groupSize, amountValue, gstLabel) {
    if (servicePlanValues?.directSupportShortNoticeCancellations !== 'Y') return null;
    const baseUnitPrice = groupSize > 0 ? Number(servicePlanValues?.directSupportUnitPrice) / groupSize : 0;
    let unitPrice, qty;
    if (servicePlanValues?.directSupportUnit === "Hour(H)") {
        unitPrice = Number(formatValue(baseUnitPrice * (cancellationPercentage / 100)));
        qty = scheduledShiftDuration;
    } else {
        unitPrice = Number(formatValue((Number(servicePlanValues.directSupportUnitPrice) || 0) * (cancellationPercentage / 100)));
        qty = Number(invoiceValues["Quantity (Direct Support - Non Time Based Support)"]) || 0;
    }
    const amount = formatValue(qty * unitPrice);
    if (amountValue <= 0) return null;
    let desc = 'Cancellation Fee';
    if (servicePlanValues?.directSupportItemName) desc += ` - ${servicePlanValues.directSupportItemName}`;
    if (servicePlanValues?.directSupportItemNumber) desc += ` - ${servicePlanValues.directSupportItemNumber}`;
    desc += ` - ${cancellationPercentage}%`;
    if (groupSize !== 1) desc += ` - Group Size: ${groupSize}`;
    return { row: [desc, servicePlanValues?.directSupportUnit || ' ', formatValue(qty), formatValue(unitPrice), gstLabel, formatValue(amount)], amount: Number(amount) };
}

function buildCancellationProviderTravelLine(servicePlanValues, cancellationPercentage, scheduledShiftDuration, gstLabel) {
    if (servicePlanValues?.providerTravelShortNoticeCancellations !== 'Y') return null;
    const baseUnitPrice = Number(servicePlanValues?.nonLabourTravelUnitPrice) || 0;
    const unitPrice = Number(formatValue(baseUnitPrice * (cancellationPercentage / 100)));
    const amount = formatValue(scheduledShiftDuration * unitPrice);
    if (amount <= 0) return null;
    let desc = 'Cancellation Fee';
    if (servicePlanValues?.providerTravelItemName) desc += ` - ${servicePlanValues.providerTravelItemName}`;
    if (servicePlanValues?.providerTravelItemNumber) desc += ` - ${servicePlanValues.providerTravelItemNumber}`;
    desc += ` - ${cancellationPercentage}%`;
    return { row: [desc, servicePlanValues?.nonLabourTravelUnit || ' ', formatValue(scheduledShiftDuration), formatValue(unitPrice), gstLabel, formatValue(amount)], amount: Number(amount) };
}

function buildCancellationActivityTransportLine(servicePlanValues, cancellationPercentage, scheduledShiftDuration, gstLabel) {
    if (servicePlanValues?.activityBasedTransportShortNoticeCancellations !== 'Y') return null;
    const baseUnitPrice = Number(servicePlanValues?.activityBasedTransportUnitPrice) || 0;
    const unitPrice = Number(formatValue(baseUnitPrice * (cancellationPercentage / 100)));
    const amount = formatValue(scheduledShiftDuration * unitPrice);
    if (amount <= 0) return null;
    let desc = 'Cancellation Fee';
    if (servicePlanValues?.activityBasedTransportItemName) desc += ` - ${servicePlanValues.activityBasedTransportItemName}`;
    if (servicePlanValues?.activityBasedTransportItemNumber) desc += ` - ${servicePlanValues.activityBasedTransportItemNumber}`;
    desc += ` - ${cancellationPercentage}%`;
    return { row: [desc, servicePlanValues?.activityBasedTransportUnit || ' ', formatValue(scheduledShiftDuration), formatValue(unitPrice), gstLabel, formatValue(amount)], amount: Number(amount) };
}

function buildCancellationCentreCapitalLine(servicePlanValues, cancellationPercentage, scheduledShiftDuration, gstLabel) {
    if (servicePlanValues?.centreCapitalCostsShortNoticeCancellations !== 'Y') return null;
    const baseUnitPrice = Number(servicePlanValues?.centreCapitalCostsUnitPrice) || 0;
    const unitPrice = Number(formatValue(baseUnitPrice * (cancellationPercentage / 100)));
    const amount = formatValue(scheduledShiftDuration * unitPrice);
    if (baseUnitPrice <= 0 || amount <= 0) return null;
    let desc = 'Cancellation Fee';
    if (servicePlanValues?.centreCapitalCostsItemName) desc += ` - ${servicePlanValues.centreCapitalCostsItemName}`;
    if (servicePlanValues?.centreCapitalCostsItemNumber) desc += ` - ${servicePlanValues.centreCapitalCostsItemNumber}`;
    desc += ` - ${cancellationPercentage}%`;
    return { row: [desc, servicePlanValues?.centreCapitalCostsUnit || ' ', formatValue(scheduledShiftDuration), formatValue(unitPrice), gstLabel, formatValue(amount)], amount: Number(amount) };
}

function buildNdisInvoiceCancellationLines(invoiceValues, servicePlanValues, cancellationTypeValues, groupSize, gstLabel) {
    if (!cancellationTypeValues) throw new Error("Cancellation Type Item not found");
    const cancellationPercentage = Number(cancellationTypeValues?.billableToClient) || 0;
    const scheduledShiftDuration = (invoiceValues['Scheduled Shift Duration(Hr.)'] > 0) ? Number(invoiceValues['Scheduled Shift Duration(Hr.)']).toFixed(1) : 0;
    const amountValue = formatValue(Number(invoiceValues["Cancellation Fee($)"])) || 0;
    const ordersArr = [];
    let subTotal = 0;
    let totalCancellationFee = 0;

    const dsCancel = buildCancellationDirectSupportLine(invoiceValues, servicePlanValues, cancellationPercentage, scheduledShiftDuration, groupSize, amountValue, gstLabel);
    if (dsCancel) { ordersArr.push(dsCancel.row); subTotal += dsCancel.amount; totalCancellationFee += dsCancel.amount; }
    const ptCancel = buildCancellationProviderTravelLine(servicePlanValues, cancellationPercentage, scheduledShiftDuration, gstLabel);
    if (ptCancel) { ordersArr.push(ptCancel.row); subTotal += ptCancel.amount; totalCancellationFee += ptCancel.amount; }
    const abtCancel = buildCancellationActivityTransportLine(servicePlanValues, cancellationPercentage, scheduledShiftDuration, gstLabel);
    if (abtCancel) { ordersArr.push(abtCancel.row); subTotal += abtCancel.amount; totalCancellationFee += abtCancel.amount; }
    const cccCancel = buildCancellationCentreCapitalLine(servicePlanValues, cancellationPercentage, scheduledShiftDuration, gstLabel);
    if (cccCancel) { ordersArr.push(cccCancel.row); subTotal += cccCancel.amount; totalCancellationFee += cccCancel.amount; }

    if (parseFloat(formatValue(amountValue)) != parseFloat(formatValue(totalCancellationFee))) {
        throw new Error("Before creating the invoice, please enter the values or click the automatic calculation button and wait for the amounts to be generated.");
    }
    return { ordersArr, subTotal };
}

function resolveNdisInvoiceServiceDate(invoiceValues) {
    const scheduledShiftStart = invoiceValues["Scheduled Shift Start Date & Time"] || invoiceValues["Scheduled Shift Start Date and Time"] || '';
    const actualShiftStart = invoiceValues["Actual Shift Start Date and Time"] || invoiceValues["Actual Shift Start Date & Time"] || '';
    return invoiceValues['Job Status'] === 'Cancelled'
        ? dateOnlyAU(scheduledShiftStart || actualShiftStart)
        : dateOnlyAU(actualShiftStart || scheduledShiftStart);
}

async function processNdisInvoiceItem(item, workspaceId, boardId, business, req, res) {
    try {
        await validateItemBelongsToTenant(workspaceId, boardId, item.id);
        await setIntegrationMessage(workspaceId, boardId, item.id, "Running...");

        const [servicePlanValues, cancellationTypeValues, , participantProfileValues] = await getNDISMasterPlanReferencedItems(workspaceId, boardId, item.id);
        if (!participantProfileValues || !servicePlanValues) throw new Error("Participant Profile and Service Plan information is required.");

        const template = JSON.parse(await fs.readFile(path.join(__dirname, '..', 'assets', 'NDISinvoice.json'), 'utf8'));
        enableRepeatHeadOnTables(template);
        const logoBase64 = await getLogoData(business);
        const invoiceNumber = business.documentNumbering.invoice.prefix + business.documentNumbering.invoice.nextNumber;
        const invoiceValues = item.values;
        const groupSize = Number(invoiceValues['Group Size']) || 1;
        const gstLabel = "GST Free";
        const serviceDate = resolveNdisInvoiceServiceDate(invoiceValues);

        const isCancelled = invoiceValues['Job Status'] === 'Cancelled';
        const { ordersArr, subTotal: rawSubTotal } = isCancelled
            ? buildNdisInvoiceCancellationLines(invoiceValues, servicePlanValues, cancellationTypeValues, groupSize, gstLabel)
            : buildNdisInvoiceDeliveredLines(invoiceValues, servicePlanValues, groupSize, gstLabel);

        if (ordersArr.length === 0) {
            await setIntegrationMessage(workspaceId, boardId, item.id, "There is nothing to invoice!");
            return res.status(200).json({ message: "There is nothing to invoice!" });
        }

        const subTotal = formatValue(rawSubTotal);
        const gstTotal = formatValue(0);
        const total = formatValue(parseFloat(subTotal) + parseFloat(gstTotal));

        const pdfBytes = await generate({
            template,
            inputs: [{
                logo: logoBase64, subtotal: subTotal, totalGST: gstTotal, total,
                clientDetails: JSON.stringify({ Contact: participantProfileValues.billingContact || ' ', Address: participantProfileValues.billingAddress || ' ' }),
                invoiceDetails: JSON.stringify({ Date: formatOptionalAUDate(stripDateZ(invoiceValues["Invoice Date"])), "Invoice Number": invoiceNumber }),
                companyName: JSON.stringify({ "Company Name": business.name }),
                companyDetails: buildCompanyDetails(business),
                orders: JSON.stringify(ordersArr.map(r => [serviceDate || ' ', ...r])),
                "dueDate": formatOptionalAUDate(stripDateZ(invoiceValues["Due Date"])),
                "Bank Details": JSON.stringify({ "Account Name": business.bankDetails.accountName, "Bank Name": business.bankDetails.bankName, BSB: business.bankDetails.bsb, "Account Number": business.bankDetails.accountNumber, "invoice Number": invoiceNumber })
            }],
            plugins: { text, image, line, table, multiVariableText }
        });

        const filename = `output/${workspaceId}/${boardId}/NDIS-invoices/${invoiceNumber + '-ISO+™-' + item.id}.pdf`;
        await uploadPdfAndFinalize(pdfBytes, filename, workspaceId, boardId, item.id, 'NDIS Invoice', invoiceNumber, async (fileUrl) => {
            await handlePDFSuccess(workspaceId, boardId, item.id, fileUrl, 'NDIS Invoice', req, res);
            await setGeneratedField(workspaceId, boardId, item.id, `${invoiceNumber} (ISO+™)`);
            await saveInvoiceNumber(workspaceId, boardId, item.id, `${invoiceNumber} (ISO+™)`, 'PDF', fileUrl);
            business.documentNumbering.invoice.nextNumber += 1;
            await business.save();
        });
    } catch (err) {
        await handlePDFError(err, workspaceId, boardId, item.id, 'Generate PDF NDIS Invoice', req, res);
    }
}

/**
 * @openapi
 * /api/pdf/{workspaceId}/{boardId}/invoicendis:
 *   post:
 *     tags: [PDF]
 *     summary: Generate an NDIS invoice PDF (ISO+ automation target)
 *     security: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, description: Items/automation payload }
 *     responses:
 *       200: { description: PDF generated }
 *       500: { description: Server error }
 */
router.post('/:workspaceId/:boardId/invoicendis', async (req, res) => {
    try {
        const { workspaceId, boardId } = validateRequestParams(req);
        const business = await getValidatedBusiness(workspaceId);
        await Promise.all(req.body.items.map(item => processNdisInvoiceItem(item, workspaceId, boardId, business, req, res)));
    } catch (err) {
        error('Webhook-Service', 'Server error', { message: err.message, stack: err.stack }, req ?? null);
        return res.status(200).json({ message: err.message });
    }
});


function extractRawItemId(r) {
    if (!r) return null;
    if (typeof r === 'string') return r;
    if (typeof r === 'object') {
        if (r.sourceItemId) return String(r.sourceItemId);
        if (r.id && String(r.id).includes(':')) return String(r.id).split(':')[0];
        if (r.id) return String(r.id);
    }
    return null;
}

function buildNdisInvoiceGeneratorAllRows(masterItems, participantProfile, participantProfileItem, refItemsMap, invoiceNumber) {
    const allRows = [];
    for (const masterPlanItem of masterItems) {
        const spId = extractNdisRefId(masterPlanItem?.data?.[NDIS_MASTERPLAN_ATTR_DB.SERVICE_PLAN]);
        const servicePlanItem = spId ? refItemsMap.get(spId) : null;
        if (!servicePlanItem) throw new Error('Master plan information is required. Master plan is missing a service plan reference.');
        const ctId = extractNdisRefId(masterPlanItem?.data?.['Cancellation Type']);
        const cancellationTypeItem = ctId ? refItemsMap.get(ctId) : null;
        const supportCatalogue = buildSupportCatalogueFromRefs(servicePlanItem, refItemsMap);
        allRows.push(...buildNdisMasterPlanServiceRows({ masterPlanItem, participantName: participantProfile.displayName, participantProfileItem, servicePlanItem, supportCatalogue, cancellationTypeItem, invoiceNumber, invoicePdfLink: null }));
    }
    return allRows;
}

function buildNdisOrderRow(r, gstLabel) {
    const jobStatus = (r.jobStatus || '').toString().trim().toLowerCase();
    const dateIso = jobStatus === 'cancelled' ? (r.scheduledServiceDate || r.serviceDeliveryDate || '') : (r.serviceDeliveryDate || r.scheduledServiceDate || '');
    return { row: [formatDdMmYyyy(dateIso) || ' ', (r.service || ' ').toString(), (r.unit || ' ').toString(), fmt2(r.quantity), fmt2(r.unitPrice), gstLabel, fmt2(r.totalAmount)], amount: Number(r.totalAmount || 0) };
}

function resolveInvoiceDates(invoiceDateRaw, dueDateRaw) {
    const invoiceDate = invoiceDateRaw ? String(invoiceDateRaw).replace('Z', '') : '';
    let dueDate = dueDateRaw ? String(dueDateRaw).replace('Z', '') : '';
    if (!dueDate) {
        const d = new Date(invoiceDateRaw);
        d.setDate(d.getDate() + 14);
        dueDate = d.toISOString();
    }
    return { invoiceDate, dueDate };
}

function buildSupportCatalogueFromRefs(servicePlanItem, refItemsMap) {
    const dsId = extractNdisRefId(servicePlanItem?.data?.[NDIS_SERVICEPLAN_ATTR_DB.ITEM_DIRECT_SUPPORT]);
    const ptId = extractNdisRefId(servicePlanItem?.data?.[NDIS_SERVICEPLAN_ATTR_DB.ITEM_PROVIDER_TRAVEL_NON_LABOUR]);
    const abtId = extractNdisRefId(servicePlanItem?.data?.[NDIS_SERVICEPLAN_ATTR_DB.ITEM_ACTIVITY_TRANSPORT]);
    const cccId = extractNdisRefId(servicePlanItem?.data?.[NDIS_SERVICEPLAN_ATTR_DB.ITEM_CENTRE_CAPITAL]);
    return {
        directSupport: dsId ? refItemsMap.get(dsId) : null,
        providerTravelNonLabour: ptId ? refItemsMap.get(ptId) : null,
        activityTransport: abtId ? refItemsMap.get(abtId) : null,
        centreCapital: cccId ? refItemsMap.get(cccId) : null,
    };
}

function fmt2(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return '0.00';
    return (Math.round(n * 100) / 100).toFixed(2);
}

/**
 * @openapi
 * /api/pdf/{workspaceId}/{boardId}/invoicendis-invoice-generator:
 *   post:
 *     tags: [PDF]
 *     summary: Generate NDIS invoice PDFs from the invoice generator selection
 *     security: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, description: Invoice-generator selection payload }
 *     responses:
 *       200: { description: PDF(s) generated }
 *       500: { description: Server error }
 */
router.post('/:workspaceId/:boardId/invoicendis-invoice-generator', async (req, res) => {
    try {
        const { workspaceId, boardId } = validateRequestParams(req);
        const business = await getValidatedBusiness(workspaceId);

        const raw = Array.isArray(req.body?.itemIds) ? req.body.itemIds : (Array.isArray(req.body?.items) ? req.body.items : []);
        const masterItemIds = [...new Set(raw.map(extractRawItemId).filter(Boolean).map(String))];

        const { masterItems, refItemsMap, participantProfileItem } =
            await getNdisInvoiceGeneratorContextFromMasterItems({
                workspaceId,
                boardId,
                masterItemIds,
            });

        const participantProfile = getParticipantProfileFields(participantProfileItem);

        const invoiceDateRaw = req.body?.invoiceDate || new Date().toISOString();
        const { invoiceDate, dueDate } = resolveInvoiceDates(invoiceDateRaw, req.body?.dueDate || '');

        const templatePath = path.join(__dirname, '..', 'assets', 'NDISinvoice.json');
        const templateData = await fs.readFile(templatePath, 'utf8');
        const template = JSON.parse(templateData);
        enableRepeatHeadOnTables(template);

        const logoBase64 = await getLogoData(business);

        const invoiceNumberBase =
            business.documentNumbering.invoice.prefix + business.documentNumbering.invoice.nextNumber;
        const invoiceNumber = `${invoiceNumberBase} (ISO+™)`;

        const allRows = buildNdisInvoiceGeneratorAllRows(masterItems, participantProfile, participantProfileItem, refItemsMap, invoiceNumber);
        if (allRows.length === 0) return res.status(200).json({ message: 'There is nothing to invoice!' });

        const gstLabel = 'GST Free';
        let subTotalNum = 0;
        const ordersArr = allRows.map((r) => {
            const { row, amount } = buildNdisOrderRow(r, gstLabel);
            subTotalNum += amount;
            return row;
        });

        const subTotal = fmt2(subTotalNum);
        const gst = '0%';
        const gstTotal = fmt2((Number(subTotal) * parseFloat(gst)) / 100);
        const total = fmt2(Number(subTotal) + Number(gstTotal));

        const clientDetails = {
            Contact: participantProfile.billingContact || participantProfile.fullName || participantProfile.displayName || ' ',
            Address: participantProfile.billingAddress || participantProfile.address || ' ',
        };

        const pdfBytes = await generate({
            template,
            inputs: [
                {
                    logo: logoBase64,
                    subtotal: subTotal,
                    totalGST: gstTotal,
                    total: total,
                    clientDetails: JSON.stringify(clientDetails),
                    invoiceDetails: JSON.stringify({
                        Date: auDateStr(invoiceDate),
                        'Invoice Number': invoiceNumberBase,
                    }),
                    companyName: JSON.stringify({ 'Company Name': business.name }),
                    companyDetails: JSON.stringify({
                        ABN: business.abn,
                        'Street Address': business.address.street,
                        Suburb: business.address.suburb,
                        State: business.address.state,
                        Postcode: business.address.postcode,
                        Country: business.address.country,
                    }),
                    orders: JSON.stringify(ordersArr),
                    dueDate: auDateStr(dueDate),
                    'Bank Details': JSON.stringify({
                        'Account Name': business.bankDetails.accountName,
                        'Bank Name': business.bankDetails.bankName,
                        BSB: business.bankDetails.bsb,
                        'Account Number': business.bankDetails.accountNumber,
                        'invoice Number': invoiceNumberBase,
                    }),
                },
            ],
            plugins: { text, image, line, table, multiVariableText },
        });

        const safeSuffix = (participantProfile.displayName || 'Multiple').replace(/[^a-zA-Z0-9-_]+/g, '_').slice(0, 40);
        const filename = `output/${workspaceId}/${boardId}/NDIS-invoices/${invoiceNumberBase + '-ISO+™-' + safeSuffix}.pdf`;
        const uploadResult = await uploadFileToS3(Buffer.from(pdfBytes), filename);
        if (uploadResult?.$metadata?.httpStatusCode !== 200) {
            throw new Error('Upload of PDF failed, please provide correct information.');
        }
        const fileUrl = await getS3FileUrl(filename);

        await Promise.all(masterItems.map(async (it) => {
            await saveInvoiceNumber(workspaceId, boardId, it.itemId, invoiceNumber, 'PDF', fileUrl);
        }));

        business.documentNumbering.invoice.nextNumber += 1;
        await business.save();

        return res.json({
            invoiceNumber,
            fileUrl,
            itemCount: masterItems.length,
            lineCount: ordersArr.length,
        });
    } catch (err) {
        error('Webhook-Service', 'Server error (NDIS invoice generator PDF)', { message: err.message, stack: err.stack }, req ?? null);
        return res.status(200).json({ message: err.message });
    }
});

function resolveParticipantTaxRowDate(getValue, transactionStatus, dateFmt) {
    const isDelivered = transactionStatus === 'Delivered - To be claimed and invoiced.';
    if (isDelivered) {
        const actualEnd = getValue(ATTRIBUTE_NAMES.ACTUAL_END);
        return actualEnd ? dateFmt(actualEnd) : ' ';
    }
    const scheduledStart = getValue(ATTRIBUTE_NAMES.SCHEDULED_START);
    return scheduledStart ? dateFmt(scheduledStart) : ' ';
}

function resolveParticipantTaxDescription(getValue, refItemsMap, transactionStatus) {
    const servicePlanId = extractRefId(getValue(ATTRIBUTE_NAMES.SERVICE_PLAN));
    let description = servicePlanId ? (getServiceFromServicePlan(refItemsMap.get(servicePlanId)) || '') : '';
    if (!description) description = 'Service';
    const isAdjustment = transactionStatus === 'Adjustment (Charge) - To be claimed and invoiced.'
        || transactionStatus === 'Adjustment (Refund) - To be claimed and invoiced.';
    if (isAdjustment) {
        const notes = getValue(ATTRIBUTE_NAMES.ADDITIONAL_NOTES);
        if (notes) {
            const cleanNotes = typeof notes === 'string' ? stripHtmlTags(notes).trim() : '';
            if (cleanNotes) description = `${description} - ${cleanNotes}`;
        }
    }
    return description;
}

function resolveRowParticipantName(getValue, refItemsMap, isLowCatBoard, participantName) {
    if (!isLowCatBoard) return participantName;
    const itemProfileId = extractRefId(getValue(ATTRIBUTE_NAMES.PARTICIPANT_PROFILE));
    if (!itemProfileId) return participantName;
    const profileItem = refItemsMap.get(itemProfileId);
    return profileItem ? (getParticipantNameFromProfile(profileItem) || participantName) : participantName;
}

function buildParticipantTaxOrderRow(rowData, isLowCatBoard, gstLabel, fmt, fmtCurrency) {
    const { rowDate, description, unit, quantity, unitPrice, totalAmount, participantContribution, rowParticipantName } = rowData;
    if (isLowCatBoard) {
        return { row: [rowParticipantName, rowDate, description, unit, fmt(quantity), fmtCurrency(unitPrice), gstLabel, fmtCurrency(totalAmount)], totalAmount, participantContribution: 0 };
    }
    return { row: [rowDate, description, unit, fmt(quantity), fmtCurrency(unitPrice), gstLabel, fmtCurrency(totalAmount), fmtCurrency(participantContribution)], totalAmount: 0, participantContribution };
}

function processParticipantTaxItem(dbItem, { refItemsMap, isLowCatBoard, participantName, gstLabel, dateFmt, fmt, fmtCurrency }) {
    const getValue = (attr) => getValueFromFlatData(dbItem, attr);
    const transactionStatus = formatLabelValue(getValue(ATTRIBUTE_NAMES.TRANSACTION_STATUS));
    const rowDate = resolveParticipantTaxRowDate(getValue, transactionStatus, dateFmt);
    const description = resolveParticipantTaxDescription(getValue, refItemsMap, transactionStatus);
    const rowParticipantName = resolveRowParticipantName(getValue, refItemsMap, isLowCatBoard, participantName);
    const rowData = {
        rowDate, description, rowParticipantName,
        unit: getValue(ATTRIBUTE_NAMES.UNIT) || ' ',
        quantity: Number(getValue(ATTRIBUTE_NAMES.QUANTITY)) || 0,
        unitPrice: Number(getValue(ATTRIBUTE_NAMES.UNIT_PRICE)) || 0,
        totalAmount: Number(getValue(ATTRIBUTE_NAMES.TOTAL_AMOUNT)) || 0,
        participantContribution: Number(getValue(ATTRIBUTE_NAMES.PARTICIPANT_CONTRIBUTION)) || 0,
    };
    return buildParticipantTaxOrderRow(rowData, isLowCatBoard, gstLabel, fmt, fmtCurrency);
}

async function resolveIsLowCatBoard(boardId, isLowCat) {
    if (isLowCat) return true;
    const board = await Board.findOne({ boardId: boardId.toString() }).lean();
    return board?.label === 'Care Management - SaH - Low Cat';
}

async function fetchValidatedDbItems(workspaceId, boardId, itemIds) {
    const dbItems = [];
    for (const itemId of itemIds) {
        await validateItemBelongsToTenant(workspaceId, boardId, itemId);
        const dbItem = await Item.findOne({ workspaceId, boardId, itemId: itemId.toString() }).lean();
        if (!dbItem) throw new Error(`Item ${itemId} not found`);
        dbItems.push(dbItem);
    }
    return dbItems;
}

async function resolveParticipantContactDetails(dbItems, refItemsMap) {
    let participantName = ' ', receiverName = ' ', receiverAddress = ' ';
    if (!dbItems.length) return { participantName, receiverName, receiverAddress };
    const getValue = (attr) => getValueFromFlatData(dbItems[0], attr);
    const profileId = extractRefId(getValue(ATTRIBUTE_NAMES.PARTICIPANT_PROFILE));
    if (profileId) {
        const profileItem = refItemsMap.get(profileId);
        if (profileItem) {
            participantName = getParticipantNameFromProfile(profileItem) || ' ';
            receiverName = getValueFromFlatData(profileItem, REF_ATTRIBUTE_NAMES.PROFILE_BILLING_CONTACT) || ' ';
            receiverAddress = (getValueFromFlatData(profileItem, REF_ATTRIBUTE_NAMES.PROFILE_BILLING_ADDRESS) || ' ').trim() || ' ';
        }
    }
    return { participantName, receiverName, receiverAddress };
}

function parseTableValue(value) {
    if (typeof value === 'string') return JSON.parse(value);
    if (Array.isArray(value)) return value;
    return [];
}

function sanitizeTableRow(row, columnCount) {
    const baseRow = Array.isArray(row) ? row : [];
    const padded = [...baseRow];
    while (padded.length < columnCount) padded.push('');
    if (columnCount > 0) padded.length = columnCount;
    return padded.map((cell) => { const n = normalizeTableCell(cell); return typeof n === 'string' ? n : ''; });
}

function sanitizeAllTableInputs(templateInputs, tableColumnCounts) {
    Object.entries(templateInputs).forEach(([key, value]) => {
        if (typeof key !== 'string' || !key.startsWith('Table ')) return;
        try {
            let parsed = parseTableValue(value);
            const columnCount = tableColumnCounts[key] ?? (Array.isArray(parsed) && Array.isArray(parsed[0]) ? parsed[0].length : 8);
            if (!Array.isArray(parsed) || parsed.length === 0) {
                const emptyRow = Array(columnCount).fill('');
                emptyRow[1] = 'No services recorded for this period';
                parsed = [emptyRow];
            }
            templateInputs[key] = JSON.stringify(parsed.map((row) => sanitizeTableRow(row, columnCount)));
        } catch (e) {
            const colCount = tableColumnCounts[key] || 8;
            const emptyRow = Array(colCount).fill('');
            emptyRow[1] = 'No data available';
            templateInputs[key] = JSON.stringify([emptyRow]);
        }
    });
}

async function generateParticipantTaxInvoice(workspaceId, boardId, dbItems, { business, isLowCatBoard, invoiceDate, dueDate }, req) {
    const templateFile = isLowCatBoard ? 'taxInvoiceAG.json' : 'participantTaxInvoiceAG.json';
    const template = JSON.parse(await fs.readFile(path.join(__dirname, '..', 'assets', templateFile), 'utf8'));
    enableRepeatHeadOnTables(template);
    const logoBase64 = await getLogoData(business);
    const invoiceNumber = business.documentNumbering.invoice.prefix + business.documentNumbering.invoice.nextNumber;
    const gstLabel = "GST Free";
    const dateFmt = (d) => d ? new Date(d).toLocaleString('en-AU', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
    const fmt = (v) => formatValue(typeof v === 'number' ? v : Number(v || 0));

    const ppIds = new Set();
    const spIds = new Set();
    for (const dbItem of dbItems) {
        const pId = extractRefId(getValueFromFlatData(dbItem, ATTRIBUTE_NAMES.PARTICIPANT_PROFILE));
        if (pId) ppIds.add(pId);
        const sId = extractRefId(getValueFromFlatData(dbItem, ATTRIBUTE_NAMES.SERVICE_PLAN));
        if (sId) spIds.add(sId);
    }
    const refItemsMap = await bulkFetchReferenceItemsFromDB(workspaceId, boardId, [...ppIds, ...spIds]);
    info('Webhook-Service', 'Bulk fetched reference items from DB', { participantProfiles: ppIds.size, servicePlans: spIds.size, foundItems: refItemsMap.size }, req ?? null);

    const { participantName, receiverName, receiverAddress } = await resolveParticipantContactDetails(dbItems, refItemsMap);
    const itemCtx = { refItemsMap, isLowCatBoard, participantName, gstLabel, dateFmt, fmt, fmtCurrency: formatCurrencyValue };
    let totalParticipantContribution = 0, totalAmountSum = 0;
    const ordersArr = [];
    for (const dbItem of dbItems) {
        const { row, totalAmount: rt, participantContribution: rpc } = processParticipantTaxItem(dbItem, itemCtx);
        ordersArr.push(row);
        totalAmountSum += rt;
        totalParticipantContribution += rpc;
    }

    if (ordersArr.length === 0) {
        await Promise.all(dbItems.map(item => setIntegrationMessage(workspaceId, boardId, item.itemId, "There is nothing to invoice!")));
        return { empty: true };
    }

    const subtotalBase = isLowCatBoard ? totalAmountSum : totalParticipantContribution;
    const subtotalValue = formatCurrencyValue(subtotalBase);
    const billingContact = [receiverName, participantName].map(s => s?.trim()).find(s => s && s !== ' ') || ' ';
    const billingAddress = (receiverAddress && receiverAddress.trim() !== ' ') ? receiverAddress.trim() : ' ';
    const auSydney = { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Australia/Sydney' };

    const pdfBytes = await generate({
        template,
        inputs: [{
            logo: logoBase64, subtotal: subtotalValue, totalGST: formatCurrencyValue(0), total: subtotalValue,
            clientDetails: JSON.stringify({ "Billing Contact": billingContact, "Billing Address": billingAddress }),
            invoiceDetails: JSON.stringify({ Date: new Date(invoiceDate).toLocaleString('en-AU', auSydney), "Invoice Number": invoiceNumber }),
            companyName: JSON.stringify({ "Company Name": business.name }),
            companyDetails: buildCompanyDetails(business),
            orders: ordersArr,
            "dueDate": new Date(dueDate).toLocaleString('en-AU', auSydney),
            "Bank Details": JSON.stringify({ "Account Name": business.bankDetails.accountName, "Bank Name": business.bankDetails.bankName, BSB: business.bankDetails.bsb, "Account Number": business.bankDetails.accountNumber, "invoice Number": invoiceNumber })
        }],
        plugins: { text, image, line, table, multiVariableText }
    });

    const filename = `output/${workspaceId}/${boardId}/Participant-invoices/${invoiceNumber + '-ISO+™-' + participantName.replace(/\s+/g, '-')}.pdf`;
    await uploadPdfAndFinalize(pdfBytes, filename, workspaceId, boardId, null, 'Participant Tax Invoice', invoiceNumber, async (fileUrl) => {
        await Promise.all(dbItems.map(async (item) => {
            await setIntegrationMessage(workspaceId, boardId, item.itemId, "Invoice generated successfully");
            await setGeneratedField(workspaceId, boardId, item.itemId, `${invoiceNumber} (ISO+™)`);
            await saveInvoiceNumber(workspaceId, boardId, item.itemId, `${invoiceNumber} (ISO+™)`, 'PDF', fileUrl);
        }));
        business.documentNumbering.invoice.nextNumber += 1;
        await business.save();
        logAuditTrail({ workspaceId, action: "Generate PDF Participant Tax Invoice", detail: `Invoice generated successfully, invoice number: ${invoiceNumber} (ISO+™), participant: ${participantName}, items: ${dbItems.length}, fileUrl: ${fileUrl}`, req });
    });
    const fileUrl = await getS3FileUrl(filename);
    return { invoiceNumber: `${invoiceNumber} (ISO+™)`, fileUrl, itemCount: dbItems.length };
}

/**
 * @openapi
 * /api/pdf/{workspaceId}/{boardId}/invoiceparticipanttax:
 *   post:
 *     tags: [PDF]
 *     summary: Generate a participant tax invoice PDF
 *     security: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, description: Invoice-generator selection payload }
 *     responses:
 *       200: { description: PDF generated }
 *       500: { description: Server error }
 */
router.post('/:workspaceId/:boardId/invoiceparticipanttax', async (req, res) => {
    try {
        const { workspaceId, boardId } = validateRequestParams(req);
        const business = await getValidatedBusiness(workspaceId);
        const itemIds = req.body.items?.map(item => item.id || item) || req.body.itemIds || [];
        if (!itemIds || itemIds.length === 0) return res.status(400).json({ message: "No items provided for invoice generation." });
        const isLowCatBoard = await resolveIsLowCatBoard(boardId, req.body?.isLowCat || false);
        const dbItems = await fetchValidatedDbItems(workspaceId, boardId, itemIds);
        try {
            const invoiceDateRaw = req.body?.invoiceDate || new Date().toISOString();
            const { invoiceDate, dueDate } = resolveInvoiceDates(invoiceDateRaw, req.body?.dueDate || '');
            const result = await generateParticipantTaxInvoice(workspaceId, boardId, dbItems, { business, isLowCatBoard, invoiceDate, dueDate }, req);
            if (result.empty) return res.status(400).json({ message: "There is nothing to invoice!" });
            return res.status(200).json({ message: "Participant Tax Invoice generated successfully", ...result });
        } catch (err) {
            const errorMessage = err?.message || 'Server error: An unknown error occurred. Please contact support via ISO+™ Portal.';
            error('Webhook-Service', 'Participant tax invoice PDF generation failed', { err, errorMessage }, req);
            return res.status(500).json({ message: errorMessage });
        }
    } catch (err) {
        error('Webhook-Service', 'Server error', { err }, req);
        return res.status(500).json({ message: err.message });
    }
});

function normalizeIsoOrNull(value) {
    if (!value) return null;
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString();
}

function resolveStatementDateRange(requestStartDate, requestEndDate, monthNum, yearVal) {
    let startDate = normalizeIsoOrNull(requestStartDate);
    let endDate = normalizeIsoOrNull(requestEndDate);
    if (startDate && endDate && new Date(startDate).getTime() > new Date(endDate).getTime()) {
        startDate = null;
        endDate = null;
    }
    if ((!startDate || !endDate) && monthNum && yearVal) {
        const mi = Number(monthNum) - 1, yi = Number(yearVal);
        if (!isNaN(mi) && !isNaN(yi)) {
            startDate = startDate || new Date(Date.UTC(yi, mi, 1)).toISOString();
            endDate = endDate || new Date(Date.UTC(yi, mi + 1, 0, 23, 59, 59, 999)).toISOString();
        }
    }
    return { startDate, endDate };
}

function allBudgetCategoriesZero(budgetCategories) {
    return budgetCategories.length === 0 || budgetCategories.every((c) => {
        return Number(c.availableFunds ?? 0) === 0 && Number(c.remainingBudget ?? 0) === 0 && Number(c.serviceDeliveredAmount ?? 0) === 0;
    });
}

async function resolveStatementChartImage(chartImage, statementData, assetsDir, req) {
    const hasChart = chartImage && typeof chartImage === 'string' && chartImage.length > 50;
    const allZero = allBudgetCategoriesZero(statementData.budgetCategories || []);
    if (hasChart) {
        info('Webhook-Service', 'Monthly statement PDF: using chart image from frontend', { sizeChars: chartImage.length }, req ?? null);
        return chartImage.startsWith('data:') ? chartImage : `data:image/png;base64,${chartImage}`;
    }
    if (allZero) return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    try {
        const buf = await fs.readFile(path.join(assetsDir, 'mini-chart.png'));
        return `data:image/png;base64,${buf.toString('base64')}`;
    } catch (e) {
        warn('Webhook-Service', 'Monthly statement mini-chart not found', { assetsDir }, req ?? null);
        return null;
    }
}

function buildHscmTableInput(budgetItems) {
    const hscmItems = budgetItems.filter(item => item.categoryCode === 'HSCM');
    if (hscmItems.length === 0) return JSON.stringify([['', 'No services recorded for this period', '']]);
    const totalTime = hscmItems.reduce((sum, item) => sum + parseNumberValue(item.hscmAllocatedTime || 0), 0);
    return JSON.stringify([['Care Management', 'Hours', totalTime !== 0 ? totalTime.toFixed(1) : '0.0']]);
}

function bucketServiceItem(service, serviceBuckets) {
    const code = determineFundingCode(service);
    const bucket = serviceBuckets[code];
    if (!bucket) return;
    const status = normalizeStatus(service.transactionStatus);
    const isCommitted = !!service.committedAtHmForDelivery;
    if (isCommitted && Array.isArray(bucket.committed)) { bucket.committed.push(service); return; }
    const isAdjustment = (status.includes('adjust') || status.includes('refund') || status.includes('charge')) && Array.isArray(bucket.adjustment);
    if (isAdjustment) { bucket.adjustment.push(service); return; }
    const isDelivered = (status.includes('delivered') || status.includes('cancelled')) && Array.isArray(bucket.delivered);
    if (isDelivered) { bucket.delivered.push(service); return; }
    if (!status && Array.isArray(bucket.delivered)) bucket.delivered.push(service);
}

function buildStatementBudgetAggregates(budgetItems, statementData) {
    const budgetAggregates = calculateBudgetAggregates(budgetItems);
    const budgetCategories = Array.isArray(statementData.budgetCategories) ? statementData.budgetCategories : [];
    for (const category of budgetCategories) {
        const code = category?.code;
        if (!code) continue;
        if (!budgetAggregates[code]) budgetAggregates[code] = initializeBudgetAggregate();
        enrichAggregateFromCategory(budgetAggregates[code], category);
    }
    return budgetAggregates;
}

function resolveAggregateLabel(agg) {
    return safeString(agg.primarySupplementLabel) || safeString(agg.fund) || safeString(agg.fundClassification) || '';
}

function getOrInitAggregate(aggregates, code) {
    const agg = aggregates[code] ? { ...aggregates[code] } : initializeBudgetAggregate();
    agg.primarySupplementLabel = resolveAggregateLabel(agg);
    return agg;
}

function applyStatementPageHeaders(templateInputs, template, logo) {
    const pageCount = Array.isArray(template?.schemas) ? template.schemas.length : 0;
    for (let p = 2; p <= pageCount; p++) {
        templateInputs[`headerMonthlyStatement_p${p}`] = 'Monthly Statement';
        templateInputs[`logoHeader_p${p}`] = logo;
    }
}

function applyStatementSubtitleFields(templateInputs, subtitlePayload, quarterMeta) {
    const subtitleFields = ['P2 Subtitle','P3 Subtitle','P3 Subtitle copy','P4 Subtitle copy','P5 Subtitle copy','P7 Subtitle 1 copy','P7 Subtitle  2 copy','P7 Subtitle  2 copy 2','P7 Subtitle  2 copy copy','P8 Subtitle  copy','P9 Subtitle','P9 Subtitle copy','P9 Subtitle-2','P10 Subtitle copy','P10 Subtitle-2 copy','P11 Subtitle copy','P11 Subtitle-2 copy','P12 Subtitle  copy','P12 Subtitle-2  copy','P12 Subtitle-2  copy copy'];
    subtitleFields.forEach((f) => setMultiValueField(templateInputs, f, subtitlePayload));
    const firstDayPayload = { 'first day': quarterMeta.firstDay };
    const lastDayPayload = { 'last day': quarterMeta.lastDay };
    ['P2-10','P2-11','P2-11 copy','P4-8 copy','P4-20 copy','P5-7 copy','P5-8','P5-20','P3-7','P3-17 copy'].forEach((f) => setMultiValueField(templateInputs, f, firstDayPayload));
    ['P2-14','P2-14 copy','P4-11 copy','P4-23 copy','P5-10 copy','P5-11','P5-23','P3-10','P3-20 copy'].forEach((f) => setMultiValueField(templateInputs, f, lastDayPayload));
}

function applyStatementParticipantFields(templateInputs, statementData, safeBusinessDetails) {
    const participantName = statementData.participant || statementData.participantProfile || 'Participant';
    setMultiValueField(templateInputs, 'companyName', { 'Company Name': safeBusinessDetails.companyName });
    setMultiValueField(templateInputs, 'Organisation', { 'Participant': participantName, 'My Aged Care ID Number': statementData.myAgedCareIdNumber || '', 'Provider ID': statementData.providerId || safeBusinessDetails.companyRegistrationId || '', 'Address': safeBusinessDetails.address || '', 'Suburb': safeBusinessDetails.suburb || '', 'Post Code': safeBusinessDetails.postcode || '', 'State': safeBusinessDetails.state || '' });
    setMultiValueField(templateInputs, 'Recipient', { 'Participant': participantName, 'Address': statementData.participantAddress || '', 'Suburb': statementData.participantSuburb || '', 'State': statementData.participantState || '', 'Post Code': statementData.participantPostcode || '' });
    setMultiValueField(templateInputs, 'Text title', { month: statementData.month || '', year: statementData.year || new Date().getFullYear().toString() });
    return participantName;
}

function applyAllBudgetAggregatesMappings(templateInputs, budgetAggregates, timezone) {
    const hsa = getOrInitAggregate(budgetAggregates, 'HSQ');
    applyBudgetMapping(templateInputs, hsa, [
        { type: 'multi', field: 'P2-3', value: (a) => ({ 'Primary Supplement': a.primarySupplementLabel || 'N/A' }) },
        { type: 'currency', field: '$P2-1', value: (a) => a.availableFundStart },
        { type: 'currency', field: '$P2-2', value: (a) => a.quarterlyAdjustment },
        { type: 'currency', field: '$P2-3', value: (a) => (a.primarySupplementAmount ?? 0) },
        { type: 'currency', field: '$P2-4', value: (a) => a.carryoverFunding + a.unspentReturned },
        { type: 'currency', field: '$P2-6', value: (a) => a.commonwealthUnspent + a.providerUnspent + a.participantUnspent },
        { type: 'currency', field: ['$P2-6 copy copy', '$P4-8'], value: (a) => a.commonwealthUnspent },
        { type: 'currency', field: ['$P2-7 copy copy', '$P4-9'], value: (a) => a.providerUnspent },
        { type: 'currency', field: ['$P2-8 copy copy', '$P4-10'], value: (a) => a.participantUnspent },
        { type: 'currency', field: '$P2-9', value: (a) => a.previousMonthSpending },
        { type: 'currency', field: '$P2-10', value: (a) => a.totalAvailableBudget },
        { type: 'currency', field: '$P2-11', value: (a) => a.totalAvailableBudget },
        { type: 'currency', field: '$P2-12', value: (a) => a.deliveredAmount },
        { type: 'currency', field: '$P2-13', value: (a) => a.adjustmentAmount },
        { type: 'currency', field: '$P2-14', value: (a) => a.remainingBalance },
        { type: 'currency', field: ['$P2-14 copy', '$P4-11'], value: (a) => a.commonwealthUnspent + a.providerUnspent + a.participantUnspent },
        { type: 'currency', field: ['$P7-4 copy', '$P4-5'], value: (a) => a.carryoverFunding },
        { type: 'currency', field: ['$P7-5 copy', '$P4-6'], value: (a) => a.unspentReturned },
        { type: 'currency', field: ['$P7-6 copy', '$P4-7'], value: (a) => a.carryoverFunding + a.unspentReturned }
    ]);
    const rcp = getOrInitAggregate(budgetAggregates, 'RCP');
    applyBudgetMapping(templateInputs, rcp, [
        { type: 'multi', field: 'P3-2', value: (a) => ({ 'Primary Supplement': a.primarySupplementLabel || 'N/A' }) },
        { type: 'currency', field: '$P3-1', value: (a) => a.availableFundStart },
        { type: 'currency', field: '$P3-2', value: (a) => (a.primarySupplementAmount ?? 0) },
        { type: 'currency', field: '$P3-6', value: (a) => a.previousMonthSpending },
        { type: 'currency', field: '$P3-7', value: (a) => a.totalAvailableBudget },
        { type: 'currency', field: '$P3-8', value: (a) => a.deliveredAmount },
        { type: 'currency', field: '$P3-9', value: (a) => a.adjustmentAmount },
        { type: 'currency', field: '$P3-10', value: (a) => a.remainingBalance }
    ]);
    setMultiValueField(templateInputs, 'P3 Subtitle', { ' Funding Start Date': formatDateToAU(rcp.fundingStartDate, timezone) || 'N/A', ' Funding end date': formatDateToAU(rcp.fundingEndDate, timezone) || 'N/A' });
    const eol = getOrInitAggregate(budgetAggregates, 'EOL');
    applyBudgetMapping(templateInputs, eol, [
        { type: 'multi', field: 'P3-12 copy', value: (a) => ({ 'Primary Supplement': a.primarySupplementLabel || 'N/A' }) },
        { type: 'currency', field: '$P3-11 copy', value: (a) => a.availableFundStart },
        { type: 'currency', field: '$P3-12 copy', value: (a) => (a.primarySupplementAmount ?? 0) },
        { type: 'currency', field: '$P3-16 copy', value: (a) => a.previousMonthSpending },
        { type: 'currency', field: '$P3-17 copy', value: (a) => a.totalAvailableBudget },
        { type: 'currency', field: '$P3-18 copy', value: (a) => a.deliveredAmount },
        { type: 'currency', field: '$P3-19 copy', value: (a) => a.adjustmentAmount },
        { type: 'currency', field: '$P3-20 copy', value: (a) => a.remainingBalance }
    ]);
    setMultiValueField(templateInputs, 'P3 Subtitle copy', { ' Funding Start Date': formatDateToAU(eol.fundingStartDate, timezone) || 'N/A', ' Funding end date': formatDateToAU(eol.fundingEndDate, timezone) || 'N/A' });
    applyAtsBudgetMapping(templateInputs, budgetAggregates, timezone);
    applyHmbBudgetMapping(templateInputs, budgetAggregates, timezone);
}

function applyAtsBudgetMapping(templateInputs, budgetAggregates, timezone) {
    const ats = getOrInitAggregate(budgetAggregates, 'ATS');
    applyBudgetMapping(templateInputs, ats, [
        { type: 'multi', field: 'P4-2 copy', value: (a) => ({ 'Primary Supplement': a.primarySupplementLabel || 'N/A' }) },
        { type: 'currency', field: ['$P4-1  copy', '$P5-1'], value: (a) => a.availableFundStart },
        { type: 'currency', field: ['$P4-2 copy', '$P5-2'], value: (a) => (a.primarySupplementAmount ?? 0) },
        { type: 'currency', field: ['$P4-3 copy', '$P5-3'], value: (a) => (a.additionalAmountApproved ?? a.fundAmount ?? 0) },
        { type: 'currency', field: ['$P4-7 copy', '$P5-7'], value: (a) => a.previousMonthSpending },
        { type: 'currency', field: ['$P4-8 copy', '$P5-8'], value: (a) => a.totalAvailableBudget },
        { type: 'currency', field: ['$P4-9 copy', '$P5-9'], value: (a) => a.deliveredAmount },
        { type: 'currency', field: ['$P4-10 copy', '$P5-10'], value: (a) => a.adjustmentAmount },
        { type: 'currency', field: ['$P4-11 copy', '$P5-11'], value: (a) => a.remainingBalanceEndOfMonth ?? 0 },
        { type: 'currency', field: ['$P4-12 copy', '$P5-12'], value: (a) => a.committedFunds },
        { type: 'currency', field: ['$P4-13 copy', '$P5-13'], value: (a) => (a.remainingBalanceAllocationPeriod ?? 0) },
        { type: 'multi', field: 'P4 Footer 1 copy', value: (a) => ({ 'Funding End Date': formatDateToAU(a.fundingEndDate, timezone) || 'N/A' }) }
    ]);
    const ato = getOrInitAggregate(budgetAggregates, 'ATO');
    applyBudgetMapping(templateInputs, ato, [
        { type: 'multi', field: 'P4-15 copy', value: (a) => ({ 'Primary Supplement': a.primarySupplementLabel || 'N/A' }) },
        { type: 'currency', field: ['$P4-14 copy', '$P5-14'], value: (a) => a.availableFundStart },
        { type: 'currency', field: ['$P4-15 copy', '$P5-15'], value: (a) => (a.primarySupplementAmount ?? 0) },
        { type: 'currency', field: ['$P4-19 copy', '$P5-19'], value: (a) => a.previousMonthSpending },
        { type: 'currency', field: ['$P4-20 copy', '$P5-20'], value: (a) => a.totalAvailableBudget },
        { type: 'currency', field: ['$P4-21 copy', '$P5-21'], value: (a) => a.deliveredAmount },
        { type: 'currency', field: ['$P4-22 copy', '$P5-22'], value: (a) => a.adjustmentAmount },
        { type: 'currency', field: ['$P4-23 copy', '$P5-23'], value: (a) => a.remainingBalanceEndOfMonth ?? 0 },
        { type: 'currency', field: ['$P4-24 copy', '$P5-24'], value: (a) => a.committedFunds },
        { type: 'currency', field: ['$P4-25 copy', '$P5-25'], value: (a) => (a.remainingBalanceAllocationPeriod ?? 0) },
        { type: 'multi', field: 'P4 Footer 2 copy', value: (a) => ({ 'Funding End Date': formatDateToAU(a.fundingEndDate, timezone) || 'N/A' }) }
    ]);
}

function applyHmbBudgetMapping(templateInputs, budgetAggregates, timezone) {
    const hmb = getOrInitAggregate(budgetAggregates, 'HMB');
    applyBudgetMapping(templateInputs, hmb, [
        { type: 'multi', field: 'P5- copy', value: (a) => ({ 'Primary Supplement': a.primarySupplementLabel || 'N/A' }) },
        { type: 'currency', field: '$P5-1 copy', value: (a) => a.availableFundStart },
        { type: 'currency', field: '$P5-2 copy', value: (a) => (a.primarySupplementAmount ?? 0) },
        { type: 'currency', field: '$P5-6 copy', value: (a) => a.previousMonthSpending },
        { type: 'currency', field: '$P5-7 copy', value: (a) => a.totalAvailableBudget },
        { type: 'currency', field: '$P5-8 copy', value: (a) => a.deliveredAmount },
        { type: 'currency', field: '$P5-9 copy', value: (a) => a.adjustmentAmount },
        { type: 'currency', field: '$P5-10 copy', value: (a) => a.remainingBalanceEndOfMonth ?? a.remainingBalance },
        { type: 'currency', field: '$P5-11 copy', value: (a) => a.committedFunds },
        { type: 'currency', field: '$P5-12 copy', value: (a) => (a.remainingBalanceAllocationPeriod ?? 0) },
        { type: 'multi', field: 'P4 Footer 2 copy copy', value: (a) => ({ 'Funding End Date': formatDateToAU(a.fundingEndDate, timezone) || 'N/A' }) }
    ]);
}

function applyServiceTableConfigs(templateInputs, serviceBuckets, business, timezone) {
    const tableColumnCounts = {};
    Object.entries(SERVICE_TABLE_CONFIG).forEach(([code, tableConfig]) => {
        const bucket = serviceBuckets[code];
        if (!bucket) return;
        Object.values(tableConfig).forEach((config) => {
            const tableData = buildServiceTableRows(bucket[config.rowType] || [], config, business, timezone);
            templateInputs[config.tableName] = JSON.stringify(tableData.rows);
            tableColumnCounts[config.tableName] = config.columns.length;
            applyServiceTableTotals(templateInputs, config, [tableData.totals.amount, tableData.totals.gov, tableData.totals.participant]);
        });
    });
    return tableColumnCounts;
}

async function generateMonthlyStatementDoc(workspaceId, boardId, { statementData, businessDetails, chartImage, timezone, requestStartDate, requestEndDate, business }, req) {
    const assetsDir = path.join(__dirname, '..', 'assets');
    const template = await loadStatementTemplate(assetsDir);
    const logoBase64 = await getLogoData(business);
    const safeBusinessDetails = buildSafeBusinessDetails(businessDetails, business);
    const queryParticipant = statementData.participantProfile || statementData.participant || '';
    const monthNum = statementData.monthNumber || '';
    const yearVal = statementData.year || '';
    const { startDate, endDate } = resolveStatementDateRange(requestStartDate, requestEndDate, monthNum, yearVal);

    const [budgetItems, services] = await Promise.all([
        fetchBudgetItems(workspaceId, boardId, { participant: queryParticipant, month: monthNum, year: yearVal }),
        fetchServiceItems(workspaceId, boardId, { participant: queryParticipant, startDate, endDate })
    ]);
    info('Webhook-Service', 'Monthly statement PDF: fetched ISO+ data', { budgetCount: budgetItems.length, serviceCount: services.length, queryParticipant }, req ?? null);

    const budgetAggregates = buildStatementBudgetAggregates(budgetItems, statementData);
    const yearValue = statementData.year || new Date().getFullYear().toString();
    const firstAggregate = Object.values(budgetAggregates)[0] || {};
    const quarterLabel = statementData.summary?.quarter || firstAggregate.quarterLabel || '';
    const quarterMeta = getQuarterMetadata(statementData.monthNumber || '1', yearValue, quarterLabel, timezone);
    const subtitlePayload = { 'Month No.': quarterMeta.monthNo.toString(), 'Quarter No': quarterMeta.quarterLabel, 'First Day': quarterMeta.firstDay, 'Last Day': quarterMeta.lastDay };

    const templateInputs = {};
    await resolveTemplateImageUrls(template, templateInputs);
    templateInputs.logo = logoBase64 || templateInputs.logo || getTemplateImageContentByName(template, 'logo') || '';
    applyStatementPageHeaders(templateInputs, template, templateInputs.logo);
    const chartBase64 = await resolveStatementChartImage(chartImage, statementData, assetsDir, req);
    if (chartBase64) templateInputs['Summary Table'] = chartBase64;
    await loadFooterImage(templateInputs, assetsDir, req);

    const participantName = applyStatementParticipantFields(templateInputs, statementData, safeBusinessDetails);
    applyStatementSubtitleFields(templateInputs, subtitlePayload, quarterMeta);
    const bizContact = { 'Phone Number': safeBusinessDetails.phoneNumber || '', 'Business Email': safeBusinessDetails.businessEmail || '' };
    setMultiValueField(templateInputs, 'Disclaimer 2a', bizContact);
    setMultiValueField(templateInputs, 'Text 13-', bizContact);

    applyAllBudgetAggregatesMappings(templateInputs, budgetAggregates, timezone);
    initTemplateTableDefaults(templateInputs);
    templateInputs['Table P6-1 copy copy copy'] = buildHscmTableInput(budgetItems);

    const serviceBuckets = createServiceBuckets();
    services.forEach((service) => bucketServiceItem(service, serviceBuckets));
    const tableColumnCounts = applyServiceTableConfigs(templateInputs, serviceBuckets, business, timezone);
    sanitizeAllTableInputs(templateInputs, tableColumnCounts);
    applyTemplateTextDefaults(template, templateInputs);

    const pdfBytes = await generate({ template, inputs: [templateInputs], plugins: { text, image, line, table, multiVariableText } });
    const participantSlug = participantName.replace(/[^a-zA-Z0-9]/g, '-');
    const monthYear = `${statementData.month || 'Month'}_${yearValue || 'Year'}`.replace(/\s+/g, '_');
    const filename = `output/${workspaceId}/${boardId}/monthly-statements/${participantSlug}_${monthYear}_Statement.pdf`;
    await uploadPdfAndFinalize(pdfBytes, filename, workspaceId, boardId, null, 'Monthly Statement', '', async (fileUrl) => {
        info('Webhook-Service', 'Monthly statement PDF generated successfully', { participant: participantName, month: statementData.month, year: statementData.year, servicesCount: services.length, budgetItemsCount: budgetItems.length, fileUrl }, req ?? null);
    });
    const fileUrl = await getS3FileUrl(filename);
    return { fileUrl, filename: `${participantSlug}_${monthYear}_Statement.pdf` };
}

async function loadFooterImage(templateInputs, assetsDir, req) {
    try {
        const buf = await fs.readFile(path.join(assetsDir, 'monthly-statement-footer.png'));
        templateInputs['Image 13-1'] = `data:image/png;base64,${buf.toString('base64')}`;
    } catch (e) {
        warn('Webhook-Service', 'Monthly statement footer image not found, using template default', {}, req ?? null);
    }
}

async function loadStatementTemplate(assetsDir) {
    const template = JSON.parse(await fs.readFile(path.join(assetsDir, 'monthlyStatement.json'), 'utf8'));
    enableRepeatHeadOnTables(template);
    ensureMonthlyStatementHeaderFromPage2(template);
    return template;
}

function initTemplateTableDefaults(templateInputs) {
    const tables = [
        { name: 'Table P6-1 copy', columns: 8 }, { name: 'Table P6-1 copy copy copy', columns: 3 },
        { name: 'Table P7-1 copy', columns: 8 }, { name: 'Table P9-1', columns: 8 },
        { name: 'Table P9-2', columns: 8 }, { name: 'Table P10-1  copy', columns: 8 },
        { name: 'Table P10-2 copy', columns: 8 }, { name: 'Table P10-3 copy', columns: 8 },
        { name: 'Table P11-1  copy', columns: 8 }, { name: 'Table P11-2 copy', columns: 8 },
        { name: 'Table P11-3  copy', columns: 8 }, { name: 'Table P12-1  copy', columns: 8 },
        { name: 'Table P12-3  copy', columns: 8 }, { name: 'Table P11-2 copy copy', columns: 8 },
        { name: 'Table P12-1  copy copy', columns: 8 }, { name: 'Table P12-3  copy copy', columns: 8 }
    ];
    tables.forEach(({ name, columns }) => {
        const emptyRow = Array(columns).fill('');
        emptyRow[1] = 'No services recorded for this period';
        templateInputs[name] = JSON.stringify([emptyRow]);
    });
}

function buildSafeBusinessDetails(businessDetails, business) {
    return {
        companyName: businessDetails?.companyName || business.name || 'Service Provider',
        companyRegistrationId: businessDetails?.companyRegistrationId || business.companyRegistrationId || '',
        phoneNumber: businessDetails?.phoneNumber || business.phone || '',
        businessEmail: businessDetails?.businessEmail || business.email || '',
        address: businessDetails?.address || business.address?.street || '',
        suburb: businessDetails?.suburb || business.address?.suburb || '',
        state: businessDetails?.state || business.address?.state || '',
        postcode: businessDetails?.postcode || business.address?.postcode || ''
    };
}

/**
 * @openapi
 * /api/pdf/{workspaceId}/{boardId}/monthly-statement:
 *   post:
 *     tags: [PDF]
 *     summary: Generate a monthly statement PDF
 *     security: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [statementData]
 *             properties:
 *               statementData: { type: object }
 *               businessDetails: { type: object }
 *               chartImage: { type: string }
 *               timezone: { type: string }
 *               startDate: { type: string, format: date }
 *               endDate: { type: string, format: date }
 *     responses:
 *       200: { description: Monthly statement PDF generated }
 *       400: { description: No statement data provided }
 *       500: { description: Server error }
 */
router.post('/:workspaceId/:boardId/monthly-statement', async (req, res) => {
    const { workspaceId, boardId } = req.params;
    const { statementData, businessDetails, chartImage, timezone, startDate: requestStartDate, endDate: requestEndDate } = req.body;
    if (!statementData) return res.status(400).json({ message: "No statement data provided." });
    try {
        const business = await getValidatedBusiness(workspaceId);
        try {
            const result = await generateMonthlyStatementDoc(workspaceId, boardId, { statementData, businessDetails, chartImage, timezone, requestStartDate, requestEndDate, business }, req);
            return res.status(200).json({ message: 'Monthly statement PDF generated successfully', ...result });
        } catch (err) {
            const errorMessage = err?.message || 'Server error: An unknown error occurred. Please contact support via ISO+™ Portal.';
            error('Webhook-Service', 'Error generating monthly statement PDF', { message: errorMessage, stack: err.stack }, req ?? null);
            return res.status(500).json({ message: errorMessage, error: err.message });
        }
    } catch (err) {
        error('Webhook-Service', 'Server error', { message: err.message, stack: err.stack }, req ?? null);
        return res.status(500).json({ message: err.message });
    }
});

/**
 * @openapi
 * /api/pdf/uploads/{filename}:
 *   get:
 *     tags: [PDF]
 *     summary: Download a generated PDF (redirects to a presigned S3 URL)
 *     security: []
 *     parameters:
 *       - { in: path, name: filename, required: true, schema: { type: string } }
 *     responses:
 *       302: { description: Redirect to the presigned file URL }
 *       404: { description: File not found }
 */
router.get('/uploads/:filename', async (req, res) => {
    try {
        const { filename } = req.params;
        const key = `pdfs/${filename}`;

        const fileUrl = await getS3FileUrl(key, 604800, true);

        if (fileUrl) {
            res.redirect(fileUrl);
        } else {
            throw new Error('Invalid file URL');
        }
    } catch (err) {
        error('Webhook-Service', 'Error downloading file', { message: err.message, stack: err.stack }, req ?? null);
        res.status(404).json({ message: 'File not found in ISO+™ Portal.' });
    }
});

export default router;
