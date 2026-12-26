import { NativeModules, Platform } from 'react-native';
import { AppLanguage } from '../i18n/translations';
import { RouteStep } from '@safora/shared-types';

interface SaforaTtsNativeModule {
  speak(text: string, lang: string): Promise<boolean>;
  stop(): Promise<boolean>;
  isHeadphonesConnected(): Promise<boolean>;
}

const nativeTts: SaforaTtsNativeModule | undefined =
  Platform.OS === 'android' ? NativeModules.SaforaTts : undefined;

export function isTtsAvailable(): boolean {
  return Boolean(nativeTts && typeof nativeTts.speak === 'function');
}

export async function speakDirection(
  text: string,
  lang: AppLanguage = 'en',
): Promise<boolean> {
  const trimmed = (text || '').trim();
  if (!trimmed || !nativeTts) return false;
  try {
    return await nativeTts.speak(trimmed, lang);
  } catch {
    return false;
  }
}

export async function stopSpeaking(): Promise<void> {
  if (!nativeTts) return;
  try {
    await nativeTts.stop();
  } catch {
    // Safe no-op
  }
}

export async function isHeadphonesConnected(): Promise<boolean> {
  if (!nativeTts || typeof nativeTts.isHeadphonesConnected !== 'function') {
    return false;
  }
  try {
    return Boolean(await nativeTts.isHeadphonesConnected());
  } catch {
    return false;
  }
}

export function formatVoiceInstruction(
  step: RouteStep,
  distanceM: number,
  lang: AppLanguage = 'en',
): string {
  const base = (step.instruction || '').trim();
  if (!base) return '';
  if (step.maneuver === 'arrive' && distanceM <= 15) {
    return lang === 'hi' ? 'आप अपने गंतव्य पर पहुँच गए हैं।' : base;
  }
  const rounded = distanceM >= 100 ? Math.round(distanceM / 10) * 10 : Math.round(distanceM);
  if (rounded <= 12) {
    return base;
  }
  return lang === 'hi' ? `${rounded} मीटर में, ${base}` : `In ${rounded} meters, ${base}`;
}
