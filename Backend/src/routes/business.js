import express from 'express';
import multer from 'multer';
import { authenticateToken } from '../middleware/auth.js';
import Business from '../models/Business.js';
import { info, error, warn } from '../utils/logger.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { getS3FileUrl, getS3File, getContentType } from '../utils/uploadS3.js'; // Import S3 utility functions
import { updateOrganizationInfo, getAccounts, getTaxRates } from '../services/xero.js';
import { normalizeLineItemMapping } from '../utils/xeroLineItemMapping.js';
import { logAuditTrail } from '../utils/auditLogger.js';
import { appendXeroConnectionLog } from '../utils/xeroConnectionState.js';
import { collectBusinessProfileValidationErrors } from '../utils/businessProfileValidation.js';
import { applyBusinessProfileLogoChanges } from '../utils/businessProfileLogos.js';

const validateBusinessProfile = (req, res, next) => {
  const errors = collectBusinessProfileValidationErrors(req.body);
  if (errors.length > 0) {
    warn('Business-Service', 'Validation failed', { errors: errors }, req ?? null);
    return res.status(400).json({
      status: 'error',
      errors: errors
    });
  }
  next();
};

// Get the directory name
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();
const storage = multer.memoryStorage(); // Use memory storage for multer
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB limit
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith('image/')) {
      return cb(new Error('Only image files are allowed!'), false);
    }
    cb(null, true);
  }
});
const multiupload = upload.fields([
  { name: 'defaultLogo', maxCount: 1 },
  { name: 'squareLogo', maxCount: 1 },
  { name: 'wideLogo', maxCount: 1 },
]);

/**
 * @openapi
 * /api/business/profile:
 *   get:
 *     tags: [Business]
 *     summary: Get the business profile for a workspace
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: workspaceId
 *         required: true
 *         schema: { type: string }
 *         description: Workspace whose business profile to fetch
 *     responses:
 *       200:
 *         description: Business profile
 *         content:
 *           application/json:
 *             schema: { type: object }
 *       400:
 *         description: Invalid workspaceId
 *       401:
 *         description: Authentication required
 *       404:
 *         description: Business profile not found
 *       500:
 *         description: Server error
 */
router.get('/profile', authenticateToken, async (req, res) => {
  try {
    const workspaceId = req.query.workspaceId?.toString();
    if (!workspaceId) return res.status(400).json({ message: 'Invalid workspaceId' });
    const business = await Business.findOne({ workspaceId }).lean();
    if (!business) {
      warn('Business-Service', 'Business profile not found', {}, req ?? null);
      return res.status(404).json({ message: 'Business profile not found' });
    }
    if (business.defaultLogo) {
      business.defaultLogo = await getS3FileUrl(business.defaultLogo, 3600, false);
    }
    if (business.squareLogo) {
      business.squareLogo = await getS3FileUrl(business.squareLogo, 3600, false);
    }
    if (business.wideLogo) {
      business.wideLogo = await getS3FileUrl(business.wideLogo, 3600, false);
    }

    info('Business-Service', 'Fetching Business profile data successfully', { businessName: business.name }, req ?? null);
    res.json(business);
  } catch (err) {
    error('Business-Service', 'Server error', { message: err.message, stack: err.stack }, req ?? null);
    res.status(500).json({ message: 'Server error' });
  }
});

/**
 * @openapi
 * /api/business/logo:
 *   get:
 *     tags: [Business]
 *     summary: Get a presigned URL for a business logo
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: query, name: workspaceId, required: true, schema: { type: string } }
 *       - { in: query, name: logoKey, required: true, schema: { type: string }, description: "Logo field, e.g. defaultLogo/squareLogo/wideLogo" }
 *     responses:
 *       200:
 *         description: Presigned logo URL
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 logoUrl: { type: string }
 *       400: { description: workspaceId and logoKey are required }
 *       404: { description: Business or logo not found }
 *       500: { description: Server error }
 */
router.get('/logo', authenticateToken, async (req, res) => {
  try {
    const { workspaceId, logoKey } = req.query;
    
    if (!workspaceId || !logoKey) {
      return res.status(400).json({ message: 'workspaceId and logoKey are required' });
    }

    const business = await Business.findOne({ workspaceId: workspaceId.toString() }).lean();
    if (!business) {
      return res.status(404).json({ message: 'Business not found' });
    }

    const logoPath = business[logoKey];
    if (!logoPath) {
      return res.status(404).json({ message: 'Logo not found' });
    }

    const logoUrl = await getS3FileUrl(logoPath, 3600, false);
    if (!logoUrl) {
      return res.status(404).json({ message: 'Logo file not found' });
    }

    info('Business-Service', 'Logo URL retrieved successfully', { 
      workspaceId, 
      logoKey, 
      logoPath 
    }, req ?? null);

    res.json({ logoUrl });

  } catch (err) {
    error('Business-Service', 'Error retrieving logo URL', { 
      error: err.message,
      stack: err.stack,
      workspaceId: req.query.workspaceId,
      logoKey: req.query.logoKey
    }, req ?? null);
    res.status(500).json({ message: 'Server error' });
  }
});

/**
 * @openapi
 * /api/business/profile:
 *   put:
 *     tags: [Business]
 *     summary: Create or update a business profile (with logo uploads)
 *     description: Multipart form. Logo files are uploaded to S3; documentNumbering is a JSON string.
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [workspaceId]
 *             properties:
 *               workspaceId: { type: string }
 *               name: { type: string }
 *               phone: { type: string }
 *               email: { type: string }
 *               abn: { type: string }
 *               acn: { type: string }
 *               companyRegistrationId: { type: string }
 *               street: { type: string }
 *               suburb: { type: string }
 *               state: { type: string }
 *               postcode: { type: string }
 *               country: { type: string }
 *               bankAccountName: { type: string }
 *               bankName: { type: string }
 *               bsb: { type: string }
 *               accountNumber: { type: string }
 *               paymentReference: { type: string }
 *               accountsReceivableTerms: { type: string }
 *               accountsPayableTerms: { type: string }
 *               documentNumbering: { type: string, description: JSON-encoded numbering config }
 *               defaultLogo: { type: string, format: binary }
 *               squareLogo: { type: string, format: binary }
 *               wideLogo: { type: string, format: binary }
 *     responses:
 *       200: { description: Saved business profile }
 *       400: { description: Invalid workspaceId / validation error }
 *       500: { description: Server error }
 */
router.put('/profile', authenticateToken, multiupload, validateBusinessProfile, async (req, res) => {
  try {
    const workspaceId = req.body.workspaceId?.toString();
    if (!workspaceId) return res.status(400).json({ message: 'Invalid workspaceId' });
    const { name, phone, email, abn, acn, companyRegistrationId, state, suburb, country, postcode, street, bankAccountName, bankName, bsb, accountNumber, paymentReference, accountsReceivableTerms, accountsPayableTerms } = req.body;
    const files = req.files || {};

    let documentNumbering = {};
    if (req.body.documentNumbering) {
      documentNumbering = JSON.parse(req.body.documentNumbering);
    }

    let business = await Business.findOne({ workspaceId });

    const updateData = {
      name,
      address: {
        street,
        country,
        suburb,
        state,
        postcode
      },
      phone,
      email,
      abn,
      acn,
      companyRegistrationId,
      workspaceId,
      bankDetails: {
        accountName: bankAccountName,
        bankName,
        bsb,
        accountNumber,
        paymentReference,
        accountsReceivableTerms,
        accountsPayableTerms
      },
      documentNumbering
    };

    await applyBusinessProfileLogoChanges({
      files,
      business,
      workspaceId,
      updateData,
      authorization: req.session.Authorization,
      req,
      body: req.body,
    });

    if (business) {
      const before = business?.toObject ? business.toObject() : business;
      business = await Business.findByIdAndUpdate(
        business._id,
        updateData,
        { new: true }
      );
      info('Business-Service', 'Business profile updated', { businessName: business.name }, req ?? null);
      await logAuditTrail({
        workspaceId,
        action: 'Updated Business profile',
        detail: 'Business profile updated',
        req,
        category: 'Business',
        entityType: 'Business',
        entityId: business?._id?.toString(),
        before,
        after: updateData,
        success: true
      });
    } else {
      business = new Business(updateData);
      await business.save();
      info('Business-Service', 'New Business profile created', { businessName: business.name }, req ?? null);
      await logAuditTrail({
        workspaceId,
        action: 'Created new Business profile',
        detail: `Resource ID: ${business._id}`,
        req,
        category: 'Business',
        entityType: 'Business',
        entityId: business?._id?.toString(),
        success: true
      });
    }

    res.status(200).json(business);
  } catch (err) {
    error('Business-Service', 'Server error', { message: err.message, stack: err.stack }, req ?? null);
    res.status(500).json({ message: 'Server error' });
  }
});

/**
 * @openapi
 * /api/business/qr-logo:
 *   get:
 *     tags: [Business]
 *     summary: Get the business logo image (binary, for QR generation)
 *     security: []
 *     parameters:
 *       - { in: query, name: workspaceId, required: true, schema: { type: string } }
 *     responses:
 *       200:
 *         description: Logo image
 *         content:
 *           image/*:
 *             schema: { type: string, format: binary }
 *       400: { description: workspaceId is required }
 *       404: { description: Business or logo not found }
 *       500: { description: Server error }
 */
router.get('/qr-logo', async (req, res) => {
  try {
    const { workspaceId } = req.query;
    
    if (!workspaceId) {
      return res.status(400).json({ message: 'workspaceId is required' });
    }

    const business = await Business.findOne({ workspaceId: workspaceId.toString() });

    if (!business) {
      return res.status(404).json({ message: 'Business not found' });
    }

    const logoPath = business.squareLogo || business.defaultLogo;
    if (!logoPath) {
      return res.status(404).json({ message: 'Logo not found' });
    }

    // Get the logo file from S3
    const logoBuffer = await getS3File(logoPath);
    if (!logoBuffer) {
      return res.status(404).json({ message: 'Logo file not found' });
    }

    info('Business-Service', 'Logo retrieved successfully', { 
      workspaceId, 
      logoPath 
    }, req ?? null);

    // Set appropriate headers for image response
    const fileExtension = logoPath.split('.').pop().toLowerCase();
    const contentType = getContentType(fileExtension);
    
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(logoBuffer);

  } catch (err) {
    error('Business-Service', 'Error retrieving logo', { 
      error: err.message,
      stack: err.stack,
      workspaceId: req.query.workspaceId
    }, req ?? null);
    res.status(500).json({ message: 'Server error' });
  }
});

/**
 * @openapi
 * /api/business/xero/connect:
 *   post:
 *     tags: [Business]
 *     summary: Store Xero OAuth tokens for a workspace
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [workspaceId, tokens]
 *             properties:
 *               workspaceId: { type: string }
 *               tokens:
 *                 type: object
 *                 properties:
 *                   access_token: { type: string }
 *                   refresh_token: { type: string }
 *                   expires_at: { type: number }
 *               organization: { type: object, nullable: true }
 *     responses:
 *       200: { description: "{ success: true }" }
 *       400: { description: Invalid workspaceId }
 *       500: { description: Server error }
 */
router.post('/xero/connect', authenticateToken, async (req, res) => {
  try {
    const workspaceId = req.body.workspaceId?.toString();
    if (!workspaceId) return res.status(400).json({ message: 'Invalid workspaceId' });
    const { tokens, organization } = req.body;

    let business = await Business.findOne({ workspaceId });
    if (!business) {
      const now = new Date();
      business = new Business({
        workspaceId,
        xeroIntegrated: true,
        xeroAuthStatus: 'ok',
        xeroTokens: {
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token,
          expiresAt: tokens.expires_at,
          refreshTokenExpiresAt: now.getTime() + 60 * 24 * 60 * 60 * 1000
        },
        xeroOrganization: organization || null
      });
      await business.save();
    } else {
      const now = new Date();
      business.xeroIntegrated = true;
      business.xeroAuthStatus = 'ok';
      business.xeroTokens = {
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        expiresAt: tokens.expires_at,
        refreshTokenExpiresAt: now.getTime() + 60 * 24 * 60 * 60 * 1000
      };
      if (organization) {
        business.xeroOrganization = organization;
      }
      await business.save();
    }

    await appendXeroConnectionLog(workspaceId, {
      outcome: 'success',
      level: 'INFO',
      message: 'Connected to Xero successfully.'
    });

    info('Business-Service', 'Xero integration connected', { businessId: business._id }, req ?? null);
    res.json({ success: true });
  } catch (err) {
    error('Business-Service', 'Server error during Xero connection', { message: err.message, stack: err.stack }, req ?? null);
    res.status(500).json({ message: 'Server error' });
  }
});

/**
 * @openapi
 * /api/business/xero/disconnect:
 *   post:
 *     tags: [Business]
 *     summary: Disconnect Xero integration for a workspace
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [workspaceId]
 *             properties:
 *               workspaceId: { type: string }
 *     responses:
 *       200: { description: "{ success: true }" }
 *       400: { description: Invalid workspaceId }
 *       404: { description: Business not found }
 *       500: { description: Server error }
 */
router.post('/xero/disconnect', authenticateToken, async (req, res) => {
  try {
    const workspaceId = req.body.workspaceId?.toString();
    if (!workspaceId) return res.status(400).json({ message: 'Invalid workspaceId' });

    const business = await Business.findOne({ workspaceId });
    if (!business) {
      warn('Business-Service', 'Business not found', { workspaceId }, req ?? null);
      return res.status(404).json({ message: 'Business not found' });
    }

    business.xeroIntegrated = false;
    business.xeroAuthStatus = 'ok';
    business.xeroTokens = {
      accessToken: null,
      refreshToken: null,
      expiresAt: null
    };
    business.xeroOrganization = null;
    business.xeroTenantId = null;
    business.xeroLineItemMapping = normalizeLineItemMapping();

    await business.save();

    await appendXeroConnectionLog(workspaceId, {
      outcome: 'success',
      level: 'INFO',
      message: 'Disconnected from Xero.'
    });
    info('Business-Service', 'Xero integration disconnected', { businessId: business._id }, req ?? null);
    res.json({ success: true });
  } catch (err) {
    error('Business-Service', 'Server error during Xero disconnection', { message: err.message, stack: err.stack }, req ?? null);
    res.status(500).json({ message: 'Server error' });
  }
});

/**
 * @openapi
 * /api/business/xero/update-organization:
 *   post:
 *     tags: [Business]
 *     summary: Refresh cached Xero organization details
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [workspaceId]
 *             properties:
 *               workspaceId: { type: string }
 *     responses:
 *       200: { description: Updated organization details }
 *       400: { description: Invalid workspaceId / Xero integration not found }
 *       404: { description: Business not found }
 *       409: { description: Reconnect to Xero required before refresh }
 *       500: { description: Server error }
 */
router.post('/xero/update-organization', authenticateToken, async (req, res) => {
  try {
    const workspaceId = req.body.workspaceId?.toString();
    if (!workspaceId) return res.status(400).json({ message: 'Invalid workspaceId' });

    const business = await Business.findOne({ workspaceId });
    if (!business) {
      warn('Business-Service', 'Business not found', { workspaceId }, req ?? null);
      await appendXeroConnectionLog(workspaceId, {
        outcome: 'failure',
        level: 'WARN',
        message: 'Failed to refresh Xero organization: business profile not found.'
      });
      return res.status(404).json({ message: 'Business not found' });
    }

    if (!business.xeroIntegrated) {
      warn('Business-Service', 'Xero integration not found', { workspaceId }, req ?? null);
      await appendXeroConnectionLog(workspaceId, {
        outcome: 'failure',
        level: 'WARN',
        message: 'Skipped Xero organization refresh: workspace is not connected to Xero.'
      });
      return res.status(400).json({ message: 'Xero integration not found' });
    }

    if (business.xeroAuthStatus === 'needs_reconnect') {
      await appendXeroConnectionLog(workspaceId, {
        outcome: 'failure',
        level: 'WARN',
        message: 'Xero refresh is required: reconnect is needed before organization details can be refreshed.'
      });
      return res.status(409).json({ message: 'Reconnect to Xero required before refresh' });
    }

    const updatedOrganization = await updateOrganizationInfo(workspaceId);

    if (updatedOrganization) {
      business.xeroOrganization = updatedOrganization;
      await business.save();
      await appendXeroConnectionLog(workspaceId, {
        outcome: 'success',
        level: 'INFO',
        message: 'Xero organization details refreshed successfully.'
      });
      info('Business-Service', 'Xero organization info updated', { businessId: business._id }, req ?? null);
      await logAuditTrail({
        workspaceId,
        action: 'Updated Xero organization info',
        detail: 'Updated Xero organization info',
        req,
        category: 'Xero',
        entityType: 'Business',
        entityId: business?._id?.toString(),
        after: updatedOrganization,
        success: true
      });
      res.json({ success: true, organization: updatedOrganization });
    } else {
      error('Business-Service', 'Failed to update Xero organization info', { workspaceId }, req ?? null);
      await appendXeroConnectionLog(workspaceId, {
        outcome: 'failure',
        level: 'ERROR',
        message: 'Xero organization refresh failed: no organization data was returned.'
      });
      res.status(500).json({ message: 'Failed to update Xero organization info' });
    }
  } catch (err) {
    error('Business-Service', 'Server error during Xero organization update', { message: err.message, stack: err.stack }, req ?? null);
    const workspaceId = req.body.workspaceId?.toString();
    if (workspaceId) {
      const rawMessage = String(err?.message || '');
      const isAuthFatal =
        rawMessage.includes('authorization token is expired') ||
        rawMessage.includes('token refresh failed') ||
        rawMessage.includes('reconnect your Xero account') ||
        rawMessage.includes('Authentication expired');
      await appendXeroConnectionLog(workspaceId, {
        outcome: 'failure',
        level: isAuthFatal ? 'FATAL' : 'ERROR',
        message: `Xero organization refresh failed: ${rawMessage || 'unknown error'}`
      });
      if (isAuthFatal) {
        await Business.updateOne(
          { workspaceId },
          { $set: { xeroAuthStatus: 'needs_reconnect' } }
        );
      }
    }
    res.status(500).json({ message: 'Server error' });
  }
});

/**
 * @openapi
 * /api/business/xero/account-tax-options:
 *   get:
 *     tags: [Business]
 *     summary: List the connected Xero org's account codes and tax rates
 *     description: Used to populate the line-item mapping dropdowns. Requires an active Xero connection.
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: query, name: workspaceId, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: "{ accounts, taxRates }" }
 *       400: { description: Invalid workspaceId or Xero not connected }
 *       404: { description: Business not found }
 *       500: { description: Server error }
 */
router.get('/xero/account-tax-options', authenticateToken, async (req, res) => {
  try {
    const workspaceId = req.query.workspaceId?.toString();
    if (!workspaceId) return res.status(400).json({ message: 'Invalid workspaceId' });

    const business = await Business.findOne({ workspaceId }).lean();
    if (!business) return res.status(404).json({ message: 'Business not found' });
    if (!business.xeroIntegrated) {
      return res.status(400).json({ message: 'Xero integration not found' });
    }
    if (business.xeroAuthStatus === 'needs_reconnect') {
      return res.status(409).json({ message: 'Reconnect to Xero required' });
    }

    const [rawAccounts, rawTaxRates] = await Promise.all([
      getAccounts(workspaceId),
      getTaxRates(workspaceId)
    ]);

    const accounts = (rawAccounts || [])
      .map((a) => ({
        code: a.Code ?? a.code ?? '',
        name: a.Name ?? a.name ?? '',
        type: a.Type ?? a.type ?? '',
        class: a.Class ?? a._class ?? a.class ?? '',
        status: a.Status ?? a.status ?? ''
      }))
      .filter((a) => a.code && a.status !== 'ARCHIVED');

    const taxRates = (rawTaxRates || [])
      .map((t) => ({
        taxType: t.TaxType ?? t.taxType ?? '',
        name: t.Name ?? t.name ?? '',
        status: t.Status ?? t.status ?? '',
        canApplyToRevenue: t.CanApplyToRevenue ?? t.canApplyToRevenue ?? false,
        canApplyToExpenses: t.CanApplyToExpenses ?? t.canApplyToExpenses ?? false
      }))
      .filter((t) => t.taxType && t.status !== 'DELETED' && t.status !== 'ARCHIVED');

    info('Business-Service', 'Fetched Xero account/tax options', {
      accounts: accounts.length,
      taxRates: taxRates.length
    }, req ?? null);
    res.json({ accounts, taxRates });
  } catch (err) {
    error('Business-Service', 'Error fetching Xero account/tax options', { message: err.message, stack: err.stack }, req ?? null);
    res.status(500).json({ message: err.message || 'Failed to load Xero account and tax options' });
  }
});

/**
 * @openapi
 * /api/business/xero/line-item-mapping:
 *   put:
 *     tags: [Business]
 *     summary: Save the per-document Xero account/tax line-item mapping
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               workspaceId: { type: string }
 *               mapping: { type: object }
 *     responses:
 *       200: { description: "{ success, xeroLineItemMapping }" }
 *       400: { description: Invalid workspaceId }
 *       404: { description: Business not found }
 *       500: { description: Server error }
 */
router.put('/xero/line-item-mapping', authenticateToken, async (req, res) => {
  try {
    const workspaceId = req.body.workspaceId?.toString();
    if (!workspaceId) return res.status(400).json({ message: 'Invalid workspaceId' });

    const mapping = normalizeLineItemMapping(req.body.mapping);

    const business = await Business.findOneAndUpdate(
      { workspaceId },
      { $set: { xeroLineItemMapping: mapping } },
      { new: true }
    ).lean();

    if (!business) return res.status(404).json({ message: 'Business not found' });

    info('Business-Service', 'Saved Xero line-item mapping', { workspaceId }, req ?? null);
    await logAuditTrail({
      workspaceId,
      action: 'Updated Xero line-item mapping',
      detail: 'Updated Xero account/tax line-item mapping',
      req,
      category: 'Xero',
      entityType: 'Business',
      entityId: business?._id?.toString(),
      after: mapping,
      success: true
    });
    res.json({ success: true, xeroLineItemMapping: business.xeroLineItemMapping });
  } catch (err) {
    error('Business-Service', 'Error saving Xero line-item mapping', { message: err.message, stack: err.stack }, req ?? null);
    res.status(500).json({ message: 'Failed to save Xero line-item mapping' });
  }
});

router.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      warn('Business-Service', 'File upload failed', { message: 'File size too large. Maximum size is 10MB' }, req ?? null);
      return res.status(400).json({ status: 'error', message: 'File size too large. Maximum size is 10MB' });
    }
  }
  error('Business-Service', 'File upload failed', { message: err.message || 'An unknown error occurred', stack: err.stack }, req ?? null);
  res.status(500).json({ status: 'error', message: err.message || 'An unknown error occurred' });
});

export default router;