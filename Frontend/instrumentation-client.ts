import * as Sentry from "@sentry/nextjs";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV,

    sendDefaultPii: true,

    tracesSampleRate: 0,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,

    beforeSend(event) {
      // Only ISO+ (ISOPlus) login events make it to Sentry. These are tagged
      // exclusively by captureAuthError() in app/page.tsx, which itself only
      // fires for the ISO+ login flow. Everything else is dropped.
      const isIsoplusLogin =
        event.tags?.feature === "auth" &&
        (event.tags?.auth_method === "isoplus_oauth_redirect" ||
          event.tags?.auth_method === "oauth_ticket_exchange");
      return isIsoplusLogin ? event : null;
    },
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
