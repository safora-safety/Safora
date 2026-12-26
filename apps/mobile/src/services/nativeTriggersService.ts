import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { API_BASE_URL } from './apiClient';
import { SosService } from './sosService';

export interface NativeFlavorInfo {
  flavor: 'apk' | 'play' | 'unknown';
  smsSupported: boolean;
  volumeTriggerSupported: boolean;
}

export interface NativeSosContact {
  id: number;
  phone: string;
  priorityTier?: 1 | 2 | 3;
}

interface SaforaTriggersNative {
  getFlavorInfo(): Promise<NativeFlavorInfo>;
  syncNativeSosConfig(
    token: string,
    apiBaseUrl: string | null,
    userName: string | null,
    contactsJson: string | null,
  ): Promise<boolean>;
  clearNativeSosConfig(): Promise<boolean>;
  setSmsSubscriptionId(subId: number): Promise<boolean>;
  sendEmergencySms(
    message: string,
    contactsJson: string,
    subscriptionId: number,
  ): Promise<string>;
  startGuardMode(shakeEnabled: boolean): Promise<boolean>;
  stopGuardMode(): Promise<boolean>;
  setShakeEnabled(enabled: boolean): Promise<boolean>;
  isGuardModeRunning(): Promise<boolean>;
  isVolumeTriggerEnabled(): Promise<boolean>;
  openAccessibilitySettings(): Promise<boolean>;
}

const DEFAULT_FLAVOR_INFO: NativeFlavorInfo = {
  flavor: 'unknown',
  smsSupported: false,
  volumeTriggerSupported: false,
};

function getNativeModule(): SaforaTriggersNative | null {
  if (Platform.OS !== 'android') return null;
  const mod = (NativeModules as any)?.SaforaTriggers;
  return mod ? (mod as SaforaTriggersNative) : null;
}

/**
 * Filter trusted contacts eligible for native emergency SMS:
 * excludes helplines, invalid phones/IDs, and explicitly declined/revoked guardians.
 */
export function mapEligibleSmsContacts(
  contacts: Array<{
    id: string | number;
    phone?: string;
    status?: string;
    priorityTier?: number;
  }>,
): NativeSosContact[] {
  return contacts
    .filter(c => {
      const idStr = String(c.id);
      if (idStr.startsWith('police-') || idStr.startsWith('ambulance-')) {
        return false;
      }
      if (c.status === 'declined' || c.status === 'revoked') {
        return false;
      }
      return typeof c.phone === 'string' && c.phone.trim().length >= 7;
    })
    .map(c => ({
      id: Number(c.id),
      phone: (c.phone as string).trim(),
      priorityTier: (c.priorityTier === 2
        ? 2
        : c.priorityTier === 3
          ? 3
          : 1) as 1 | 2 | 3,
    }))
    .filter(c => Number.isFinite(c.id) && c.id > 0);
}

export async function getFlavorInfo(): Promise<NativeFlavorInfo> {
  const mod = getNativeModule();
  if (!mod?.getFlavorInfo) return DEFAULT_FLAVOR_INFO;
  try {
    const info = await mod.getFlavorInfo();
    if (!info || typeof info !== 'object') return DEFAULT_FLAVOR_INFO;
    return {
      flavor:
        info.flavor === 'apk' || info.flavor === 'play'
          ? info.flavor
          : 'unknown',
      smsSupported: Boolean(info.smsSupported),
      volumeTriggerSupported: Boolean(info.volumeTriggerSupported),
    };
  } catch (err) {
    console.warn('[NativeTriggers] getFlavorInfo failed:', err);
    return DEFAULT_FLAVOR_INFO;
  }
}

export async function syncNativeSosConfig(params: {
  token: string;
  apiBaseUrl?: string | null;
  userName?: string | null;
  contacts?: NativeSosContact[] | null;
}): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod?.syncNativeSosConfig) return false;
  if (!params.token || params.token === 'guest-session-token') return false;
  try {
    const contactsJson = Array.isArray(params.contacts)
      ? JSON.stringify(params.contacts)
      : null;
    return Boolean(
      await mod.syncNativeSosConfig(
        params.token,
        params.apiBaseUrl ?? API_BASE_URL,
        params.userName ?? null,
        contactsJson,
      ),
    );
  } catch (err) {
    console.warn('[NativeTriggers] syncNativeSosConfig failed:', err);
    return false;
  }
}

export async function syncContactsToNativeStore(params: {
  token: string;
  userName?: string | null;
}): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod?.syncNativeSosConfig) return false;
  if (!params.token || params.token === 'guest-session-token') return false;
  try {
    const contacts = await SosService.getContacts();
    const mapped = mapEligibleSmsContacts(contacts);
    return await syncNativeSosConfig({
      token: params.token,
      apiBaseUrl: API_BASE_URL,
      userName: params.userName ?? null,
      contacts: mapped,
    });
  } catch (err) {
    console.warn('[NativeTriggers] syncContactsToNativeStore failed:', err);
    return false;
  }
}

export async function clearNativeSosConfig(): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod?.clearNativeSosConfig) return false;
  try {
    return Boolean(await mod.clearNativeSosConfig());
  } catch (err) {
    console.warn('[NativeTriggers] clearNativeSosConfig failed:', err);
    return false;
  }
}

export async function setSmsSubscriptionId(subId: number): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod?.setSmsSubscriptionId) return false;
  try {
    return Boolean(await mod.setSmsSubscriptionId(subId));
  } catch (err) {
    console.warn('[NativeTriggers] setSmsSubscriptionId failed:', err);
    return false;
  }
}

export async function hasSmsPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    return await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.SEND_SMS);
  } catch {
    return false;
  }
}

export async function requestSmsPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.SEND_SMS,
      {
        title: 'Emergency SMS Permission',
        message:
          'Safora uses your SIM to send emergency SOS text messages with your location to your guardians when you have no internet.',
        buttonPositive: 'Allow',
        buttonNegative: 'Not Now',
      },
    );
    return result === PermissionsAndroid.RESULTS.GRANTED;
  } catch (err) {
    console.warn('[NativeTriggers] requestSmsPermission failed:', err);
    return false;
  }
}

export interface NativeSmsResult {
  contactId?: number;
  tier?: 1 | 2 | 3;
  status: 'queued' | 'sent' | 'failed';
  error?: string;
}

export async function sendEmergencySms(
  message: string,
  contacts: NativeSosContact[],
  subscriptionId = -1,
): Promise<NativeSmsResult[]> {
  const mod = getNativeModule();
  if (!mod?.sendEmergencySms || contacts.length === 0) return [];
  try {
    const raw = await mod.sendEmergencySms(
      message,
      JSON.stringify(contacts),
      subscriptionId,
    );
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn('[NativeTriggers] sendEmergencySms failed:', err);
    return [];
  }
}

export async function startGuardMode(shakeEnabled: boolean): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod?.startGuardMode) return false;
  try {
    return Boolean(await mod.startGuardMode(shakeEnabled));
  } catch (err) {
    console.warn('[NativeTriggers] startGuardMode failed:', err);
    return false;
  }
}

export async function stopGuardMode(): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod?.stopGuardMode) return false;
  try {
    return Boolean(await mod.stopGuardMode());
  } catch (err) {
    console.warn('[NativeTriggers] stopGuardMode failed:', err);
    return false;
  }
}

export async function setShakeEnabled(enabled: boolean): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod?.setShakeEnabled) return false;
  try {
    return Boolean(await mod.setShakeEnabled(enabled));
  } catch (err) {
    console.warn('[NativeTriggers] setShakeEnabled failed:', err);
    return false;
  }
}

export async function isGuardModeRunning(): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod?.isGuardModeRunning) return false;
  try {
    return Boolean(await mod.isGuardModeRunning());
  } catch (err) {
    console.warn('[NativeTriggers] isGuardModeRunning failed:', err);
    return false;
  }
}

export async function isVolumeTriggerEnabled(): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod?.isVolumeTriggerEnabled) return false;
  try {
    return Boolean(await mod.isVolumeTriggerEnabled());
  } catch (err) {
    console.warn('[NativeTriggers] isVolumeTriggerEnabled failed:', err);
    return false;
  }
}

export async function openAccessibilitySettings(): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod?.openAccessibilitySettings) return false;
  try {
    return Boolean(await mod.openAccessibilitySettings());
  } catch (err) {
    console.warn('[NativeTriggers] openAccessibilitySettings failed:', err);
    return false;
  }
}
