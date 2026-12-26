import * as Keychain from 'react-native-keychain';

const DURESS_PIN_SERVICE = 'safora_duress_pin';

/**
 * Returns true if the PIN is invalid or trivially guessable:
 * - Non-digit characters or length outside 4–6 digits
 * - All identical digits (e.g. 0000, 1111, 9999, 111111)
 * - Strictly ascending or descending consecutive sequences (e.g. 1234, 4321, 12345, 65432)
 */
export function isTrivialPin(pin: string): boolean {
  if (typeof pin !== 'string' || !/^\d{4,6}$/.test(pin)) {
    return true;
  }

  // Reject all identical digits (e.g., 0000, 9999, 111111)
  if (/^(\d)\1+$/.test(pin)) {
    return true;
  }

  // Reject strictly ascending or descending consecutive digit runs (e.g., 1234, 4321)
  let ascending = true;
  let descending = true;
  for (let i = 1; i < pin.length; i++) {
    const diff = pin.charCodeAt(i) - pin.charCodeAt(i - 1);
    if (diff !== 1) ascending = false;
    if (diff !== -1) descending = false;
  }

  return ascending || descending;
}

export async function getDuressPin(): Promise<string | null> {
  try {
    const creds = await Keychain.getGenericPassword({
      service: DURESS_PIN_SERVICE,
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

export async function setDuressPin(
  pin: string,
): Promise<{ success: boolean; error?: string }> {
  const trimmed = typeof pin === 'string' ? pin.trim() : '';

  if (!/^\d{4,6}$/.test(trimmed)) {
    return {
      success: false,
      error: 'Duress PIN must be 4 to 6 digits (numbers only).',
    };
  }

  if (isTrivialPin(trimmed)) {
    return {
      success: false,
      error:
        'Please avoid trivial PINs such as repeated digits (9999) or sequences (1234, 4321).',
    };
  }

  try {
    const options: Keychain.SetOptions = {
      service: DURESS_PIN_SERVICE,
      ...(Keychain.ACCESSIBLE?.WHEN_UNLOCKED_THIS_DEVICE_ONLY
        ? { accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
        : {}),
    };
    const stored = await Keychain.setGenericPassword(
      'duress_pin',
      trimmed,
      options,
    );
    if (!stored) {
      return {
        success: false,
        error: 'Failed to store duress PIN in device Keychain.',
      };
    }
    return { success: true };
  } catch {
    return {
      success: false,
      error: 'Failed to store duress PIN securely on this device.',
    };
  }
}

export async function clearDuressPin(): Promise<void> {
  try {
    await Keychain.resetGenericPassword({ service: DURESS_PIN_SERVICE });
  } catch {
    // Best-effort cleanup; fail silently if Keychain is unavailable
  }
}
