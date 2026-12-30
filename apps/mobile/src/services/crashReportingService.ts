import {
  getCrashlytics,
  log,
  recordError,
  setAttribute,
  setCrashlyticsCollectionEnabled,
  setUserId,
} from '@react-native-firebase/crashlytics';
import { Platform } from 'react-native';

let initialized = false;

function getInstance() {
  try {
    return getCrashlytics();
  } catch {
    return null;
  }
}

/**
 * Initializes Firebase Crashlytics cleanly with zero PII.
 * Collection is enabled for release builds and disabled in __DEV__ to avoid noise.
 */
export function initCrashReporting(): void {
  if (initialized) return;
  initialized = true;
  const instance = getInstance();
  if (!instance) return;
  try {
    setCrashlyticsCollectionEnabled(instance, !__DEV__).catch(() => {});
    setAttribute(instance, 'platform', Platform.OS).catch(() => {});
  } catch {
    // Non-fatal; never block app startup
  }
}

/**
 * Associates crashes strictly with an opaque internal user ID (never email/phone/name/tokens).
 * Pass empty string or null on logout / guest mode to clear it.
 */
export function setCrashUserId(userId?: string | number | null): void {
  const instance = getInstance();
  if (!instance) return;
  try {
    const clean =
      userId === null || userId === undefined ? '' : String(userId).trim();
    setUserId(instance, clean).catch(() => {});
  } catch {
    // Non-fatal
  }
}

export function logCrashBreadcrumb(message: string): void {
  if (!message) return;
  const instance = getInstance();
  if (!instance) return;
  try {
    log(instance, message.slice(0, 200));
  } catch {
    // Non-fatal
  }
}

export function recordCrashError(error: unknown, jsErrorName?: string): void {
  const instance = getInstance();
  if (!instance) return;
  try {
    const errObj =
      error instanceof Error
        ? error
        : new Error(typeof error === 'string' ? error : 'Unknown error');
    recordError(instance, errObj, jsErrorName);
  } catch {
    // Non-fatal
  }
}
