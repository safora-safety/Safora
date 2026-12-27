import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from './apiClient';
import {
  clearDuressPin,
  getDuressPin,
  setDuressPin,
} from './duressPinService';
import {
  clearDuressCodeword,
  getDuressCodeword,
  setDuressCodeword,
} from './duressCodewordService';

export const SAFETY_CODES_OWNER_KEY = '@safora_safety_codes_owner_id';
export const SAFETY_CODES_DIRTY_KEY = '@safora_safety_codes_dirty';

export interface SyncedSafetyCodes {
  duressPin: string | null;
  duressCodeword: string | null;
}

export interface DirtySafetyCodesPatch {
  duressPin?: string | null;
  duressCodeword?: string | null;
}

export async function getSafetyCodesOwnerId(): Promise<string | null> {
  try {
    const val = await AsyncStorage.getItem(SAFETY_CODES_OWNER_KEY);
    return val && val.length > 0 ? val : null;
  } catch {
    return null;
  }
}

export async function setSafetyCodesOwnerId(
  userId: string | number,
): Promise<void> {
  try {
    await AsyncStorage.setItem(SAFETY_CODES_OWNER_KEY, String(userId));
  } catch {
    // Non-fatal
  }
}

export async function getSafetyCodesDirty(): Promise<DirtySafetyCodesPatch | null> {
  try {
    const raw = await AsyncStorage.getItem(SAFETY_CODES_DIRTY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const patch: DirtySafetyCodesPatch = {};
    if ('duressPin' in parsed) patch.duressPin = parsed.duressPin ?? null;
    if ('duressCodeword' in parsed) {
      patch.duressCodeword = parsed.duressCodeword ?? null;
    }
    return Object.keys(patch).length > 0 ? patch : null;
  } catch {
    return null;
  }
}

const dirtyKeyRevisions: Record<keyof DirtySafetyCodesPatch, number> = {
  duressPin: 0,
  duressCodeword: 0,
};

function snapshotDirtyRevisions(
  patch: DirtySafetyCodesPatch,
): Partial<Record<keyof DirtySafetyCodesPatch, number>> {
  const snap: Partial<Record<keyof DirtySafetyCodesPatch, number>> = {};
  if ('duressPin' in patch) snap.duressPin = dirtyKeyRevisions.duressPin;
  if ('duressCodeword' in patch) {
    snap.duressCodeword = dirtyKeyRevisions.duressCodeword;
  }
  return snap;
}

function bumpDirtyRevisions(
  patch: DirtySafetyCodesPatch,
): Partial<Record<keyof DirtySafetyCodesPatch, number>> {
  const snap: Partial<Record<keyof DirtySafetyCodesPatch, number>> = {};
  if ('duressPin' in patch) {
    dirtyKeyRevisions.duressPin += 1;
    snap.duressPin = dirtyKeyRevisions.duressPin;
  }
  if ('duressCodeword' in patch) {
    dirtyKeyRevisions.duressCodeword += 1;
    snap.duressCodeword = dirtyKeyRevisions.duressCodeword;
  }
  return snap;
}

async function clearDirtyKeysIfUnchanged(
  sentPatch: DirtySafetyCodesPatch,
  sentRevisions: Partial<Record<keyof DirtySafetyCodesPatch, number>>,
  requireValueMatch: boolean,
): Promise<DirtySafetyCodesPatch | null> {
  const existingDirty = await getSafetyCodesDirty();
  if (!existingDirty) return null;

  const remaining: DirtySafetyCodesPatch = { ...existingDirty };
  for (const key of ['duressPin', 'duressCodeword'] as const) {
    if (!(key in sentPatch)) continue;
    const revMatches = sentRevisions[key] === dirtyKeyRevisions[key];
    const valMatches = !requireValueMatch || existingDirty[key] === sentPatch[key];
    if (revMatches && valMatches) {
      delete remaining[key];
    }
  }

  if (Object.keys(remaining).length === 0) {
    await clearSafetyCodesDirty();
    return null;
  }

  await AsyncStorage.setItem(
    SAFETY_CODES_DIRTY_KEY,
    JSON.stringify(remaining),
  );
  return remaining;
}

export async function markSafetyCodesDirty(
  patch: DirtySafetyCodesPatch,
): Promise<void> {
  bumpDirtyRevisions(patch);
  try {
    const existing = (await getSafetyCodesDirty()) || {};
    const merged: DirtySafetyCodesPatch = { ...existing, ...patch };
    await AsyncStorage.setItem(SAFETY_CODES_DIRTY_KEY, JSON.stringify(merged));
  } catch {
    // Non-fatal
  }
}

export async function clearSafetyCodesDirty(): Promise<void> {
  try {
    await AsyncStorage.removeItem(SAFETY_CODES_DIRTY_KEY);
  } catch {
    // Non-fatal
  }
}

export async function clearSafetyCodesOwnerAndData(): Promise<void> {
  await Promise.allSettled([
    clearDuressPin(),
    clearDuressCodeword(),
    AsyncStorage.removeItem(SAFETY_CODES_DIRTY_KEY),
    AsyncStorage.removeItem(SAFETY_CODES_OWNER_KEY),
  ]);
}

/**
 * Pulls the user's encrypted safety codes from their account and hydrates
 * the local Keychain cache so reinstalling the app preserves both codes.
 * Any offline dirty edits/deletions are flushed BEFORE pulling remote so
 * offline changes are never overwritten or resurrected.
 */
export async function syncSafetyCodesFromServer(): Promise<SyncedSafetyCodes> {
  const dirtyPatch = await getSafetyCodesDirty();
  if (dirtyPatch) {
    const sentRevisions = snapshotDirtyRevisions(dirtyPatch);
    try {
      await apiClient.put('/users/me/safety-codes', dirtyPatch, {
        timeout: 8000,
      });
      const remaining = await clearDirtyKeysIfUnchanged(
        dirtyPatch,
        sentRevisions,
        true,
      );
      if (remaining) {
        // Concurrent edit or deletion happened while PUT was in flight; keep local state authoritative
        const [localPin, localCodeword] = await Promise.all([
          getDuressPin(),
          getDuressCodeword(),
        ]);
        return { duressPin: localPin, duressCodeword: localCodeword };
      }
    } catch {
      // Offline / failed flush: keep local edits authoritative and skip remote overwrite
      const [localPin, localCodeword] = await Promise.all([
        getDuressPin(),
        getDuressCodeword(),
      ]);
      return { duressPin: localPin, duressCodeword: localCodeword };
    }
  }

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
    const backfill: DirtySafetyCodesPatch = {};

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
 * Marks the change dirty when offline so the next sync flushes it before pulling.
 */
export async function saveSafetyCodesToServer(
  input: DirtySafetyCodesPatch,
): Promise<boolean> {
  const sentRevisions = bumpDirtyRevisions(input);
  try {
    await apiClient.put('/users/me/safety-codes', input, { timeout: 8000 });
    await clearDirtyKeysIfUnchanged(input, sentRevisions, false);
    return true;
  } catch {
    const latestInput: DirtySafetyCodesPatch = {};
    for (const key of ['duressPin', 'duressCodeword'] as const) {
      if (key in input && sentRevisions[key] === dirtyKeyRevisions[key]) {
        latestInput[key] = input[key];
      }
    }
    if (Object.keys(latestInput).length > 0) {
      await markSafetyCodesDirty(latestInput);
    }
    return false;
  }
}
