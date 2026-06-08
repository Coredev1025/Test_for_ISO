import express from 'express';
import dotenv from 'dotenv';
import { info, warn, error } from '../utils/logger.js';
import { Item } from '../dto/itemsPayload.js';
import { getQuoteNDISReferencedItems, getItemValues, getNDISParticipantsServicePlanReferencedItems, getNDISMasterPlanReferencedItems, setIntegrationMessage } from '../services/isoplus.js';
import axios from 'axios';
import { toSafeIsoplusApiPathSegment as isoSeg } from '../utils/isoplusApiPathSafe.js';

dotenv.config();
const router = express.Router();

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

function extractUnit(unitString) {
    switch (unitString) {
        case 'E':
            return 'Each(E)';
        case 'H':
            return 'Hour(H)';
        case 'D':
            return 'Daily(D)';
        case 'WK':
            return 'Week(WK)';
        case 'MON':
            return 'Month(MON)';
        case 'YR':
            return 'Annual(YR)';
    }
}

const updateUnitAndUnitPrice = async (workspaceId, boardId, itemId, mappingValues, label) => {
    try {
        const itemData = await getItemValues(workspaceId, boardId, itemId);
        if (!itemData) {
            return { error: `${label} item not found` };
        }
        const unit = extractUnit(mappingValues.unit);
        const unitAttr = itemData.values.find(v => v.attribute.name.includes(mappingValues.unitAttr));
        const priceAttr = itemData.values.find(v => v.attribute.name.includes(mappingValues.unitPriceAttr));
        if (!unitAttr || !priceAttr) {
            return { error: 'Unit or Unit Price attribute not found' };
        }
        const response = await axios.put(
            `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/items/${isoSeg(itemId, 'itemId')}`,
            {
                values: [
                    { data: unit, attribute_id: unitAttr.attribute.id },
                    { data: mappingValues.unitPrice, attribute_id: priceAttr.attribute.id }
                ]
            },
            {
                headers: {
                    "Authorization": `Bearer ${process.env.PERSONAL_ACCESS_TOKEN}`,
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                    "X-API-Version": "2025-02-26.morava",
                }
            }
        );
        if (response.status === 200) {
            return { message: `${label} item updated successfully` };
        } else {
            return { error: `Failed to update ${label} item` };
        }
    } catch (err) {
        error('Xero-Service', `Failed to update ${label} item in ISO+`, { err, workspaceId, boardId, itemId, label }, { workspaceId, boardId, itemId });
        return { error: err.message };
    }
};

async function handleUpdate(workspaceId, boardId, itemId, mappingValues, type, label, webhookType = 'set-unit-and-unitprice') {
    const { error: validationError } = Item.validate('NDISPricing', mappingValues);
    if (validationError) {
        error('Xero-Service', `Validation error in ${webhookType} for ${type}`, { details: validationError.details, mappingValues }, { workspaceId, boardId, itemId, mappingValues, type });
        return { message: validationError.details, error: 'Validation error' };
    }
    info('Xero-Service', `${label} item updating is processing...`, { mappingValues }, { workspaceId, boardId, itemId, mappingValues, type });
    const result = await updateUnitAndUnitPrice(workspaceId, boardId, itemId, mappingValues, label);
    if (result.error) {
        warn('Xero-Service', `${label} update failed`, { result }, { workspaceId, boardId, itemId, mappingValues, type });
        return { message: `${label} update failed`, error: result.error };
    } else {
        info('Xero-Service', `${label} item updated successfully`, { result }, { workspaceId, boardId, itemId, mappingValues, type });
        return { message: `${label} item updated successfully` };
    }
}

function hasSelectionValue(itemsValues, key) {
    const raw = itemsValues?.[key];
    if (Array.isArray(raw)) return raw.length > 0;
    return raw !== undefined && raw !== null && raw !== '';
}

function parseNumericValue(value) {
    const numericValue = Number(value);
    return Number.isFinite(numericValue) ? numericValue : 0;
}

function hasNonZeroValue(value) {
    return Math.abs(parseNumericValue(value)) > 0;
}

function normalizeStringValue(value) {
    if (Array.isArray(value)) {
        return value[0]?.toString().trim() || '';
    }
    return value?.toString().trim() || '';
}

function resolveConfigurationStatusLabelId(statusAttribute, desiredStatusText, fallbackColor) {
    const labels = statusAttribute?.attribute?.settings?.labels || [];
    if (!labels.length) return '';

    const normalizedDesiredText = desiredStatusText.toLowerCase();
    const exactMatch = labels.find(label => (label.name || '').toLowerCase() === normalizedDesiredText);
    if (exactMatch?.id) return exactMatch.id;

    const includesMatch = labels.find(label => (label.name || '').toLowerCase().includes(normalizedDesiredText));
    if (includesMatch?.id) return includesMatch.id;

    const colorMatch = labels.find(label => label.color === fallbackColor);
    return colorMatch?.id || '';
}

function resolveClaimabilityMessage(selectedItem, selectedPricingItem, itemsValues) {
    const providerTravelClaimable = normalizeStringValue(selectedPricingItem?.providerTravel).toUpperCase() === 'Y';
    const ndiaReportsClaimable = normalizeStringValue(selectedPricingItem?.ndiaRequestedReports).toUpperCase() === 'Y';
    const nonFaceToFaceClaimable = normalizeStringValue(selectedPricingItem?.nonFaceToFaceSupportProvision).toUpperCase() === 'Y';
    const labourTravelTimePrice = itemsValues?.['Agreed Unit Price for Labour Travel Time ($)'];
    const allowancesType = normalizeStringValue(itemsValues?.['Allowances']);
    const allowancesPrice = itemsValues?.['Agreed Price for Allowances($)'];
    const nonFaceToFaceSupportPrice = itemsValues?.['Agreed Unit Price for Non-Face-to-Face Support($)'];

    if (!selectedItem) return { integrationMessage: 'Error: No Item Number Selected.', fallbackColor: '#C60909' };
    if (!providerTravelClaimable && hasNonZeroValue(labourTravelTimePrice)) {
        return { integrationMessage: 'Error: Labour Travel Time is not claimable from the NDIA.', fallbackColor: '#EE691E' };
    }
    if (!ndiaReportsClaimable && allowancesType === 'NDIA Requested Reports' && hasNonZeroValue(allowancesPrice)) {
        return { integrationMessage: 'Error: NDIA Requested Reports cost is not claimable from the NDIA.', fallbackColor: '#D99C05' };
    }
    if (!nonFaceToFaceClaimable && hasNonZeroValue(nonFaceToFaceSupportPrice)) {
        return { integrationMessage: 'Error: Non-face-to-face support provision is not claimable from the NDIA.', fallbackColor: '#CA56A8' };
    }
    return { integrationMessage: 'Aligned and Correct Selection', fallbackColor: '#388903' };
}

function buildParticipantName(participantProfileValues) {
    const fullName = normalizeStringValue(participantProfileValues?.fullName);
    if (fullName) return fullName;
    const firstName = normalizeStringValue(participantProfileValues?.firstName);
    const lastName = normalizeStringValue(participantProfileValues?.lastName);
    return `${firstName ? firstName + (firstName && lastName ? ' ' : '') : ''}${lastName || ''}`.trim();
}

function buildServicePlanIdValue(participantNameValue, prioritizedItemNumber) {
    if (!prioritizedItemNumber || prioritizedItemNumber.trim() === '') return null;
    const sep = participantNameValue ? ' - ' : '';
    const combined = `${participantNameValue || ''}${sep}${prioritizedItemNumber}`.trim();
    return combined || null;
}

function buildPspUpdateValues(itemValuesWithAttributeId, participantNameValue, prioritizedItemNumber, integrationMessage, fallbackColor) {
    const getAttributeIdByName = (name) => {
        const v = itemValuesWithAttributeId.find(v => v.attribute?.name === name);
        return v?.attribute?.id;
    };
    const updateValues = [];

    const servicePlanIdAttributeId = getAttributeIdByName('Service Plan ID');
    const servicePlanIdValue = servicePlanIdAttributeId ? buildServicePlanIdValue(participantNameValue, prioritizedItemNumber) : null;
    if (servicePlanIdValue) {
        updateValues.push({ data: servicePlanIdValue, attribute_id: servicePlanIdAttributeId });
    }

    const participantNameAttributeId = getAttributeIdByName('Participant Full Name');
    if (participantNameAttributeId && participantNameValue && participantNameValue.trim() !== '') {
        updateValues.push({ data: participantNameValue.trim(), attribute_id: participantNameAttributeId });
    }

    const statusAttribute = itemValuesWithAttributeId.find(v => v.attribute?.name === 'Configuration Status');
    if (!statusAttribute) return { updateValues: null, error: 'Configuration Status is required.' };

    const statusLabelId = resolveConfigurationStatusLabelId(statusAttribute, integrationMessage, fallbackColor);
    if (statusLabelId) {
        updateValues.push({ data: [statusLabelId], attribute_id: statusAttribute.attribute.id });
    }
    return { updateValues };
}

async function updateVariablesParticipantsServicePlan(workspaceId, boardId, itemId, itemsValues) {
    try {
        const responseItemValues = await getItemValues(workspaceId, boardId, itemId);
        const itemValuesWithAttributeId = responseItemValues?.values || [];

        const [
            ,
            directSupportValues,
            providerTravelValues,
            activityBasedTransportValues,
            centreCapitalCostsValues,
            participantProfileValues
        ] = await getNDISParticipantsServicePlanReferencedItems(workspaceId, boardId, itemId);

        const prioritizedItems = [
            { key: 'Direct Support Item Number', itemValues: directSupportValues },
            { key: 'Activity Based Transport Item Number', itemValues: activityBasedTransportValues },
            { key: 'Centre Capital Costs Item', itemValues: centreCapitalCostsValues },
            { key: 'Provider Travel - Non-Labour Cost Item Number', itemValues: providerTravelValues },
        ];

        const selectedItem = prioritizedItems.find(item => hasSelectionValue(itemsValues, item.key));
        const selectedPricingItem = selectedItem?.itemValues || null;
        const prioritizedItemNumber = prioritizedItems
            .map(item => normalizeStringValue(item?.itemValues?.itemNumber))
            .find(itemNumber => itemNumber !== '') || '';

        const { integrationMessage, fallbackColor } = resolveClaimabilityMessage(selectedItem, selectedPricingItem, itemsValues);
        const participantNameValue = buildParticipantName(participantProfileValues);

        const { updateValues, error: buildError } = buildPspUpdateValues(
            itemValuesWithAttributeId, participantNameValue, prioritizedItemNumber, integrationMessage, fallbackColor
        );

        if (buildError) {
            await setIntegrationMessage(workspaceId, boardId, itemId, buildError);
            return { error: buildError };
        }

        if (updateValues.length > 0) {
            await axios.put(
                `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/items/${isoSeg(itemId, 'itemId')}`,
                { values: updateValues },
                {
                    headers: {
                        "Authorization": `Bearer ${process.env.PERSONAL_ACCESS_TOKEN}`,
                        "Content-Type": "application/json",
                        "Accept": "application/json",
                        "X-API-Version": "2025-02-26.morava",
                    }
                }
            );
        }

        await setIntegrationMessage(workspaceId, boardId, itemId, integrationMessage);
        return { success: true, message: integrationMessage };
    } catch (err) {
        error('Xero-Service', 'Error in updateVariablesParticipantsServicePlan', { err, workspaceId, boardId, itemId }, { workspaceId, boardId, itemId });
        await setIntegrationMessage(workspaceId, boardId, itemId, "An unknown error occurred while updating Participants Service Plan variables. Please contact the ISO+ support team.");
        return { error: 'An unknown error occurred while updating Participants Service Plan variables. Please contact the ISO+ support team.' };
    }
}

const QUOTE_NDIS_UNIT_PRICE_ATTRS = {
    direct_support:                  { unitAttr: 'Unit (Direct Support)',                    unitPriceAttr: 'Unit Price for Direct Support($)',                      itemKey: 'Direct Support Item Number',                     notFoundMsg: 'Direct Support Item not found' },
    activity_based_transport:        { unitAttr: 'Unit (Activity Based Transport)',           unitPriceAttr: 'Unit Price for Activity Based Transport($)',            itemKey: 'Activity Based Transport Item Number',            notFoundMsg: 'Activity Based Transport Item not found' },
    provider_travel_non_labour_cost: { unitAttr: 'Unit (Provider Travel - Non-Labour Cost)', unitPriceAttr: 'Unit Price for Provider Travel($)',                    itemKey: 'Provider Travel - Non-Labour Cost Item Number',   notFoundMsg: 'Provider Travel Non Labour Cost Item not found' },
    centre_capital_cost:             { unitAttr: 'Unit (Centre Capital Costs)',               unitPriceAttr: 'Unit Price for Centre Capital Costs($)',               itemKey: 'Centre Capital Costs Item',                      notFoundMsg: 'Centre Capital Cost Item not found' },
};
const QUOTE_NDIS_REFS_BY_TYPE = {
    direct_support:                  (refs) => refs[1],
    activity_based_transport:        (refs) => refs[3],
    provider_travel_non_labour_cost: (refs) => refs[2],
    centre_capital_cost:             (refs) => refs[4],
};

async function handleQuoteNdisServiceArea(workspaceId, boardId, itemId, itemsValues, serviceAreaValues, refs, safeGet) {
    const [, directSupportValues, providerTravelValues, activityBasedTransportValues, centreCapitalCostsValues] = refs;
    const serviceArea = serviceAreaValues.serviceAreaType;
    const pairs = [
        { values: directSupportValues,           attr: QUOTE_NDIS_UNIT_PRICE_ATTRS.direct_support,                  itemKey: 'Direct Support Item Number' },
        { values: activityBasedTransportValues,  attr: QUOTE_NDIS_UNIT_PRICE_ATTRS.activity_based_transport,        itemKey: 'Activity Based Transport Item Number' },
        { values: providerTravelValues,          attr: QUOTE_NDIS_UNIT_PRICE_ATTRS.provider_travel_non_labour_cost, itemKey: 'Provider Travel - Non-Labour Cost Item Number' },
        { values: centreCapitalCostsValues,      attr: QUOTE_NDIS_UNIT_PRICE_ATTRS.centre_capital_cost,             itemKey: 'Centre Capital Costs Item' },
    ];
    for (const { values, attr, itemKey } of pairs) {
        if (!values) continue;
        await handleUpdate(workspaceId, boardId, itemId,
            { itemId: safeGet(itemsValues, itemKey), serviceArea, unit: values.unit, unitAttr: attr.unitAttr, unitPrice: values[serviceArea], unitPriceAttr: attr.unitPriceAttr },
            Object.keys(QUOTE_NDIS_UNIT_PRICE_ATTRS).find(k => QUOTE_NDIS_UNIT_PRICE_ATTRS[k].itemKey === itemKey),
            attr.unitAttr.replace('Unit (', '').replace(')', ''));
    }
}

/**
 * @openapi
 * /api/care-management-ndis-pricing/{workspaceId}/{boardId}/set-unit-and-unitprice:
 *   post:
 *     tags: [NDIS]
 *     summary: Set NDIS unit and unit price (ISO+ automation target)
 *     description: Public endpoint invoked by an ISO+ automation workflow.
 *     security: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *       - { in: query, name: type, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             description: "ISO+ automation payload with items[].values"
 *     responses:
 *       200: { description: Processed }
 */
router.post('/:workspaceId/:boardId/set-unit-and-unitprice', async (req, res) => {
    const { workspaceId, boardId } = req.params;
    const { type } = req.query;
    const payload = req.body;
    const items = payload.items[0];
    const itemsValues = items.values;

    info('Xero-Service', `Incoming request to set-unit-and-unitprice`, { workspaceId, boardId, type, body: itemsValues }, req ?? null);
    const refs = await getQuoteNDISReferencedItems(workspaceId, boardId, items.id);
    let [serviceAreaValues] = refs;
    if (serviceAreaValues == null || serviceAreaValues.serviceAreaType == null) {
        serviceAreaValues = { serviceAreaType: 'ACT($)' };
    }
    const safeGet = (obj, key) => Array.isArray(obj[key]) && obj[key].length > 0 ? obj[key][0] : undefined;

    if (type === 'service_area') {
        if (!serviceAreaValues) return res.status(200).json({ error: 'Service Area Item not found' });
        await handleQuoteNdisServiceArea(workspaceId, boardId, items.id, itemsValues, serviceAreaValues, refs, safeGet);
        info('Xero-Service', 'Service area processed successfully', itemsValues, req ?? null);
        return res.status(200).json({ message: 'Service area processed' });
    }

    const attrConfig = QUOTE_NDIS_UNIT_PRICE_ATTRS[type];
    const refValues = QUOTE_NDIS_REFS_BY_TYPE[type]?.(refs);
    if (!attrConfig || !refValues) {
        if (!attrConfig) {
            warn('Xero-Service', 'Invalid type in set-unit-and-unitprice', { type }, req ?? null);
            return res.status(200).json({ error: 'Invalid type', message: 'Invalid type in set-unit-and-unitprice' });
        }
        return res.status(200).json({ error: attrConfig.notFoundMsg });
    }
    const mappingValues = {
        itemId: safeGet(itemsValues, attrConfig.itemKey),
        serviceArea: serviceAreaValues.serviceAreaType,
        unit: refValues.unit,
        unitAttr: attrConfig.unitAttr,
        unitPrice: refValues[serviceAreaValues.serviceAreaType],
        unitPriceAttr: attrConfig.unitPriceAttr
    };
    const result = await handleUpdate(workspaceId, boardId, items.id, mappingValues, type, attrConfig.unitAttr.replace('Unit (', '').replace(')', ''));
    return res.status(200).json(result);
});

const PSP_UNIT_PRICE_ATTRS = {
    direct_support:                  { unitAttr: 'Unit (Direct Support)',                    unitPriceAttr: 'Agreed Unit Price for Direct Support ($)',              itemKey: 'Direct Support Item Number',                     notFoundMsg: 'Direct Support Item not found' },
    activity_based_transport:        { unitAttr: 'Unit (Activity Based Transport)',           unitPriceAttr: 'Agreed Price for Activity Based Transport ($)',         itemKey: 'Activity Based Transport Item Number',            notFoundMsg: 'Activity Based Transport Item not found' },
    provider_travel_non_labour_cost: { unitAttr: 'Unit (Provider Travel - Non-Labour Cost)', unitPriceAttr: 'Agreed Unit Price for Non-Labour Travel ($)',           itemKey: 'Provider Travel - Non-Labour Cost Item Number',   notFoundMsg: 'Provider Travel Non Labour Cost Item not found' },
    centre_capital_cost:             { unitAttr: 'Unit (Centre Capital Costs)',               unitPriceAttr: 'Agreed Unit Price for Centre Capital Costs($)',        itemKey: 'Centre Capital Costs Item',                      notFoundMsg: 'Centre Capital Cost Item not found' },
};
const PSP_REFS_BY_TYPE = {
    direct_support:                  (refs) => refs[1],
    activity_based_transport:        (refs) => refs[3],
    provider_travel_non_labour_cost: (refs) => refs[2],
    centre_capital_cost:             (refs) => refs[4],
};

async function handlePspServiceArea(workspaceId, boardId, itemId, itemsValues, serviceAreaValues, refs, safeGet) {
    const [, directSupportValues, providerTravelValues, activityBasedTransportValues, centreCapitalCostsValues] = refs;
    const serviceArea = serviceAreaValues.serviceAreaType;
    const pairs = [
        { values: directSupportValues,           attr: PSP_UNIT_PRICE_ATTRS.direct_support,                  itemKey: 'Direct Support Item Number' },
        { values: activityBasedTransportValues,  attr: PSP_UNIT_PRICE_ATTRS.activity_based_transport,        itemKey: 'Activity Based Transport Item Number' },
        { values: providerTravelValues,          attr: PSP_UNIT_PRICE_ATTRS.provider_travel_non_labour_cost, itemKey: 'Provider Travel - Non-Labour Cost Item Number' },
        { values: centreCapitalCostsValues,      attr: PSP_UNIT_PRICE_ATTRS.centre_capital_cost,             itemKey: 'Centre Capital Costs Item' },
    ];
    for (const { values, attr, itemKey } of pairs) {
        if (!values) continue;
        const key = Object.keys(PSP_UNIT_PRICE_ATTRS).find(k => PSP_UNIT_PRICE_ATTRS[k].itemKey === itemKey);
        await handleUpdate(workspaceId, boardId, itemId,
            { itemId: safeGet(itemsValues, itemKey), serviceArea, unit: values.unit, unitAttr: attr.unitAttr, unitPrice: values[serviceArea], unitPriceAttr: attr.unitPriceAttr },
            key, attr.unitAttr.replace('Unit (', '').replace(')', ''), 'Participants-Service-Plan');
    }
}

async function handlePspByType(workspaceId, boardId, itemId, itemsValues, normalizedType, serviceAreaValues, refs) {
    const safeGet = (obj, key) => Array.isArray(obj?.[key]) && obj[key].length > 0 ? obj[key][0] : undefined;

    if (normalizedType === 'service_area') {
        await handlePspServiceArea(workspaceId, boardId, itemId, itemsValues, serviceAreaValues, refs, safeGet);
        await updateVariablesParticipantsServicePlan(workspaceId, boardId, itemId, itemsValues);
        return { message: 'Service area processed' };
    }

    if (normalizedType === 'update_service_plan_variables' || !normalizedType) {
        return updateVariablesParticipantsServicePlan(workspaceId, boardId, itemId, itemsValues);
    }

    const attrConfig = PSP_UNIT_PRICE_ATTRS[normalizedType];
    const refValues = PSP_REFS_BY_TYPE[normalizedType]?.(refs);
    if (!attrConfig || !refValues) return { error: 'Invalid type', message: 'Invalid type in set-unit' };

    const mappingValues = {
        itemId: safeGet(itemsValues, attrConfig.itemKey),
        serviceArea: serviceAreaValues.serviceAreaType,
        unit: refValues.unit,
        unitAttr: attrConfig.unitAttr,
        unitPrice: refValues[serviceAreaValues.serviceAreaType],
        unitPriceAttr: attrConfig.unitPriceAttr
    };
    const result = await handleUpdate(workspaceId, boardId, itemId, mappingValues, normalizedType,
        attrConfig.unitAttr.replace('Unit (', '').replace(')', ''), 'Participants-Service-Plan');
    await updateVariablesParticipantsServicePlan(workspaceId, boardId, itemId, itemsValues);
    return result;
}

function normalizeServiceAreaValues(serviceAreaValues) {
    if (serviceAreaValues == null || serviceAreaValues.serviceAreaType == null) {
        return { serviceAreaType: 'ACT($)' };
    }
    return serviceAreaValues;
}

function warnIfUnknownPspType(type, normalizedType, req) {
    const isKnown = normalizedType === 'service_area'
        || normalizedType === 'update_service_plan_variables'
        || !normalizedType
        || PSP_UNIT_PRICE_ATTRS[normalizedType];
    if (!isKnown) warn('Xero-Service', 'Invalid type in set-unit', { type }, req ?? null);
}

/**
 * @openapi
 * /api/care-management-ndis-pricing/{workspaceId}/{boardId}/participants-service-plan:
 *   post:
 *     tags: [NDIS]
 *     summary: Apply participant service plan pricing (ISO+ automation target)
 *     security: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *       - { in: query, name: type, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             description: "ISO+ automation payload with items[].values"
 *     responses:
 *       200: { description: Processed }
 */
router.post('/:workspaceId/:boardId/participants-service-plan', async (req, res) => {
    const { workspaceId, boardId } = req.params;
    const { type } = req.query;
    try {
        const payload = req.body;
        const items = Array.isArray(payload?.items) ? payload.items[0] : null;
        const itemsValues = items?.values || {};

        info('Xero-Service', `Incoming request to Participants Service Plan`, { workspaceId, boardId, type, itemId: items?.id }, req ?? null);

        if (!items?.id) {
            warn('Xero-Service', 'Missing item in Participants Service Plan payload', { workspaceId, boardId, type }, req ?? null);
            return res.status(200).json({ error: 'Invalid payload', message: 'Missing item id' });
        }

        const refs = await getNDISParticipantsServicePlanReferencedItems(workspaceId, boardId, items.id);
        const serviceAreaValues = normalizeServiceAreaValues(refs[0]);
        const normalizedType = String(type || '').trim();
        warnIfUnknownPspType(type, normalizedType, req);

        const result = await handlePspByType(workspaceId, boardId, items.id, itemsValues, normalizedType, serviceAreaValues, refs);
        return res.status(200).json(result);
    } catch (err) {
        error('Xero-Service', 'Participants Service Plan automation failed', {
            workspaceId, boardId, type, message: err?.message, stack: err?.stack
        }, req ?? null);
        return res.status(200).json({ error: 'Participants Service Plan failed', message: err?.message || 'Server error' });
    }
});

function calcCancellationFee(servicePlanValues, cancellationTypeValues, itemsValues, groupSize) {
    const cancellationPercentage = Number(cancellationTypeValues?.billableToClient) || 0;
    const scheduledShiftDuration = (itemsValues['Scheduled Shift Duration(Hr.)'] > 0)
        ? Number(itemsValues['Scheduled Shift Duration(Hr.)']).toFixed(1)
        : 0;
    let cancellationFee = 0;
    if (servicePlanValues?.directSupportShortNoticeCancellations === 'Y') {
        if (servicePlanValues?.directSupportUnit === 'Hour(H)') {
            const baseUnitPrice = groupSize > 0 ? Number(servicePlanValues.directSupportUnitPrice) / groupSize : 0;
            cancellationFee += Number(formatValue(scheduledShiftDuration * Number(formatValue(baseUnitPrice * (cancellationPercentage / 100)))));
        } else {
            const nonTimeBasedValue = Number(servicePlanValues.directSupportUnitPrice) || 0;
            const qty = Number(itemsValues['Quantity (Direct Support - Non Time Based Support)']) || 0;
            cancellationFee += Number(formatValue(qty * Number(formatValue(nonTimeBasedValue * (cancellationPercentage / 100)))));
        }
    }
    const simpleComponents = [
        { flag: 'providerTravelShortNoticeCancellations', price: 'nonLabourTravelUnitPrice' },
        { flag: 'activityBasedTransportShortNoticeCancellations', price: 'activityBasedTransportUnitPrice' },
        { flag: 'centreCapitalCostsShortNoticeCancellations', price: 'centreCapitalCostsUnitPrice' },
    ];
    for (const { flag, price } of simpleComponents) {
        if (servicePlanValues?.[flag] === 'Y') {
            const baseUnitPrice = Number(servicePlanValues?.[price]) || 0;
            cancellationFee += Number(formatValue(scheduledShiftDuration * Number(formatValue(baseUnitPrice * (cancellationPercentage / 100)))));
        }
    }
    return cancellationFee;
}

function pushDirectSupportValues(updateValues, servicePlanValues, itemsValues, groupSize, hourlyQty, attrId) {
    if (servicePlanValues?.directSupportUnit == 'Hour(H)') {
        updateValues.push({ data: formatValue(servicePlanValues.directSupportUnitPrice * hourlyQty / groupSize), attribute_id: attrId('Direct Support Value($) - Time Based Support') });
        updateValues.push({ data: 0, attribute_id: attrId('Direct Support Value($) - Non Time Based Support') });
    } else {
        updateValues.push({ data: formatValue(servicePlanValues?.directSupportUnitPrice * (itemsValues['Quantity (Direct Support - Non Time Based Support)'] || 0)), attribute_id: attrId('Direct Support Value($) - Non Time Based Support') });
        updateValues.push({ data: 0, attribute_id: attrId('Direct Support Value($) - Time Based Support') });
    }
}

function pushOptionalCostValues(updateValues, servicePlanValues, itemsValues, hourlyQty, attrId) {
    if (servicePlanValues?.nonLabourTravelUnitPrice) {
        const mileage = (itemsValues['Provider Travel - Non-Labour - Mileage (kms) as per the Service Plan, if a vehicle is used.'] || 0)
            + (itemsValues['Provider Travel - Non-Labour - as per the Service Plan, if other costs are applied.'] || 0);
        updateValues.push({ data: formatValue(servicePlanValues.nonLabourTravelUnitPrice * mileage), attribute_id: attrId('Provider Travel - Non-Labour Cost Amount($)') });
    }
    if (servicePlanValues?.activityBasedTransportUnitPrice) {
        const abt = (itemsValues['Activity Base Transport Mileage(Kms) as per the Service Plan, if a vehicle is used.'] || 0)
            + (itemsValues['Activity Base Transport Costs as per the Service Plan, if other costs are applied.'] || 0);
        updateValues.push({ data: formatValue(servicePlanValues.activityBasedTransportUnitPrice * abt), attribute_id: attrId('Activity Base Transport Amount($)') });
    }
    const centreCapital = servicePlanValues?.centreCapitalCostsUnitPrice
        ? formatValue(servicePlanValues.centreCapitalCostsUnitPrice * hourlyQty) : 0;
    updateValues.push({ data: centreCapital, attribute_id: attrId('Centre Capital Costs Amount($)') });
    if (servicePlanValues?.labourTravelTimeUnitPrice) {
        updateValues.push({ data: formatValue(servicePlanValues.labourTravelTimeUnitPrice * (itemsValues['Labour Travel Time (Min.) as per the Service Plan, regarding the Time Cap, if applicable.'] || 0)), attribute_id: attrId('Labour Travel Time Amount($)') });
    }
    if (itemsValues['Used Allowance Amount($) as per the Service Plan']) {
        updateValues.push({ data: formatValue(itemsValues['Used Allowance Amount($) as per the Service Plan'] || 0), attribute_id: attrId('Allowances Amount($)') });
    }
    if (servicePlanValues?.nonFaceToFaceSupportUnitPrice) {
        updateValues.push({ data: formatValue(servicePlanValues.nonFaceToFaceSupportUnitPrice * (itemsValues['Time spent in the Non-Face-to-Face Amount as per the Service Plan (Hr.)'] || 0)), attribute_id: attrId('Non-Face-to-Face Amount($)') });
    }
}

function buildMasterplanUpdateValues(updateValues, servicePlanValues, itemsValues, groupSize, attrs) {
    const attrId = (name) => attrs.find(v => v.attribute.name === name)?.attribute.id;
    const actualDuration = Number(itemsValues['Actual Shift Duration(Hr.)']);
    const hourlyQty = actualDuration > 0 ? Number(actualDuration.toFixed(1)) : 0;
    pushDirectSupportValues(updateValues, servicePlanValues, itemsValues, groupSize, hourlyQty, attrId);
    pushOptionalCostValues(updateValues, servicePlanValues, itemsValues, hourlyQty, attrId);
}

/**
 * @openapi
 * /api/care-management-ndis-pricing/{workspaceId}/{boardId}/masterplan:
 *   post:
 *     tags: [NDIS]
 *     summary: Process NDIS master plan (ISO+ automation target)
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
 *             description: "ISO+ automation payload with items[].values"
 *     responses:
 *       200: { description: Processed }
 */
router.post('/:workspaceId/:boardId/masterplan', async (req, res) => {
    const { workspaceId, boardId } = req.params;
    const payload = req.body;
    const items = payload.items[0];
    const itemsValues = items.values;

    const [servicePlanValues, cancellationTypeValues, fundValues, participantProfileValues, participationTypeValues] = await getNDISMasterPlanReferencedItems(workspaceId, boardId, items.id);

    info('Xero-Service', `Incoming request to Master plan`, { workspaceId, boardId, body: itemsValues }, req ?? null);

    if (!servicePlanValues) {
        setIntegrationMessage(workspaceId, boardId, items.id, "Service Plan Item not found");
        return res.status(200).json({ error: 'Service Plan Item not found' });
    }

    let updateValues = [];
    const responseItemValues = await getItemValues(workspaceId, boardId, items.id);
    const itemValuesWithAttributeId = responseItemValues.values;
    const groupSize = Number(itemsValues['Group Size']) || 1;

    await setIntegrationMessage(workspaceId, boardId, items.id, "Calculating values...");
    await axios.put(`https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/items/${isoSeg(items.id, 'itemId')}`,
        { values: [
            {
                data: 0,
                attribute_id: itemValuesWithAttributeId.find(v => v.attribute.name === 'Direct Support Value($) - Time Based Support').attribute.id
            },
            {
                data: 0,
                attribute_id: itemValuesWithAttributeId.find(v => v.attribute.name === 'Direct Support Value($) - Non Time Based Support').attribute.id
            },
            {
                data: 0,
                attribute_id: itemValuesWithAttributeId.find(v => v.attribute.name === 'Provider Travel - Non-Labour Cost Amount($)').attribute.id
            },
            {
                data: 0,
                attribute_id: itemValuesWithAttributeId.find(v => v.attribute.name === 'Activity Base Transport Amount($)').attribute.id
            },
            {
                data: 0,
                attribute_id: itemValuesWithAttributeId.find(v => v.attribute.name === 'Centre Capital Costs Amount($)').attribute.id
            },
            {
                data: 0,
                attribute_id: itemValuesWithAttributeId.find(v => v.attribute.name === 'Labour Travel Time Amount($)').attribute.id
            },
            {
                data: 0,
                attribute_id: itemValuesWithAttributeId.find(v => v.attribute.name === 'Allowances Amount($)').attribute.id
            },
            {
                data: 0,
                attribute_id: itemValuesWithAttributeId.find(v => v.attribute.name === 'Non-Face-to-Face Amount($)').attribute.id
            },
            {
                data: 0,
                attribute_id: itemValuesWithAttributeId.find(v => v.attribute.name === 'Cancellation Fee($)').attribute.id
            }
        ] },
        {
            headers: {
                "Authorization": `Bearer ${process.env.PERSONAL_ACCESS_TOKEN}`,
                "Content-Type": "application/json",
                "Accept": "application/json",
                "X-API-Version": "2025-02-26.morava",
            }
        }
    );
    buildMasterplanUpdateValues(updateValues, servicePlanValues, itemsValues, groupSize, itemValuesWithAttributeId);
    if (fundValues) {
        updateValues.push({
            data: fundValues.fundingBudgetStatus,
            attribute_id: itemValuesWithAttributeId.find(v => v.attribute.name === 'Funding Budget Status').attribute.id
        });
    }
    if (itemsValues['Job Status'] === 'Cancelled') {
        if (!cancellationTypeValues) {
            setIntegrationMessage(workspaceId, boardId, items.id, "A cancellation type is required.");
            return res.status(200).json({ error: 'A cancellation type is required.' });
        }
        const fee = calcCancellationFee(servicePlanValues, cancellationTypeValues, itemsValues, groupSize);
        updateValues.push({
            data: formatValue(fee),
            attribute_id: itemValuesWithAttributeId.find(v => v.attribute.name === 'Cancellation Fee($)').attribute.id
        });
    }

    const response = await axios.put(`https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/items/${isoSeg(items.id, 'itemId')}`,
        { values: updateValues },
        {
            headers: {
                "Authorization": `Bearer ${process.env.PERSONAL_ACCESS_TOKEN}`,
                "Content-Type": "application/json",
                "Accept": "application/json",
                "X-API-Version": "2025-02-26.morava",
            }
        }
    );
    if (response.status === 200) {
        setIntegrationMessage(workspaceId, boardId, items.id, "Master plan processed successfully");
        info('Xero-Service', 'Master plan processed successfully', { updateValues }, req ?? null);
        return res.status(200).json({ message: 'Master plan processed' });
    } else {
        setIntegrationMessage(workspaceId, boardId, items.id, "Failed to update master plan");
        warn('Xero-Service', 'Failed to update master plan', { updateValues }, req ?? null);
        return res.status(200).json({ error: 'Failed to update master plan' });
    }
});

export default router;