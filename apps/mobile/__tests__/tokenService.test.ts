import * as Keychain from 'react-native-keychain';
import {
  clearAuthTokens,
  getAccessToken,
  getJwtExpiryMs,
  getRefreshToken,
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
});
