import express from 'express';
import dotenv from 'dotenv';
import { info, warn, error } from '../utils/logger.js';
import { getItemValues, getAgeCareParticipantsServicePlanReferencedItems, setIntegrationMessage, getAgeCareMasterPlanReferencedItems } from '../services/isoplus.js';
import axios from 'axios';
import {
    categorizeTransaction,
    computeMasterPlanContributions,
    computeMasterPlanQuantity,
    computeMasterPlanTotalAmount,
    isBlank,
    isTimeBasedUnit,
    parseNumber,
} from '../utils/ageCareMasterPlanCalc.js';
import { runCheckServiceClaimingConditions } from '../utils/ageCareServiceClaimingValidation.js';
import {
    buildParticipantFullNameFromProfile,
    resolveServicePlanByCategoryLabel,
    parseContributionPctFromGuideline,
} from '../utils/ageCareServicePlanSelection.js';
import { computeAgedCareConfigurationStatus } from '../utils/ageCareConfigurationAlignment.js';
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

function buildIsoPlusItemValuesHeaders() {
    return {
        Authorization: `Bearer ${process.env.PERSONAL_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-API-Version': '2025-02-26.morava',
    };
}

function createAttributeIdByNameLookup(itemValuesWithAttributeId) {
    return (attributeName) => {
        const attributeValue = itemValuesWithAttributeId.find((v) => v.attribute?.name === attributeName);
        return attributeValue?.attribute?.id;
    };
}

async function resetParticipantAgreedPriceAndContribution(workspaceId, boardId, itemId, itemValuesWithAttributeId) {
    const agreedPriceRow = itemValuesWithAttributeId.find((v) => v.attribute.name === 'Agreed Unit Price ($)');
    const participantPctRow = itemValuesWithAttributeId.find((v) => v.attribute.name === 'Participant Contribution (%)');
    await axios.put(
        `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/items/${isoSeg(itemId, 'itemId')}`,
        {
            values: [
                { data: 0, attribute_id: agreedPriceRow.attribute.id },
                { data: 0, attribute_id: participantPctRow.attribute.id },
            ],
        },
        { headers: buildIsoPlusItemValuesHeaders() },
    );
}

function getServiceCategoryLabelName(serviceCategory) {
    const serviceCategoryLabelId = serviceCategory?.data?.toString();
    if (!serviceCategoryLabelId) {
        return '';
    }
    return serviceCategory?.attribute?.settings?.labels?.find((l) => l.id === serviceCategoryLabelId)?.name || '';
}

function pushServicePlanIdIfResolved(updatevariables, servicePlanIdValue, servicePlanIdAttributeId) {
    if (!servicePlanIdValue || !servicePlanIdAttributeId) {
        return;
    }
    updatevariables.push({
        data: servicePlanIdValue,
        attribute_id: servicePlanIdAttributeId,
    });
}

function isWraparoundNotApplicable(wraparoundValues, selectedMainService, homeSupportValues) {
    if (!wraparoundValues) {
        return false;
    }
    const mainServiceWraparoundText = (selectedMainService?.wraparound || '').toString().toLowerCase();
    return (
        !!homeSupportValues ||
        (mainServiceWraparoundText &&
            (mainServiceWraparoundText.includes('not applicable') || mainServiceWraparoundText.includes('n/a')))
    );
}

function appendParticipantPricingVariableUpdates(
    updatevariables,
    {
        unitAttributeId,
        agreedUnitPriceAttributeId,
        participantContributionAttributeId,
        wraparoundNotApplicable,
        pricingSource,
    },
) {
    if (!pricingSource && !wraparoundNotApplicable) {
        return;
    }
    const unitToSet = wraparoundNotApplicable ? '0' : (pricingSource?.unit ?? null);
    const unitPriceToSet = wraparoundNotApplicable ? 0 : Number(pricingSource?.unitPrice);
    const contributionPctToSet = wraparoundNotApplicable
        ? 0
        : parseContributionPctFromGuideline(pricingSource?.participantContributionGuideline);

    if (unitAttributeId && unitToSet !== null && unitToSet !== undefined) {
        updatevariables.push({
            data: unitToSet,
            attribute_id: unitAttributeId,
        });
    }
    if (agreedUnitPriceAttributeId && Number(unitPriceToSet) >= 0) {
        updatevariables.push({
            data: Number(unitPriceToSet),
            attribute_id: agreedUnitPriceAttributeId,
        });
    }
    if (participantContributionAttributeId && Number(contributionPctToSet) >= 0) {
        updatevariables.push({
            data: Number(contributionPctToSet),
            attribute_id: participantContributionAttributeId,
        });
    }
}

function buildParticipantGroupCounts(itemsValues) {
    return {
        countHS: itemsValues['Home Support (HS)']?.length || 0,
        countATShort: itemsValues['Assistive Technology (AT) - Short Term']?.length || 0,
        countATOngoing: itemsValues['Assistive Technology (AT) - Ongoing']?.length || 0,
        countHM: itemsValues['Home Modification (HM)']?.length || 0,
        countHP: itemsValues['Health Professional']?.length || 0,
        countWraparound: itemsValues.Wraparound?.length || 0,
    };
}

async function appendConfigurationStatusUpdatesForParticipantService({
    workspaceId,
    boardId,
    itemId,
    itemValuesWithAttributeId,
    itemsValues,
    updatevariables,
    homeSupportValues,
    assistiveTechnologyShortTermValues,
    assistiveTechnologyOngoingValues,
    homeModificationValues,
    healthProfessionalValues,
    wraparoundValues,
}) {
    const statusAttribute = itemValuesWithAttributeId.find((v) => v.attribute.name === 'Configuration Status');
    if (!statusAttribute) {
        await setIntegrationMessage(workspaceId, boardId, itemId, 'Configuration Status is required.');
        return { error: 'Configuration Status is required.' };
    }

    const categoryAttribute = itemValuesWithAttributeId.find((v) => v.attribute.name === 'Service Category');
    const wraparoundAttribute = itemValuesWithAttributeId.find((v) => v.attribute.name === 'Wraparound Category');

    const categoryLabelId = categoryAttribute?.data?.toString();
    const categoryLabelName =
        categoryAttribute?.attribute?.settings?.labels?.find((l) => l.id === categoryLabelId)?.name || '';

    const wraparoundCategoryLabelId = wraparoundAttribute?.data?.toString();
    const wraparoundCategoryLabelName = wraparoundAttribute
        ? wraparoundAttribute.attribute.settings.labels.find((l) => l.id === wraparoundCategoryLabelId)?.name || ''
        : '';

    const counts = buildParticipantGroupCounts(itemsValues);
    const {
        countHS,
        countATShort,
        countATOngoing,
        countHM,
        countHP,
        countWraparound,
    } = counts;

    const nonWrapCounts = [countHS, countATShort, countATOngoing, countHM, countHP];
    const numGroupsSelectedExclWrap = nonWrapCounts.filter((c) => c > 0).length;
    const hasMultipleInAnyGroup = [...nonWrapCounts, countWraparound].some((c) => c > 1);
    const wraparoundSelectedCfg = countWraparound > 0;

    const { statusColor, integrationMsg } = computeAgedCareConfigurationStatus({
        categoryLabelName,
        wraparoundCategoryLabelName,
        numGroupsSelectedExclWrap,
        hasMultipleInAnyGroup,
        wraparoundSelected: wraparoundSelectedCfg,
        countHS,
        countATShort,
        countATOngoing,
        countHM,
        countHP,
        countWraparound,
        nonWrapCounts,
        homeSupportValues,
        assistiveTechnologyShortTermValues,
        assistiveTechnologyOngoingValues,
        homeModificationValues,
        healthProfessionalValues,
        wraparoundValues,
    });

    if (statusColor) {
        updatevariables.push({
            data: [statusAttribute.attribute.settings.labels.find((l) => l.color === statusColor)?.id || ''],
            attribute_id: statusAttribute.attribute.id,
        });
    }

    if (integrationMsg) {
        await setIntegrationMessage(workspaceId, boardId, itemId, integrationMsg);
    }

    return { error: null };
}

async function putParticipantServiceVariablesAndNotify(workspaceId, boardId, itemId, updatevariables) {
    if (updatevariables.length === 0) {
        return { success: true };
    }
    const response = await axios.put(
        `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/items/${isoSeg(itemId, 'itemId')}`,
        { values: updatevariables },
        { headers: buildIsoPlusItemValuesHeaders() },
    );
    if (response.status !== 200) {
        await setIntegrationMessage(workspaceId, boardId, itemId, 'Failed to update Participants Service Plan variables. ');
        warn('Xero-Service', 'Failed to update Participants Service Plan variables. ', { updatevariables });
        return { error: 'Failed to update Participants Service Plan variables. ' };
    }
    await setIntegrationMessage(workspaceId, boardId, itemId, 'Participants Service Plan variables were updated successfully.');
    info('Xero-Service', 'Participants Service Plan variables were updated successfully.', { updatevariables });
    return { success: true };
}

const updateVariablesParticipantsService = async (workspaceId, boardId, itemId, itemsValues) => {
    try {
        const responseItemValues = await getItemValues(workspaceId, boardId, itemId);
        const itemValuesWithAttributeId = responseItemValues.values;

        const updatevariables = [];
        await resetParticipantAgreedPriceAndContribution(workspaceId, boardId, itemId, itemValuesWithAttributeId);

        const [
            participantsProfileValues,
            homeSupportValues,
            assistiveTechnologyShortTermValues,
            assistiveTechnologyOngoingValues,
            homeModificationValues,
            healthProfessionalValues,
            wraparoundValues,
        ] = await getAgeCareParticipantsServicePlanReferencedItems(workspaceId, boardId, itemId);

        const serviceCategory = itemValuesWithAttributeId.find((v) => v.attribute.name === 'Service Category');
        const fullName = buildParticipantFullNameFromProfile(participantsProfileValues);
        const getAttributeIdByName = createAttributeIdByNameLookup(itemValuesWithAttributeId);

        const unitAttributeId = getAttributeIdByName('Unit');
        const agreedUnitPriceAttributeId = getAttributeIdByName('Agreed Unit Price ($)');
        const participantContributionAttributeId = getAttributeIdByName('Participant Contribution (%)');
        const servicePlanIdAttributeId = getAttributeIdByName('Service Plan ID');

        const serviceCategoryLabelName = getServiceCategoryLabelName(serviceCategory);
        const planCtx = {
            fullName,
            homeSupportValues,
            assistiveTechnologyShortTermValues,
            assistiveTechnologyOngoingValues,
            homeModificationValues,
            healthProfessionalValues,
            wraparoundValues,
        };
        const { selectedMainService, servicePlanIdValue } = resolveServicePlanByCategoryLabel(
            serviceCategoryLabelName,
            planCtx,
        );

        pushServicePlanIdIfResolved(updatevariables, servicePlanIdValue, servicePlanIdAttributeId);

        const wraparoundSelected = !!wraparoundValues;
        const wraparoundNotApplicable = isWraparoundNotApplicable(
            wraparoundValues,
            selectedMainService,
            homeSupportValues,
        );
        const pricingSource = wraparoundSelected ? wraparoundValues : selectedMainService;

        appendParticipantPricingVariableUpdates(updatevariables, {
            unitAttributeId,
            agreedUnitPriceAttributeId,
            participantContributionAttributeId,
            wraparoundNotApplicable,
            pricingSource,
        });

        const configResult = await appendConfigurationStatusUpdatesForParticipantService({
            workspaceId,
            boardId,
            itemId,
            itemValuesWithAttributeId,
            itemsValues,
            updatevariables,
            homeSupportValues,
            assistiveTechnologyShortTermValues,
            assistiveTechnologyOngoingValues,
            homeModificationValues,
            healthProfessionalValues,
            wraparoundValues,
        });
        if (configResult.error) {
            return { error: configResult.error };
        }

        return await putParticipantServiceVariablesAndNotify(workspaceId, boardId, itemId, updatevariables);
    } catch (err) {
        error('AgeCare-Service', 'Error in updateVariablesParticipantsService', { err, workspaceId, boardId, itemId }, { workspaceId, boardId, itemId });
        await setIntegrationMessage(workspaceId, boardId, itemId, 'An unknown error occurred while updating Participants Service Plan variables. Please contact the ISO+™ support team.');
        return { error: 'An unknown error occurred while updating Participants Service Plan variables. Please contact the ISO+™ support team.' };
    }
};

function buildMasterPlanUpdatePayload(itemValuesWithAttributeId, servicePlanValues, quantity, unitPrice, totalAmount, governmentSubsidy, participantContribution) {
    const updatevariables = [];
    const getAttributeId = createAttributeIdByNameLookup(itemValuesWithAttributeId);

    const hasUnit = servicePlanValues.unit !== ' ' && servicePlanValues.unit != null && servicePlanValues.unit !== undefined;
    if (hasUnit) {
        const unitAttributeId = getAttributeId('Unit');
        if (unitAttributeId) {
            updatevariables.push({ data: servicePlanValues.unit, attribute_id: unitAttributeId });
        }
    }

    if (quantity !== null) {
        const quantityAttributeId = getAttributeId('Quantity');
        if (quantityAttributeId) {
            updatevariables.push({ data: quantity, attribute_id: quantityAttributeId });
        }
    }

    if (unitPrice >= 0) {
        const unitPriceAttributeId = getAttributeId('Unit Price ($)');
        if (unitPriceAttributeId) {
            updatevariables.push({ data: unitPrice, attribute_id: unitPriceAttributeId });
        }
    }

    const totalAmountAttributeId = getAttributeId('Total Amount ($)');
    if (totalAmountAttributeId && totalAmount !== null) {
        updatevariables.push({ data: totalAmount, attribute_id: totalAmountAttributeId });
    }

    const governmentSubsidyAttributeId = getAttributeId('Government Subsidy ($)');
    if (governmentSubsidyAttributeId) {
        updatevariables.push({ data: governmentSubsidy, attribute_id: governmentSubsidyAttributeId });
    }

    const participantContributionAttributeId = getAttributeId('Participant Contribution ($)');
    if (participantContributionAttributeId) {
        updatevariables.push({ data: participantContribution, attribute_id: participantContributionAttributeId });
    }

    return updatevariables;
}

async function putMasterPlanVariablesAndNotify(workspaceId, boardId, itemId, updatevariables) {
    if (updatevariables.length === 0) {
        return { success: true };
    }
    const response = await axios.put(
        `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/items/${isoSeg(itemId, 'itemId')}`,
        { values: updatevariables },
        { headers: buildIsoPlusItemValuesHeaders() },
    );
    if (response.status !== 200) {
        await setIntegrationMessage(workspaceId, boardId, itemId, 'Failed to update Master Plan variables.');
        warn('Xero-Service', 'Failed to update Master Plan variables.', { updatevariables });
        return { error: 'Failed to update Master Plan variables.' };
    }
    await setIntegrationMessage(workspaceId, boardId, itemId, 'Master Plan variables were updated successfully.');
    info('Xero-Service', 'Master Plan variables were updated successfully.', { updatevariables });
    return { success: true };
}

const updateVariablesMasterplan = async (workspaceId, boardId, itemId, itemsValues) => {
    try {
        const [servicePlanValues, cancellationTypeValues] = await getAgeCareMasterPlanReferencedItems(workspaceId, boardId, itemId);
        if (!servicePlanValues) {
            await setIntegrationMessage(workspaceId, boardId, itemId, 'Service Plan item not found.');
            return { error: 'Service Plan item not found.' };
        }

        const responseItemValues = await getItemValues(workspaceId, boardId, itemId);
        const itemValuesWithAttributeId = responseItemValues.values;

        const transactionStatus = itemsValues['Transaction Status'];
        const committedATHM = itemsValues['Committed AT-HM for Delivery'];
        const tx = categorizeTransaction({ transactionStatus, committedATHM });

        const checkServiceClaimingConditionsResult = await runCheckServiceClaimingConditions(
            workspaceId,
            boardId,
            itemId,
            itemsValues,
            setIntegrationMessage,
        );
        if (checkServiceClaimingConditionsResult.success === false) {
            return { error: checkServiceClaimingConditionsResult.error };
        }

        if (tx.isAdjustment) {
            await setIntegrationMessage(workspaceId, boardId, itemId, 'Adjustment transaction detected. Master Plan variables are managed manually and were not overwritten.');
            return { success: true };
        }

        const actualDuration = parseNumber(itemsValues['Actual Shift Duration(Hr.)'] || 0);
        const scheduledDuration = parseNumber(itemsValues['Scheduled Shift Duration(Hr.)'] || 0);
        const quantityNonTimeBased = parseNumber(itemsValues['Quantity (Non-Time-Based Service)'] || 0);

        const unit = servicePlanValues.unit;
        const isTimeBased = isTimeBasedUnit(unit);

        const quantity = computeMasterPlanQuantity({
            isTimeBased,
            tx,
            actualDuration,
            scheduledDuration,
            quantityNonTimeBased,
        });

        const unitPrice = parseNumber(servicePlanValues.unitPrice);
        const totalAmount = computeMasterPlanTotalAmount({
            unitPrice,
            quantity,
            tx,
            billableToClientPct: cancellationTypeValues?.billableToClient,
        });

        if (tx.isCancelled && (!cancellationTypeValues || isBlank(cancellationTypeValues?.billableToClient))) {
            await setIntegrationMessage(workspaceId, boardId, itemId, 'Cancellation Type item not found.');
            return { error: 'Cancellation Type item not found.' };
        }

        const contributions = computeMasterPlanContributions({
            totalAmount,
            participantContributionPct: servicePlanValues.participantContribution,
            tx,
        });

        const updatevariables = buildMasterPlanUpdatePayload(
            itemValuesWithAttributeId,
            servicePlanValues,
            quantity,
            unitPrice,
            totalAmount,
            contributions.governmentSubsidy,
            contributions.participantContribution,
        );

        return await putMasterPlanVariablesAndNotify(workspaceId, boardId, itemId, updatevariables);
    } catch (err) {
        error('AgeCare-Service', 'Error in updateVariablesMasterplan', { err, workspaceId, boardId, itemId }, { workspaceId, boardId, itemId });
        await setIntegrationMessage(workspaceId, boardId, itemId, 'An unknown error occurred while updating Master Plan variables. Please contact the ISO+™ support team.');
        return { error: 'An unknown error occurred while updating Master Plan variables. Please contact the ISO+™ support team.' };
    }
};

function isParticipantScalarProvided(value) {
    return value != null && value !== ' ';
}

function buildParticipantsServicePlanPayload(itemValuesWithAttributeId, itemsValues) {
    const updatevariables = [];
    const unit = itemsValues['Unit'];
    const unitPrice = itemsValues['Unit Price ($)'];
    if (isParticipantScalarProvided(unit)) {
        updatevariables.push({
            data: unit,
            attribute_id: itemValuesWithAttributeId.find((v) => v.attribute.name === 'Unit').attribute.id,
        });
    }
    if (isParticipantScalarProvided(unitPrice)) {
        updatevariables.push({
            data: unitPrice,
            attribute_id: itemValuesWithAttributeId.find((v) => v.attribute.name === 'Agreed Unit Price ($)').attribute.id,
        });
    }
    return updatevariables;
}

function extractServicePlanLinkedItemId(masterplanValuesWithAttributeId) {
    const row = masterplanValuesWithAttributeId.find((v) => v.attribute.name === 'Service Plan');
    return row?.data?.toString()?.trim() ?? '';
}

async function putParticipantServicePlanFieldUpdates(workspaceId, boardId, itemId, servicePlanItemId, updatevariables, itemsValues) {
    const response = await axios.put(
        `https://app.isoplus.online/api/v2/workspaces/${isoSeg(workspaceId, 'workspaceId')}/boards/${isoSeg(boardId, 'boardId')}/items/${isoSeg(servicePlanItemId, 'itemId')}`,
        { values: updatevariables },
        { headers: buildIsoPlusItemValuesHeaders() },
    );
    if (response.status !== 200) {
        await setIntegrationMessage(workspaceId, boardId, itemId, 'Failed to update Participants ServicePlan');
        warn('Xero-Service', 'Failed to update Participants ServicePlan', { updatevariables });
        return { error: 'Failed to update Participants ServicePlan' };
    }
    await setIntegrationMessage(workspaceId, boardId, itemId, 'Participants ServicePlan updated successfully');
    info('Xero-Service', 'Participants ServicePlan updated successfully', { updatevariables });
    const result = await updateVariablesMasterplan(workspaceId, boardId, itemId, itemsValues);
    if (result.error) {
        return { error: result.error };
    }
    return { success: true };
}

const updateParticipantsServiceplan = async (workspaceId, boardId, itemId, itemsValues) => {
    try {
        const [servicePlanValues] = await getAgeCareMasterPlanReferencedItems(workspaceId, boardId, itemId);
        if (!servicePlanValues) {
            await setIntegrationMessage(workspaceId, boardId, itemId, 'Service Plan Item not found');
            return { error: 'Service Plan Item not found' };
        }

        const responseMasteplanValues = await getItemValues(workspaceId, boardId, itemId);
        const masterplanValuesWithAttributeId = responseMasteplanValues.values;

        const responseItemValues = await getItemValues(workspaceId, boardId, masterplanValuesWithAttributeId.find((v) => v.attribute.name === 'Service Plan').data.toString());
        const itemValuesWithAttributeId = responseItemValues.values;

        const updatevariables = buildParticipantsServicePlanPayload(itemValuesWithAttributeId, itemsValues);
        if (updatevariables.length === 0) {
            return { success: true };
        }

        const servicePlanItemId = extractServicePlanLinkedItemId(masterplanValuesWithAttributeId);
        if (!servicePlanItemId) {
            await setIntegrationMessage(workspaceId, boardId, itemId, 'Service Plan reference missing on master plan');
            return { error: 'Service Plan reference missing on master plan' };
        }

        return await putParticipantServicePlanFieldUpdates(workspaceId, boardId, itemId, servicePlanItemId, updatevariables, itemsValues);
    } catch (err) {
        error('AgeCare-Service', 'Error in updateParticipantsServiceplan', { err, workspaceId, boardId, itemId }, { workspaceId, boardId, itemId });
        return { error: 'While updating Participants ServicePlan, an unknown error occurred. Please contact ISO+ Portal Support team.' };
    }
};

/**
 * @openapi
 * /api/age-care/{workspaceId}/{boardId}/update-variables-participants-service:
 *   post:
 *     tags: [Age Care]
 *     summary: Update participant service variables (ISO+ automation target)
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
 *             description: "ISO+ automation payload with items[].id and items[].values"
 *     responses:
 *       200: { description: Variables participants service updated (check body for error) }
 */
router.post('/:workspaceId/:boardId/update-variables-participants-service', async (req, res) => {
    const { workspaceId, boardId } = req.params;
    const items = req.body.items[0];
    const itemId = items.id;
    const itemsValues = items.values;

    info('AgeCare-Service', `Incoming request to update variables participants service`, { workspaceId, boardId, itemId, itemsValues }, req ?? null);
    const result = await updateVariablesParticipantsService(workspaceId, boardId, itemId, itemsValues);
    if (result.error) {
        return res.status(200).json({ error: result.error });
    }
    res.status(200).json({ message: 'Variables participants service updated' });
});

/**
 * @openapi
 * /api/age-care/{workspaceId}/{boardId}/update-variables-masterplan:
 *   post:
 *     tags: [Age Care]
 *     summary: Update master plan variables (ISO+ automation target)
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
 *             description: "ISO+ automation payload with items[].id and items[].values"
 *     responses:
 *       200: { description: Processed (check body for error) }
 */
router.post('/:workspaceId/:boardId/update-variables-masterplan', async (req, res) => {
    const { workspaceId, boardId } = req.params;
    const items = req.body.items[0];
    const itemId = items.id;
    const itemsValues = items.values;

    info('AgeCare-Service', `Incoming request to update variables MasterPlan`, { workspaceId, boardId, itemId, itemsValues }, req ?? null);
    const result = await updateVariablesMasterplan(workspaceId, boardId, itemId, itemsValues);

    if (result.error) {
        return res.status(200).json({ error: result.error });
    }
    res.status(200).json({ success: result.success, message: 'Variables MasterPlan updated' });
});

export default router;
