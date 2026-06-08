import { apiReference } from '@scalar/express-api-reference';
import { buildOpenApiSpec } from './openapi.js';
import { info } from '../utils/logger.js';

/**
 * Mount the interactive API documentation (Scalar) and the raw OpenAPI document.
 *
 * Disabled in production unless ENABLE_API_DOCS=true, so the full endpoint list
 * is not exposed publicly by default. Served same-origin under /api/docs so the
 * session cookie is sent with "Try it out" requests after logging in.
 *
 * @param {import('express').Express} app
 */
export function mountDocs(app) {
  const isProduction = process.env.NODE_ENV === 'production';
  const enabled = !isProduction || process.env.ENABLE_API_DOCS === 'true';
  if (!enabled) return;

  const spec = buildOpenApiSpec();

  // Raw OpenAPI document — useful for client codegen and external tooling.
  app.get('/api/docs/openapi.json', (_req, res) => res.json(spec));

  // Scalar interactive reference, pointed at the document above.
  app.get(
    '/api/docs',
    apiReference({
      url: '/api/docs/openapi.json',
      pageTitle: 'ISOPlus Portal API',
    }),
  );

  info('Bootstrap', 'API documentation enabled at /api/docs');
}
