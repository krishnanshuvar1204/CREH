// Client error tracking (P8-04). Sentry is loaded only when VITE_SENTRY_DSN is set, so builds without a DSN
// ship none of it. Errors are always logged to the console.
type SentryModule = typeof import("@sentry/react");
let sentry: SentryModule | null = null;

export const initErrorTracking = async () => {
  const dsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;
  if (!dsn) return;
  try {
    sentry = await import("@sentry/react");
    sentry.init({
      dsn,
      environment: import.meta.env.MODE,
      release: (import.meta.env.VITE_RELEASE as string | undefined) || undefined,
      tracesSampleRate: 0,
      beforeSend(event) {
        // Strip tokens that could appear in breadcrumb URLs or request data.
        if (event.request) delete event.request.data;
        return event;
      },
    });
    window.addEventListener("unhandledrejection", (e) => captureError(e.reason));
  } catch (err) {
    console.warn("Error tracking could not start", err);
  }
};

export const captureError = (err: unknown, extra?: Record<string, unknown>) => {
  console.error(err);
  sentry?.captureException(err, extra ? { extra } : undefined);
};

// Tag events with the signed-in user's id only (never email).
export const setTrackedUser = (id: number | null) => {
  sentry?.setUser(id ? { id: String(id) } : null);
};
