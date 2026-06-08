import { XeroClient } from 'xero-node';
import Business from '../models/Business.js';
import { error } from '../utils/logger.js';
import { signOAuthState } from '../utils/helpers.js';
import {
  parseXeroOAuthState,
  appendXeroConnectionLog,
  recordXeroOAuthCallbackFailure,
  recordXeroTokenAuthFatal
} from '../utils/xeroConnectionState.js';
import {
    IsoPlusInvoiceValues
} from '../dto/itemsPayload.js';

let xeroClient = null;

const DEFAULT_XERO_SCOPES = [
    'openid',
    'profile',
    'email',
    'offline_access',
    'accounting.contacts',
    'accounting.settings',
    'accounting.attachments',
    'accounting.invoices',
    'accounting.payments',
    'accounting.banktransactions',
    'accounting.manualjournals',
    'accounting.reports.aged.read',
    'accounting.reports.balancesheet.read',
    'accounting.reports.banksummary.read',
    'accounting.reports.budgetsummary.read',
    'accounting.reports.executivesummary.read',
    'accounting.reports.profitandloss.read',
    'accounting.reports.trialbalance.read',
    'accounting.reports.taxreports.read'
];

const DEFAULT_XERO_HTTP_TIMEOUT_MS = 15000;

function getXeroHttpTimeoutMs() {
    const parsed = Number(process.env.XERO_HTTP_TIMEOUT_MS);
    if (Number.isFinite(parsed) && parsed >= 1000) {
        return parsed;
    }
    return DEFAULT_XERO_HTTP_TIMEOUT_MS;
}

function isTimeoutError(err) {
    const msg = String(err?.message || '').toLowerCase();
    const code = String(err?.code || '').toLowerCase();
    return msg.includes('timed out') || msg.includes('timeout') || code === 'etimedout' || code === 'esockettimedout' || code === 'aborterror';
}

function formatXeroAuthError(err) {
    if (isTimeoutError(err)) {
        return `Failed to authenticate with Xero: request timed out after ${getXeroHttpTimeoutMs()}ms. Please check server connectivity and try again.`;
    }
    return 'Failed to connect to Xero. Please try again.';
}

function extractXeroOAuthErrorDetail(err) {
    if (!err) return '';
    const parts = [];

    const code = String(err?.code || '').toUpperCase();
    const NETWORK_CODES = new Set([
        'ETIMEDOUT', 'ESOCKETTIMEDOUT', 'ECONNRESET',
        'ECONNREFUSED', 'EHOSTUNREACH', 'ENOTFOUND', 'ABORTERROR'
    ]);
    if (NETWORK_CODES.has(code)) parts.push(`network=${code}`);

    const statusCode = err?.response?.statusCode ?? err?.statusCode;
    if (statusCode != null) parts.push(`HTTP ${statusCode}`);

    let body = err?.response?.body ?? err?.body;
    if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { /* leave raw */ }
    }
    if (body && typeof body === 'object') {
        const oauthError = body.error ?? body.Error;
        const description = body.error_description ?? body.errorDescription ?? body.Detail ?? body.Title;
        if (oauthError) parts.push(`error=${oauthError}`);
        if (description) parts.push(`description=${String(description).slice(0, 200)}`);
    }

    if (parts.length === 0 && err?.message) {
        parts.push(String(err.message).slice(0, 200));
    }
    return parts.join('; ');
}

function getXeroScopes() {
    const rawScopes = process.env.XERO_SCOPES;
    if (!rawScopes || rawScopes.trim() === '') {
        return DEFAULT_XERO_SCOPES;
    }
    return rawScopes
        .split(/[,\s]+/)
        .map((scope) => scope.trim())
        .filter(Boolean);
}

function normalizeInvoiceDateOnlyForXero(value) {
    if (!value) return undefined;
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
            return trimmed;
        }
    }
    const dt = new Date(value);
    if (Number.isNaN(dt.getTime())) {
        throw new Error(`Invalid date value: ${String(value)}`);
    }
    return dt.toISOString().split('T')[0];
}

function raiseFromXeroInvoiceCreateError(err) {
    const statusCode = err.response?.statusCode ?? err.response?.body?.statusCode;
    const body = err.response?.body ?? (typeof err.body === 'object' ? err.body : null);
    if (statusCode === 403) {
        throw new Error('Authentication failed. Please re-authenticate.');
    }
    if (body?.Type === 'ValidationException' && Array.isArray(body.Elements)) {
        const validationErrors = body.Elements
            .flatMap((element) => (element.ValidationErrors || []).map((e) => e.Message))
            .filter(Boolean)
            .join(', ');
        if (validationErrors) {
            throw new Error(`Xero Invoice Validation Errors: ${validationErrors}`);
        }
    }
    if (body && typeof body === 'object') {
        throw new Error(`Xero API Error: ${JSON.stringify(body)}`);
    }
    throw new Error(`Xero Invoice creation failed: ${err?.message || String(err)}`);
}

function raiseFromXeroDocumentCreateError(err, documentLabel) {
    const statusCode = err.response?.statusCode ?? err.response?.body?.statusCode;
    const body = err.response?.body ?? (typeof err.body === 'object' ? err.body : null);
    if (statusCode === 403) {
        throw new Error('Authentication failed. Please re-authenticate.');
    }
    if (body?.Type === 'ValidationException' && Array.isArray(body.Elements)) {
        const validationErrors = body.Elements
            .flatMap((element) => [
                ...(element.ValidationErrors || []),
                ...((element.LineItems || []).flatMap((li) => li.ValidationErrors || []))
            ].map((e) => e.Message))
            .filter(Boolean)
            .join('; ');
        if (validationErrors) {
            throw new Error(`Xero ${documentLabel} validation errors: ${validationErrors}`);
        }
    }
    if (body && typeof body === 'object') {
        throw new Error(`Xero ${documentLabel} API error: ${JSON.stringify(body)}`);
    }
    if (err instanceof Error) throw err;
    throw new Error(`Xero ${documentLabel} creation failed: ${String(err)}`);
}

async function persistRefreshedXeroAccessToken(workspaceId, newTokenSet, previousRefreshToken) {
    const refreshTokenChanged = newTokenSet.refresh_token && newTokenSet.refresh_token !== previousRefreshToken;
    const now = new Date();
    const updateFields = {
        'xeroTokens.accessToken': newTokenSet.access_token,
        'xeroTokens.refreshToken': newTokenSet.refresh_token,
        'xeroTokens.expiresAt': newTokenSet.expires_at,
    };
    if (refreshTokenChanged) {
        updateFields['xeroTokens.refreshTokenExpiresAt'] = now.getTime() + 60 * 24 * 60 * 60 * 1000;
    }
    await Business.updateOne(
        { workspaceId },
        { $set: updateFields },
    );
    await xeroClient.setTokenSet(newTokenSet);
}

export async function configure() {
    if (xeroClient) return xeroClient;
    return reconfigure();
}

export async function reconfigure() {
    try {
        const scopes = getXeroScopes();
        const config = {
            clientId: process.env.XERO_CLIENT_ID,
            clientSecret: process.env.XERO_CLIENT_SECRET,
            scopes,
            httpTimeout: getXeroHttpTimeoutMs(),
        };

        if (process.env.XERO_REDIRECT_URL) {
            config.grantType = 'authorization_code';
            config.redirectUris = [process.env.XERO_REDIRECT_URL];
        } else {
            config.grantType = 'client_credentials';
        }

        xeroClient = new XeroClient(config);
        return xeroClient;
    } catch (err) {
        error('Xero-Service', 'Error configuring Xero client', err);
        throw new Error('Error configuring Xero client');
    }
}

export async function getAuthUrl(workspaceId, frontendOrigin) {
    if (!xeroClient) {
        throw new Error('Xero client is not configured.');
    }

    const hasOrigin = typeof frontendOrigin === 'string' && frontendOrigin.trim() !== '';
    const state = signOAuthState({
        flow: 'xero',
        workspaceId: workspaceId != null ? String(workspaceId) : undefined,
        origin: hasOrigin ? frontendOrigin.trim() : undefined
    });
    const consentUrl = await xeroClient.buildConsentUrl();
    const withState = new URL(consentUrl);
    withState.searchParams.set('state', state);
    return withState.toString();
}

export async function storeXeroTokens(workspaceId, tokens, organization, tenantId) {
    if (!workspaceId) throw new Error('workspaceId is required to store Xero tokens');
    if (!tokens?.access_token) throw new Error('Invalid Xero token set');

    const now = Date.now();
    const update = {
        xeroIntegrated: true,
        xeroAuthStatus: 'ok',
        xeroTokens: {
            accessToken: tokens.access_token,
            refreshToken: tokens.refresh_token,
            expiresAt: tokens.expires_at,
            refreshTokenExpiresAt: now + 60 * 24 * 60 * 60 * 1000
        }
    };
    if (organization) {
        update.xeroOrganization = organization;
    }
    if (tenantId) {
        update.xeroTenantId = tenantId;
    }

    await Business.findOneAndUpdate(
        { workspaceId: workspaceId.toString() },
        { $set: update },
        { upsert: true, new: true }
    );

    await appendXeroConnectionLog(workspaceId, {
        outcome: 'success',
        level: 'INFO',
        message: 'Xero connected successfully via OAuth.'
    }).catch(() => {});
}

export async function callback(code, url) {
    const { workspaceId, origin: frontendOrigin } = parseXeroOAuthState(url);
    const requestUrl = new URL(url || '', 'https://placeholder.local');
    const oauthError = requestUrl.searchParams.get('error');
    const oauthErrorDescription = requestUrl.searchParams.get('error_description');
    if (oauthError) {
        const logMsg = `Xero OAuth authorization failed (error=${String(oauthError)}; description=${oauthErrorDescription != null ? String(oauthErrorDescription) : ''})`;
        await recordXeroOAuthCallbackFailure(workspaceId, logMsg, null);
        return {
            success: false,
            message:
                'Xero authorization was denied or could not be completed. Please close this window and try again.',
            frontendOrigin
        };
    }
    // Step 1: exchange the authorization code for a token set.
    // xero-node validates the callback by comparing its `state` to xeroClient.config.state.
    // We already verified the signed JWT state in the route, so mirror the incoming state onto
    // the client here; otherwise openid-client throws "state mismatch" and the exchange fails.
    if (xeroClient.config) {
        xeroClient.config.state = requestUrl.searchParams.get('state') || undefined;
    }
    let tokenSet;
    try {
        await xeroClient.apiCallback(url);
        tokenSet = xeroClient.readTokenSet();
    } catch (err) {
        const detail = extractXeroOAuthErrorDetail(err);
        const logMsg = `Xero OAuth code exchange failed${detail ? `: ${detail}` : ''}`;
        await recordXeroOAuthCallbackFailure(workspaceId, logMsg, err);
        return { success: false, message: formatXeroAuthError(err), frontendOrigin };
    }
    if (!tokenSet || !tokenSet.access_token) {
        const logMsg = 'Xero OAuth code exchange returned no access token. Please retry the connection.';
        await recordXeroOAuthCallbackFailure(workspaceId, logMsg, null);
        return { success: false, message: logMsg, frontendOrigin };
    }

    // Step 2: fetch the connected organisations (tenants) for this authorisation.
    let tenants;
    try {
        tenants = await xeroClient.updateTenants(false);
    } catch (err) {
        const detail = extractXeroOAuthErrorDetail(err);
        const logMsg = `Xero connected organisations fetch failed${detail ? `: ${detail}` : ''}`;
        await recordXeroOAuthCallbackFailure(workspaceId, logMsg, err);
        return { success: false, message: formatXeroAuthError(err), frontendOrigin };
    }
    if (!tenants || tenants.length === 0) {
        const logMsg = 'Xero returned no connected organisations for this authorisation. Authorise an organisation in Xero and try again.';
        await recordXeroOAuthCallbackFailure(workspaceId, logMsg, null);
        return { success: false, message: logMsg, frontendOrigin };
    }

    // Step 3: best-effort fetch of organisation details (non-fatal — the user
    // can refresh them after connecting).
    const organizationInfo = await getOrganizationInfo(tenants[0].tenantId);
    if (!organizationInfo && workspaceId) {
        await appendXeroConnectionLog(workspaceId, {
            outcome: 'failure',
            level: 'WARN',
            message: 'Xero organisation details were not returned on connect. You can refresh them after connecting.'
        });
    }

    return {
        success: true,
        message: 'Successfully connected to Xero!',
        tokenSet,
        tenants,
        tenantId: tenants[0].tenantId,
        organization: organizationInfo,
        frontendOrigin
    };
}

export async function getOrganizationInfo(tenantId) {
    try {
        if (!xeroClient) {
            throw new Error('Xero client is not configured.');
        }

        // Get organization details using the accounting API
        const response = await xeroClient.accountingApi.getOrganisations(tenantId);
        
        if (response.body.organisations && response.body.organisations.length > 0) {
            const org = response.body.organisations[0];
            return {
                name: org.name,
                legalName: org.legalName,
                shortCode: org.shortCode,
                organisationId: org.organisationId,
                baseCurrency: org.baseCurrency,
                countryCode: org.countryCode,
                isDemoCompany: org.isDemoCompany,
                organisationStatus: org.organisationStatus
            };
        }
        
        return null;
    } catch (err) {
        error('Xero-Service', 'Error getting organization info', err);
        // Don't throw error here as it's not critical for the OAuth flow
        return null;
    }
}

export async function exchangeCode(code) {
    try {
        if (!xeroClient) {
            throw new Error('Xero client is not configured.');
        }

        const tokenSet = await xeroClient.apiCallback(code);
        if (!tokenSet || !tokenSet.access_token) {
            throw new Error('Access token is undefined! Please ensure the authorization code is valid.');
        }

        return tokenSet;
    } catch (err) {
        error('Xero-Service', 'Error exchanging authorization code', err);
        throw new Error('Error exchanging authorization code');
    }
}

export async function refreshTokenSet(tokenSet) {
    try {
        if (!xeroClient) {
            throw new Error('Xero client is not configured.');
        }

        const newTokenSet = await xeroClient.refreshToken(tokenSet);
        return newTokenSet;
    } catch (err) {
        error('Xero-Service', 'Error refreshing token', err);
        throw new Error('Error refreshing token');
    }
}

export async function createToken() {
    try {
        if (!xeroClient) {
            throw new Error('Xero client is not configured.');
        }

        const token = await xeroClient.readTokenSet();
        const connections = await xeroClient.updateTenants(false) || [];
        const xeroTenantId = connections[0]?.tenantId || null;

        return { token, xeroTenantId };
    } catch (err) {
        error('Xero-Service', 'Error creating token', err);
        throw new Error('Error creating token');
    }
}

export async function createInvoice(invoice) {
    const {
        type,
        lineItems,
        currencyCode,
        lineAmountTypes,
        date,
        dueDate,
        status,
        reference,
        customerName,
        amount
    } = invoice;
    const contactID = invoice.contact?.contactID || invoice.contactID;
    const validationObj = {
        type,
        contactID,
        lineItems,
        currencyCode,
        lineAmountTypes,
        date,
        dueDate,
        status,
        reference,
        customerName,
        amount
    };
    const { error: validationError } = IsoPlusInvoiceValues.validationSchema().validate(validationObj, { abortEarly: false });
    if (validationError) {
        throw new Error('Invoice validation failed: ' + validationError.details.map(d => d.message).join('; '));
    }
    try {
        if (!xeroClient) {
            throw new Error('Xero client not configured');
        }

        await xeroClient.updateTenants(false);
        if (!xeroClient.tenants?.length) {
            throw new Error('No organizations connected');
        }
        const tenantId = xeroClient.tenants[0].tenantId;

        const contactID = invoice.contact?.contactID || invoice.contactID;
        if (!contactID) {
            throw new Error('Invoice validation failed: contactID is required.');
        }
        const invoiceData = {
            invoices: [{
                type: invoice.type || 'ACCREC',
                contact: { contactID },
                reference: invoice.reference,
                date: normalizeInvoiceDateOnlyForXero(invoice.date),
                dueDate: normalizeInvoiceDateOnlyForXero(invoice.dueDate), // YYYY-MM-DD format
                lineItems: invoice.lineItems.map(item => ({
                    itemCode: item.itemCode,
                    description: item.description,
                    quantity: item.quantity,
                    unitAmount: item.unitAmount,
                    accountCode: item.accountCode,
                    taxType: item.taxType,
                    lineAmount: item.lineAmount
                })),
                status: invoice.status || 'AUTHORISED'
            }]
        };

        const response = await xeroClient.accountingApi.createInvoices(
            tenantId,
            invoiceData,
            true,
            4
        );

        return response.body.invoices[0];
    } catch (err) {
        raiseFromXeroInvoiceCreateError(err);
    }
}

export async function getContactByEmail(email) {
    try {
        const { tokenSet, xeroTenantId } = await createToken();

        const response = await xeroClient.accountingApi.getContacts(
            xeroTenantId,
            null,
            `EmailAddress=="${email}"`
        );

        return response.body.contacts[0];
    } catch (err) {
        error('Xero-Service', 'Error retrieving contact from Xero', err);

        if (err.response?.statusCode === 403) {
            throw new Error('Permission denied. Ensure your app has accounting.contacts scope.');
        }
        if (err.response?.statusCode === 401) {
            throw new Error('Authentication expired. Please re-authenticate.');
        }

        throw new Error('Error retrieving contact from Xero: ' + err.message);
    }
}

export async function getContactByName(name) {
    try {
        const { tokenSet, xeroTenantId } = await createToken();

        const response = await xeroClient.accountingApi.getContacts(
            xeroTenantId,
            null,
            `Name=="${name}"`
        );

        return response.body.contacts[0];
    } catch (err) {
        error('Xero-Service', 'Error retrieving contact from Xero', err);

        if (err.response?.statusCode === 403) {
            throw new Error('Permission denied. Ensure your app has accounting.contacts scope.');
        }
        if (err.response?.statusCode === 401) {
            throw new Error('Authentication expired. Please re-authenticate.');
        }

        throw new Error('Error retrieving contact from Xero: ' + err.message);
    }
}

function buildContactPayload(contact) {
    const get = (obj, ...keys) => {
        for (const k of keys) {
            const v = obj?.[k];
            if (v !== undefined && v !== null) return v;
        }
        return undefined;
    };
    const payload = {};
    const contactID = get(contact, 'contactID', 'ContactID');
    if (contactID) payload.contactID = contactID;
    const name = get(contact, 'name', 'Name');
    if (name !== undefined) payload.name = name;
    const firstName = get(contact, 'firstName', 'FirstName');
    if (firstName !== undefined) payload.firstName = firstName;
    const lastName = get(contact, 'lastName', 'LastName');
    if (lastName !== undefined) payload.lastName = lastName;
    const emailAddress = get(contact, 'emailAddress', 'EmailAddress');
    if (emailAddress !== undefined) payload.emailAddress = emailAddress;
    const addresses = get(contact, 'addresses', 'Addresses');
    if (addresses !== undefined && Array.isArray(addresses) && addresses.length > 0) {
        payload.addresses = addresses.map(addr => {
            if (typeof addr !== 'object' || addr === null) return addr;
            return {
                addressType: addr.addressType ?? addr.AddressType,
                addressLine1: addr.addressLine1 ?? addr.AddressLine1,
                city: addr.city ?? addr.City,
                region: addr.region ?? addr.Region,
                postalCode: addr.postalCode ?? addr.PostalCode
            };
        });
    }
    return payload;
}

function coerceXeroContactErrorObject(body) {
    if (typeof body === 'object' && body !== null) {
        return body;
    }
    if (typeof body === 'string') {
        try {
            return JSON.parse(body);
        } catch {
            return null;
        }
    }
    return null;
}

function formatXeroContactValidationDetail(errObj) {
    if (!errObj?.Elements?.length || errObj.Type !== 'ValidationException') {
        return '';
    }
    const validationMessages = errObj.Elements
        .flatMap((el) => (el.ValidationErrors || []).map((e) => e.Message))
        .filter(Boolean);
    return validationMessages.length ? validationMessages.join('; ') : '';
}

function raiseFromXeroContactUpsertError(err) {
    error('Xero-Service', 'Error creating or updating contact in Xero', err);

    const statusCode = err.response?.statusCode;
    if (statusCode === 403) {
        throw new Error('Error creating or updating contact in Xero: Permission denied. Ensure your app has accounting.contacts scope.');
    }
    if (statusCode === 401) {
        throw new Error('Error creating or updating contact in Xero: Authentication expired. Please re-authenticate.');
    }

    let detail = '';
    let rawBody = null;
    try {
        const body = err.response?.body ?? err.body;
        const errObj = coerceXeroContactErrorObject(body);
        rawBody = errObj ?? body;
        detail = formatXeroContactValidationDetail(errObj);
    } catch (_) { /* ignore parse errors */ }

    const statusPart = statusCode != null ? ` [HTTP ${statusCode}]` : '';
    const detailPart = detail || err?.message || '';
    const apiDetailPart = rawBody != null
        ? ` Xero API response: ${typeof rawBody === 'object' ? JSON.stringify(rawBody) : String(rawBody)}`
        : '';
    const message = `Error creating or updating contact in Xero${statusPart}. ${detailPart}${apiDetailPart}`.trim();
    throw new Error(message);
}

export async function createOrUpdateContact(contact) {
    try {
        const payload = buildContactPayload(contact);
        const { xeroTenantId } = await createToken();
        const contacts = {
            contacts: [payload],
        };

        const response = !payload.contactID
            ? await xeroClient.accountingApi.createContacts(
                xeroTenantId,
                contacts,
            )
            : await xeroClient.accountingApi.updateContact(
                xeroTenantId,
                payload.contactID,
                contacts,
            );

        return response.body.contacts[0];
    } catch (err) {
        raiseFromXeroContactUpsertError(err);
    }
}

export async function findOrCreateItem(itemCode, itemName) {
    if (!itemCode || typeof itemCode !== 'string' || !itemName || typeof itemName !== 'string') {
        throw new Error('Item validation failed: itemCode and itemName are required and must be strings.');
    }
    try {
        if (!xeroClient) {
            throw new Error('Xero client not configured');
        }

        await xeroClient.updateTenants(false);
        const tenantId = xeroClient.tenants[0].tenantId;

        const searchResponse = await xeroClient.accountingApi.getItems(
            tenantId,
            null,
            `Code=="${itemCode}"`
        );

        if (searchResponse.body.items?.length > 0) {
            return searchResponse.body.items[0];
        }

        const newItem = {
            code: itemCode,
            name: itemName,
        };

        const createResponse = await xeroClient.accountingApi.createItems(
            tenantId,
            { items: [newItem] }
        );

        return createResponse.body.items[0];

    } catch (err) {
        error('Xero-Service', 'Item operation failed:', err);

        if (err.response?.statusCode === 403) {
            throw new Error('Missing accounting.settings scope');
        }
        if (err.message && err.message.includes('toISOString')) {
            throw new Error('Invalid date parameter in API request');
        }

        throw new Error(`Item operation failed: ${err.message}`);
    }
}

export async function createQuote(quote) {
    try {
        const { xeroTenantId } = await createToken();
        if (!xeroTenantId) {
            throw new Error('No connected Xero organisation found. Please reconnect Xero and try again.');
        }

        const createdQuotes = await xeroClient.accountingApi.createQuotes(
            xeroTenantId,
            { quotes: [quote] }
        );

        const created = createdQuotes.body.quotes?.[0];
        const validationErrors = created?.validationErrors;
        if (Array.isArray(validationErrors) && validationErrors.length) {
            const messages = validationErrors.map((e) => e.message).filter(Boolean).join('; ');
            throw new Error(`Xero Quote validation errors: ${messages}`);
        }
        return created;
    } catch (err) {
        error('Xero-Service', 'Error creating quote in Xero', err);
        raiseFromXeroDocumentCreateError(err, 'Quote');
    }
}

export async function quoteExists(quoteNumber) {
    try {
        const { token, xeroTenantId } = await createToken();

        const response = await xeroClient.accountingApi.getQuotes(
            xeroTenantId,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            quoteNumber
        );

        return response.body.quotes.length > 0;
    } catch (err) {
        error('Xero-Service', 'Error checking if quote exists in Xero', err);
        throw new Error('Error checking if quote exists in Xero');
    }
}

export async function purchaseOrderExists(purchaseOrderNumber) {
    try {
        if (!purchaseOrderNumber) {
            return false;
        }

        const { token, xeroTenantId } = await createToken();

        const response = await xeroClient.accountingApi.getPurchaseOrderByNumber(
            xeroTenantId,
            purchaseOrderNumber
        );

        return response.body.purchaseOrders.length > 0;
    } catch (err) {
        error('Xero-Service', 'Error checking if purchase order exists in Xero', err);
        return false;
    }
}

export async function createPurchaseOrder(purchaseOrder) {
    try {
        const { xeroTenantId } = await createToken();
        if (!xeroTenantId) {
            throw new Error('No connected Xero organisation found. Please reconnect Xero and try again.');
        }

        const createdPurchaseOrders = await xeroClient.accountingApi.createPurchaseOrders(
            xeroTenantId,
            { purchaseOrders: [purchaseOrder] }
        );

        const created = createdPurchaseOrders.body.purchaseOrders?.[0];
        const validationErrors = created?.validationErrors;
        if (Array.isArray(validationErrors) && validationErrors.length) {
            const messages = validationErrors.map((e) => e.message).filter(Boolean).join('; ');
            throw new Error(`Xero Purchase Order validation errors: ${messages}`);
        }
        return created;
    } catch (err) {
        error('Xero-Service', 'Error creating purchase order in Xero', err);
        raiseFromXeroDocumentCreateError(err, 'Purchase Order');
    }
}

function isValidWorkspaceId(workspaceId) {
    return typeof workspaceId === 'string';
}

async function getLatestTokens(workspaceId) {
    if (!isValidWorkspaceId(workspaceId)) {
        throw new Error('Invalid workspace Id');
    }
    const business = await Business.findOne({ workspaceId });
    if (!business || !business.xeroTokens) throw new Error('No Xero tokens found');
    return business.xeroTokens;
}

async function selectTenantId(workspaceId) {
    const tenants = xeroClient?.tenants || [];
    if (!tenants.length) {
        throw new Error('No organizations connected');
    }
    let storedId = null;
    try {
        const business = await Business.findOne({ workspaceId }, { xeroTenantId: 1 }).lean();
        storedId = business?.xeroTenantId || null;
    } catch {
        storedId = null;
    }
    if (storedId) {
        const match = tenants.find((tenant) => tenant.tenantId === storedId);
        if (match) return match.tenantId;
    }
    return tenants[0].tenantId;
}

export async function ensureAuthenticated(workspaceId) {
    if (!isValidWorkspaceId(workspaceId)) {
        throw new Error('Invalid workspace Id');
    }
    const { accessToken, refreshToken, expiresAt, refreshTokenExpiresAt } = await getLatestTokens(workspaceId);

    if (!xeroClient) throw new Error('Xero client not configured');

    await xeroClient.setTokenSet({
        access_token: accessToken,
        refresh_token: refreshToken,
        expires_at: expiresAt,
        token_type: 'Bearer',
        scopes: getXeroScopes(),
    });

    let currentTokenSet = xeroClient.readTokenSet();
    if (currentTokenSet) {
        if (currentTokenSet.expired() && currentTokenSet.refresh_token) {
            if (!refreshTokenExpiresAt || refreshTokenExpiresAt < new Date().getTime()) {
                await recordXeroTokenAuthFatal(
                    workspaceId,
                    'Xero refresh token expired or revoked. Reconnect your Xero account in ISO+.',
                    null
                );
                throw new Error('Your Xero authorization token is expired.');
            }
            try {
                const newTokenSet = await xeroClient.refreshWithRefreshToken(   
                    process.env.XERO_CLIENT_ID,
                    process.env.XERO_CLIENT_SECRET,
                    currentTokenSet.refresh_token
                );
                await persistRefreshedXeroAccessToken(
                    workspaceId,
                    newTokenSet,
                    currentTokenSet.refresh_token,
                );
            } catch (refreshError) {
                await recordXeroTokenAuthFatal(
                    workspaceId,
                    'Xero token refresh failed (invalid secret or expired session). Reconnect your Xero account in ISO+.',
                    refreshError
                );
                throw new Error('Your Xero authorization token is expired. Please go to ISOPlus Portal and authorize again.');
            }
        }
    } else {
        throw new Error('Not authenticated with Xero');
    }

    const tenants = await xeroClient.updateTenants(false);
    if (!tenants || !tenants.length) {
        throw new Error('No Xero organizations connected');
    }
}

export async function getAccounts(workspaceId) {
    try {
        if (!isValidWorkspaceId(workspaceId)) {
            throw new Error('Invalid workspace Id');
        }
        if (!xeroClient) await configure();
        await ensureAuthenticated(workspaceId);

        const client = xeroClient;
        const tenantId = await selectTenantId(workspaceId);
        const response = await client.accountingApi.getAccounts(tenantId);
        const accounts = response.body?.Accounts ?? response.body?.accounts;
        if (!Array.isArray(accounts)) {
            return [];
        }
        return accounts;
    } catch (err) {
        error('Xero-Service', 'Error getting accounts', err);
        
        if (err.response?.statusCode === 403) {
            throw new Error('Permission denied. Ensure your app has accounting.settings scope.');
        }
        if (err.response?.statusCode === 401) {
            throw new Error('Authentication expired. Please re-authenticate.');
        }
        
        throw new Error('Error getting accounts: ' + err.message);
    }
}

export async function getTaxRates(workspaceId) {
    try {
        if (!isValidWorkspaceId(workspaceId)) {
            throw new Error('Invalid workspace Id');
        }
        if (!xeroClient) await configure();
        await ensureAuthenticated(workspaceId);

        const client = xeroClient;
        const tenantId = await selectTenantId(workspaceId);
        const response = await client.accountingApi.getTaxRates(tenantId);
        const taxRates = response.body?.TaxRates ?? response.body?.taxRates;
        if (!Array.isArray(taxRates)) {
            return [];
        }
        return taxRates;
    } catch (err) {
        error('Xero-Service', 'Error getting tax rates', err);

        if (err.response?.statusCode === 403) {
            throw new Error('Permission denied. Ensure your app has accounting.settings scope.');
        }
        if (err.response?.statusCode === 401) {
            throw new Error('Authentication expired. Please re-authenticate.');
        }

        throw new Error('Error getting tax rates: ' + err.message);
    }
}

export async function isAccountTaxRateMatched(workspaceId, accountCode, taxType) {
    if (!accountCode || !taxType) return true;
    let accounts;
    let taxRates;
    try {
        [accounts, taxRates] = await Promise.all([
            getAccounts(workspaceId),
            getTaxRates(workspaceId)
        ]);
    } catch {
        return true;
    }
    const account = (accounts || []).find((a) => (a.Code ?? a.code) === accountCode);
    const rate = (taxRates || []).find((t) => (t.TaxType ?? t.taxType) === taxType);
    if (!account || !rate) return false;
    const accountClass = String(account.Class ?? account._class ?? account.class ?? '').toUpperCase();
    const canApplyToRevenue = rate.CanApplyToRevenue ?? rate.canApplyToRevenue ?? false;
    const canApplyToExpenses = rate.CanApplyToExpenses ?? rate.canApplyToExpenses ?? false;
    return accountClass === 'EXPENSE' ? !!canApplyToExpenses : !!canApplyToRevenue;
}

export async function updateOrganizationInfo(workspaceId) {
    try {
        if (!isValidWorkspaceId(workspaceId)) {
            throw new Error('Invalid workspace Id');
        }
        await configure();        
        await ensureAuthenticated(workspaceId);
        
        const tenants = await xeroClient.updateTenants(false);
        if (!tenants || !tenants.length) {
            throw new Error('No Xero organizations connected');
        }

        const tenantId = await selectTenantId(workspaceId);
        const organizationInfo = await getOrganizationInfo(tenantId);

        if (organizationInfo) {
            await Business.updateOne(
                { workspaceId },
                { $set: { xeroOrganization: organizationInfo, xeroTenantId: tenantId } }
            );
        }

        return organizationInfo;
    } catch (err) {
        error('Xero-Service', 'Error updating organization info', err);
        throw new Error('Error updating organization info: ' + err.message);
    }
}