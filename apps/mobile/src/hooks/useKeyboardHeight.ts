import { useEffect, useState } from 'react';
import { AppState, Keyboard, KeyboardEvent, Platform } from 'react-native';

/**
 * Returns the live soft-keyboard height in dp.
 * Works reliably on Android 15/16 with edgeToEdgeEnabled=true where
 * windowSoftInputMode="adjustResize" no longer resizes RN views automatically.
 *
 * Pair with `behavior={Platform.OS === 'ios' ? 'padding' : undefined}` and apply
 * `Platform.OS === 'android' ? keyboardHeight : 0` to avoid double-padding on iOS.
 */
export function useKeyboardHeight(): number {
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    const showEvent =
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent =
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const onShow = (event: KeyboardEvent) => {
      const nextHeight = Math.max(0, Math.round(event?.endCoordinates?.height ?? 0));
      setKeyboardHeight(nextHeight);
    };
    const onHide = () => {
      setKeyboardHeight(0);
    };

    const showSub = Keyboard.addListener(showEvent, onShow);
    const hideSub = Keyboard.addListener(hideEvent, onHide);
    const appStateSub = AppState.addEventListener('change', nextState => {
      if (nextState === 'background' || nextState === 'inactive') {
        setKeyboardHeight(0);
      }
    });

    return () => {
      showSub.remove();
      hideSub.remove();
      appStateSub.remove();
    };
  }, []);

  return keyboardHeight;
}

export default useKeyboardHeight;
