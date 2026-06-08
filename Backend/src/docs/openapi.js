import path from 'node:path';
import { fileURLToPath } from 'node:url';
import swaggerJSDoc from 'swagger-jsdoc';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Route files are scanned for `@openapi` JSDoc blocks, so the documentation
// lives next to the code it describes.
const routesGlob = path.join(__dirname, '..', 'routes', '*.js');

/**
 * Base OpenAPI document. Per-endpoint paths/operations are merged in from the
 * `@openapi` JSDoc comments in the route files via swagger-jsdoc.
 */
const definition = {
  openapi: '3.0.3',
  info: {
    title: 'ISOPlus Portal API',
    version: '1.0.0',
    description: [
      'Interactive reference for the ISOPlus Portal backend API.',
      '',
      '## Authentication',
      'Most endpoints use **cookie auth**: call `POST /api/auth/login`, which sets a',
      '`connect.sid` session cookie. Because this page is served from the same origin',
      'as the API, the browser sends that cookie automatically on subsequent',
      '"Try it out" requests — no token to paste.',
      '',
      'A few admin endpoints use **API key auth** instead: send the admin key in the',
      '`Authorization` header (use the Authorize button to set it).',
    ].join('\n'),
  },
  // Same-origin by default so cookies flow; override with API_PUBLIC_URL if the
  // docs are served from a different host than the API.
  servers: [{ url: process.env.API_PUBLIC_URL || '/', description: 'Current origin' }],
  // Cookie auth is the default; public/API-key endpoints override `security` locally.
  security: [{ cookieAuth: [] }],
  tags: [
    { name: 'System', description: 'Health and operational endpoints' },
    { name: 'Auth', description: 'Login, sessions, OAuth, and user administration' },
    { name: 'Business', description: 'Business profile, logos, and Xero connection' },
    { name: 'Workspaces', description: 'Workspaces, boards listing, and dynamic links' },
    { name: 'Boards', description: 'Board configuration and attributes' },
    { name: 'Items', description: 'Items, invoice generator, and monthly statements' },
    { name: 'TimeTracks', description: 'Time-tracking sessions and entries' },
    { name: 'Sync', description: 'Board/workspace sync control and queue analysis' },
    { name: 'Xero', description: 'Xero OAuth and invoice/quote/contact generation' },
    { name: 'PDF', description: 'PDF generation (invoices, quotes, statements) and downloads' },
    { name: 'PDF Links', description: 'PDF link records' },
    { name: 'Webhooks', description: 'Inbound ISO+ webhook events' },
    { name: 'Audit', description: 'Audit-trail entries' },
    { name: 'Logs', description: 'Application logs' },
    { name: 'Automation', description: 'Board automations' },
    { name: 'NDIS', description: 'NDIS pricing automation targets' },
    { name: 'Age Care', description: 'Age-care automation targets' },
    { name: 'Export', description: 'CSV exports' },
    { name: 'Subscriptions', description: 'Subscription sign-up requests' },
  ],
  components: {
    securitySchemes: {
      cookieAuth: {
        type: 'apiKey',
        in: 'cookie',
        name: 'connect.sid',
        description:
          'Session cookie set by POST /api/auth/login. Managed by the browser; ' +
          'you do not need to enter it manually.',
      },
      apiKeyAuth: {
        type: 'apiKey',
        in: 'header',
        name: 'Authorization',
        description: 'Admin API key, sent verbatim in the Authorization header.',
      },
    },
    schemas: {
      Error: {
        type: 'object',
        properties: {
          message: { type: 'string', example: 'Server error' },
        },
      },
    },
  },
};

let cachedSpec;

/**
 * Build (and cache) the merged OpenAPI specification.
 * @returns {Record<string, unknown>} the OpenAPI document
 */
export function buildOpenApiSpec() {
  if (!cachedSpec) {
    cachedSpec = swaggerJSDoc({ definition, apis: [routesGlob] });
  }
  return cachedSpec;
}
