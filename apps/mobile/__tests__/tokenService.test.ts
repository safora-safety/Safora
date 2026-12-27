import * as Keychain from 'react-native-keychain';
import { NativeModules, Platform } from 'react-native';
import {
  clearAuthTokens,
  getAccessToken,
  getJwtExpiryMs,
  getJwtIssuedAtMs,
  getRefreshToken,
  reconcileTokensWithNative,
  setAuthTokens,
} from '../src/services/tokenService';

describe('tokenService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('parses exp claim from valid JWT', () => {
    // {"alg":"HS256","typ":"JWT"}.{"exp":1800000000}.sig
    const token =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJleHAiOjE4MDAwMDAwMDB9.sig';
    expect(getJwtExpiryMs(token)).toBe(1800000000 * 1000);
  });

  it('returns null for malformed JWT or missing exp', () => {
    expect(getJwtExpiryMs('not-a-jwt')).toBeNull();
    expect(getJwtExpiryMs(null)).toBeNull();
    // {"id":1}
    expect(getJwtExpiryMs('a.eyJpZCI6MX0.c')).toBeNull();
  });

  it('stores, reads, and clears access & refresh tokens in Keychain', async () => {
    await setAuthTokens('access-123', 'refresh-456');
    expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
      'access_token',
      'access-123',
      expect.objectContaining({ service: 'safora_access_token' }),
    );
    expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
      'refresh_token',
      'refresh-456',
      expect.objectContaining({ service: 'safora_refresh_token' }),
    );

    (Keychain.getGenericPassword as jest.Mock).mockResolvedValueOnce({
      password: 'access-123',
    });
    expect(await getAccessToken()).toBe('access-123');

    (Keychain.getGenericPassword as jest.Mock).mockResolvedValueOnce({
      password: 'refresh-456',
    });
    expect(await getRefreshToken()).toBe('refresh-456');

    await clearAuthTokens();
    expect(Keychain.resetGenericPassword).toHaveBeenCalledWith({
      service: 'safora_access_token',
    });
    expect(Keychain.resetGenericPassword).toHaveBeenCalledWith({
      service: 'safora_refresh_token',
    });
  });

  it('parses iat claim from valid JWT', () => {
    const makeJwt = (payload: Record<string, number>) =>
      `hdr.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;
    const sample = makeJwt({ iat: 1700000000 });
    expect(getJwtIssuedAtMs(sample)).toBe(1700000000 * 1000);
    expect(getJwtIssuedAtMs('bad')).toBeNull();
  });

  it('reconcileTokensWithNative adopts newer native tokens into JS Keychain and pushes newer JS tokens to native', async () => {
    const origOS = Platform.OS;
    const origMod = (NativeModules as any).SaforaTriggers;
    const origWalkMod = (NativeModules as any).SafeWalkService;
    try {
      (Platform as any).OS = 'android';
      const makeJwt = (iat: number) =>
        `h.${Buffer.from(JSON.stringify({ iat })).toString('base64url')}.s`;
      const olderJwt = makeJwt(1700000000);
      const newerJwt = makeJwt(1700000900);

      const syncSpy = jest.fn().mockResolvedValue(true);
      const walkSpy = jest.fn().mockResolvedValue(true);
      (NativeModules as any).SafeWalkService = { updateAuthToken: walkSpy };
      (NativeModules as any).SaforaTriggers = {
        getNativeTokens: jest
          .fn()
          .mockResolvedValueOnce({ token: newerJwt, refreshToken: 'rt-new' }),
        syncNativeRefreshToken: syncSpy,
      };
      (Keychain.getGenericPassword as jest.Mock)
        .mockResolvedValueOnce({ password: olderJwt })
        .mockResolvedValueOnce({ password: 'rt-old' });

      const adopted = await reconcileTokensWithNative();
      expect(adopted).toEqual({
        adopted: true,
        token: newerJwt,
        refreshToken: 'rt-new',
      });
      expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
        'refresh_token',
        'rt-new',
        expect.objectContaining({ service: 'safora_refresh_token' }),
      );

      // Reverse case: JS is newer -> pushes JS refresh token down to native
      (NativeModules as any).SaforaTriggers.getNativeTokens.mockResolvedValueOnce({
        token: olderJwt,
        refreshToken: 'rt-old',
      });
      (Keychain.getGenericPassword as jest.Mock)
        .mockResolvedValueOnce({ password: newerJwt })
        .mockResolvedValueOnce({ password: 'rt-js-newer' });

      const kept = await reconcileTokensWithNative();
      expect(kept.adopted).toBe(false);
      expect(syncSpy).toHaveBeenCalledWith('rt-js-newer');
      expect(walkSpy).toHaveBeenCalledWith(newerJwt);
    } finally {
      (Platform as any).OS = origOS;
      (NativeModules as any).SaforaTriggers = origMod;
      (NativeModules as any).SafeWalkService = origWalkMod;
    }
  });
});
