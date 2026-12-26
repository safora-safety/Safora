import { Platform, Vibration } from 'react-native';

export type SaforaHapticPattern = 'sos' | 'deviation' | 'arrival' | 'checkin';

/**
 * LOC-5: Distinct tactile vibration patterns so accessibility users can
 * distinguish safety event types without looking at the screen.
 * On Android values alternate [wait, vibrate, wait, vibrate...].
 * On iOS RN treats array values as wait intervals between fixed-duration pulses.
 */
export const HAPTIC_PATTERNS: Record<SaforaHapticPattern, number[]> = {
  sos: [0, 180, 90, 180, 90, 350],
  deviation: [0, 250, 120, 250],
  arrival: [0, 80, 60, 80],
  checkin: [0, 140],
};

export const IOS_HAPTIC_PATTERNS: Record<SaforaHapticPattern, number[]> = {
  sos: [0, 200, 200],
  deviation: [0, 350],
  arrival: [0, 180],
  checkin: [0],
};

export function triggerHapticPattern(pattern: SaforaHapticPattern): void {
  const seq =
    Platform.OS === 'ios'
      ? IOS_HAPTIC_PATTERNS[pattern]
      : HAPTIC_PATTERNS[pattern];
  if (!seq) return;
  try {
    Vibration.vibrate(seq, false);
  } catch {
    // Device without vibrator
  }
}

export function cancelHaptic(): void {
  try {
    Vibration.cancel();
  } catch {
    // Device without vibrator
  }
}
