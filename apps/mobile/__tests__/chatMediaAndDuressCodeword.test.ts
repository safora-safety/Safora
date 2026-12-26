jest.mock('react-native-keychain', () => {
  const store = new Map<string, string>();
  return {
    ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WhenUnlockedThisDeviceOnly' },
    getGenericPassword: jest.fn(async ({ service }: any) => {
      const pw = store.get(service);
      return pw ? { username: 'u', password: pw } : false;
    }),
    setGenericPassword: jest.fn(async (_u: string, pw: string, { service }: any) => {
      store.set(service, pw);
      return true;
    }),
    resetGenericPassword: jest.fn(async ({ service }: any) => {
      store.delete(service);
      return true;
    }),
  };
});

import {
  clearDuressCodeword,
  isTrivialCodeword,
  matchesDuressCodeword,
  setDuressCodeword,
} from '../src/services/duressCodewordService';
import { validateChatMediaAsset } from '../src/services/chatService';

describe('V2 Phase 7 — CHT-4 Duress Codeword & CHT-3 Media Validation', () => {
  afterEach(async () => {
    await clearDuressCodeword();
  });

  test('rejects trivial, short, or quick-reply phrases', () => {
    expect(isTrivialCodeword('help')).toBe(true);
    expect(isTrivialCodeword('call me')).toBe(true);
    expect(isTrivialCodeword('on my way')).toBe(true);
    expect(isTrivialCodeword('red red red')).toBe(true);
    expect(isTrivialCodeword('two words')).toBe(true);
    expect(isTrivialCodeword('send me the blue umbrella photo')).toBe(false);
  });

  test('matches exact normalized phrase (smart quotes/punctuation) and rejects 1-word near misses', async () => {
    const saved = await setDuressCodeword('  Send me the BLUE umbrella photo!  ');
    expect(saved.success).toBe(true);

    expect(await matchesDuressCodeword('send me the blue umbrella photo.')).toBe(true);
    expect(await matchesDuressCodeword('send me the red umbrella photo')).toBe(false);
    expect(await matchesDuressCodeword('send me the blue umbrella')).toBe(false);
  });

  test('rejects punctuation-padded trivial phrases', () => {
    expect(isTrivialCodeword('hi! hi? hi.')).toBe(true);
    expect(isTrivialCodeword('a... b... c...')).toBe(true);
  });

  test('enforces CHT-3 image 500 KB and voice 1 MB / 120s limits', () => {
    expect(
      validateChatMediaAsset({ mimeType: 'image/jpeg', bytes: 3 * 1024 * 1024 }).ok,
    ).toBe(false);
    expect(
      validateChatMediaAsset({ mimeType: 'image/webp', bytes: 400 * 1024 }).ok,
    ).toBe(true);
    expect(
      validateChatMediaAsset({ mimeType: 'audio/m4a', bytes: 800 * 1024, seconds: 150 }).ok,
    ).toBe(false);
    expect(
      validateChatMediaAsset({ mimeType: 'audio/aac', bytes: 500 * 1024, seconds: 45 }).ok,
    ).toBe(true);
    expect(
      validateChatMediaAsset({ mimeType: 'application/pdf', bytes: 10 * 1024 }).ok,
    ).toBe(false);
  });
});
