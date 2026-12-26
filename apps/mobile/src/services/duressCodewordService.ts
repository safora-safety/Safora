import * as Keychain from 'react-native-keychain';

const DURESS_CODEWORD_SERVICE = 'safora_duress_codeword';

const TRIVIAL_PHRASES = new Set([
  'help',
  'help me',
  'please help',
  'please help me',
  'call me',
  'call me now',
  'call police',
  'call 112',
  'sos',
  'emergency',
  'need help',
  'i need help',
  'save me',
  'i am safe',
  'im safe',
  'on my way',
  'share eta',
  'hello',
  'hi there',
  'good morning',
  'good night',
  'thank you',
]);

export function normalizeCodeword(raw: string): string {
  return String(raw || '')
    .normalize('NFKC')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/**
 * CHT-4: Rejects trivial/common phrases, short phrases (< 10 chars or < 3 words),
 * and quick-reply strings so normal conversation never misfires an SOS.
 */
export function isTrivialCodeword(phrase: string): boolean {
  const norm = normalizeCodeword(phrase);
  if (!norm || norm.length < 10) return true;
  if (TRIVIAL_PHRASES.has(norm)) return true;
  const words = norm.split(' ').filter(Boolean);
  if (words.length < 3) return true;
  // Reject all identical words (e.g. "red red red")
  if (new Set(words).size === 1) return true;
  return false;
}

export async function getDuressCodeword(): Promise<string | null> {
  try {
    const creds = await Keychain.getGenericPassword({
      service: DURESS_CODEWORD_SERVICE,
    });
    if (
      creds &&
      typeof creds.password === 'string' &&
      creds.password.length > 0
    ) {
      return creds.password;
    }
    return null;
  } catch {
    return null;
  }
}

export async function setDuressCodeword(
  phrase: string,
): Promise<{ success: boolean; error?: string }> {
  const normalized = normalizeCodeword(phrase);
  if (isTrivialCodeword(normalized)) {
    return {
      success: false,
      error:
        'Use an ordinary 3+ word phrase (at least 10 characters) that you would not type by accident, e.g. "send me the blue umbrella photo".',
    };
  }
  if (normalized.length > 120) {
    return {
      success: false,
      error: 'Codeword phrase must be 120 characters or fewer.',
    };
  }

  try {
    const options: Keychain.SetOptions = {
      service: DURESS_CODEWORD_SERVICE,
      ...(Keychain.ACCESSIBLE?.WHEN_UNLOCKED_THIS_DEVICE_ONLY
        ? { accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
        : {}),
    };
    const ok = await Keychain.setGenericPassword(
      'duress_codeword',
      normalized,
      options,
    );
    return ok
      ? { success: true }
      : { success: false, error: 'Unable to save codeword to device Keychain.' };
  } catch {
    return {
      success: false,
      error: 'Unable to save codeword to device Keychain.',
    };
  }
}

export async function clearDuressCodeword(): Promise<void> {
  try {
    await Keychain.resetGenericPassword({ service: DURESS_CODEWORD_SERVICE });
  } catch {
    // Best-effort clear
  }
}

/**
 * On-device exact normalized match (never transmitted as a distress signal).
 * A single word difference returns false so normal messages never trigger SOS.
 */
export async function matchesDuressCodeword(input: string): Promise<boolean> {
  const saved = await getDuressCodeword();
  if (!saved) return false;
  return normalizeCodeword(input) === normalizeCodeword(saved);
}
