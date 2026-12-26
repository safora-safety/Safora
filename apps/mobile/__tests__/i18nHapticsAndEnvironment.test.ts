import { Platform, Vibration } from 'react-native';
import { getSupportedLanguages, t } from '../src/i18n/translations';
import {
  cancelHaptic,
  HAPTIC_PATTERNS,
  IOS_HAPTIC_PATTERNS,
  triggerHapticPattern,
} from '../src/utils/haptics';
import { EnvironmentService } from '../src/services/environmentService';
import { formatVoiceInstruction } from '../src/services/ttsService';
import { apiClient } from '../src/services/apiClient';

describe('V2 Phase 8 — i18n (LOC-1), Haptics (LOC-5) & EnvironmentService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('translates EN/HI strings, falls back gracefully, and blocks prototype keys', () => {
    expect(t('sos_title', 'en')).toBe('Emergency SOS');
    expect(t('sos_title', 'hi')).toBe('आपातकालीन SOS');
    expect(t('unknown_key', 'hi')).toBe('unknown_key');
    expect(t('toString', 'en')).toBe('toString');
    expect(t('__proto__', 'hi')).toBe('__proto__');
    expect(getSupportedLanguages().map(l => l.code)).toEqual(['en', 'hi']);
  });

  test('provides distinct tactile vibration patterns for Android & iOS and cancel helper', () => {
    const vibSpy = jest.spyOn(Vibration, 'vibrate').mockImplementation(() => {});
    const cancelSpy = jest
      .spyOn(Vibration, 'cancel')
      .mockImplementation(() => {});
    expect(HAPTIC_PATTERNS.sos).not.toEqual(HAPTIC_PATTERNS.deviation);
    expect(HAPTIC_PATTERNS.deviation).not.toEqual(HAPTIC_PATTERNS.arrival);
    expect(HAPTIC_PATTERNS.arrival).not.toEqual(HAPTIC_PATTERNS.checkin);

    const origOS = Platform.OS;
    try {
      (Platform as any).OS = 'android';
      triggerHapticPattern('arrival');
      expect(vibSpy).toHaveBeenLastCalledWith(HAPTIC_PATTERNS.arrival, false);
      triggerHapticPattern('checkin');
      expect(vibSpy).toHaveBeenLastCalledWith(HAPTIC_PATTERNS.checkin, false);

      (Platform as any).OS = 'ios';
      triggerHapticPattern('arrival');
      expect(vibSpy).toHaveBeenLastCalledWith(
        IOS_HAPTIC_PATTERNS.arrival,
        false,
      );
      triggerHapticPattern('sos');
      expect(vibSpy).toHaveBeenLastCalledWith(IOS_HAPTIC_PATTERNS.sos, false);
    } finally {
      (Platform as any).OS = origOS;
    }

    cancelHaptic();
    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });

  test('EnvironmentService passes Axios params, guards NaN, and returns data on success', async () => {
    const getSpy = jest
      .spyOn(apiClient, 'get')
      .mockResolvedValueOnce({
        data: { success: true, available: true, weather: { conditionLabel: 'Clear' } },
      } as any)
      .mockResolvedValueOnce({
        data: { success: true, advisories: [{ id: 1, headline: 'Advisory' }] },
      } as any)
      .mockResolvedValueOnce({
        data: {
          success: true,
          places: [{ id: 2, name: 'Hospital' }],
          safeStops: [{ id: 3, name: 'Safe Stop' }],
        },
      } as any);

    expect(await EnvironmentService.getWeather(NaN, 78.03)).toBeNull();
    expect(
      await EnvironmentService.getNearbySafePlaces(30.31, Infinity),
    ).toEqual({ places: [], safeStops: [] });
    expect(getSpy).not.toHaveBeenCalled();

    const weather = await EnvironmentService.getWeather(30.3165, 78.0322);
    expect(weather?.conditionLabel).toBe('Clear');
    expect(getSpy).toHaveBeenCalledWith('/weather', {
      params: { lat: 30.317, lng: 78.032 },
      timeout: 6000,
    });

    const advisories = await EnvironmentService.getAdvisories();
    expect(advisories).toHaveLength(1);

    const nearby = await EnvironmentService.getNearbySafePlaces(30.31, 78.03, 1500);
    expect(nearby.places).toHaveLength(1);
    expect(nearby.safeStops).toHaveLength(1);
    expect(getSpy).toHaveBeenCalledWith('/safe-places/nearby', {
      params: { lat: 30.31, lng: 78.03, radius: 1500 },
      timeout: 8000,
    });
  });

  test('EnvironmentService fails softly on network errors', async () => {
    const origFetch = (globalThis as any).fetch;
    (globalThis as any).fetch = jest
      .fn()
      .mockRejectedValue(new Error('offline'));
    try {
      jest.spyOn(apiClient, 'get').mockRejectedValue(new Error('offline'));
      expect(await EnvironmentService.getWeather(30.31, 78.03)).toBeNull();
      expect(await EnvironmentService.getAdvisories()).toEqual([]);
      expect(await EnvironmentService.getNearbySafePlaces(30.31, 78.03)).toEqual({
        places: [],
        safeStops: [],
      });
    } finally {
      (globalThis as any).fetch = origFetch;
    }
  });

  test('EnvironmentService falls back to Open-Meteo when backend weather fails', async () => {
    const origFetch = (globalThis as any).fetch;
    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        current: {
          temperature_2m: 22.5,
          precipitation: 0,
          wind_speed_10m: 8.2,
          weather_code: 0,
        },
      }),
    });
    (globalThis as any).fetch = mockFetch;
    try {
      jest.spyOn(apiClient, 'get').mockRejectedValueOnce(new Error('timeout'));
      const weather = await EnvironmentService.getWeather(30.3165, 78.0322);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(weather).toMatchObject({
        temperatureC: 22.5,
        windSpeedKmh: 8.2,
        weatherCode: 0,
        conditionLabel: 'Clear',
      });
    } finally {
      (globalThis as any).fetch = origFetch;
    }
  });

  test('formatVoiceInstruction produces clean EN/HI spoken turn prompts', () => {
    const turn = {
      instruction: 'Turn left onto Rajpur Road',
      distanceM: 124,
      durationS: 90,
      maneuver: 'turn-left',
      pointIndex: 3,
    };
    expect(formatVoiceInstruction(turn, 124, 'en')).toBe(
      'In 120 meters, Turn left onto Rajpur Road',
    );
    expect(formatVoiceInstruction(turn, 124, 'hi')).toBe(
      '120 मीटर में, Turn left onto Rajpur Road',
    );
    expect(
      formatVoiceInstruction(
        { ...turn, maneuver: 'arrive', instruction: 'You have arrived' },
        5,
        'hi',
      ),
    ).toBe('आप अपने गंतव्य पर पहुँच गए हैं।');
  });
});
