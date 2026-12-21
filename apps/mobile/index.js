/**
 * @format
 */

import { AppRegistry } from 'react-native';
import {
  getMessaging,
  setBackgroundMessageHandler,
} from '@react-native-firebase/messaging';
import App from './App';
import { name as appName } from './app.json';

// Background handler for emergency push alerts (RN Firebase v26 modular with safe fallback)
try {
  const messagingInstance = getMessaging();
  if (typeof setBackgroundMessageHandler === 'function') {
    setBackgroundMessageHandler(messagingInstance, async remoteMessage => {
      console.log('[FCM] Message handled in the background:', remoteMessage);
    });
  } else if (typeof messagingInstance?.setBackgroundMessageHandler === 'function') {
    messagingInstance.setBackgroundMessageHandler(async remoteMessage => {
      console.log('[FCM] Message handled in the background:', remoteMessage);
    });
  }
} catch (err) {
  console.warn('[FCM] Failed to register background handler:', err);
}

AppRegistry.registerComponent(appName, () => App);
