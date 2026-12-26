import { NativeModules, Platform } from 'react-native';
import {
  clearNativeSosConfig,
  getFlavorInfo,
  isGuardModeRunning,
  isVolumeTriggerEnabled,
  mapEligibleSmsContacts,
  openAccessibilitySettings,
  sendEmergencySms,
  setShakeEnabled,
  setSmsSubscriptionId,
  startGuardMode,
  stopGuardMode,
  syncNativeSosConfig,
} from '../src/services/nativeTriggersService';

describe('nativeTriggersService', () => {
  const originalOS = Platform.OS;
  const originalModule = (NativeModules as any).SaforaTriggers;

  afterEach(() => {
    (Platform as any).OS = originalOS;
    (NativeModules as any).SaforaTriggers = originalModule;
    jest.clearAllMocks();
  });

  test('mapEligibleSmsContacts filters helplines, declined/revoked, and invalid IDs/phones', () => {
    const out = mapEligibleSmsContacts([
      { id: 10, phone: '+919876543210', status: 'accepted', priorityTier: 1 },
      { id: 11, phone: '9876543211', status: 'pending', priorityTier: 2 },
      { id: 12, phone: '9876543212', status: 'declined', priorityTier: 1 },
      { id: 13, phone: '9876543213', status: 'revoked', priorityTier: 1 },
      { id: 'police-112', phone: '112', status: 'accepted' },
      { id: 'ambulance-108', phone: '108', status: 'accepted' },
      { id: 'custom-abc', phone: '9876543214', status: 'accepted' },
      { id: 14, phone: '123', status: 'accepted' },
      { id: 15, phone: '9876543215', status: 'accepted', priorityTier: 99 },
    ]);
    expect(out).toEqual([
      { id: 10, phone: '+919876543210', priorityTier: 1 },
      { id: 11, phone: '9876543211', priorityTier: 2 },
      { id: 15, phone: '9876543215', priorityTier: 1 },
    ]);
  });

  test('returns safe defaults when native module is missing', async () => {
    (Platform as any).OS = 'android';
    delete (NativeModules as any).SaforaTriggers;

    expect(await getFlavorInfo()).toEqual({
      flavor: 'unknown',
      smsSupported: false,
      volumeTriggerSupported: false,
    });
    expect(await syncNativeSosConfig({ token: 'tok' })).toBe(false);
    expect(await clearNativeSosConfig()).toBe(false);
    expect(await setSmsSubscriptionId(1)).toBe(false);
    expect(await startGuardMode(false)).toBe(false);
    expect(await stopGuardMode()).toBe(false);
    expect(await setShakeEnabled(true)).toBe(false);
    expect(await isGuardModeRunning()).toBe(false);
    expect(await isVolumeTriggerEnabled()).toBe(false);
    expect(await openAccessibilitySettings()).toBe(false);
    expect(
      await sendEmergencySms('SOS', [{ id: 1, phone: '9876543210' }]),
    ).toEqual([]);
  });

  test('skips native calls on iOS and for guest session tokens', async () => {
    const syncSpy = jest.fn().mockResolvedValue(true);
    (NativeModules as any).SaforaTriggers = {
      syncNativeSosConfig: syncSpy,
      getFlavorInfo: jest.fn().mockResolvedValue({
        flavor: 'apk',
        smsSupported: true,
        volumeTriggerSupported: true,
      }),
    };

    (Platform as any).OS = 'ios';
    expect((await getFlavorInfo()).flavor).toBe('unknown');
    expect(await syncNativeSosConfig({ token: 'real-jwt' })).toBe(false);

    (Platform as any).OS = 'android';
    expect(await syncNativeSosConfig({ token: 'guest-session-token' })).toBe(
      false,
    );
    expect(syncSpy).not.toHaveBeenCalled();
  });

  test('forwards flavor info, config sync (including empty clear), guard controls, SIM slot, and SMS', async () => {
    (Platform as any).OS = 'android';
    const mockMod = {
      getFlavorInfo: jest.fn().mockResolvedValue({
        flavor: 'apk',
        smsSupported: true,
        volumeTriggerSupported: true,
      }),
      syncNativeSosConfig: jest.fn().mockResolvedValue(true),
      clearNativeSosConfig: jest.fn().mockResolvedValue(true),
      setSmsSubscriptionId: jest.fn().mockResolvedValue(true),
      sendEmergencySms: jest
        .fn()
        .mockResolvedValue(
          JSON.stringify([{ contactId: 12, tier: 1, status: 'queued' }]),
        ),
      startGuardMode: jest.fn().mockResolvedValue(true),
      stopGuardMode: jest.fn().mockResolvedValue(true),
      setShakeEnabled: jest.fn().mockResolvedValue(true),
      isGuardModeRunning: jest.fn().mockResolvedValue(true),
      isVolumeTriggerEnabled: jest.fn().mockResolvedValue(true),
      openAccessibilitySettings: jest.fn().mockResolvedValue(true),
    };
    (NativeModules as any).SaforaTriggers = mockMod;

    expect(await getFlavorInfo()).toEqual({
      flavor: 'apk',
      smsSupported: true,
      volumeTriggerSupported: true,
    });
    expect(
      await syncNativeSosConfig({
        token: 'jwt-123',
        userName: 'Asha',
        contacts: [{ id: 12, phone: '+919876543210', priorityTier: 1 }],
      }),
    ).toBe(true);
    expect(mockMod.syncNativeSosConfig).toHaveBeenCalledWith(
      'jwt-123',
      expect.stringContaining('/api'),
      'Asha',
      JSON.stringify([{ id: 12, phone: '+919876543210', priorityTier: 1 }]),
    );

    // Explicitly clearing contacts passes "[]" rather than null
    expect(
      await syncNativeSosConfig({
        token: 'jwt-123',
        contacts: [],
      }),
    ).toBe(true);
    expect(mockMod.syncNativeSosConfig).toHaveBeenLastCalledWith(
      'jwt-123',
      expect.stringContaining('/api'),
      null,
      '[]',
    );

    expect(await setSmsSubscriptionId(3)).toBe(true);
    expect(mockMod.setSmsSubscriptionId).toHaveBeenCalledWith(3);

    const smsRes = await sendEmergencySms(
      'Help!',
      [{ id: 12, phone: '+919876543210', priorityTier: 1 }],
      2,
    );
    // Direct SEND_SMS / background SIM SMS is intentionally disabled
    expect(smsRes).toEqual([]);
    expect(mockMod.sendEmergencySms).not.toHaveBeenCalled();
    expect(await startGuardMode(true)).toBe(true);
    expect(mockMod.startGuardMode).toHaveBeenCalledWith(true);
    expect(await isGuardModeRunning()).toBe(true);
    expect(await isVolumeTriggerEnabled()).toBe(true);
    expect(await openAccessibilitySettings()).toBe(true);
    expect(await setShakeEnabled(false)).toBe(true);
    expect(await stopGuardMode()).toBe(true);
    expect(await clearNativeSosConfig()).toBe(true);
  });

  test('handles malformed SMS JSON and native rejection errors gracefully', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    (Platform as any).OS = 'android';
    (NativeModules as any).SaforaTriggers = {
      sendEmergencySms: jest.fn().mockResolvedValue('not-json'),
      startGuardMode: jest.fn().mockRejectedValue(new Error('GUARD_START_ERROR')),
    };
    expect(
      await sendEmergencySms('Help!', [{ id: 1, phone: '9876543210' }]),
    ).toEqual([]);
    expect(await startGuardMode(false)).toBe(false);
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});
