// Sentry must be initialized before any other module so it can instrument them.
// This file is imported first in index.js.
import * as Sentry from '@sentry/node';
import dotenv from 'dotenv';

dotenv.config();

const dsn = process.env.SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV,

    // No console capture — Sentry receives ONLY ISO+ login logs, which are
    // forwarded explicitly from logLoginFailure()/logLoginSuccess() in utils/logger.js.
    enableLogs: true,

    sendDefaultPii: true,
  });
}

export { Sentry };
