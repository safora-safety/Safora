import * as Sentry from "@sentry/node";

let sentryEnabled = false;

const REDACTED_HEADER_KEYS = new Set([
  "authorization",
  "cookie",
  "set-cookie",
  "x-internal-tick-secret",
  "x-api-key",
  "x-forwarded-for",
  "x-real-ip",
  "user-agent",
]);

/**
 * Initializes Sentry error monitoring for the backend.
 * Safe no-op when SENTRY_DSN is unset or in unit tests.
 * Strictly strips PII, auth headers, request bodies, and sensitive query params.
 */
export function initSentry(): boolean {
  const dsn = (process.env.SENTRY_DSN || "").trim();
  if (!dsn || process.env.NODE_ENV === "test") {
    sentryEnabled = false;
    return false;
  }

  try {
    Sentry.init({
      dsn,
      environment: process.env.NODE_ENV || "production",
      release: process.env.RENDER_GIT_COMMIT || undefined,
      tracesSampleRate: 0,
      beforeSend(event) {
        if (event.request) {
          // Drop request body entirely so medical cards, passwords, OTPs, and audio never leave the server
          delete event.request.data;
          delete event.request.cookies;
          if (event.request.headers) {
            const cleanHeaders: Record<string, string> = {};
            for (const [k, v] of Object.entries(event.request.headers)) {
              if (!REDACTED_HEADER_KEYS.has(k.toLowerCase())) {
                cleanHeaders[k] = String(v);
              }
            }
            event.request.headers = cleanHeaders;
          }
          if (event.request.query_string) {
            delete event.request.query_string;
          }
          if (typeof event.request.url === "string") {
            event.request.url = event.request.url.split("?")[0];
          }
        }
        if (event.user) {
          // Keep only opaque numeric/string ID if ever attached
          event.user = event.user.id ? { id: String(event.user.id) } : undefined;
        }
        return event;
      },
    });
    sentryEnabled = true;
    console.log("[INFO] Sentry backend error monitoring enabled.");
    return true;
  } catch (err) {
    sentryEnabled = false;
    console.warn(
      "[WARN] Failed to initialize Sentry:",
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
}

export function captureBackendException(
  error: unknown,
  context?: { source?: string; method?: string; url?: string; statusCode?: number },
): void {
  if (!sentryEnabled) return;
  try {
    const errObj =
      error instanceof Error
        ? error
        : new Error(typeof error === "string" ? error : "Unknown backend error");
    Sentry.withScope((scope) => {
      if (context?.source) scope.setTag("source", context.source);
      if (context?.method) scope.setTag("method", context.method);
      if (context?.statusCode != null) {
        scope.setTag("status_code", String(context.statusCode));
      }
      if (context?.url) {
        // Strip query string from URL before sending to Sentry
        scope.setExtra("path", context.url.split("?")[0]);
      }
      Sentry.captureException(errObj);
    });
  } catch {
    // Never let telemetry disrupt request handling
  }
}

export async function flushSentry(timeoutMs = 2000): Promise<void> {
  if (!sentryEnabled) return;
  try {
    await Sentry.flush(timeoutMs);
  } catch {
    // Best-effort only
  }
}
