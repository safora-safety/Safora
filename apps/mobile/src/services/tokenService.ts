import * as Keychain from 'react-native-keychain';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules, Platform } from 'react-native';

const ACCESS_TOKEN_SERVICE = 'safora_access_token';
const REFRESH_TOKEN_SERVICE = 'safora_refresh_token';
const LEGACY_TOKEN_KEY = '@safora_token';

const KEYCHAIN_OPTIONS = {
  ...(Keychain.ACCESSIBLE?.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY
    ? { accessible: Keychain.ACCESSIBLE.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }
    : {}),
};

function base64UrlDecode(input: string): string | null {
  try {
    const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(
      normalized.length + ((4 - (normalized.length % 4)) % 4),
      '=',
    );
    const chars =
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
    const bytes: number[] = [];
    for (let i = 0; i < padded.length; i += 4) {
      const enc1 = chars.indexOf(padded.charAt(i));
      const enc2 = chars.indexOf(padded.charAt(i + 1));
      const enc3 = chars.indexOf(padded.charAt(i + 2));
      const enc4 = chars.indexOf(padded.charAt(i + 3));
      if (enc1 < 0 || enc2 < 0) return null;
      bytes.push((enc1 << 2) | (enc2 >> 4));
      if (enc3 !== 64 && enc3 >= 0) bytes.push(((enc2 & 15) << 4) | (enc3 >> 2));
      if (enc4 !== 64 && enc4 >= 0) bytes.push(((enc3 & 3) << 6) | enc4);
    }
    let percentEncoded = '';
    for (const b of bytes) {
      percentEncoded += `%${b.toString(16).padStart(2, '0')}`;
    }
    try {
      return decodeURIComponent(percentEncoded);
    } catch {
      return String.fromCharCode(...bytes);
    }
  } catch {
    return null;
  }
}

export function getJwtExpiryMs(token: string | null | undefined): number | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const decoded = base64UrlDecode(parts[1]);
  if (!decoded) return null;
  try {
    const payload = JSON.parse(decoded) as { exp?: unknown };
    if (typeof payload.exp === 'number' && Number.isFinite(payload.exp)) {
      return payload.exp * 1000;
    }
  } catch {
    // Fallback regex in case a non-ASCII claim failed strict JSON parse
    const match = decoded.match(/"exp"\s*:\s*(\d+)/);
    if (match) {
      const exp = Number(match[1]);
      if (Number.isFinite(exp)) return exp * 1000;
    }
    return null;
  }
  return null;
}

export function getJwtIssuedAtMs(token: string | null | undefined): number | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const decoded = base64UrlDecode(parts[1]);
  if (!decoded) return null;
  try {
    const payload = JSON.parse(decoded) as { iat?: unknown };
    if (typeof payload.iat === 'number' && Number.isFinite(payload.iat)) {
      return payload.iat * 1000;
    }
  } catch {
    const match = decoded.match(/"iat"\s*:\s*(\d+)/);
    if (match) {
      const iat = Number(match[1]);
      if (Number.isFinite(iat)) return iat * 1000;
    }
    return null;
  }
  return null;
}

/**
 * Reconciles JS Keychain tokens with Android Keystore tokens.
 * Prevents refresh-token reuse revocation after a background native SOS
 * (widget / tile / volume / guard) rotated the token while JS was closed.
 */
let tokenGeneration = 0;

let reconcilePromise: Promise<{
  adopted: boolean;
  token: string | null;
  refreshToken: string | null;
}> | null = null;

export function reconcileTokensWithNative(): Promise<{
  adopted: boolean;
  token: string | null;
  refreshToken: string | null;
}> {
  if (reconcilePromise) return reconcilePromise;
  reconcilePromise = reconcileTokensWithNativeInner().finally(() => {
    reconcilePromise = null;
  });
  return reconcilePromise;
}

async function reconcileTokensWithNativeInner(): Promise<{
  adopted: boolean;
  token: string | null;
  refreshToken: string | null;
}> {
  if (Platform.OS !== 'android') {
    return { adopted: false, token: null, refreshToken: null };
  }
  const mod = (NativeModules as any)?.SaforaTriggers;
  if (typeof mod?.getNativeTokens !== 'function') {
    return { adopted: false, token: null, refreshToken: null };
  }
  const startGen = tokenGeneration;
  try {
    const isGuest = (await AsyncStorage.getItem('@safora_is_guest')) === 'true';
    if (isGuest || startGen !== tokenGeneration) {
      return { adopted: false, token: null, refreshToken: null };
    }
    const native = await mod.getNativeTokens();
    if (startGen !== tokenGeneration) {
      return { adopted: false, token: null, refreshToken: null };
    }
    const nativeToken =
      typeof native?.token === 'string' ? native.token.trim() : '';
    const nativeRefresh =
      typeof native?.refreshToken === 'string'
        ? native.refreshToken.trim()
        : '';

    const [jsToken, jsRefresh] = await Promise.all([
      getAccessToken(),
      getRefreshToken(),
    ]);
    if (startGen !== tokenGeneration) {
      return { adopted: false, token: null, refreshToken: null };
    }

    if (!nativeRefresh && !nativeToken) {
      return { adopted: false, token: jsToken, refreshToken: jsRefresh };
    }
    if (
      nativeToken === jsToken &&
      nativeRefresh === (jsRefresh || '')
    ) {
      return { adopted: false, token: jsToken, refreshToken: jsRefresh };
    }

    const nativeValid =
      Boolean(nativeToken) &&
      nativeToken !== 'guest-session-token' &&
      Boolean(nativeRefresh);
    const nativeIat = nativeValid ? (getJwtIssuedAtMs(nativeToken) ?? 0) : -1;
    const jsIat = jsToken ? (getJwtIssuedAtMs(jsToken) ?? 0) : -1;

    // Never resurrect native tokens if logout cleared JS session or a write intervened
    if (startGen !== tokenGeneration) {
      return { adopted: false, token: null, refreshToken: null };
    }

    // Native is strictly newer (e.g. rotated by background SOS while app was killed)
    if (nativeValid && nativeIat > jsIat) {
      await setAuthTokens(nativeToken, nativeRefresh);
      return {
        adopted: true,
        token: nativeToken,
        refreshToken: nativeRefresh,
      };
    }

    // Equal iat with differing refresh tokens: prefer native only if JS lacks a refresh token
    if (nativeValid && nativeIat === jsIat && !jsRefresh) {
      await setAuthTokens(nativeToken, nativeRefresh);
      return {
        adopted: true,
        token: nativeToken,
        refreshToken: nativeRefresh,
      };
    }

    // JS is newer: push JS refresh token back down to Android Keystore if native fell behind
    if (jsToken && jsRefresh && jsIat > nativeIat) {
      if (typeof mod.syncNativeRefreshToken === 'function') {
        mod.syncNativeRefreshToken(jsRefresh)?.catch?.(() => {});
      }
      try {
        (NativeModules as any)?.SafeWalkService?.updateAuthToken?.(
          jsToken,
        )?.catch?.(() => {});
      } catch {}
    }

    return { adopted: false, token: jsToken, refreshToken: jsRefresh };
  } catch {
    return { adopted: false, token: null, refreshToken: null };
  }
}

export async function getAccessToken(): Promise<string | null> {
  try {
    const creds = await Keychain.getGenericPassword({
      service: ACCESS_TOKEN_SERVICE,
    });
    if (creds && typeof creds.password === 'string' && creds.password.length > 0) {
      return creds.password;
    }
  } catch {
    // Fallback below
  }

  // One-time migration if legacy plaintext token existed in AsyncStorage.
  // Only delete legacy key if Keychain write actually succeeded!
  try {
    const legacy = await AsyncStorage.getItem(LEGACY_TOKEN_KEY);
    if (legacy && legacy !== 'guest-session-token') {
      const saved = await setAccessToken(legacy);
      if (saved) {
        await AsyncStorage.removeItem(LEGACY_TOKEN_KEY);
      }
      return legacy;
    }
  } catch {
    // Ignore
  }

  return null;
}

export async function getRefreshToken(): Promise<string | null> {
  try {
    const creds = await Keychain.getGenericPassword({
      service: REFRESH_TOKEN_SERVICE,
    });
    if (creds && typeof creds.password === 'string' && creds.password.length > 0) {
      return creds.password;
    }
  } catch {
    // Ignore
  }
  return null;
}

export async function setAccessToken(token: string): Promise<boolean> {
  if (!token || token === 'guest-session-token') return false;
  try {
    const res = await Keychain.setGenericPassword('access_token', token, {
      service: ACCESS_TOKEN_SERVICE,
      ...KEYCHAIN_OPTIONS,
    });
    if (res !== false) {
      await AsyncStorage.removeItem(LEGACY_TOKEN_KEY).catch(() => {});
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function setRefreshToken(token: string): Promise<boolean> {
  if (!token) return false;
  try {
    const res = await Keychain.setGenericPassword('refresh_token', token, {
      service: REFRESH_TOKEN_SERVICE,
      ...KEYCHAIN_OPTIONS,
    });
    return res !== false;
  } catch {
    return false;
  }
}

export async function setAuthTokens(
  accessToken: string,
  refreshToken?: string | null,
): Promise<boolean> {
  tokenGeneration += 1;
  // Snapshot previous refresh token so a failed access-token write can roll back cleanly
  const prevRefresh = refreshToken ? await getRefreshToken().catch(() => null) : null;
  // Write refresh token BEFORE access token so a mid-write crash/race never leaves newAccess + oldRefresh
  const refreshOk = refreshToken ? await setRefreshToken(refreshToken) : true;
  if (!refreshOk) {
    console.warn('[tokenService] Failed to persist refresh token; aborting access token update');
    return false;
  }
  const accessOk = await setAccessToken(accessToken);
  if (!accessOk && refreshToken) {
    console.warn('[tokenService] Failed to persist access token after refresh token write; rolling back refresh token');
    if (prevRefresh) {
      await setRefreshToken(prevRefresh).catch(() => {});
    } else {
      await Keychain.resetGenericPassword({ service: REFRESH_TOKEN_SERVICE }).catch(() => {});
    }
    return false;
  }
  return accessOk && refreshOk;
}

export async function clearAuthTokens(): Promise<void> {
  tokenGeneration += 1;
  await Promise.all([
    Keychain.resetGenericPassword({ service: ACCESS_TOKEN_SERVICE }).catch(
      () => {},
    ),
    Keychain.resetGenericPassword({ service: REFRESH_TOKEN_SERVICE }).catch(
      () => {},
    ),
    AsyncStorage.removeItem(LEGACY_TOKEN_KEY).catch(() => {}),
  ]);
}
