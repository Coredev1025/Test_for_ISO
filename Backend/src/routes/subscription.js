import express from 'express';
import axios from 'axios';
import jwt from 'jsonwebtoken';
import { authenticateToken, requirePortalOwnerOrSupport } from '../middleware/auth.js';
import Subscription from '../models/Subscription.js';
import { info, error as logError } from '../utils/logger.js';
import { sanitizeToPlainText } from '../utils/sanitizeHtmlSafe.js';
import { getFrontendBaseUrl, getAllowedOrigins, stripTrailingSlashes } from '../utils/helpers.js';

const router = express.Router();

const XERO_SIGNUP_STATE_PURPOSE = 'xero_signup_oauth';
const LEAD_EXTRA_FIELDS = ['companyName', 'phone', 'applicantMessage'];
const MAX_LEAD_FIELD_LEN = 240;

function sanitizeLeadExtras(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  for (const key of LEAD_EXTRA_FIELDS) {
    const v = raw[key];
    if (typeof v !== 'string') continue;
    out[key] = sanitizeToPlainText(v).trim().slice(0, MAX_LEAD_FIELD_LEN);
  }
  return out;
}

function captureFrontendOriginFromRequest(req) {
  const origin = req.get('origin');
  if (origin) return origin;
  const referer = req.get('referer');
  if (!referer) return '';
  try {
    return new URL(referer).origin;
  } catch {
    return '';
  }
}

function allowedFrontendOrigin(origin) {
  if (!origin) return null;
  return getAllowedOrigins().includes(origin) ? stripTrailingSlashes(origin) : null;
}

function signXeroSignupState(extras = {}, origin = '') {
  const cleaned = sanitizeLeadExtras(extras);
  const payload = { purpose: XERO_SIGNUP_STATE_PURPOSE };
  if (Object.keys(cleaned).length) payload.extras = cleaned;
  if (origin) payload.origin = origin;
  return jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: process.env.OAUTH_STATE_TTL || '1h', algorithm: 'HS256' });
}

function parseXeroSignupState(state) {
  if (!state || typeof state !== 'string') return null;
  try {
    const decoded = jwt.verify(state, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    if (decoded?.purpose !== XERO_SIGNUP_STATE_PURPOSE) return null;
    return {
      extras: sanitizeLeadExtras(decoded.extras || {}),
      origin: typeof decoded.origin === 'string' ? decoded.origin : ''
    };
  } catch {
    return null;
  }
}

function getSignupRedirectUri() {
  const xeroRedirectUrl = process.env.XERO_REDIRECT_URL;
  if (!xeroRedirectUrl) return null;
  const parsed = new URL(xeroRedirectUrl);
  return `${parsed.origin}/api/subscriptions/xero-callback`;
}

function handleXeroAuthUrl(req, res, extras = {}) {
  try {
    const clientId = process.env.XERO_CLIENT_ID;
    const redirectUri = getSignupRedirectUri();

    if (!clientId || !redirectUri) {
      logError('Subscription', 'Xero sign-up not configured', {
        hasClientId: !!clientId,
        hasRedirectUri: !!redirectUri
      }, req);
      return res.status(500).json({ message: 'Xero sign-up is not configured' });
    }

    const state = signXeroSignupState(extras, captureFrontendOriginFromRequest(req));

    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'openid profile email',
      state
    });

    const url = `https://login.xero.com/identity/connect/authorize?${params.toString()}`;

    info('Subscription', 'Xero sign-up auth URL generated', {}, req);
    res.json({ url });
  } catch (err) {
    logError('Subscription', 'Error generating Xero auth URL', { message: err.message }, req);
    res.status(500).json({ message: 'Failed to generate Xero auth URL' });
  }
}

/**
 * @openapi
 * /api/subscriptions/xero-auth-url:
 *   get:
 *     tags: [Subscriptions]
 *     summary: Get the Xero sign-up authorization URL
 *     security: []
 *     responses:
 *       200: { description: Xero authorization URL }
 *   post:
 *     tags: [Subscriptions]
 *     summary: Get the Xero sign-up authorization URL (with lead details)
 *     security: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             description: Optional lead/applicant details to embed in the OAuth state
 *     responses:
 *       200: { description: Xero authorization URL }
 */
router.get('/xero-auth-url', (req, res) => handleXeroAuthUrl(req, res, {}));

router.post('/xero-auth-url', (req, res) => handleXeroAuthUrl(req, res, req.body || {}));

/**
 * @openapi
 * /api/subscriptions/xero-callback:
 *   get:
 *     tags: [Subscriptions]
 *     summary: Xero OAuth sign-up callback (redirects back to the sign-up page)
 *     description: >
 *       Redirect target for the Xero sign-up flow. Exchanges the authorization code
 *       server-side, then redirects the browser back to /signup/xero with a
 *       ?xero_signup=success|duplicate|error status flag (same redirect pattern as ISO+ login).
 *     security: []
 *     parameters:
 *       - { in: query, name: code, schema: { type: string } }
 *       - { in: query, name: state, schema: { type: string } }
 *     responses:
 *       302:
 *         description: Redirect to the sign-up page with a status flag
 */
router.get('/xero-callback', async (req, res) => {
  let frontend = getFrontendBaseUrl();

  const redirectToSignup = (status) =>
    res.redirect(`${frontend}/signup/xero?xero_signup=${status}`);

  try {
    const codeParam = Array.isArray(req.query.code) ? req.query.code[0] : req.query.code;
    const stateParam = Array.isArray(req.query.state) ? req.query.state[0] : req.query.state;

    if (!codeParam || !stateParam) {
      return redirectToSignup('error');
    }

    const parsedState = parseXeroSignupState(stateParam);
    if (!parsedState) {
      logError('Subscription', 'Invalid state parameter in Xero callback', {}, req);
      return redirectToSignup('error');
    }
    const { extras: leadExtras, origin } = parsedState;
    const trustedOrigin = allowedFrontendOrigin(origin);
    if (trustedOrigin) frontend = trustedOrigin;

    const clientId = process.env.XERO_CLIENT_ID;
    const clientSecret = process.env.XERO_CLIENT_SECRET;
    const redirectUri = getSignupRedirectUri();

    if (!clientId || !clientSecret || !redirectUri) {
      return redirectToSignup('error');
    }

    const tokenResponse = await axios.post(
      'https://identity.xero.com/connect/token',
      new URLSearchParams({
        grant_type: 'authorization_code',
        code: codeParam,
        redirect_uri: redirectUri,
        client_id: clientId,
        client_secret: clientSecret
      }).toString(),
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
      }
    );

    const { id_token } = tokenResponse.data;

    if (!id_token) {
      logError('Subscription', 'No id_token in Xero token response', {}, req);
      return redirectToSignup('error');
    }

    const decoded = jwt.decode(id_token);

    if (!decoded || !decoded.sub || !decoded.email) {
      logError('Subscription', 'Invalid ID token payload', { decoded }, req);
      return redirectToSignup('error');
    }

    const { given_name, family_name, email, sub: jwtSub } = decoded;
    const xeroUidClaim =
      typeof decoded.xero_userid === 'string' && decoded.xero_userid.trim()
        ? decoded.xero_userid.trim()
        : jwtSub;

    const givenName = sanitizeToPlainText(given_name || '').trim() || '—';
    const familyName = sanitizeToPlainText(family_name || '').trim() || '—';
    const emailClean = sanitizeToPlainText(email).trim().toLowerCase();

    const existing = await Subscription.findOne({
      $or: [{ sub: jwtSub }, { xeroUserId: jwtSub }, { xeroUserId: xeroUidClaim }]
    });
    if (existing) {
      info('Subscription', 'Duplicate sign-up attempt', { jwtSub, xeroUidClaim, email }, req);
      return redirectToSignup('duplicate');
    }

    const subscription = new Subscription({
      givenName,
      familyName,
      email: emailClean,
      sub: jwtSub,
      xeroUserId: xeroUidClaim,
      status: 'request_received',
      companyName: leadExtras.companyName || '',
      phone: leadExtras.phone || '',
      applicantMessage: leadExtras.applicantMessage || ''
    });

    await subscription.save();

    info('Subscription', 'New subscription lead created', {
      subscriptionId: subscription._id,
      email,
      sub: jwtSub,
      xeroUserId: xeroUidClaim
    }, req);

    return redirectToSignup('success');
  } catch (err) {
    logError('Subscription', 'Error processing Xero callback', {
      message: err.message,
      stack: err.stack
    }, req);
    return redirectToSignup('error');
  }
});

/**
 * @openapi
 * /api/subscriptions:
 *   get:
 *     tags: [Subscriptions]
 *     summary: List subscription sign-up requests (owner/support admin only)
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: query, name: page, schema: { type: integer, default: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 20, maximum: 100 } }
 *       - { in: query, name: search, schema: { type: string } }
 *       - { in: query, name: status, schema: { type: string }, description: "Status filter, or 'all'" }
 *     responses:
 *       200:
 *         description: Paginated subscriptions
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 subscriptions: { type: array, items: { type: object } }
 *                 pagination:
 *                   type: object
 *                   properties:
 *                     page: { type: integer }
 *                     limit: { type: integer }
 *                     total: { type: integer }
 *                     totalPages: { type: integer }
 *       500: { description: Failed to fetch subscriptions }
 */
router.get('/', authenticateToken, requirePortalOwnerOrSupport, async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const search = req.query.search ? String(req.query.search) : '';

    const filter = {};
    if (search) {
      const sanitized = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { givenName: { $regex: sanitized, $options: 'i' } },
        { familyName: { $regex: sanitized, $options: 'i' } },
        { email: { $regex: sanitized, $options: 'i' } },
        { companyName: { $regex: sanitized, $options: 'i' } },
        { phone: { $regex: sanitized, $options: 'i' } },
        { applicantMessage: { $regex: sanitized, $options: 'i' } },
        { xeroUserId: { $regex: sanitized, $options: 'i' } },
        { sub: { $regex: sanitized, $options: 'i' } }
      ];
    }

    if (req.query.status && req.query.status !== 'all') {
      filter.status = String(req.query.status);
    }

    const skip = (page - 1) * limit;
    const [total, subscriptions] = await Promise.all([
      Subscription.countDocuments(filter),
      Subscription.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .select({
          givenName: 1,
          familyName: 1,
          email: 1,
          sub: 1,
          xeroUserId: 1,
          status: 1,
          notes: 1,
          companyName: 1,
          phone: 1,
          applicantMessage: 1,
          createdAt: 1,
          updatedAt: 1,
        })
        .lean(),
    ]);

    res.json({
      subscriptions,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      }
    });
  } catch (err) {
    logError('Subscription', 'Error fetching subscriptions', { message: err.message }, req);
    res.status(500).json({ message: 'Failed to fetch subscriptions' });
  }
});

/**
 * @openapi
 * /api/subscriptions/{id}:
 *   patch:
 *     tags: [Subscriptions]
 *     summary: Update a subscription's status or notes (owner/support admin only)
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               status: { type: string, enum: [request_received, account_created] }
 *               notes: { type: string }
 *     responses:
 *       200: { description: Updated subscription }
 *       400: { description: Invalid status or no valid fields }
 *       404: { description: Subscription not found }
 */
router.patch('/:id', authenticateToken, requirePortalOwnerOrSupport, async (req, res) => {
  try {
    const { id } = req.params;
    const { status, notes } = req.body;

    const updateFields = {};

    if (status !== undefined) {
      const validStatuses = ['request_received', 'account_created'];
      if (!validStatuses.includes(status)) {
        return res.status(400).json({ message: `Invalid status. Must be one of: ${validStatuses.join(', ')}` });
      }
      updateFields.status = status;
    }

    if (notes !== undefined) {
      updateFields.notes = sanitizeToPlainText(notes);
    }

    if (Object.keys(updateFields).length === 0) {
      return res.status(400).json({ message: 'No valid fields to update' });
    }

    const subscription = await Subscription.findByIdAndUpdate(
      id,
      { $set: updateFields },
      { new: true, runValidators: true }
    );

    if (!subscription) {
      return res.status(404).json({ message: 'Subscription not found' });
    }

    info('Subscription', 'Subscription updated', {
      subscriptionId: id,
      updatedFields: Object.keys(updateFields),
      updatedBy: req.user.email || req.user.userId
    }, req);

    res.json({ success: true, subscription });
  } catch (err) {
    logError('Subscription', 'Error updating subscription', {
      message: err.message,
      id: req.params.id
    }, req);
    res.status(500).json({ message: 'Failed to update subscription' });
  }
});

export default router;
