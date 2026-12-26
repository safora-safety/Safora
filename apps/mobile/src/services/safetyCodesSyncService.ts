import { apiClient } from './apiClient';
import {
  getDuressPin,
  setDuressPin,
} from './duressPinService';
import {
  getDuressCodeword,
  setDuressCodeword,
} from './duressCodewordService';

export interface SyncedSafetyCodes {
  duressPin: string | null;
  duressCodeword: string | null;
}

/**
 * Pulls the user's encrypted safety codes from their account and hydrates
 * the local Keychain cache so reinstalling the app preserves both codes.
 */
export async function syncSafetyCodesFromServer(): Promise<SyncedSafetyCodes> {
  try {
    const res = await apiClient.get<{
      success: boolean;
      duressPin?: string | null;
      duressCodeword?: string | null;
    }>('/users/me/safety-codes', { timeout: 8000 });

    const remotePin =
      typeof res.data?.duressPin === 'string' && res.data.duressPin.length > 0
        ? res.data.duressPin
        : null;
    const remoteCodeword =
      typeof res.data?.duressCodeword === 'string' &&
      res.data.duressCodeword.length > 0
        ? res.data.duressCodeword
        : null;

    const [localPin, localCodeword] = await Promise.all([
      getDuressPin(),
      getDuressCodeword(),
    ]);

    let finalPin = remotePin;
    let finalCodeword = remoteCodeword;
    const backfill: { duressPin?: string; duressCodeword?: string } = {};

    if (remotePin) {
      await setDuressPin(remotePin).catch(() => {});
    } else if (localPin) {
      // Preserve pre-existing local PIN and migrate it to encrypted backup
      finalPin = localPin;
      backfill.duressPin = localPin;
    }

    if (remoteCodeword) {
      await setDuressCodeword(remoteCodeword).catch(() => {});
    } else if (localCodeword) {
      // Preserve pre-existing local codeword and migrate it to encrypted backup
      finalCodeword = localCodeword;
      backfill.duressCodeword = localCodeword;
    }

    if (backfill.duressPin || backfill.duressCodeword) {
      saveSafetyCodesToServer(backfill).catch(() => {});
    }

    return { duressPin: finalPin, duressCodeword: finalCodeword };
  } catch {
    const [localPin, localCodeword] = await Promise.all([
      getDuressPin(),
      getDuressCodeword(),
    ]);
    return { duressPin: localPin, duressCodeword: localCodeword };
  }
}

/**
 * Best-effort encrypted sync to the user's account on save/remove.
 * Local Keychain remains authoritative offline if the network is unavailable.
 */
export async function saveSafetyCodesToServer(input: {
  duressPin?: string | null;
  duressCodeword?: string | null;
}): Promise<boolean> {
  try {
    await apiClient.put('/users/me/safety-codes', input, { timeout: 8000 });
    return true;
  } catch {
    return false;
  }
}
