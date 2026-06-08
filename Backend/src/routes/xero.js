import express from 'express';
import dotenv from 'dotenv';
import Business from '../models/Business.js';
import InvoiceNumber from '../models/InvoiceNumber.js';
import Board from '../models/Board.js';
import Item from '../models/Item.js';
import mongoose from 'mongoose';
import { info, warn, error } from '../utils/logger.js';
import { isEmpty, stripHtmlTags, getFrontendBaseUrl, getAllowedOrigins, stripTrailingSlashes, verifyOAuthState } from '../utils/helpers.js';
import { resolveLineItemTax } from '../utils/xeroLineItemMapping.js';

function mongoStringEq(value) {
  return typeof value === 'string' ? value.trim() : '';
}
import {
  validateItemBelongsToTenant,
  getJobReportingReferencedItems,
  getJobPlanningReferencedItems,
  getQuoteReferencedItems,
  getPurchaseOrderReferencedItems,
  setIntegrationMessage,
  setGeneratedField,
  getQuoteNDISReferencedItems,
  getNDISMasterPlanReferencedItems
} from '../services/isoplus.js';
import {
  configure,
  ensureAuthenticated,
  createInvoice,
  createOrUpdateContact,
  createQuote,
  createPurchaseOrder,
  getAuthUrl,
  refreshTokenSet,
  callback,
  storeXeroTokens,
  getContactByEmail,
  getContactByName,
  findOrCreateItem,
  getAccounts,
  isAccountTaxRateMatched
} from '../services/xero.js';
import {
  recordXeroOAuthCallbackFailure
} from '../utils/xeroConnectionState.js';
import { Item as ItemPayloadDTO } from '../dto/itemsPayload.js';
import { logAuditTrail } from '../utils/auditLogger.js';
import { toSafeMongoScalar } from '../utils/mongoQuerySafe.js';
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

dotenv.config();
const router = express.Router();

function captureFrontendOriginFromRequest(req) {
  const origin = req.get('origin');
  if (origin) return origin;
  // Some clients omit Origin (same-origin GETs, proxies); derive from Referer.
  const referer = req.get('referer');
  if (!referer) return '';
  try {
    return new URL(referer).origin;
  } catch {
    return '';
  }
}

async function validatePayload(payload, req) {
  if (!payload?.items?.length) {
    warn('Xero-Service', 'Received payload with empty items.', { payload }, req ?? null);
    return { error: 'No items found in the payload' };
  }
  return { item: payload.items[0] };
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

function roundTo(value, dp) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const factor = Math.pow(10, dp);
  return Math.round((num + Number.EPSILON) * factor) / factor;
}

function round2(value) {
  return roundTo(value, 2);
}

function round4(value) {
  return roundTo(value, 4);
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getXeroServiceRowDate(item) {
  const status = (item?.transactionStatus ?? '').toString().trim();
  const scheduled = (item?.scheduledServiceDate ?? '').toString().trim();
  const delivered = (item?.serviceDeliveryDate ?? '').toString().trim();

  const isDelivered =
    status === 'Delivered - To be claimed and invoiced.' ||
    status.toLowerCase().startsWith('delivered');

  const preferred = isDelivered ? delivered : scheduled;
  const fallback = isDelivered ? scheduled : delivered;
  return preferred || fallback || '';
}

function appendDateSuffix(description, rowDate) {
  const base = (description ?? '').toString().trim() || 'Service';
  const date = (rowDate ?? '').toString().trim();
  if (!date) return base;

  const alreadyHasDateSuffix = new RegExp(`\\s*-\\s*${escapeRegExp(date)}\\s*$`).test(base);
  return alreadyHasDateSuffix ? base : `${base} - ${date}`;
}

async function initializeXeroOperation(workspaceId, boardId, item) {
  const business = await Business.findOne(
    mongoose.sanitizeFilter({ workspaceId: workspaceId.toString() })
  );
  if (!business) {
    throw new Error('Business not found');
  }

  await configure();
  await ensureAuthenticated(workspaceId);
  await validateItemBelongsToTenant(workspaceId, boardId, item.id);
  await setIntegrationMessage(workspaceId, boardId, item.id, "Running...");

  return business;
}

async function saveInvoiceNumber(workspaceId, boardId, itemId, invoiceNumber, type) {
  try {
    const safeWorkspaceId = toSafeMongoScalar(workspaceId, 'workspaceId');
    const safeBoardId = toSafeMongoScalar(boardId, 'boardId');
    const safeItemId = toSafeMongoScalar(itemId, 'itemId');
    const safeType = toSafeMongoScalar(type, 'type');
    const safeInvoiceNumber = toSafeMongoScalar(invoiceNumber, 'invoiceNumber');

    await InvoiceNumber.findOneAndUpdate(
      mongoose.sanitizeFilter({
        itemId: safeItemId,
        workspaceId: safeWorkspaceId,
        boardId: safeBoardId,
        type: safeType,
      }),
      {
        $set: {
          itemId: safeItemId,
          workspaceId: safeWorkspaceId,
          boardId: safeBoardId,
          invoiceNumber: safeInvoiceNumber,
          type: safeType,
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
    warn('Xero-Service', 'Failed to save invoice number to database', {
      workspaceId,
      boardId,
      itemId,
      invoiceNumber,
      type,
      error: err.message
    }, null);
  }
}

function createContactPayload(values, isUpdate = false) {
  const basePayload = {
    name: values.client || values.Client || values.Contractor,
    firstName: values.contactPersonsFirstName || values["Contact Person's First Name"] || values.ContactPersonsFirstName,
    lastName: values.contactPersonsLastName || values["Contact Person's Last Name"] || values.ContactPersonsLastName,
    addresses: [
      {
        addressType: 'POBOX',
        addressLine1: values.address || values.Address,
        city: values.suburb || values.Suburb,
        region: values.state || values.State,
        postalCode: (values.postcode || values.Postcode).toString()
      },
      {
        addressType: 'STREET',
        addressLine1: values.address || values.Address,
        city: values.suburb || values.Suburb,
        region: values.state || values.State,
        postalCode: (values.postcode || values.Postcode).toString()
      }
    ],
    emailAddress: values.emailAddress || values['Email Address'] || values.EmailAddress
  };

  return basePayload;
}

async function handleError(err, workspaceId, boardId, item, req, entityType = 'item') {
  error('Xero-Service', `Error processing ${entityType} in Xero`, { err, workspaceId, boardId, itemId: item?.id }, req);
  if (item) {
    await setIntegrationMessage(
      workspaceId,
      boardId,
      item.id,
      `An error occurred whilst processing the ${entityType}. Please contact ISO+™ support. Further information: ${err.message}`
    );
  }

  logAuditTrail({
    workspaceId,
    action: `Process Xero ${entityType}`,
    detail: `Error processing ${entityType}: ${err.message}`,
    req
  });

  return {
    status: 200,
    body: {
      message: `Error processing ${entityType} in Xero`,
      error: err.message
    }
  };
}

function mapInvoiceValuesToJobDTO(values) {
  return {
    jobNumber: values['Job Number'],
    jobDurationHrs: values['Job Duration (Hrs.)'],
    serviceFeeType: values['Service Fee Type'],
    payableServiceFee: values['Payable Service Fee($) - GST Excl.'],
    payableMaterialFee: values['Payable Material Fee($) - GST Excl.'],
    otherPayableFee: values['Other Payable Fee($) - GST Excl.'],
  };
}

const REF_ATTRIBUTE_NAMES = {
  PROFILE_EMAIL_ADDRESS: 'Email',
  PROFILE_BILLING_CONTACT: 'Billing Contact',
  PROFILE_BILLING_ADDRESS: 'Billing Address',
  PROFILE_PHONE_NUMBER: 'Primary Phone Number'
};

const getValueFromFlatData = (item, attributeName) => {
  if (!item?.data) return null;

  const attributeNames = Array.isArray(attributeName) ? attributeName : [attributeName];

  for (const attrName of attributeNames) {
    if (item.data[attrName] !== undefined && item.data[attrName] !== null) {
      return item.data[attrName];
    }
  }

  if (Array.isArray(item.data.values)) {
    for (const attrName of attributeNames) {
      const entry = item.data.values.find(v => v.attribute?.name === attrName);
      if (entry?.data !== undefined && entry?.data !== null) {
        return entry.data;
      }
    }
  }

  return null;
};

/**
 * @openapi
 * /api/xero/services:
 *   get:
 *     tags: [Xero]
 *     summary: List Xero integration services and their status
 *     security: []
 *     responses:
 *       200: { description: Array of services with status }
 */
router.get('/services', (req, res) => {
  const services = [
    { Name: 'Create invoice', Status: 'Ready' },
    { Name: 'Update invoice', Status: 'In progress' },
    { Name: 'Get invoice', Status: 'In progress' },
    { Name: 'Retrieving the online invoice URL', Status: 'In progress', Use: 'To get an online invoice URL.' },
    { Name: 'Emailing an invoice', Status: 'In progress', Use: 'To trigger the email of a sales invoice out of Xero.' },
    { Name: 'Webhooks', Status: 'In progress', Use: 'Create a subscription to get invoice events.' },
  ];
  res.json(services);
});

/**
 * @openapi
 * /api/xero/hello:
 *   get:
 *     tags: [Xero]
 *     summary: Health/ping for the Xero router
 *     security: []
 *     responses:
 *       200:
 *         description: Plain-text greeting
 *         content:
 *           text/plain:
 *             schema: { type: string }
 */
router.get('/hello', (req, res) => {
  res.send('Hello, World!');
});

async function getOrSyncContact(email, contactPayload, updatedAt) {
  const contact = await getContactByEmail(email);
  if (!contact) {
    return createOrUpdateContact(contactPayload);
  }
  const xeroUpdated = new Date(contact.updatedDateUTC);
  const isoplusUpdated = new Date(updatedAt);
  if (xeroUpdated < isoplusUpdated) {
    return createOrUpdateContact({ contactID: contact.contactID, ...contactPayload });
  }
  return contact;
}

function buildJobInvoiceLineItems(item, jobType, salesAccountCode, taxType, jobPlanningValues, serviceFeeType) {
  const lineItems = [{
    itemCode: jobType.code,
    description: `${jobPlanningValues.jobTitle} - ${serviceFeeType} - ${item.values['Job Duration (Hrs.)']} Hrs.`,
    quantity: 1,
    unitAmount: item.values['Payable Service Fee($) - GST Excl.'],
    taxType,
    accountCode: salesAccountCode
  }];
  if (item.values['Payable Material Fee($) - GST Excl.'] > 0) {
    lineItems.push({
      description: 'Used Material/Part',
      quantity: 1,
      unitAmount: item.values['Payable Material Fee($) - GST Excl.'],
      taxType,
      accountCode: salesAccountCode
    });
  }
  if (item.values['Other Payable Fee($) - GST Excl.'] > 0) {
    lineItems.push({
      description: 'Other Payable Fee',
      quantity: 1,
      unitAmount: item.values['Other Payable Fee($) - GST Excl.'],
      taxType,
      accountCode: salesAccountCode
    });
  }
  return lineItems;
}

/**
 * @openapi
 * /api/xero/{workspaceId}/{boardId}/invoice:
 *   post:
 *     tags: [Xero]
 *     summary: Generate a Xero invoice from a job item (ISO+ automation target)
 *     description: Public automation endpoint. Responds 200 even on validation failure (check the body).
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
 *             description: ISO+ automation payload containing the item to invoice
 *     responses:
 *       200: { description: Result (or validation message) }
 */
router.post('/:workspaceId/:boardId/invoice', async (req, res) => {
  const workspaceId = String(req.params.workspaceId);
  const boardId = String(req.params.boardId);

  const payload = req.body;
  const { item } = await validatePayload(payload, req);
  const mappedValues = mapInvoiceValuesToJobDTO(item.values);
  const { error: validationError } = ItemPayloadDTO.validate('Job', mappedValues);
  if (validationError) {
    await setIntegrationMessage(workspaceId, boardId, item.id,
      `ERROR: Invoice validation failed: ${JSON.stringify(validationError.details)}`);
    return res.status(200).json({
      message: 'Invoice validation failed',
      details: validationError.details
    });
  }

  try {
    const business = await initializeXeroOperation(workspaceId, boardId, item);

    const [jobPlanningValues, serviceFeeTypeValues] = await getJobReportingReferencedItems(workspaceId, boardId, item.id);
    if (!jobPlanningValues) {
      await setIntegrationMessage(workspaceId, boardId, item.id, "Job planning information is required. Job reporting is missing a job planning reference.");
      throw new Error("Job planning information is required. Job reporting is missing a job planning reference.");
    }
    if (!serviceFeeTypeValues) {
      await setIntegrationMessage(workspaceId, boardId, item.id, "Service fee type information is required. Job reporting is missing a service fee type reference.");
      throw new Error("Service fee type information is required. Job reporting is missing a service fee type reference.");
    }

    const [contactValues, jobTypeValues] = await getJobPlanningReferencedItems(workspaceId, boardId, jobPlanningValues.id);
    if (!contactValues) {
      await setIntegrationMessage(workspaceId, boardId, item.id, "Client information is required. Job planning is missing a client reference.");
      throw new Error("Client information is required. Job planning is missing a client reference.");
    }

    const contact = await getOrSyncContact(
      contactValues.emailAddress,
      createContactPayload(contactValues),
      contactValues.updatedAt
    );

    if (!jobTypeValues) {
      await setIntegrationMessage(workspaceId, boardId, item.id, "Job type information is required. Job planning is missing a job type reference.");
      throw new Error("Job type information is required. Job planning is missing a job type reference.");
    }

    const jobType = await findOrCreateItem(jobTypeValues.jobCode, jobTypeValues.jobType);
    const { accountCode: mappedAccountCode, taxType } = resolveLineItemTax(business, 'invoice', item.values["GST"]);
    const accounts = await getAccounts(workspaceId);
    const salesAccountCode = mappedAccountCode || accounts.find(acc => acc.Type === 'REVENUE')?.Code || '200';
    const serviceFeeType = serviceFeeTypeValues.feeType;

    if (!(await isAccountTaxRateMatched(workspaceId, salesAccountCode, taxType))) {
      await setIntegrationMessage(workspaceId, boardId, item.id, "Account code and Tax rate is not matched, please update them in ISO+ portal");
      return res.status(200).json({ message: "Account code and Tax rate is not matched" });
    }

    const invoice = {
      type: 'ACCREC',
      contact: { contactID: contact.contactID },
      reference: jobPlanningValues.jobNumber,
      lineItems: buildJobInvoiceLineItems(item, jobType, salesAccountCode, taxType, jobPlanningValues, serviceFeeType),
      date: new Date().toISOString().split('T')[0],
      dueDate: new Date(new Date().setDate(new Date().getDate() + 30)).toISOString().split('T')[0],
      status: "DRAFT"
    };

    const createdInvoice = await createInvoice(invoice);
    await setIntegrationMessage(workspaceId, boardId, item.id, "Your invoice has been created successfully in Xero.");

    logAuditTrail({
      workspaceId,
      action: "Create Xero Invoice",
      detail: `Invoice created successfully, invoice number: ${createdInvoice.invoiceNumber}`,
      req
    });

    await setGeneratedField(workspaceId, boardId, item.id, `${createdInvoice.invoiceNumber} (Xero)`);
    await saveInvoiceNumber(workspaceId, boardId, item.id, `${createdInvoice.invoiceNumber} (Xero)`, 'Xero');

    res.json(createdInvoice);
  } catch (err) {
    const result = await handleError(err, workspaceId, boardId, item, req, 'invoice');
    res.status(200).json(result.body);
  }
});

const NDIS_CALC_ERROR_MSG = 'Before creating the invoice, please enter the values or click the automatic calculation button and wait for the amounts to be generated.';

function buildNdisContactAddresses(profile) {
  const addr = {
    addressLine1: profile.address || ' ',
    city: profile.suburb || ' ',
    region: profile.state || ' ',
    postalCode: (profile.postcode || '').toString() || ' ',
  };
  return [
    { addressType: 'POBOX', ...addr },
    { addressType: 'STREET', ...addr },
  ];
}

async function getOrCreateNdisContact(profile) {
  const firstName = (profile.firstName || '').toString().trim();
  const lastName = (profile.lastName || '').toString().trim();
  const contact = await getContactByEmail(profile.email);
  if (!contact) {
    if (!firstName || !lastName) {
      throw new Error('First name and last name are required for NDIS invoice contact creation. Please ensure the participant profile contains both first and last name.');
    }
    return createOrUpdateContact({
      name: profile.fullName || firstName + ' ' + lastName,
      firstName,
      lastName,
      addresses: buildNdisContactAddresses(profile),
      emailAddress: profile.email,
    });
  }
  const xeroUpdated = new Date(contact.updatedDateUTC);
  const isoplusUpdated = new Date(profile.updatedAt);
  if (xeroUpdated < isoplusUpdated && firstName && lastName) {
    return createOrUpdateContact({
      contactID: contact.contactID,
      name: profile.fullName || firstName + ' ' + lastName,
      firstName,
      lastName,
      addresses: buildNdisContactAddresses(profile),
      emailAddress: profile.email,
    });
  }
  return contact;
}

function buildDirectSupportHourDesc(itemName, itemNumber, startTime, endTime, groupSize, unit) {
  let desc = itemName || '';
  if (itemNumber) desc += ` - ${itemNumber}`;
  if (startTime && endTime) desc += ` - from ${startTime} to ${endTime}`;
  if (!desc) desc = 'Direct Support - Hour based';
  if (groupSize !== 1) desc += ` - Group Size: ${groupSize}`;
  if (unit) desc += ` - Unit: ${unit}`;
  return desc;
}

function buildNdisDirectSupportHourItem(svp, inv, groupSize, gstType, salesAccountCode) {
  if (svp?.directSupportUnit !== 'Hour(H)') return null;
  const unitPrice = Number(svp?.directSupportUnitPrice) / groupSize || 0;
  const startTime = inv['Actual Shift Start Date and Time']
    ? new Date(inv['Actual Shift Start Date and Time']).toLocaleString('en-AU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '';
  const endTime = inv['Actual Shift End Date and Time']
    ? new Date(inv['Actual Shift End Date and Time']).toLocaleString('en-AU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '';
  let qty = 0;
  const actualDur = Number(inv['Actual Shift Duration(Hr.)']);
  if (typeof actualDur === 'number' && !isNaN(actualDur)) {
    qty = Number(actualDur.toFixed(1));
  }
  const amountValue = formatValue(Number(inv['Direct Support Value($) - Time Based Support'])) || 0;
  if (amountValue <= 0) return null;
  const amount = formatValue(qty * unitPrice);
  const desc = buildDirectSupportHourDesc(svp?.directSupportItemName || '', svp?.directSupportItemNumber || '', startTime, endTime, groupSize, svp?.directSupportUnit || '');
  if (parseFloat(formatValue(amountValue)) !== parseFloat(formatValue(amount))) throw new Error(NDIS_CALC_ERROR_MSG);
  return { description: desc, quantity: formatValue(qty), unitAmount: unitPrice, taxType: gstType, accountCode: salesAccountCode };
}

function buildNdisDirectSupportNonHourItem(svp, inv, gstType, salesAccountCode) {
  if (svp?.directSupportUnit === 'Hour(H)') return null;
  const unitPrice = Number(svp?.directSupportUnitPrice) || 0;
  const qty = Number(inv['Quantity (Direct Support - Non Time Based Support)'] || 0);
  const amountValue = formatValue(Number(inv['Direct Support Value($) - Non Time Based Support'])) || 0;
  if (amountValue <= 0) return null;
  let desc = svp?.directSupportItemName || '';
  if (svp?.directSupportItemNumber) desc += ` - ${svp.directSupportItemNumber}`;
  const quantity2 = inv['Quantity (Direct Support - Non Time Based Support)'] || 0;
  if (quantity2 && svp?.directSupportUnit) desc += ` - ${quantity2} ${svp.directSupportUnit}`;
  if (!desc) desc = 'Direct Support - NOT Hour based';
  if (svp?.directSupportUnit) desc += ` - ${svp.directSupportUnit}`;
  const amount = formatValue(qty * unitPrice);
  if (parseFloat(formatValue(amountValue)) !== parseFloat(formatValue(amount))) throw new Error(NDIS_CALC_ERROR_MSG);
  return { description: desc, quantity: formatValue(qty), unitAmount: unitPrice, taxType: gstType, accountCode: salesAccountCode };
}

function buildNdisProviderTravelItem(svp, inv, gstType, salesAccountCode) {
  const qty = Number(inv['Provider Travel - Non-Labour Cost Amount($)']) || 0;
  const amountValue = formatValue(Number(inv['Provider Travel - Non-Labour Cost Amount($)'])) || 0;
  if (amountValue <= 0) return null;
  let desc = svp?.providerTravelItemName || '';
  if (svp?.providerTravelItemNumber) desc += ` - ${svp.providerTravelItemNumber}`;
  const mileage = inv['Provider Travel - Non-Labour - Mileage (kms) as per the Service Plan, if a Vehicle is Used.'] || '';
  const others = inv['Provider Travel - Non-Labour - as per the Service Plan, if other costs are applied.'] || '';
  if (mileage) desc += ` - ${mileage}km`;
  if (others) desc += ` - Others: ${others}`;
  if (!desc) desc = 'Provider Travel - Non-Labour Cost Item';
  if (svp?.nonLabourTravelUnit) desc += ` - ${svp.nonLabourTravelUnit}`;
  const amount = formatValue(qty * 1);
  if (parseFloat(formatValue(amountValue)) !== parseFloat(formatValue(amount))) throw new Error(NDIS_CALC_ERROR_MSG);
  return { description: desc, quantity: formatValue(qty), unitAmount: 1, taxType: gstType, accountCode: salesAccountCode };
}

function buildNdisActivityTransportItem(svp, inv, gstType, salesAccountCode) {
  const qty = Number(inv['Activity Base Transport Amount($)']) || 0;
  const amountValue = formatValue(Number(inv['Activity Base Transport Amount($)'])) || 0;
  if (amountValue <= 0) return null;
  let desc = svp?.activityBasedTransportItemName || '';
  if (svp?.activityBasedTransportItemNumber) desc += ` - ${svp.activityBasedTransportItemNumber}`;
  const mileage = inv['Activity Base Transport Mileage(Kms) as per the Service Plan, if a Vehicle is Used.'] || '';
  const others = inv['Activity Base Transport Costs as per the Service Plan, if other costs are applied.'] || '';
  if (mileage) desc += ` - ${mileage}km`;
  if (others) desc += ` - Others: ${others}`;
  if (!desc) desc = 'Activity Based Transport Item';
  if (svp?.activityBasedTransportUnit) desc += ` - ${svp.activityBasedTransportUnit}`;
  const amount = formatValue(qty * 1);
  if (parseFloat(formatValue(amountValue)) !== parseFloat(formatValue(amount))) throw new Error(NDIS_CALC_ERROR_MSG);
  return { description: desc, quantity: formatValue(qty), unitAmount: 1, taxType: gstType, accountCode: salesAccountCode };
}

function buildNdisCentreCapitalItem(svp, inv, gstType, salesAccountCode) {
  const unitPrice = Number(svp?.centreCapitalCostsUnitPrice) || 0;
  const actualDur = Number(inv['Actual Shift Duration(Hr.)']);
  let qty = 0;
  if (typeof actualDur === 'number' && !isNaN(actualDur)) {
    qty = Number(actualDur.toFixed(1));
  }
  const amountValue = formatValue(Number(inv['Centre Capital Costs Amount($)'])) || 0;
  if (amountValue <= 0) return null;
  let desc = svp?.centreCapitalCostsItemName || '';
  if (svp?.centreCapitalCostsItemNumber) desc += ` - ${svp.centreCapitalCostsItemNumber}`;
  if (!desc) desc = 'Centre Capital Costs Item';
  if (svp?.centreCapitalCostsUnit) desc += ` - ${svp.centreCapitalCostsUnit}`;
  const amount = formatValue(qty * unitPrice);
  if (parseFloat(formatValue(amountValue)) !== parseFloat(formatValue(amount))) throw new Error(NDIS_CALC_ERROR_MSG);
  return { description: desc, quantity: formatValue(qty), unitAmount: unitPrice, taxType: gstType, accountCode: salesAccountCode };
}

function buildNdisLabourTravelItem(svp, inv, gstType, salesAccountCode) {
  const unitPrice = Number(svp?.labourTravelTimeUnitPrice) || 0;
  const qty = Number(inv['Labour Travel Time (Min.) as per the Service Plan, regarding the Time Cap, if applicable.']) || 0;
  const amountValue = formatValue(Number(inv['Labour Travel Time Amount($)'])) || 0;
  if (amountValue <= 0) return null;
  let desc = 'Provider Travel - Labour Travel Time Costs';
  if (svp?.labourTravelTimeUnit) desc += ` - ${svp.labourTravelTimeUnit}`;
  const amount = formatValue(qty * unitPrice);
  if (parseFloat(formatValue(amountValue)) !== parseFloat(formatValue(amount))) throw new Error(NDIS_CALC_ERROR_MSG);
  return { description: desc, quantity: formatValue(qty), unitAmount: unitPrice, taxType: gstType, accountCode: salesAccountCode };
}

function buildNdisAllowancesItem(svp, inv, gstType, salesAccountCode) {
  const unitPrice = Number(inv['Used Allowance Amount($) as per the Service Plan']) || 0;
  const amountValue = formatValue(Number(inv['Allowances Amount($)'])) || 0;
  if (amountValue <= 0) return null;
  let desc = `Allowances - ${inv['Allowances']}`;
  if (svp?.usedAllowanceUnit) desc += ` - ${svp.usedAllowanceUnit}`;
  const amount = unitPrice;
  if (parseFloat(formatValue(amountValue)) !== parseFloat(formatValue(amount))) throw new Error(NDIS_CALC_ERROR_MSG);
  return { description: desc, quantity: formatValue(1), unitAmount: unitPrice, taxType: gstType, accountCode: salesAccountCode };
}

function buildNdisNonFaceToFaceItem(svp, inv, gstType, salesAccountCode) {
  const unitPrice = Number(svp?.nonFaceToFaceSupportUnitPrice) || 0;
  const qty = Number(inv['Time spent in the Non-Face-to-Face Amount as per the Service Plan (Hr.)']) || 0;
  const amountValue = formatValue(Number(inv['Non-Face-to-Face Amount($)'])) || 0;
  if (amountValue <= 0) return null;
  let desc = `Non-Face-to-Face Support - ${inv['Non-Face-to-Face Supports']}`;
  if (svp?.nonFaceToFaceSupportUnit) desc += ` - ${svp.nonFaceToFaceSupportUnit}`;
  const amount = formatValue(qty * unitPrice);
  if (parseFloat(formatValue(amountValue)) !== parseFloat(formatValue(amount))) throw new Error(NDIS_CALC_ERROR_MSG);
  return { description: desc, quantity: formatValue(qty), unitAmount: unitPrice, taxType: gstType, accountCode: salesAccountCode };
}

function buildNdisActiveLineItems(svp, inv, groupSize, gstType, salesAccountCode) {
  const lineItems = [];
  const i1 = buildNdisDirectSupportHourItem(svp, inv, groupSize, gstType, salesAccountCode);
  if (i1) lineItems.push(i1);
  const i2 = buildNdisDirectSupportNonHourItem(svp, inv, gstType, salesAccountCode);
  if (i2) lineItems.push(i2);
  const i3 = buildNdisProviderTravelItem(svp, inv, gstType, salesAccountCode);
  if (i3) lineItems.push(i3);
  const i4 = buildNdisActivityTransportItem(svp, inv, gstType, salesAccountCode);
  if (i4) lineItems.push(i4);
  const i5 = buildNdisCentreCapitalItem(svp, inv, gstType, salesAccountCode);
  if (i5) lineItems.push(i5);
  const i6 = buildNdisLabourTravelItem(svp, inv, gstType, salesAccountCode);
  if (i6) lineItems.push(i6);
  const i7 = buildNdisAllowancesItem(svp, inv, gstType, salesAccountCode);
  if (i7) lineItems.push(i7);
  const i8 = buildNdisNonFaceToFaceItem(svp, inv, gstType, salesAccountCode);
  if (i8) lineItems.push(i8);
  return lineItems;
}

function buildNdisCancellationDirectSupportItem(svp, inv, cancPerc, groupSize, scheduledDur, amountValue, gstType, salesAccountCode) {
  if (svp?.directSupportShortNoticeCancellations !== 'Y') return { lineItem: null, feeAmount: 0 };
  const baseUnitPrice = groupSize > 0 ? Number(svp?.directSupportUnitPrice) / groupSize : 0;
  let qty = scheduledDur;
  let unitPrice;
  if (svp?.directSupportUnit === 'Hour(H)') {
    unitPrice = Number(formatValue(baseUnitPrice * (cancPerc / 100)));
  } else {
    const nonTimeBased = Number(svp.directSupportUnitPrice) || 0;
    unitPrice = Number(formatValue(nonTimeBased * (cancPerc / 100)));
    qty = Number(inv['Quantity (Direct Support - Non Time Based Support)']) || 0;
  }
  const amount = formatValue(qty * unitPrice);
  if (amountValue <= 0) return { lineItem: null, feeAmount: 0 };
  let desc = 'Cancellation Fee';
  if (svp?.directSupportItemName) desc += ` - ${svp.directSupportItemName}`;
  if (svp?.directSupportItemNumber) desc += ` - ${svp.directSupportItemNumber}`;
  desc += ` - ${cancPerc}%`;
  if (groupSize !== 1) desc += ` - Group Size: ${groupSize}`;
  if (svp?.directSupportUnit) desc += ` - Unit: ${svp.directSupportUnit}`;
  return { lineItem: { description: desc, quantity: formatValue(qty), unitAmount: unitPrice, taxType: gstType, accountCode: salesAccountCode }, feeAmount: Number(amount) };
}

function buildNdisCancellationProviderTravelItem(svp, cancPerc, scheduledDur, gstType, salesAccountCode) {
  if (svp?.providerTravelShortNoticeCancellations !== 'Y') return { lineItem: null, feeAmount: 0 };
  const baseUnitPrice = Number(svp?.nonLabourTravelUnitPrice) || 0;
  const unitPrice = Number(formatValue(baseUnitPrice * (cancPerc / 100)));
  const qty = scheduledDur;
  const amount = formatValue(qty * unitPrice);
  if (amount <= 0) return { lineItem: null, feeAmount: 0 };
  let desc = 'Cancellation Fee';
  if (svp?.providerTravelItemName) desc += ` - ${svp.providerTravelItemName}`;
  if (svp?.providerTravelItemNumber) desc += ` - ${svp.providerTravelItemNumber}`;
  desc += ` - ${cancPerc}%`;
  if (svp?.nonLabourTravelUnit) desc += ` - ${svp.nonLabourTravelUnit}`;
  return { lineItem: { description: desc, quantity: formatValue(qty), unitAmount: unitPrice, taxType: gstType, accountCode: salesAccountCode }, feeAmount: Number(amount) };
}

function buildNdisCancellationActivityTransportItem(svp, cancPerc, scheduledDur, gstType, salesAccountCode) {
  if (svp?.activityBasedTransportShortNoticeCancellations !== 'Y') return { lineItem: null, feeAmount: 0 };
  const baseUnitPrice = Number(svp?.activityBasedTransportUnitPrice) || 0;
  const unitPrice = Number(formatValue(baseUnitPrice * (cancPerc / 100)));
  const qty = scheduledDur;
  const amount = formatValue(qty * unitPrice);
  if (amount <= 0) return { lineItem: null, feeAmount: 0 };
  let desc = 'Cancellation Fee';
  if (svp?.activityBasedTransportItemName) desc += ` - ${svp.activityBasedTransportItemName}`;
  if (svp?.activityBasedTransportItemNumber) desc += ` - ${svp.activityBasedTransportItemNumber}`;
  desc += ` - ${cancPerc}%`;
  if (svp?.activityBasedTransportUnit) desc += ` - ${svp.activityBasedTransportUnit}`;
  return { lineItem: { description: desc, quantity: formatValue(qty), unitAmount: unitPrice, taxType: gstType, accountCode: salesAccountCode }, feeAmount: Number(amount) };
}

function buildNdisCancellationCentreCapitalItem(svp, cancPerc, scheduledDur, gstType, salesAccountCode) {
  if (svp?.centreCapitalCostsShortNoticeCancellations !== 'Y') return { lineItem: null, feeAmount: 0 };
  const baseUnitPrice = Number(svp?.centreCapitalCostsUnitPrice) || 0;
  const unitPrice = Number(formatValue(baseUnitPrice * (cancPerc / 100)));
  const qty = scheduledDur;
  const amount = formatValue(qty * unitPrice);
  if (!(baseUnitPrice > 0 && amount > 0)) return { lineItem: null, feeAmount: 0 };
  let desc = 'Cancellation Fee';
  if (svp?.centreCapitalCostsItemName) desc += ` - ${svp.centreCapitalCostsItemName}`;
  if (svp?.centreCapitalCostsItemNumber) desc += ` - ${svp.centreCapitalCostsItemNumber}`;
  desc += ` - ${cancPerc}%`;
  if (svp?.centreCapitalCostsUnit) desc += ` - ${svp.centreCapitalCostsUnit}`;
  return { lineItem: { description: desc, quantity: formatValue(qty), unitAmount: unitPrice, taxType: gstType, accountCode: salesAccountCode }, feeAmount: Number(amount) };
}

function buildNdisCancellationLineItems(svp, cancellationTypeValues, inv, groupSize, gstType, salesAccountCode) {
  if (!cancellationTypeValues) throw new Error('Cancellation Type Item not found');
  const cancPerc = Number(cancellationTypeValues?.billableToClient) || 0;
  const scheduledDur = inv['Scheduled Shift Duration(Hr.)'] > 0
    ? Number(inv['Scheduled Shift Duration(Hr.)']).toFixed(1)
    : 0;
  const amountValue = formatValue(Number(inv['Cancellation Fee($)'])) || 0;
  const results = [
    buildNdisCancellationDirectSupportItem(svp, inv, cancPerc, groupSize, scheduledDur, amountValue, gstType, salesAccountCode),
    buildNdisCancellationProviderTravelItem(svp, cancPerc, scheduledDur, gstType, salesAccountCode),
    buildNdisCancellationActivityTransportItem(svp, cancPerc, scheduledDur, gstType, salesAccountCode),
    buildNdisCancellationCentreCapitalItem(svp, cancPerc, scheduledDur, gstType, salesAccountCode),
  ];
  const lineItems = [];
  let totalFee = 0;
  for (const r of results) {
    if (r.lineItem) {
      lineItems.push(r.lineItem);
      totalFee += r.feeAmount;
    }
  }
  if (parseFloat(formatValue(amountValue)) !== parseFloat(formatValue(totalFee))) throw new Error(NDIS_CALC_ERROR_MSG);
  return lineItems;
}

function appendServiceDate(lineItems, serviceDate) {
  if (!serviceDate) return lineItems;
  return lineItems.map(li => ({ ...li, description: `${li.description} - ${serviceDate}` }));
}

function resolveNdisXeroServiceDate(invoiceValues) {
  const dateOnly = (d) => d ? new Date(d).toLocaleString('en-AU', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
  const scheduled = invoiceValues["Scheduled Shift Start Date & Time"] || invoiceValues["Scheduled Shift Start Date and Time"] || '';
  const actual = invoiceValues["Actual Shift Start Date and Time"] || invoiceValues["Actual Shift Start Date & Time"] || '';
  return invoiceValues['Job Status'] === 'Cancelled' ? dateOnly(scheduled || actual) : dateOnly(actual || scheduled);
}

/**
 * @openapi
 * /api/xero/{workspaceId}/{boardId}/invoicendis:
 *   post:
 *     tags: [Xero]
 *     summary: Generate a Xero NDIS invoice (ISO+ automation target)
 *     security: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, description: ISO+ automation payload }
 *     responses:
 *       200: { description: Result (or validation message) }
 */
router.post('/:workspaceId/:boardId/invoicendis', async (req, res) => {
  const workspaceId = String(req.params.workspaceId);
  const boardId = String(req.params.boardId);

  const payload = req.body;
  const { item } = await validatePayload(payload, req);
  const invoiceValues = item.values;
  const invoiceDate = invoiceValues["Invoice Date"];
  const dueDate = invoiceValues["Due Date"];
  const serviceDate = resolveNdisXeroServiceDate(invoiceValues);

  try {
    await initializeXeroOperation(workspaceId, boardId, item);

    const [servicePlanValues, cancellationTypeValues, fundValues, participantProfileValues] = await getNDISMasterPlanReferencedItems(workspaceId, boardId, item.id);
    if (!servicePlanValues) {
      await setIntegrationMessage(workspaceId, boardId, item.id, "Master plan information is required. Master plan is missing a master plan reference.");
      throw new Error("Master plan information is required. Master plan is missing a master plan reference.");
    }
    if (!participantProfileValues || typeof participantProfileValues !== 'object') {
      await setIntegrationMessage(workspaceId, boardId, item.id, "Participant profile information is required. Master plan is missing a participant profile reference.");
      throw new Error("Participant profile information is required. Master plan is missing a participant profile reference.");
    }

    const contact = await getOrCreateNdisContact(participantProfileValues);

    const gstType = 'EXEMPTOUTPUT';
    const nowISO = new Date().toISOString();
    const groupSize = Number(invoiceValues['Group Size']) || 1;
    const accounts = await getAccounts(workspaceId);
    const salesAccountCode = accounts.find(acc => acc.Type === 'REVENUE')?.Code || '200';

    const invoice = {
      type: 'ACCREC',
      contact: { contactID: contact.contactID },
      reference: item.values["Invoice Number"],
      lineItems: [],
      date: invoiceDate || nowISO,
      dueDate: dueDate || nowISO,
      status: "DRAFT"
    };

    let lineItems;
    if (invoiceValues['Job Status'] !== 'Cancelled') {
      lineItems = buildNdisActiveLineItems(servicePlanValues, invoiceValues, groupSize, gstType, salesAccountCode);
    } else {
      lineItems = buildNdisCancellationLineItems(servicePlanValues, cancellationTypeValues, invoiceValues, groupSize, gstType, salesAccountCode);
    }

    if (lineItems.length === 0) {
      await setIntegrationMessage(workspaceId, boardId, item.id, 'There is nothing to invoice!');
      return res.status(200).json({ message: 'There is nothing to invoice!' });
    }

    invoice.lineItems = appendServiceDate(lineItems, serviceDate);

    const createdInvoiceNdis = await createInvoice(invoice);
    await setIntegrationMessage(workspaceId, boardId, item.id, 'Your invoice has been created successfully in Xero.');

    logAuditTrail({
      workspaceId,
      action: 'Create Xero Invoice',
      detail: `Invoice created successfully, invoice number: ${createdInvoiceNdis.invoiceNumber}`,
      req
    });

    await setGeneratedField(workspaceId, boardId, item.id, `${createdInvoiceNdis.invoiceNumber} (Xero)`);
    await saveInvoiceNumber(workspaceId, boardId, item.id, `${createdInvoiceNdis.invoiceNumber} (Xero)`, 'Xero');

    res.json(createdInvoiceNdis);
  } catch (err) {
    const result = await handleError(err, workspaceId, boardId, item, req, 'invoice');
    res.status(200).json(result.body);
  }
});


/**
 * @openapi
 * /api/xero/{workspaceId}/{boardId}/contact:
 *   post:
 *     tags: [Xero]
 *     summary: Create or sync a Xero contact (ISO+ automation target)
 *     security: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, description: ISO+ automation payload }
 *     responses:
 *       200: { description: Result (or validation message) }
 */
router.post('/:workspaceId/:boardId/contact', async (req, res) => {
  const workspaceId = String(req.params.workspaceId);
  const boardId = String(req.params.boardId);
  const { error, item } = await validatePayload(req.body, req);
  if (error) {
    return res.status(200).json({ message: error });
  }

  const contactValues = item.values;
  const mappedContact = {
    client: contactValues['Client'],
    typeOfClient: contactValues['Type Of Client'],
    contactPersonsFirstName: contactValues["Contact Person's First Name"],
    contactPersonsLastName: contactValues["Contact Person's Last Name"],
    emailAddress: contactValues['Email Address'],
    phoneNumber: contactValues['Phone Number'],
    paymentTerm: contactValues['Payment Term'],
    additionalNotes: contactValues['Additional Notes'],
    address: contactValues['Address'],
    suburb: contactValues['Suburb'],
    state: contactValues['State'],
    postcode: contactValues['Postcode'],
    xeroQuote: contactValues['Xero Quote'],
    xeroAccount: contactValues['Xero Account'],
    jobTitle: contactValues['Job Title'],
    issueDate: contactValues['Issue Date'],
    integrationValidation: contactValues['Integration Validation'],
    integrationMessage: contactValues['Integration Message'],
  };

  const { error: validationError } = ItemPayloadDTO.validate('Contact', mappedContact);
  if (validationError) {
    await setIntegrationMessage(workspaceId, boardId, item.id, `ERROR: Contact validation failed: ${JSON.stringify(validationError.details)}`);
    return res.status(200).json({ message: 'Contact validation failed', details: validationError.details });
  }

  try {
    await initializeXeroOperation(workspaceId, boardId, item);
    const existingContact = await getContactByEmail(contactValues['Email Address']);
    let contact;

    if (existingContact) {
      contact = await createOrUpdateContact({
        ...createContactPayload(contactValues),
        contactID: existingContact.contactID
      });
      await setIntegrationMessage(workspaceId, boardId, item.id, "Your contact has been updated successfully in Xero.");
    } else {
      contact = await createOrUpdateContact(createContactPayload(contactValues));
      await setIntegrationMessage(workspaceId, boardId, item.id, "Your contact has been created successfully in Xero.");
    }

    res.json(contact);
  } catch (err) {
    const result = await handleError(err, workspaceId, boardId, item, req, 'contact');
    res.status(200).json(result.body);
  }
});

/**
 * @openapi
 * /api/xero/{workspaceId}/{boardId}/contractor:
 *   post:
 *     tags: [Xero]
 *     summary: Create or sync a Xero contractor contact (ISO+ automation target)
 *     security: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, description: ISO+ automation payload }
 *     responses:
 *       200: { description: Result (or validation message) }
 */
router.post('/:workspaceId/:boardId/contractor', async (req, res) => {
  const workspaceId = String(req.params.workspaceId);
  const boardId = String(req.params.boardId);
  const { error, item } = await validatePayload(req.body, req);
  if (error) {
    return res.status(200).json({ message: error });
  }

  const contractorValues = item.values;
  const mappedContractor = {
    Contractor: contractorValues['Contractor'],
    TypeOfContractor: contractorValues['Type Of Contractor'],
    ContactPersonsFirstName: contractorValues["Contact Person's First Name"],
    ContactPersonsLastName: contractorValues["Contact Person's Last Name"],
    EmailAddress: contractorValues['Email Address'],
    PhoneNumber: contractorValues['Phone Number'],
    PaymentTerm: contractorValues['Payment Term'],
    AdditionalNotes: contractorValues['Additional Notes'],
    Address: contractorValues['Address'],
    Suburb: contractorValues['Suburb'],
    State: contractorValues['State'],
    Postcode: contractorValues['Postcode'],
    IntegrationValidation: contractorValues['Integration Validation'],
    IntegrationMessage: contractorValues['Integration Message'],
  };

  const { error: validationError } = ItemPayloadDTO.validate('Contractor', mappedContractor);
  if (validationError) {
    await setIntegrationMessage(workspaceId, boardId, item.id, `ERROR: Contractor validation failed: ${JSON.stringify(validationError.details)}`);
    return res.status(200).json({ message: 'Contractor validation failed', details: validationError.details });
  }

  try {
    await initializeXeroOperation(workspaceId, boardId, item);
    const existingContact = await getContactByEmail(contractorValues['Email Address']);
    let contact;

    if (existingContact) {
      contact = await createOrUpdateContact({
        ...createContactPayload(contractorValues),
        contactID: existingContact.contactID
      });
      await setIntegrationMessage(workspaceId, boardId, item.id, "Your contractor has been updated successfully in Xero.");
    } else {
      contact = await createOrUpdateContact(createContactPayload(contractorValues));
      await setIntegrationMessage(workspaceId, boardId, item.id, "Your contractor has been created successfully in Xero.");
    }

    res.json(contact);
  } catch (err) {
    const result = await handleError(err, workspaceId, boardId, item, req, 'contractor');
    res.status(200).json(result.body);
  }
});

/**
 * @openapi
 * /api/xero/{workspaceId}/{boardId}/quote:
 *   post:
 *     tags: [Xero]
 *     summary: Generate a Xero quote (ISO+ automation target)
 *     security: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, description: ISO+ automation payload }
 *     responses:
 *       200: { description: Result (or validation message) }
 */
router.post('/:workspaceId/:boardId/quote', async (req, res) => {
  const workspaceId = String(req.params.workspaceId);
  const boardId = String(req.params.boardId);
  const payload = req.body;
  const { item } = await validatePayload(payload, req);

  try {
    const business = await initializeXeroOperation(workspaceId, boardId, item);
    const quoteValues = item.values;

    const [contactValues, jobTypeValues] = await getQuoteReferencedItems(workspaceId, boardId, item.id);
    if (!contactValues) {
      await setIntegrationMessage(workspaceId, boardId, item.id, "ERROR: Client information is required.");
      throw new Error("Client information is required.");
    }
    if (!jobTypeValues) {
      await setIntegrationMessage(workspaceId, boardId, item.id, "ERROR: Job type information is required.");
      throw new Error("Job type information is required.");
    }

    let contact = await getContactByEmail(contactValues.emailAddress);
    if (!contact) {
      await setIntegrationMessage(workspaceId, boardId, item.id, "The contact does not exist in Xero, creating...");
      contact = await createOrUpdateContact({
        name: contactValues.client,
        firstName: contactValues.contactPersonsFirstName,
        lastName: contactValues.contactPersonsLastName,
        addresses: [
          {
            addressType: 'POBOX',
            addressLine1: contactValues.address,
            city: contactValues.suburb,
            region: contactValues.state,
            postalCode: contactValues.postcode.toString()
          },
          {
            addressType: 'STREET',
            addressLine1: contactValues.address,
            city: contactValues.suburb,
            region: contactValues.state,
            postalCode: contactValues.postcode.toString()
          }
        ],
        emailAddress: contactValues.emailAddress
      });
    } else {
      const xeroUpdatedDate = new Date(contact.updatedDateUTC);
      const isoplusUpdatedDate = new Date(contactValues.updatedAt);

      if (xeroUpdatedDate < isoplusUpdatedDate) {
        contact = await createOrUpdateContact({
          contactID: contact.contactID,
          name: contactValues.client,
          firstName: contactValues.contactPersonsFirstName,
          lastName: contactValues.contactPersonsLastName,
          addresses: [
            {
              addressType: 'POBOX',
              addressLine1: contactValues.address,
              city: contactValues.suburb,
              region: contactValues.state,
              postalCode: contactValues.postcode.toString()
            },
            {
              addressType: 'STREET',
              addressLine1: contactValues.address,
              city: contactValues.suburb,
              region: contactValues.state,
              postalCode: contactValues.postcode.toString()
            }
          ],
          emailAddress: contactValues.emailAddress
        });
      }
    }

    const jobType = await findOrCreateItem(jobTypeValues.jobCode, jobTypeValues.jobType);
    const quoteLineTax = resolveLineItemTax(business, 'quote', quoteValues['GST']);
    if (!(await isAccountTaxRateMatched(workspaceId, quoteLineTax.accountCode, quoteLineTax.taxType))) {
      await setIntegrationMessage(workspaceId, boardId, item.id, "Account code and Tax rate is not matched, please update them in ISO+ portal");
      return res.status(200).json({ message: "Account code and Tax rate is not matched" });
    }
    const quoteLineDescription = `${quoteValues['Job Title']} - ${stripHtmlTags(quoteValues['Job Description'])}`;
    // let rawChecklist = quoteValues['Quote Checklist'];
    // let quoteChecklist = [];
    // if (Array.isArray(rawChecklist)) {
    //   quoteChecklist = rawChecklist.map(String);
    // } else if (typeof rawChecklist === 'string' && rawChecklist.trim() !== '') {
    //   quoteChecklist = [rawChecklist];
    // }
    const mappedQuote = {
      issueDate: quoteValues['Issue Date'],
      expiryDate: quoteValues['Expiry Date'],
      jobTitle: quoteValues['Job Title'],
      unitPrice: quoteValues['Unit Price($) - GST Excl.'],
      quantity: quoteValues.Quantity,
      jobDescription: quoteValues['Job Description'] ? stripHtmlTags(quoteValues['Job Description']) : '',
      quoteChecklist: [quoteLineDescription],
    };
    const xeroQuote = {
      contact: { contactID: contact.contactID },
      date: quoteValues['Issue Date'],
      expiryDate: quoteValues['Expiry Date'],
      title: quoteValues['Job Title'],
      summary: stripHtmlTags(quoteValues['Job Description']),
      lineItems: [
        {
          itemCode: jobType.code,
          description: quoteLineDescription,
          quantity: quoteValues.Quantity,
          unitAmount: quoteValues['Unit Price($) - GST Excl.'],
          taxType: quoteLineTax.taxType,
          ...(quoteLineTax.accountCode ? { accountCode: quoteLineTax.accountCode } : {})
        }
      ]
    };

    const { error: validationError } = ItemPayloadDTO.validate('Quote', mappedQuote);
    if (validationError) {
      await setIntegrationMessage(workspaceId, boardId, item.id, `ERROR: Quote validation failed: ${JSON.stringify(validationError.details)}`);
      return res.status(200).json({ message: 'Quote validation failed', details: validationError.details });
    }

    const createdQuote = await createQuote(xeroQuote);
    await setIntegrationMessage(workspaceId, boardId, item.id, "Your quote has been created successfully in Xero.");

    logAuditTrail({
      workspaceId,
      action: "Create Xero Quote",
      detail: `Quote created successfully, quote number: ${createdQuote.quoteNumber}`,
      req
    });

    await setGeneratedField(workspaceId, boardId, item.id, `${createdQuote.quoteNumber} (Xero)`);

    res.json(createdQuote);
  } catch (err) {
    const result = await handleError(err, workspaceId, boardId, item, req, 'quote');
    res.status(200).json(result.body);
  }
});

function buildNdisQuoteContactPayload(ndisQ) {
  const addr = [
    { addressType: 'POBOX', addressLine1: ndisQ['Recipient Address'], city: ndisQ['Suburb'], region: ndisQ['State'], postalCode: ndisQ['Postcode'].toString() },
    { addressType: 'STREET', addressLine1: ndisQ['Recipient Address'], city: ndisQ['Suburb'], region: ndisQ['State'], postalCode: ndisQ['Postcode'].toString() },
  ];
  return { name: ndisQ['Recipient of the Quote'], addresses: addr, emailAddress: ndisQ['Recipient Email'] };
}

function buildNdisQuoteDirectSupportLine(ndisQ, directSupportValues, gstType) {
  if (!ndisQ['Quantity (Direct Support)'] || !ndisQ['Unit Price for Direct Support($)']) return null;
  const itemNum = ndisQ['Direct Support Item Number'] || '';
  const nameSuffix = directSupportValues && directSupportValues.itemName ? '-' + directSupportValues.itemName : '';
  const base = itemNum + nameSuffix || 'Direct Support';
  const unitSuffix = ndisQ['Unit (Direct Support)'] ? ' - ' + ndisQ['Unit (Direct Support)'] : '';
  return { description: base + unitSuffix, quantity: Number(ndisQ['Quantity (Direct Support)']) || 0, unitAmount: Number(ndisQ['Unit Price for Direct Support($)']) || 0, taxType: gstType };
}

function buildNdisQuoteProviderTravelLine(ndisQ, providerTravelValues, gstType) {
  if (!ndisQ['Quantity (Provider Travel)'] || !ndisQ['Unit Price for Provider Travel($)']) return null;
  const itemNum = ndisQ['Provider Travel - Non-Labour Cost Item Number'] || '';
  const nameSuffix = providerTravelValues && providerTravelValues.itemName ? '-' + providerTravelValues.itemName : '';
  const base = itemNum + nameSuffix || 'Provider Travel - Non-Labour Cost';
  const unitSuffix = ndisQ['Unit (Provider Travel - Non-Labour Cost)'] ? ' - ' + ndisQ['Unit (Provider Travel - Non-Labour Cost)'] : '';
  return { description: base + unitSuffix, quantity: Number(ndisQ['Quantity (Provider Travel)']) || 0, unitAmount: Number(ndisQ['Unit Price for Provider Travel($)']) || 0, taxType: gstType };
}

function buildNdisQuoteActivityTransportLine(ndisQ, activityTransportValues, gstType) {
  if (!ndisQ['Quantity (Activity Based Transport)'] || !ndisQ['Unit Price for Activity Based Transport($)']) return null;
  const itemNum = ndisQ['Activity Based Transport Item Number'] || '';
  const nameSuffix = activityTransportValues && activityTransportValues.itemName ? '-' + activityTransportValues.itemName : '';
  const base = itemNum + nameSuffix || 'Activity Based Transport';
  const unitSuffix = ndisQ['Unit (Activity Based Transport)'] ? ' - ' + ndisQ['Unit (Activity Based Transport)'] : '';
  return { description: base + unitSuffix, quantity: Number(ndisQ['Quantity (Activity Based Transport)']) || 0, unitAmount: Number(ndisQ['Unit Price for Activity Based Transport($)']) || 0, taxType: gstType };
}

function buildNdisQuoteCentreCapitalLine(ndisQ, centreCapitalValues, gstType) {
  if (!ndisQ['Quantity (Centre Capital Costs)'] || !ndisQ['Unit Price for Centre Capital Costs($)']) return null;
  const itemNum = ndisQ['Centre Capital Costs Item'] || '';
  const nameSuffix = centreCapitalValues && centreCapitalValues.itemName ? '-' + centreCapitalValues.itemName : '';
  const base = itemNum + nameSuffix || 'Centre Capital Costs';
  const unitSuffix = ndisQ['Unit (Centre Capital Costs)'] ? ' - ' + ndisQ['Unit (Centre Capital Costs)'] : '';
  return { description: base + unitSuffix, quantity: Number(ndisQ['Quantity (Centre Capital Costs)']) || 0, unitAmount: Number(ndisQ['Unit Price for Centre Capital Costs($)']) || 0, taxType: gstType };
}

function buildNdisQuoteLabourTravelLine(ndisQ, labourTravelValues, gstType) {
  if (!ndisQ['Quantity (Labour Travel Time)']) return null;
  const nameSuffix = labourTravelValues && labourTravelValues.itemName ? '-' + labourTravelValues.itemName : '';
  const unitSuffix = ndisQ['Unit (Labour Travel Time)'] ? ' - ' + ndisQ['Unit (Labour Travel Time)'] : '';
  return { description: 'Provider Travel - Labour Travel Time Costs' + nameSuffix + unitSuffix, quantity: Number(ndisQ['Quantity (Labour Travel Time)']) || 0, unitAmount: Number(ndisQ['Unit Price for Labour Travel Time ($)']) || 1, taxType: gstType };
}

function buildNdisQuoteAllowancesLine(ndisQ, gstType) {
  if (!ndisQ['Allowances'] || !ndisQ['Allowances Amount($)']) return null;
  const unitSuffix = ndisQ['Unit (Allowances)'] ? ' - ' + ndisQ['Unit (Allowances)'] : '';
  const desc = isEmpty(ndisQ['Allowances']) ? 'Allowances' : `Allowances - ${ndisQ['Allowances']}` + unitSuffix;
  return { description: desc, quantity: 1, unitAmount: Number(ndisQ['Allowances Amount($)']) || 0, taxType: gstType };
}

function buildNdisQuoteNonFaceToFaceLine(ndisQ, gstType) {
  if (!ndisQ['Non-Face-to-Face Supports'] || !ndisQ['Quantity (Non-Face-to-Face Support)']) return null;
  const unitSuffix = ndisQ['Unit (Non-Face-to-Face Support)'] ? ' - ' + ndisQ['Unit (Non-Face-to-Face Support)'] : '';
  const desc = isEmpty(ndisQ['Non-Face-to-Face Supports']) ? 'Non-Face-to-Face Support' : `Non-Face-to-Face Support - ${ndisQ['Non-Face-to-Face Supports']}` + unitSuffix;
  return { description: desc, quantity: Number(ndisQ['Quantity (Non-Face-to-Face Support)']) || 0, unitAmount: Number(ndisQ['Unit Price for Non-Face-to-Face Support ($)']) || 1, taxType: gstType };
}

function buildNdisQuoteLineItems(ndisQ, refs, gstType) {
  const { direct, providerTravel, activityTransport, centreCapital, labourTravel } = refs;
  const lineItems = [];
  const l1 = buildNdisQuoteDirectSupportLine(ndisQ, direct, gstType);
  if (l1) lineItems.push(l1);
  const l2 = buildNdisQuoteProviderTravelLine(ndisQ, providerTravel, gstType);
  if (l2) lineItems.push(l2);
  const l3 = buildNdisQuoteActivityTransportLine(ndisQ, activityTransport, gstType);
  if (l3) lineItems.push(l3);
  const l4 = buildNdisQuoteCentreCapitalLine(ndisQ, centreCapital, gstType);
  if (l4) lineItems.push(l4);
  const l5 = buildNdisQuoteLabourTravelLine(ndisQ, labourTravel, gstType);
  if (l5) lineItems.push(l5);
  const l6 = buildNdisQuoteAllowancesLine(ndisQ, gstType);
  if (l6) lineItems.push(l6);
  const l7 = buildNdisQuoteNonFaceToFaceLine(ndisQ, gstType);
  if (l7) lineItems.push(l7);
  return lineItems;
}

function buildNdisQuoteMappedValues(ndisQ, lineItems) {
  const firstLine = lineItems[0] || {};
  const nowISO = new Date().toISOString();
  const jobDesc = ndisQ['Job Description']
    ? stripHtmlTags(ndisQ['Job Description'])
    : (firstLine.description || '');
  return {
    issueDate: ndisQ['Issue Date'] || nowISO,
    expiryDate: ndisQ['Expiry Date'] || nowISO,
    jobTitle: ndisQ['Job Title'] || firstLine.description || '',
    unitPrice: ndisQ['Unit Price($) - GST Excl.'] || firstLine.unitAmount || 0,
    quantity: ndisQ.Quantity || firstLine.quantity || 0,
    jobDescription: jobDesc,
    quoteChecklist: lineItems.map(li => li.description || ''),
  };
}

function buildNdisQuoteTerms(business) {
  const paymentTerms = business && business.bankDetails && business.bankDetails.accountsReceivableTerms
    ? business.bankDetails.accountsReceivableTerms
    : ' ';
  return `Terms & Conditions\n- This quote remains valid until the expiry date indicated above.\n- Payment Terms: ${paymentTerms}\n- All prices are subject to change with prior notice.\n- A cancellation fee may apply as per the terms of the service agreement.`;
}

/**
 * @openapi
 * /api/xero/{workspaceId}/{boardId}/quotendis:
 *   post:
 *     tags: [Xero]
 *     summary: Generate a Xero NDIS quote (ISO+ automation target)
 *     security: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, description: ISO+ automation payload }
 *     responses:
 *       200: { description: Result (or validation message) }
 */
router.post('/:workspaceId/:boardId/quotendis', async (req, res) => {
  const workspaceId = String(req.params.workspaceId);
  const boardId = String(req.params.boardId);
  const payload = req.body;
  if (!payload.items || payload.items.length === 0) {
    warn('Xero-Service', 'Received payload with empty items.', { payload }, req ?? null);
    return res.json('No items found in the payload.');
  }

  const item = payload.items[0];

  try {
    const business = await Business.findOne(mongoose.sanitizeFilter({ workspaceId }));
    await initializeXeroOperation(workspaceId, boardId, item);
    const NDISQuoteValues = item.values;

    const [serviceAreaValues, directSupportValues, providerTravelValues, activityBasedTransportValues, centreCapitalCostsValues, providerTravelLabourTravelTime] = await getQuoteNDISReferencedItems(workspaceId, boardId, item.id);
    if (!serviceAreaValues) {
      await setIntegrationMessage(workspaceId, boardId, item.id, "ERROR: Service Area value is required.");
      throw new Error("Service Area value is required.");
    }

    const contact = await getOrSyncContact(NDISQuoteValues['Recipient Email'], buildNdisQuoteContactPayload(NDISQuoteValues), NDISQuoteValues.updatedAt);

    const gstType = 'EXEMPTOUTPUT';
    const lineItems = buildNdisQuoteLineItems(NDISQuoteValues, {
      direct: directSupportValues,
      providerTravel: providerTravelValues,
      activityTransport: activityBasedTransportValues,
      centreCapital: centreCapitalCostsValues,
      labourTravel: providerTravelLabourTravelTime,
    }, gstType);

    const mappedQuote = buildNdisQuoteMappedValues(NDISQuoteValues, lineItems);
    const nowISO = new Date().toISOString();
    const xeroQuote = {
      contact: { contactID: contact.contactID },
      date: NDISQuoteValues['Issue Date'] || nowISO,
      expiryDate: NDISQuoteValues['Expiry Date'] || nowISO,
      lineItems,
      terms: buildNdisQuoteTerms(business),
    };

    const { error: validationError } = ItemPayloadDTO.validate('Quote', mappedQuote);
    if (validationError) {
      await setIntegrationMessage(workspaceId, boardId, item.id, `ERROR: Quote validation failed: ${JSON.stringify(validationError.details)}`);
      return res.status(200).json({ message: 'Quote validation failed', details: validationError.details });
    }

    const createdQuote = await createQuote(xeroQuote);
    await setIntegrationMessage(workspaceId, boardId, item.id, "Your quote has been created successfully in Xero.");

    logAuditTrail({
      workspaceId,
      action: "Create Xero Quote",
      detail: `Quote created successfully, quote number: ${createdQuote.quoteNumber}`,
      req
    });

    await setGeneratedField(workspaceId, boardId, item.id, `${createdQuote.quoteNumber} (Xero)`);

    res.json(createdQuote);
  } catch (err) {
    const result = await handleError(err, workspaceId, boardId, item, req, 'quote');
    res.status(200).json(result.body);
  }
});

/**
 * @openapi
 * /api/xero/{workspaceId}/{boardId}/purchaseorder:
 *   post:
 *     tags: [Xero]
 *     summary: Generate a Xero purchase order (ISO+ automation target)
 *     security: []
 *     parameters:
 *       - { in: path, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: path, name: boardId, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, description: ISO+ automation payload }
 *     responses:
 *       200: { description: Result (or validation message) }
 */
router.post('/:workspaceId/:boardId/purchaseorder', async (req, res) => {
  const workspaceId = String(req.params.workspaceId);
  const boardId = String(req.params.boardId);
  const payload = req.body;
  const { item } = await validatePayload(payload, req);

  try {
    const business = await initializeXeroOperation(workspaceId, boardId, item);

    const purchaseOrderValues = item.values;

    const [contractorValues, jobTypeValues] = await getPurchaseOrderReferencedItems(workspaceId, boardId, item.id);
    if (!contractorValues) {
      await setIntegrationMessage(workspaceId, boardId, item.id, "ERROR: Contractor information is required. Purchase order is missing Contractor.");
      throw new Error("Contractor information is required. Purchase order is missing Contractor.");
    }
    if (!jobTypeValues) {
      await setIntegrationMessage(workspaceId, boardId, item.id, "ERROR: Job type information is required. Purchase order is missing Job Type.");
      throw new Error("Job type information is required. Purchase order is missing Job Type.");
    }

    let contact = await getContactByEmail(contractorValues.emailAddress);
    if (!contact) {
      await setIntegrationMessage(workspaceId, boardId, item.id, "The contact does not exist in Xero, creating...");
      contact = await createOrUpdateContact({
        name: contractorValues.contractor,
        firstName: contractorValues.contactPersonsFirstName,
        lastName: contractorValues.contactPersonsLastName,
        addresses: [
          {
            addressType: 'POBOX',
            addressLine1: contractorValues.address,
            city: contractorValues.suburb,
            region: contractorValues.state,
            postalCode: contractorValues.postcode.toString()
          },
          {
            addressType: 'STREET',
            addressLine1: contractorValues.address,
            city: contractorValues.suburb,
            region: contractorValues.state,
            postalCode: contractorValues.postcode.toString()
          }
        ],
        emailAddress: contractorValues.emailAddress
      });
    } else {
      const xeroUpdatedDate = new Date(contact.updatedDateUTC);
      const isoplusUpdatedDate = new Date(contractorValues.updatedAt);

      if (xeroUpdatedDate < isoplusUpdatedDate) {
        contact = await createOrUpdateContact({
          contactID: contact.contactID,
          name: contractorValues.contractor,
          firstName: contractorValues.contactPersonsFirstName,
          lastName: contractorValues.contactPersonsLastName,
          addresses: [
            {
              addressType: 'POBOX',
              addressLine1: contractorValues.address,
              city: contractorValues.suburb,
              region: contractorValues.state,
              postalCode: contractorValues.postcode.toString()
            },
            {
              addressType: 'STREET',
              addressLine1: contractorValues.address,
              city: contractorValues.suburb,
              region: contractorValues.state,
              postalCode: contractorValues.postcode.toString()
            }
          ],
          emailAddress: contractorValues.emailAddress
        });
      }
    }

    const jobType = await findOrCreateItem(jobTypeValues.jobCode, jobTypeValues.jobType);
    const poLineTax = resolveLineItemTax(business, 'purchaseOrder', purchaseOrderValues['GST']);
    if (!(await isAccountTaxRateMatched(workspaceId, poLineTax.accountCode, poLineTax.taxType))) {
      await setIntegrationMessage(workspaceId, boardId, item.id, "Account code and Tax rate is not matched, please update them in ISO+ portal");
      return res.status(200).json({ message: "Account code and Tax rate is not matched" });
    }

    const mappedPO = {
      clientsOrderNumber: purchaseOrderValues["Client's Order Number"],
      issueDate: purchaseOrderValues['Issue Date'],
      deliveryDate: purchaseOrderValues['Delivery Date'],
      jobTitle: purchaseOrderValues['Job Title'],
      unitPrice: purchaseOrderValues['Unit Price($) - GST Excl.'],
      quantity: purchaseOrderValues.Quantity,
      jobDescription: purchaseOrderValues['Job Description'],
    };
    const purchaseOrder = {
      contact: { contactID: contact.contactID },
      date: purchaseOrderValues['Issue Date'],
      deliveryDate: purchaseOrderValues['Delivery Date'],
      attentionTo: `${contractorValues.contactPersonsFirstName} ${contractorValues.contactPersonsLastName}`,
      deliveryAddress: `${contractorValues.address} ${contractorValues.suburb} ${contractorValues.state} ${contractorValues.postcode}`,
      telephone: contractorValues.phoneNumber,
      deliveryInstructions: `${purchaseOrderValues['Additional Notes'] ? stripHtmlTags(purchaseOrderValues['Additional Notes']) : ''}`,
      lineItems: [
        {
          itemCode: jobType.code,
          description: `${purchaseOrderValues['Job Title']}${purchaseOrderValues['Job Description'] ? ` - ${stripHtmlTags(purchaseOrderValues['Job Description'])}` : ''}`,
          quantity: purchaseOrderValues.Quantity,
          unitAmount: purchaseOrderValues['Unit Price($) - GST Excl.'],
          taxType: poLineTax.taxType,
          ...(poLineTax.accountCode ? { accountCode: poLineTax.accountCode } : {})
        }
      ]
    };

    const { error: validationError } = ItemPayloadDTO.validate('PurchaseOrder', mappedPO);
    if (validationError) {
      await setIntegrationMessage(workspaceId, boardId, item.id, `ERROR: Purchase order validation failed: ${JSON.stringify(validationError.details)}`);
      return res.status(200).json({ message: 'Purchase order validation failed', details: validationError.details });
    }

    const createdPurchaseOrder = await createPurchaseOrder(purchaseOrder);
    await setIntegrationMessage(workspaceId, boardId, item.id, "Your purchase order has been created successfully in Xero.");

    logAuditTrail({
      workspaceId,
      action: "Create Xero Purchase Order",
      detail: `Purchase order created successfully, PO number: ${createdPurchaseOrder.purchaseOrderNumber}`,
      req
    });
    await setGeneratedField(workspaceId, boardId, item.id, `${createdPurchaseOrder.purchaseOrderNumber} (Xero)`);
    res.json(createdPurchaseOrder);
  } catch (err) {
    const result = await handleError(err, workspaceId, boardId, item, req, 'purchase order');
    res.status(200).json(result.body);
  }
});

/**
 * @openapi
 * /api/xero/redirect:
 *   get:
 *     tags: [Xero]
 *     summary: Get the Xero OAuth authorization URL
 *     security: []
 *     parameters:
 *       - { in: query, name: workspaceId, schema: { type: string } }
 *     responses:
 *       200:
 *         description: "{ url } authorization URL (or an error message)"
 */
router.get("/redirect", async (req, res) => {
  const workspaceId = req.query.workspaceId?.toString();
  const frontendOrigin = captureFrontendOriginFromRequest(req);
  try {
    if (!workspaceId) {
      return res.status(400).json({ message: 'workspaceId is required' });
    }
    await configure();
    const url = await getAuthUrl(workspaceId, frontendOrigin);
    res.json({ url });
  } catch (err) {
    error('Xero-Service', 'Error generating redirect URL', err);
    await recordXeroOAuthCallbackFailure(
      workspaceId,
      `Xero OAuth redirect initialization failed: ${err?.message || 'unknown error'}`,
      err
    );
    res.status(200).json({ message: 'Error generating redirect URL', error: err.message });
  }
});

/**
 * @openapi
 * /api/xero/callback:
 *   get:
 *     tags: [Xero]
 *     summary: Xero OAuth callback (redirects back to the frontend)
 *     security: []
 *     parameters:
 *       - { in: query, name: code, schema: { type: string } }
 *       - { in: query, name: state, schema: { type: string } }
 *     responses:
 *       302:
 *         description: Redirect to the workspace Xero integration page with ?xero=success|error
 */
router.get('/callback', async (req, res) => {
  let frontend = getFrontendBaseUrl();
  let workspaceId = null;
  try {
    const decoded = verifyOAuthState(req.query.state);
    if (!decoded || decoded.flow !== 'xero' || !decoded.workspaceId) {
      warn('Xero-Service', 'Xero callback received invalid or missing state', { hasState: Boolean(req.query.state) }, req ?? null);
      return res.redirect(`${frontend}/?xero=error`);
    }
    workspaceId = decoded.workspaceId;

    if (decoded.origin && getAllowedOrigins().includes(decoded.origin)) {
      frontend = stripTrailingSlashes(decoded.origin);
    }

    await configure();
    const result = await callback(req.query.code, req.url);
    if (!result?.success) {
      error('Xero-Service', 'Xero callback exchange failed', { workspaceId, message: result?.message });
      return res.redirect(`${frontend}/workspace/${workspaceId}/xero-integration?xero=error`);
    }

    await storeXeroTokens(workspaceId, result.tokenSet, result.organization, result.tenantId);
    info('Xero-Service', 'Xero connection established, redirecting with success status', {
      workspaceId,
      organization: result.organization?.name,
    }, req ?? null);
    return res.redirect(`${frontend}/workspace/${workspaceId}/xero-integration?xero=success`);
  } catch (err) {
    error('Xero-Service', 'Error in Xero callback', { err: err?.message, workspaceId });
    await recordXeroOAuthCallbackFailure(
      workspaceId,
      `Xero OAuth callback failed: ${err?.message || 'unknown error'}`,
      err
    );
    const target = workspaceId
      ? `${frontend}/workspace/${workspaceId}/xero-integration?xero=error`
      : `${frontend}/?xero=error`;
    return res.redirect(target);
  }
});

/**
 * @openapi
 * /api/xero/refresh:
 *   post:
 *     tags: [Xero]
 *     summary: Refresh a Xero OAuth token set
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [tokenSet]
 *             properties:
 *               tokenSet: { type: object }
 *     responses:
 *       200: { description: "{ tokenSet } refreshed (or an error message)" }
 */
router.post('/refresh', async (req, res) => {
  try {
    const { tokenSet } = req.body;
    await configure();
    const newTokenSet = await refreshTokenSet(tokenSet);
    res.json({ tokenSet: newTokenSet });
  } catch (err) {
    error('Xero-Service', 'Error refreshing token', err);
    res.status(200).json({ message: 'Error refreshing token', error: err.message });
  }
});

function extractXeroMasterItemId(r) {
  if (!r) return null;
  if (typeof r === 'string') return r;
  if (typeof r === 'object') {
    if (r.sourceItemId) return String(r.sourceItemId);
    if (r.id && String(r.id).includes(':')) return String(r.id).split(':')[0];
    if (r.id) return String(r.id);
  }
  return null;
}

async function resolveOrCreateInvoiceGeneratorContact(participantProfile, email, firstName, lastName) {
  let contact = email ? await getContactByEmail(email) : null;
  if (contact) return contact;
  if (!firstName || !lastName) {
    throw new Error(
      'First name and last name are required for NDIS invoice contact creation. Please ensure the participant profile contains both first and last name.'
    );
  }
  const postalCode = (participantProfile.postcode || '').toString() || ' ';
  const addr = {
    addressLine1: participantProfile.address || ' ',
    city: participantProfile.suburb || ' ',
    region: participantProfile.state || ' ',
    postalCode,
  };
  return createOrUpdateContact({
    name: participantProfile.fullName || participantProfile.displayName || `${firstName} ${lastName}`,
    firstName,
    lastName,
    addresses: [
      { addressType: 'POBOX', ...addr },
      { addressType: 'STREET', ...addr },
    ],
    emailAddress: email || undefined,
  });
}

function buildInvoiceGeneratorSupportCatalogue(servicePlanItem, refItemsMap) {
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

function buildInvoiceGeneratorRowDate(r) {
  const jobStatus = (r.jobStatus || '').toString().trim().toLowerCase();
  if (jobStatus === 'cancelled') {
    return formatDdMmYyyy(r.scheduledServiceDate || r.serviceDeliveryDate || '');
  }
  return formatDdMmYyyy(r.serviceDeliveryDate || r.scheduledServiceDate || '');
}

function resolveInvoiceGeneratorDates(invoiceDateRaw, dueDateRaw) {
  const invoiceDate = invoiceDateRaw ? String(invoiceDateRaw).split('T')[0] : new Date().toISOString().split('T')[0];
  let dueDate = dueDateRaw ? String(dueDateRaw).split('T')[0] : '';
  if (!dueDate) {
    const d = new Date(invoiceDateRaw);
    d.setDate(d.getDate() + 14);
    dueDate = d.toISOString().split('T')[0];
  }
  return { invoiceDate, dueDate };
}

function buildInvoiceGeneratorRows(masterItems, participantProfile, participantProfileItem, refItemsMap) {
  const allRows = [];
  for (const masterPlanItem of masterItems) {
    const spId = extractNdisRefId(masterPlanItem?.data?.[NDIS_MASTERPLAN_ATTR_DB.SERVICE_PLAN]);
    const servicePlanItem = spId ? refItemsMap.get(spId) : null;
    if (!servicePlanItem) {
      throw new Error(
        'Master plan information is required. Master plan is missing a service plan reference.'
      );
    }
    const ctId = extractNdisRefId(masterPlanItem?.data?.['Cancellation Type']);
    const cancellationTypeItem = ctId ? refItemsMap.get(ctId) : null;
    const supportCatalogue = buildInvoiceGeneratorSupportCatalogue(servicePlanItem, refItemsMap);
    allRows.push(
      ...buildNdisMasterPlanServiceRows({
        masterPlanItem,
        participantName: participantProfile.displayName,
        participantProfileItem,
        servicePlanItem,
        supportCatalogue,
        cancellationTypeItem,
        invoiceNumber: '',
        invoicePdfLink: null,
      })
    );
  }
  return allRows;
}

function extractRawMasterItemIds(body) {
  if (Array.isArray(body?.itemIds)) return body.itemIds;
  if (Array.isArray(body?.items)) return body.items;
  return [];
}

/**
 * @openapi
 * /api/xero/{workspaceId}/{boardId}/invoicendis-invoice-generator:
 *   post:
 *     tags: [Xero]
 *     summary: Generate NDIS invoices from the invoice generator selection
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
 *       200: { description: Generation result }
 */
router.post('/:workspaceId/:boardId/invoicendis-invoice-generator', async (req, res) => {
  const workspaceId = String(req.params.workspaceId);
  const boardId = String(req.params.boardId);
  try {
    const masterItemIds = [...new Set(extractRawMasterItemIds(req.body).map(extractXeroMasterItemId).filter(Boolean).map(String))];

    await configure();
    await ensureAuthenticated(workspaceId);

    const { masterItems, refItemsMap, participantProfileItem } =
      await getNdisInvoiceGeneratorContextFromMasterItems({ workspaceId, boardId, masterItemIds });

    const participantProfile = getParticipantProfileFields(participantProfileItem);

    const email = (participantProfile.email || '').toString().trim();
    const firstName = (participantProfile.firstName || '').toString().trim();
    const lastName = (participantProfile.lastName || '').toString().trim();

    const contact = await resolveOrCreateInvoiceGeneratorContact(participantProfile, email, firstName, lastName);

    const invoiceDateRaw = req.body?.invoiceDate || new Date().toISOString();
    const { invoiceDate, dueDate } = resolveInvoiceGeneratorDates(invoiceDateRaw, req.body?.dueDate || '');

    const accounts = await getAccounts(workspaceId);
    const salesAccountCode = accounts.find((acc) => acc.Type === 'REVENUE')?.Code || '200';
    const gstType = 'EXEMPTOUTPUT';

    const reference = masterItems.length === 1
      ? masterItems[0].itemId
      : `${masterItems[0].itemId} (+${masterItems.length - 1})`;

    const invoice = {
      type: 'ACCREC',
      contact: { contactID: contact.contactID },
      reference,
      lineItems: [],
      date: invoiceDate,
      dueDate,
      status: 'DRAFT',
    };

    const allRows = buildInvoiceGeneratorRows(masterItems, participantProfile, participantProfileItem, refItemsMap);

    if (allRows.length === 0) {
      return res.status(200).json({ message: 'There is nothing to invoice!' });
    }

    for (const r of allRows) {
      invoice.lineItems.push({
        description: appendDateSuffix(r.service, buildInvoiceGeneratorRowDate(r)),
        quantity: Number(r.quantity) || 0,
        unitAmount: Number(r.unitPrice) || 0,
        taxType: gstType,
        accountCode: salesAccountCode,
      });
    }

    const createdInvoice = await createInvoice(invoice);

    const savedInvoiceNumber = `${createdInvoice.invoiceNumber} (Xero)`;
    await Promise.all(
      masterItems.map(async (it) => {
        await saveInvoiceNumber(workspaceId, boardId, it.itemId, savedInvoiceNumber, 'Xero');
      })
    );

    return res.json({
      invoiceNumber: createdInvoice.invoiceNumber,
      invoiceUrl: createdInvoice.url || createdInvoice.onlineInvoiceUrl || '',
      itemCount: masterItems.length,
      lineCount: invoice.lineItems.length,
    });
  } catch (err) {
    const message = err?.message || 'Unknown error';
    error('Xero-Service', 'Server error (NDIS invoice generator Xero)', { message, stack: err?.stack }, req ?? null);
    return res.status(200).json({ message });
  }
});

function buildParticipantTaxContactPayload(participantEmail, receiverName, billingAddressBase) {
  const addressParts = billingAddressBase && billingAddressBase.trim()
    ? billingAddressBase.split(',').map(p => p.trim()).filter(p => p)
    : [];
  const payload = {
    Name: receiverName,
    FirstName: receiverName.split(' ')[0] || '',
    LastName: receiverName.split(' ').slice(1).join(' ') || '',
    ContactStatus: 'ACTIVE',
    EmailAddress: participantEmail && participantEmail.trim() ? participantEmail : undefined,
  };
  if (addressParts.length >= 1) {
    payload.Addresses = [{
      AddressType: 'STREET',
      AddressLine1: addressParts[0],
      City: addressParts[1] || undefined,
      Region: addressParts[2] || undefined,
      PostalCode: addressParts[3] || undefined,
    }];
  }
  return payload;
}

async function resolveParticipantTaxContact(participantEmail, receiverName, billingAddressBase) {
  const emailContact = participantEmail ? await getContactByEmail(participantEmail) : null;
  if (emailContact) return emailContact;
  const nameContact = receiverName ? await getContactByName(receiverName) : null;
  if (nameContact) return nameContact;
  if (!receiverName) return null;
  return createOrUpdateContact(buildParticipantTaxContactPayload(participantEmail, receiverName, billingAddressBase));
}

function resolveParticipantTaxItemDescription(item) {
  if (item.service && typeof item.service === 'string' && item.service.trim()) {
    return item.service.trim();
  }
  if (item.notes && typeof item.notes === 'string' && item.notes.trim()) {
    return stripHtmlTags(item.notes).trim();
  }
  if (item.worker && typeof item.worker === 'string' && item.worker.trim()) {
    return item.worker.trim();
  }
  return 'Service';
}

function coerceNum(val) {
  return typeof val === 'number' ? val : Number(val || 0);
}

function computeParticipantTaxLineItem(item, isLowCatBoard, salesAccountCode, gstType) {
  const xeroLineDescription = appendDateSuffix(resolveParticipantTaxItemDescription(item), getXeroServiceRowDate(item));
  const quantityRaw = coerceNum(item.quantity);
  const unitPrice = coerceNum(item.unitPrice);
  const totalItemAmount = coerceNum(item.totalAmount);
  const partContrib = typeof item.participantContribution === 'number' ? item.participantContribution : coerceNum(item.totalAmount);
  const lineAmountMoney = round2(isLowCatBoard ? totalItemAmount : partContrib);
  if (lineAmountMoney === 0) return null;
  const quantity = quantityRaw !== 0 ? Math.abs(quantityRaw) : 1;
  const calcPrice = quantity > 0 ? (lineAmountMoney / quantity) : (unitPrice > 0 ? unitPrice : lineAmountMoney);
  return { description: xeroLineDescription, quantity, unitAmount: round4(calcPrice), lineAmount: lineAmountMoney, accountCode: salesAccountCode, taxType: gstType };
}

function buildParticipantTaxLineItems(items, isLowCatBoard, salesAccountCode, gstType) {
  const lineItems = [];
  let totalAmount = 0;
  for (const item of items) {
    const li = computeParticipantTaxLineItem(item, isLowCatBoard, salesAccountCode, gstType);
    if (li) {
      lineItems.push(li);
      totalAmount += li.lineAmount;
    }
  }
  return { lineItems, totalAmount };
}

function buildParticipantTaxMessages(isLowCatBoard, effectiveParticipantName, itemsCount, invoiceNumber) {
  const label = isLowCatBoard ? 'Tax Invoice' : 'Participant Tax Invoice';
  const party = isLowCatBoard ? 'receiver' : 'participant';
  return {
    invoiceReference: `${label} - ${effectiveParticipantName}`,
    successMessage: `Your ${label.toLowerCase()} has been created successfully in Xero.`,
    auditAction: `Create Xero ${label}`,
    auditDetail: `Invoice created successfully, invoice number: ${invoiceNumber}, ${party}: ${effectiveParticipantName}, items: ${itemsCount}`,
    responseMessage: `${label} generated successfully in Xero`,
  };
}

/**
 * @openapi
 * /api/xero/{workspaceId}/{boardId}/invoiceparticipanttax:
 *   post:
 *     tags: [Xero]
 *     summary: Generate a participant tax invoice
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
 *       200: { description: Generation result }
 */
router.post('/:workspaceId/:boardId/invoiceparticipanttax', async (req, res) => {
  const workspaceId = String(req.params.workspaceId);
  const boardId = String(req.params.boardId);
  const items = req.body.items || [];
  const invoiceDate = req.body?.invoiceDate || new Date().toISOString();
  const dueDate = req.body?.dueDate || '';
  const isLowCatBoard = req.body?.isLowCat || false;

  if (!items || items.length === 0) {
    return res.status(400).json({ message: "No items provided for invoice generation." });
  }

  const participantNameForQuery = mongoStringEq(req.body?.participantName) || mongoStringEq(items[0]?.participant);
  if (!participantNameForQuery) {
    return res.status(400).json({ message: "Participant name is required." });
  }

  try {
    const business = await Business.findOne(mongoose.sanitizeFilter({ workspaceId: workspaceId.toString() }));
    if (!business) throw new Error('Business not found');

    const participantProfileItem = await Item.findOne(
      mongoose.sanitizeFilter({ workspaceId: workspaceId.toString(), boardId: boardId.toString(), 'data.Full Name/Preferred Name': participantNameForQuery })
    );
    if (!participantProfileItem) throw new Error('Participant profile item not found');

    await configure();
    await ensureAuthenticated(workspaceId);
    await Promise.all(items.map(item => validateItemBelongsToTenant(workspaceId, boardId, item.id)));

    const receiverName = (getValueFromFlatData(participantProfileItem, REF_ATTRIBUTE_NAMES.PROFILE_BILLING_CONTACT) || '').trim() || '';
    const billingAddressBase = getValueFromFlatData(participantProfileItem, REF_ATTRIBUTE_NAMES.PROFILE_BILLING_ADDRESS) || '';
    const participantEmail = getValueFromFlatData(participantProfileItem, REF_ATTRIBUTE_NAMES.PROFILE_EMAIL_ADDRESS) || '';
    const effectiveParticipantName = receiverName || 'Unknown Participant';

    const contact = await resolveParticipantTaxContact(participantEmail, receiverName, billingAddressBase);

    let effectiveDueDate = dueDate;
    if (!effectiveDueDate) {
      const d = new Date(invoiceDate);
      d.setDate(d.getDate() + 14);
      effectiveDueDate = d.toISOString();
    }

    const accounts = await getAccounts(workspaceId);
    const salesAccountCode = accounts.find(acc => acc.Type === 'REVENUE')?.Code || '200';
    const gstType = "EXEMPTOUTPUT";

    const { lineItems } = buildParticipantTaxLineItems(items, isLowCatBoard, salesAccountCode, gstType);

    if (lineItems.length === 0) {
      await Promise.all(items.map(item => setIntegrationMessage(workspaceId, boardId, item.id, "There is nothing to invoice!")));
      return res.status(400).json({ message: "There is nothing to invoice!" });
    }

    const msgs = buildParticipantTaxMessages(isLowCatBoard, effectiveParticipantName, items.length, '');
    const invoice = {
      type: 'ACCREC',
      contact: { contactID: contact.contactID },
      reference: msgs.invoiceReference,
      lineItems,
      date: invoiceDate,
      dueDate: effectiveDueDate,
      status: "DRAFT",
    };

    const createdInvoice = await createInvoice(invoice);
    const { successMessage, auditAction, responseMessage, auditDetail } = buildParticipantTaxMessages(isLowCatBoard, effectiveParticipantName, items.length, createdInvoice.invoiceNumber);

    await Promise.all(items.map(async (item) => {
      await setIntegrationMessage(workspaceId, boardId, item.id, successMessage);
      await setGeneratedField(workspaceId, boardId, item.id, `${createdInvoice.invoiceNumber} (Xero)`);
      await saveInvoiceNumber(workspaceId, boardId, item.id, `${createdInvoice.invoiceNumber} (Xero)`, 'Xero');
    }));

    logAuditTrail({ workspaceId, action: auditAction, detail: auditDetail, req });

    res.status(200).json({
      message: responseMessage,
      invoiceNumber: createdInvoice.invoiceNumber,
      invoiceId: createdInvoice.invoiceID,
      invoiceUrl: createdInvoice.url,
      itemCount: items.length,
      participantName: effectiveParticipantName,
    });
  } catch (err) {
    const errorMessage = err?.message || 'Server error: An unknown error occurred. Please contact support via ISO+™ Portal.';
    error('Xero-Service', 'Error creating participant tax invoice in Xero', { message: errorMessage, workspaceId, boardId, itemCount: items.length }, req ?? null);
    await Promise.all(items.map(item => setIntegrationMessage(workspaceId, boardId, item.id, `Error: ${errorMessage}`)));
    return res.status(500).json({ message: errorMessage });
  }
});

export default router;