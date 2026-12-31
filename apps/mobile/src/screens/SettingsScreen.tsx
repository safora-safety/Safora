import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Switch,
  StatusBar,
  Alert,
  AppState,
  Linking,
  Modal,
  NativeModules,
  PermissionsAndroid,
  Platform,
  TextInput,
  ActivityIndicator,
  KeyboardAvoidingView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme } from '../theme/ThemeContext';
import { useAuthStore } from '../store/authStore';
import { AuthService } from '../services/authService';
import { formatDeletionDate } from '../utils/avatarPicker';
import { ChangePasswordModal } from '../components/profile/ChangePasswordModal';
import { ReportProblemModal } from '../components/settings/ReportProblemModal';
import { AudioRecorderService } from '../services/audioRecorderService';
import { useJourneyStore } from '../store/journeyStore';
import {
  getDuressPin,
  setDuressPin,
  clearDuressPin,
} from '../services/duressPinService';
import {
  getDuressCodeword,
  setDuressCodeword,
  clearDuressCodeword,
} from '../services/duressCodewordService';
import {
  markSafetyCodesDirty,
  saveSafetyCodesToServer,
  syncSafetyCodesFromServer,
} from '../services/safetyCodesSyncService';
import {
  BatteryOptimizationService,
  DeviceInfo,
} from '../services/batteryOptimizationService';
import {
  getFlavorInfo,
  isGuardModeRunning,
  isQuickSosButtonEnabled,
  isVolumeTriggerEnabled,
  NativeFlavorInfo,
  openAccessibilitySettings,
  setShakeEnabled as setNativeShakeEnabled,
  startGuardMode,
  stopGuardMode,
  syncNativeSosConfig,
} from '../services/nativeTriggersService';
import {
  AppLanguage,
  getSupportedLanguages,
  t,
} from '../i18n/translations';
import { useLanguage } from '../i18n/LanguageContext';
import { Feather, FontAwesome5 } from '../components/common/Icon';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';

interface SettingsScreenProps {
  navigation: any;
  route?: {
    params?: {
      openSupportReports?: boolean;
      supportNavSeq?: number;
    };
  };
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  navigation,
  route,
}) => {
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const topInset = Math.max(
    insets.top,
    Platform.OS === 'android' ? StatusBar.currentHeight || 28 : 0,
  );
  const { colors, isDark, themeMode, setThemeMode } = useTheme();
  const { setLanguage: setContextLanguage } = useLanguage();
  const { user, isGuest, logout, setUser } = useAuthStore();

  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteConfirmEmail, setDeleteConfirmEmail] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [isSavingDuressPin, setIsSavingDuressPin] = useState(false);
  const [isSavingCodeword, setIsSavingCodeword] = useState(false);
  const [isLoggingOutAll, setIsLoggingOutAll] = useState(false);
  const [isCancellingDeletion, setIsCancellingDeletion] = useState(false);
  const [hasDuressPin, setHasDuressPin] = useState(false);
  const [savedDuressPin, setSavedDuressPin] = useState<string | null>(null);
  const [revealDuressPin, setRevealDuressPin] = useState(false);
  const [showDuressPinModal, setShowDuressPinModal] = useState(false);
  const [duressPinInput, setDuressPinInput] = useState('');
  const [duressPinError, setDuressPinError] = useState<string | null>(null);
  const [hasDuressCodeword, setHasDuressCodeword] = useState(false);
  const [savedCodeword, setSavedCodeword] = useState<string | null>(null);
  const [revealCodeword, setRevealCodeword] = useState(false);
  const [showCodewordModal, setShowCodewordModal] = useState(false);
  const [codewordInput, setCodewordInput] = useState('');
  const [codewordError, setCodewordError] = useState<string | null>(null);
  const [hapticSos, setHapticSos] = useState(true);
  const [loudSiren, setLoudSiren] = useState(false);
  const [sosCountdown, setSosCountdown] = useState(true);
  const [highAccuracyGps, setHighAccuracyGps] = useState(true);
  const [hazardAlerts, setHazardAlerts] = useState(true);
  const [reachedNotification, setReachedNotification] = useState(true);
  const [micGranted, setMicGranted] = useState(false);

  // Native Triggers (Phase 5: Guard Mode, Shake, Volume Pattern, Flavor Info)
  const [flavorInfo, setFlavorInfo] = useState<NativeFlavorInfo>({
    flavor: 'unknown',
    smsSupported: false,
    volumeTriggerSupported: false,
  });
  const [guardModeEnabled, setGuardModeEnabled] = useState(false);
  const [shakeTriggerEnabled, setShakeTriggerEnabled] = useState(false);
  const [volumeTriggerEnabled, setVolumeTriggerEnabled] = useState(false);
  const [quickSosButtonEnabled, setQuickSosButtonEnabled] = useState(false);
  const [appLanguage, setAppLanguage] = useState<AppLanguage>('en');
  const [showVisibilityModal, setShowVisibilityModal] = useState(false);
  const [visibilityLoading, setVisibilityLoading] = useState(false);
  const [visibilityData, setVisibilityData] = useState<any | null>(null);
  const [visibilityError, setVisibilityError] = useState<string | null>(null);
  const [isRunningSafeExit, setIsRunningSafeExit] = useState(false);

  // OEM Battery Optimization Status & Guide
  const [isBatteryUnrestricted, setIsBatteryUnrestricted] = useState(false);
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  const [showBatteryGuideModal, setShowBatteryGuideModal] = useState(false);
  const [showReportProblemModal, setShowReportProblemModal] = useState(false);
  const [reportModalInitialTab, setReportModalInitialTab] = useState<
    'new' | 'mine'
  >('new');
  const batteryTimersRef = useRef<any[]>([]);

  useEffect(() => {
    if (route?.params?.openSupportReports) {
      setReportModalInitialTab('mine');
      setShowReportProblemModal(true);
    }
  }, [route?.params?.openSupportReports, route?.params?.supportNavSeq]);

  useEffect(() => {
    return () => {
      batteryTimersRef.current.forEach(t => clearTimeout(t));
      batteryTimersRef.current = [];
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    AudioRecorderService.isPermissionGranted().then(v => {
      if (!cancelled) setMicGranted(v);
    });
    BatteryOptimizationService.isIgnoringBatteryOptimizations().then(v => {
      if (!cancelled) setIsBatteryUnrestricted(v);
    });
    BatteryOptimizationService.getDeviceInfo().then(info => {
      if (!cancelled) setDeviceInfo(info);
    });
    getDuressPin()
      .then(pin => {
        if (!cancelled) {
          setSavedDuressPin(pin);
          setHasDuressPin(Boolean(pin));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSavedDuressPin(null);
          setHasDuressPin(false);
        }
      });
    getDuressCodeword()
      .then(cw => {
        if (!cancelled) {
          setSavedCodeword(cw);
          setHasDuressCodeword(Boolean(cw));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSavedCodeword(null);
          setHasDuressCodeword(false);
        }
      });

    if (user && !isGuest) {
      syncSafetyCodesFromServer()
        .then(synced => {
          if (cancelled) return;
          setSavedDuressPin(synced.duressPin);
          setHasDuressPin(Boolean(synced.duressPin));
          setSavedCodeword(synced.duressCodeword);
          setHasDuressCodeword(Boolean(synced.duressCodeword));
        })
        .catch(() => {});
    }

    const refreshNativeStatuses = () => {
      if (Platform.OS !== 'android') return;
      BatteryOptimizationService.isIgnoringBatteryOptimizations().then(v => {
        if (!cancelled) setIsBatteryUnrestricted(v);
      });
      getFlavorInfo().then(info => {
        if (cancelled) return;
        setFlavorInfo(info);
        if (info.volumeTriggerSupported) {
          isVolumeTriggerEnabled().then(v => {
            if (!cancelled) setVolumeTriggerEnabled(v);
          });
          isQuickSosButtonEnabled().then(v => {
            if (!cancelled) setQuickSosButtonEnabled(v);
          });
        }
      });
      isGuardModeRunning().then(v => {
        if (!cancelled) setGuardModeEnabled(v);
      });
      AudioRecorderService.isPermissionGranted()
        .then(v => {
          if (!cancelled) setMicGranted(v);
        })
        .catch(() => {});
      AsyncStorage.getItem('@safora_pref_shake_trigger')
        .then(v => {
          if (!cancelled && v !== null) setShakeTriggerEnabled(v === 'true');
        })
        .catch(() => {});
    };

    refreshNativeStatuses();

    const sub = AppState.addEventListener('change', nextState => {
      if (nextState === 'active') {
        refreshNativeStatuses();
      }
    });

    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [user?.id]);

  const handleOpenDuressPinModal = () => {
    if (isGuest) {
      Alert.alert(
        'Feature Locked in Guest Mode',
        'Please sign in or create a verified citizen account to configure a Calculator Duress PIN.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Sign In / Switch Account',
            onPress: () => navigation.navigate('AccountSelect'),
          },
        ],
      );
      return;
    }
    setDuressPinInput('');
    setDuressPinError(null);
    setRevealDuressPin(false);
    setShowDuressPinModal(true);
  };

  const handleSaveDuressPin = async () => {
    if (isSavingDuressPin) return;
    setIsSavingDuressPin(true);
    try {
      setDuressPinError(null);
      const trimmed = duressPinInput.trim();
      const result = await setDuressPin(trimmed);
      if (!result.success) {
        setDuressPinError(result.error || 'Invalid duress PIN.');
        return;
      }
      setSavedDuressPin(trimmed);
      setHasDuressPin(true);
      setShowDuressPinModal(false);
      setDuressPinInput('');
      const synced = await saveSafetyCodesToServer({ duressPin: trimmed });
      if (!synced) {
        await markSafetyCodesDirty({ duressPin: trimmed });
      }
      Alert.alert(
        'Duress PIN Saved',
        synced
          ? 'Your Calculator Duress PIN is saved locally and backed up encrypted to your account (restores automatically on reinstall).'
          : 'Your Calculator Duress PIN is saved locally. It will sync once you are back online.',
      );
    } finally {
      setIsSavingDuressPin(false);
    }
  };

  const handleRemoveDuressPin = () => {
    Alert.alert(
      'Remove Duress PIN?',
      'Without a configured PIN, the Calculator decoy will behave strictly as a normal calculator and will not trigger silent SOS.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove PIN',
          style: 'destructive',
          onPress: async () => {
            await clearDuressPin();
            const synced = await saveSafetyCodesToServer({ duressPin: null });
            if (!synced) {
              await markSafetyCodesDirty({ duressPin: null });
            }
            setSavedDuressPin(null);
            setHasDuressPin(false);
            setShowDuressPinModal(false);
            setDuressPinInput('');
            setDuressPinError(null);
          },
        },
      ],
    );
  };

  const handleOpenCodewordModal = () => {
    if (!user || isGuest) {
      Alert.alert(
        'Sign In Required',
        'Please sign in to configure an on-device Chat Duress Codeword.',
      );
      return;
    }
    setCodewordInput('');
    setCodewordError(null);
    setRevealCodeword(false);
    setShowCodewordModal(true);
  };

  const handleSaveCodeword = async () => {
    if (isSavingCodeword) return;
    setIsSavingCodeword(true);
    try {
      setCodewordError(null);
      const normalized = codewordInput.trim().toLowerCase().replace(/\s+/g, ' ');
      const res = await setDuressCodeword(codewordInput);
      if (!res.success) {
        setCodewordError(res.error || 'Invalid codeword phrase.');
        return;
      }
      const localSaved = await getDuressCodeword();
      setSavedCodeword(localSaved || normalized);
      setHasDuressCodeword(true);
      setShowCodewordModal(false);
      setCodewordInput('');
      const synced = await saveSafetyCodesToServer({
        duressCodeword: localSaved || normalized,
      });
      if (!synced) {
        await markSafetyCodesDirty({
          duressCodeword: localSaved || normalized,
        });
      }
      Alert.alert(
        'Chat Codeword Saved',
        synced
          ? 'Typing this exact phrase in any Safora chat triggers silent SOS. It is backed up encrypted to your account (restores automatically on reinstall).'
          : 'Saved locally on this device. It will sync once you are back online.',
      );
    } finally {
      setIsSavingCodeword(false);
    }
  };

  const handleRemoveCodeword = () => {
    Alert.alert(
      'Remove Chat Codeword?',
      'Without a configured codeword, typing phrases in chat will not trigger silent SOS.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove Codeword',
          style: 'destructive',
          onPress: async () => {
            await clearDuressCodeword();
            const synced = await saveSafetyCodesToServer({
              duressCodeword: null,
            });
            if (!synced) {
              await markSafetyCodesDirty({ duressCodeword: null });
            }
            setSavedCodeword(null);
            setHasDuressCodeword(false);
            setShowCodewordModal(false);
            setCodewordInput('');
            setCodewordError(null);
          },
        },
      ],
    );
  };

  const handleRequestBatteryExemption = async () => {
    const success =
      await BatteryOptimizationService.requestIgnoreBatteryOptimizations();
    if (success) {
      const t = setTimeout(async () => {
        const unrestricted =
          await BatteryOptimizationService.isIgnoringBatteryOptimizations();
        setIsBatteryUnrestricted(unrestricted);
      }, 1500);
      batteryTimersRef.current.push(t);
    } else {
      setShowBatteryGuideModal(true);
    }
  };

  const handleOpenManufacturerSettings = async () => {
    await BatteryOptimizationService.openManufacturerPowerSettings();
    const t = setTimeout(async () => {
      const unrestricted =
        await BatteryOptimizationService.isIgnoringBatteryOptimizations();
      setIsBatteryUnrestricted(unrestricted);
    }, 2000);
    batteryTimersRef.current.push(t);
  };

  const handleManageMic = async () => {
    const granted = await AudioRecorderService.isPermissionGranted();
    if (!granted) {
      const requested = await AudioRecorderService.requestPermission();
      if (requested) {
        setMicGranted(true);
        Alert.alert(
          'Microphone Access Enabled',
          '30-second ambient audio evidence will capture automatically during emergency SOS broadcasts.',
        );
      } else {
        Linking.openSettings();
      }
    } else {
      Linking.openSettings();
    }
  };

  useEffect(() => {
    Promise.all([
      AsyncStorage.getItem('@safora_pref_sos_countdown'),
      AsyncStorage.getItem('@safora_pref_haptic_sos'),
      AsyncStorage.getItem('@safora_pref_loud_siren'),
      AsyncStorage.getItem('@safora_pref_high_accuracy_gps'),
      AsyncStorage.getItem('@safora_pref_hazard_alerts'),
      AsyncStorage.getItem('@safora_pref_reached_notification'),
      AsyncStorage.getItem('@safora_pref_shake_trigger'),
      AsyncStorage.getItem('@safora_pref_language'),
    ])
      .then(([sos, haptic, siren, gps, hazards, reached, shake, lang]) => {
        if (sos !== null) setSosCountdown(sos === 'true');
        if (haptic !== null) setHapticSos(haptic === 'true');
        if (siren !== null) setLoudSiren(siren === 'true');
        if (gps !== null) setHighAccuracyGps(gps === 'true');
        if (hazards !== null) setHazardAlerts(hazards === 'true');
        if (reached !== null) setReachedNotification(reached === 'true');
        if (shake !== null) setShakeTriggerEnabled(shake === 'true');
        if (lang === 'hi' || lang === 'en') setAppLanguage(lang);
      })
      .catch(() => {});
  }, []);

  const toggleSosCountdown = (val: boolean) => {
    setSosCountdown(val);
    AsyncStorage.setItem('@safora_pref_sos_countdown', String(val)).catch(
      () => {},
    );
  };
  const toggleHapticSos = (val: boolean) => {
    setHapticSos(val);
    AsyncStorage.setItem('@safora_pref_haptic_sos', String(val)).catch(
      () => {},
    );
  };
  const toggleLoudSiren = (val: boolean) => {
    setLoudSiren(val);
    AsyncStorage.setItem('@safora_pref_loud_siren', String(val)).catch(
      () => {},
    );
  };
  const toggleHighAccuracyGps = (val: boolean) => {
    setHighAccuracyGps(val);
    AsyncStorage.setItem('@safora_pref_high_accuracy_gps', String(val)).catch(
      () => {},
    );
  };
  const toggleHazardAlerts = (val: boolean) => {
    setHazardAlerts(val);
    AsyncStorage.setItem('@safora_pref_hazard_alerts', String(val)).catch(
      () => {},
    );
  };
  const toggleReachedNotification = (val: boolean) => {
    setReachedNotification(val);
    AsyncStorage.setItem('@safora_pref_reached_notification', String(val)).catch(
      () => {},
    );
  };

  const toggleGuardMode = async (val: boolean, overrideShake?: boolean) => {
    if (!user || isGuest) {
      Alert.alert(
        'Feature Locked in Guest Mode',
        'Please sign in with a verified citizen account to enable Guard Mode lock-screen SOS.',
      );
      return;
    }
    if (val) {
      if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
        const perm = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
        const alreadyGranted = await PermissionsAndroid.check(perm);
        if (!alreadyGranted) {
          const requested = await PermissionsAndroid.request(perm);
          if (requested !== PermissionsAndroid.RESULTS.GRANTED) {
            Alert.alert(
              'Notifications Required',
              'Guard Mode needs notification permission to show the persistent lock-screen SOS button.',
              [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Open Settings', onPress: () => Linking.openSettings() },
              ],
            );
            return;
          }
        }
      }
      const effectiveShake =
        typeof overrideShake === 'boolean' ? overrideShake : shakeTriggerEnabled;
      const ok = await startGuardMode(effectiveShake);
      setGuardModeEnabled(ok);
      if (!ok) {
        Alert.alert(
          'Could Not Start Guard Mode',
          'Please check notification permissions for Safora and try again.',
        );
      } else if (!isBatteryUnrestricted) {
        Alert.alert(
          'Keep Guard Mode Alive When App Is Closed',
          'Android and phone makers (Infinix, Tecno, Xiaomi, Realme, Oppo, Vivo, Samsung) often stop background services and shake detection when you swipe an app away.\n\nFor reliable closed-app protection, please allow Unrestricted battery and Auto-start.',
          [
            { text: 'Later', style: 'cancel' },
            {
              text: 'Auto-start Settings',
              onPress: () => {
                handleOpenManufacturerSettings();
              },
            },
            {
              text: 'Allow Unrestricted',
              onPress: () => {
                handleRequestBatteryExemption();
              },
            },
          ],
        );
      }
    } else {
      const stopped = await stopGuardMode();
      if (stopped) {
        setGuardModeEnabled(false);
      } else {
        Alert.alert(
          'Could Not Stop Guard Mode',
          'Please try again to stop the lock-screen Guard Mode service.',
        );
      }
    }
  };

  const toggleShakeTrigger = async (val: boolean) => {
    if (!user || isGuest) {
      Alert.alert(
        'Feature Locked in Guest Mode',
        'Please sign in to enable the Shake-to-SOS trigger.',
      );
      return;
    }
    setShakeTriggerEnabled(val);
    AsyncStorage.setItem('@safora_pref_shake_trigger', String(val)).catch(
      () => {},
    );
    await setNativeShakeEnabled(val);
    if (val && !guardModeEnabled) {
      Alert.alert(
        'Enable Guard Mode',
        'Shake-to-SOS runs while Guard Mode is active (and the screen is on). Turn on Guard Mode to arm it now?',
        [
          { text: 'Not Now', style: 'cancel' },
          {
            text: 'Turn On Guard Mode',
            onPress: () => {
              toggleGuardMode(true, true);
            },
          },
        ],
      );
    }
  };

  const handleConfigureVolumeTrigger = () => {
    Alert.alert(
      'Volume Button SOS Trigger',
      'Turn ON "Safora Volume Trigger" in Accessibility Settings to trigger SOS by pressing Volume Up → Up → Down quickly.\n\nIf you want a separate 1-tap floating SOS button, enable "Safora Quick SOS Button" instead.\n\nSafora never reads your screen, messages, or passwords. Normal volume controls keep working.\n\nTips:\n• If the toggle is grayed out ("Restricted Settings"), open App Info → ⋮ → Allow restricted settings.\n• Some UPI/banking apps pause while any sideloaded Accessibility service is ON — use Shake, Widget, or Quick Settings Tile if needed.\n• Set Battery to Unrestricted / Auto-start so your phone does not turn it off.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Open Settings',
          onPress: async () => {
            await openAccessibilitySettings();
            const t = setTimeout(() => {
              isVolumeTriggerEnabled().then(setVolumeTriggerEnabled);
              isQuickSosButtonEnabled().then(setQuickSosButtonEnabled);
            }, 1500);
            batteryTimersRef.current.push(t);
          },
        },
      ],
    );
  };

  const handleSelectLanguage = (lang: AppLanguage) => {
    setAppLanguage(lang);
    setContextLanguage(lang).catch(() => {});
  };

  const handleOpenVisibility = async () => {
    if (isGuest) {
      Alert.alert(
        'Sign In Required',
        'Sign in to inspect who currently has access to your location or alerts.',
      );
      return;
    }
    setShowVisibilityModal(true);
    setVisibilityLoading(true);
    setVisibilityError(null);
    setVisibilityData(null);
    try {
      const data = await AuthService.getVisibilityState();
      setVisibilityData(data);
    } catch (err: any) {
      setVisibilityError(
        err?.response?.data?.message ||
          err?.message ||
          'Could not load visibility status right now.',
      );
    } finally {
      setVisibilityLoading(false);
    }
  };

  const handleTriggerSafeExit = () => {
    if (isGuest) {
      Alert.alert(
        'Sign In Required',
        'Sign in to use Safe Exit controls.',
      );
      return;
    }
    Alert.alert(
      'Safe Exit Confirmation',
      'This will immediately remove all guardians and end any active Safe Walk sessions. You will remain signed in. Continue?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Execute Safe Exit',
          style: 'destructive',
          onPress: async () => {
            setIsRunningSafeExit(true);
            try {
              const res = await AuthService.triggerSafeExit();
              useJourneyStore.getState().stopSession();
              await AsyncStorage.removeItem(
                '@safora_custom_emergency_contacts',
              ).catch(() => {});
              const activeToken = useAuthStore.getState().token;
              if (activeToken) {
                syncNativeSosConfig({
                  token: activeToken,
                  userName: user?.name ?? null,
                  contacts: [],
                }).catch(() => {});
              }
              if (Platform.OS === 'android' && NativeModules.SafeWalkService) {
                NativeModules.SafeWalkService.stop?.().catch?.(() => {});
              }
              Alert.alert(
                'Safe Exit Complete',
                res?.message ||
                  'All guardians were removed and active walks were ended.',
              );
            } catch (err: any) {
              Alert.alert(
                'Safe Exit Failed',
                err?.response?.data?.message ||
                  err?.message ||
                  'Could not complete Safe Exit right now. Please try again.',
              );
            } finally {
              setIsRunningSafeExit(false);
            }
          },
        },
      ],
    );
  };

  const handleClearCache = async () => {
    try {
      await Promise.all([
        AsyncStorage.removeItem('@safora_cached_nearby_hazards'),
        AsyncStorage.removeItem('@safora_recent_places'),
        AsyncStorage.removeItem('@safora_last_known_location'),
      ]);
      Alert.alert(
        'Cache Cleared',
        'Cached nearby hazards, recent searches, and saved fallback location were cleared.',
      );
    } catch {
      Alert.alert('Notice', 'Cache reset completed.');
    }
  };

  const handleLogoutAllDevices = () => {
    if (isGuest || isLoggingOutAll) return;
    Alert.alert(
      'Sign Out From All Devices?',
      'This will immediately revoke your session on every phone and device logged into your account, including this one.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign Out Everywhere',
          style: 'destructive',
          onPress: async () => {
            if (isLoggingOutAll) return;
            setIsLoggingOutAll(true);
            try {
              await AuthService.logoutAll();
            } catch (err: any) {
              Alert.alert(
                'Notice',
                err?.response?.data?.message ||
                  'Could not confirm remote sign-out. Signing out on this device now.',
              );
            } finally {
              setIsLoggingOutAll(false);
              logout();
            }
          },
        },
      ],
    );
  };

  const handleConfirmLogout = () => {
    if (isGuest) {
      logout();
      return;
    }
    const isEscortActive = useJourneyStore.getState().isActive;
    Alert.alert(
      'Sign Out of SAFORA?',
      isEscortActive
        ? 'A Safe Walk / Ride session is currently active. Signing out will stop tracking, Guard Mode, and clear local offline data.'
        : 'Signing out will stop Guard Mode and clear local offline contacts and cached codes on this device.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign Out',
          style: 'destructive',
          onPress: () => logout(),
        },
      ],
    );
  };

  const isGoogleOnlyUser =
    user?.authProvider === 'google' || Boolean(user?.googleId);

  const handleDeleteAccount = () => {
    if (isGuest) {
      Alert.alert(
        'Guest Session',
        'You are currently exploring as a guest. Exiting will end your temporary session.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Exit Session', style: 'destructive', onPress: () => logout() },
        ],
      );
      return;
    }

    const activeEmergency =
      AudioRecorderService.isCurrentlyRecording() ||
      useJourneyStore.getState().isActive;
    const openDeleteModal = () => {
      setDeletePassword('');
      setDeleteConfirmEmail('');
      setDeleteError(null);
      setShowDeleteModal(true);
    };

    if (activeEmergency) {
      Alert.alert(
        'Active Safety Session',
        'You currently have an active Safe Walk or SOS recording. Deleting your account will stop it immediately. Are you sure you want to continue?',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Continue',
            style: 'destructive',
            onPress: openDeleteModal,
          },
        ],
      );
      return;
    }

    openDeleteModal();
  };

  const handleConfirmDeleteAccount = async () => {
    setDeleteError(null);
    if (isGoogleOnlyUser) {
      const targetEmail = (user?.email || '').trim().toLowerCase();
      if (deleteConfirmEmail.trim().toLowerCase() !== targetEmail) {
        setDeleteError('Please type your exact account email address.');
        return;
      }
    } else if (!deletePassword) {
      setDeleteError('Please enter your current password to confirm.');
      return;
    }

    setIsDeletingAccount(true);
    try {
      const res = await AuthService.deleteAccount(
        isGoogleOnlyUser
          ? { confirmEmail: deleteConfirmEmail.trim().toLowerCase() }
          : { password: deletePassword },
      );
      if (res.success) {
        setShowDeleteModal(false);
        if (res.status === 'pending_review') {
          const fallbackIso = new Date(
            Date.now() + 7 * 24 * 60 * 60 * 1000,
          ).toISOString();
          const scheduledFor = res.scheduledFor || fallbackIso;
          // Server already revoked all refresh tokens + bumped token_version + dropped sockets
          await logout({ removeCurrentProfile: true });
          Alert.alert(
            'Deletion Request Submitted',
            res.message ||
              `You have been signed out from all devices. Your account is scheduled for deletion on ${formatDeletionDate(scheduledFor)} (7-day grace period). You can sign back in anytime during this window to cancel.`,
            [{ text: 'OK' }],
          );
        } else {
          await logout({ removeCurrentProfile: true });
          Alert.alert(
            'Account Deleted',
            res.message ||
              'Your account, sessions, contacts, and uploaded SOS audio have been removed. A confirmation email has been queued.',
            [{ text: 'OK' }],
          );
        }
      } else {
        setDeleteError(res.message || 'Failed to submit deletion request.');
      }
    } catch (err: any) {
      setDeleteError(
        err?.message ||
          'An unexpected error occurred while submitting deletion request.',
      );
    } finally {
      setIsDeletingAccount(false);
    }
  };

  const handleCancelDeletionRequest = async () => {
    if (!user || isGuest) return;
    setIsCancellingDeletion(true);
    try {
      const res = await AuthService.cancelAccountDeletion();
      await setUser({
        ...user,
        ...(res.user || {}),
        deletionStatus: 'none',
        deletion_status: 'none',
        deletionScheduledFor: null,
        deletion_scheduled_for: null,
        deletionRequestedAt: null,
        deletion_requested_at: null,
      });
      Alert.alert(
        'Deletion Request Cancelled',
        res.message || 'Your account will stay active.',
      );
    } catch (err: any) {
      Alert.alert(
        'Could Not Cancel',
        err?.message ||
          'Failed to cancel your deletion request. Please try again.',
      );
    } finally {
      setIsCancellingDeletion(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      {/* Top Header */}
      <View
        style={[
          styles.header,
          {
            backgroundColor: colors.backgroundCard,
            borderBottomColor: colors.border,
            paddingTop: topInset + 10,
          },
        ]}
      >
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => navigation.goBack()}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        >
          <Text style={[styles.backText, { color: colors.primary }]}>
            {t('settings_back', appLanguage)}
          </Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
          {t('settings_title', appLanguage)}
        </Text>
        <View style={{ width: 44 }} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Pending 7-Day Account Deletion Banner */}
        {!isGuest && user?.deletionStatus === 'pending_review' && (
          <View
            style={[
              styles.deletionBanner,
              {
                backgroundColor: isDark
                  ? 'rgba(245, 158, 11, 0.14)'
                  : 'rgba(245, 158, 11, 0.12)',
                borderColor: 'rgba(245, 158, 11, 0.5)',
              },
            ]}
          >
            <View style={styles.deletionBannerHeader}>
              <Feather name="alert-triangle" size={16} color="#F59E0B" />
              <Text style={styles.deletionBannerTitle}>
                Account Deletion Pending (7-Day Grace)
              </Text>
            </View>
            <Text
              style={[
                styles.deletionBannerBody,
                { color: colors.textSecondary },
              ]}
            >
              Scheduled for {formatDeletionDate(user.deletionScheduledFor)}. An
              admin will review your request before permanent removal. You can
              cancel anytime before it is approved.
            </Text>
            <TouchableOpacity
              style={[
                styles.deletionCancelBtn,
                { opacity: isCancellingDeletion ? 0.65 : 1 },
              ]}
              onPress={handleCancelDeletionRequest}
              disabled={isCancellingDeletion}
              activeOpacity={0.85}
            >
              {isCancellingDeletion ? (
                <ActivityIndicator size="small" color="#0F172A" />
              ) : (
                <Text style={styles.deletionCancelBtnText}>
                  Cancel Deletion Request
                </Text>
              )}
            </TouchableOpacity>
          </View>
        )}

        {/* Section 1: Emergency SOS Controls */}
        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
          {t('settings_section_sos', appLanguage)}
        </Text>
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
            },
          ]}
        >
          <View style={styles.settingRow}>
            <View style={styles.settingInfo}>
              <Text
                style={[styles.settingLabel, { color: colors.textPrimary }]}
              >
                5-Second SOS Abort Window
              </Text>
              <Text style={[styles.settingSub, { color: colors.textMuted }]}>
                Allows cancelling accidental SOS triggers
              </Text>
            </View>
            <Switch
              value={sosCountdown}
              onValueChange={toggleSosCountdown}
              trackColor={{ false: '#334155', true: colors.primary }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={[styles.divider, { backgroundColor: colors.border }]} />

          <View style={styles.settingRow}>
            <View style={styles.settingInfo}>
              <Text
                style={[styles.settingLabel, { color: colors.textPrimary }]}
              >
                Haptic Vibration Pulse
              </Text>
              <Text style={[styles.settingSub, { color: colors.textMuted }]}>
                Strong vibration confirmation upon SOS trigger
              </Text>
            </View>
            <Switch
              value={hapticSos}
              onValueChange={toggleHapticSos}
              trackColor={{ false: '#334155', true: colors.primary }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={[styles.divider, { backgroundColor: colors.border }]} />

          <View style={styles.settingRow}>
            <View style={styles.settingInfo}>
              <Text
                style={[styles.settingLabel, { color: colors.textPrimary }]}
              >
                Audible Emergency Siren
              </Text>
              <Text style={[styles.settingSub, { color: colors.textMuted }]}>
                Play high-decibel siren alarm on SOS broadcast
              </Text>
            </View>
            <Switch
              value={loudSiren}
              onValueChange={toggleLoudSiren}
              trackColor={{ false: '#334155', true: colors.danger }}
              thumbColor="#FFFFFF"
            />
          </View>
        </View>

        {/* Section 1b: Hardware & Lock-Screen Safety Triggers (Android) */}
        {Platform.OS === 'android' && (
          <>
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginTop: 10,
                marginBottom: 2,
                paddingHorizontal: 4,
              }}
            >
              <Text
                style={[
                  styles.sectionTitle,
                  { color: colors.textSecondary, marginTop: 0, marginBottom: 0, marginLeft: 0 },
                ]}
              >
                {t('settings_section_native', appLanguage)}
              </Text>
              {flavorInfo.flavor !== 'unknown' && (
                <Text
                  style={{
                    fontSize: 10,
                    fontWeight: '800',
                    color:
                      flavorInfo.flavor === 'apk' ? '#10B981' : colors.primary,
                    letterSpacing: 0.4,
                  }}
                >
                  {flavorInfo.flavor === 'apk'
                    ? 'APK FULL EDITION'
                    : 'PLAY SAFE EDITION'}
                </Text>
              )}
            </View>
            <View
              style={[
                styles.card,
                {
                  backgroundColor: colors.backgroundCard,
                  borderColor: colors.border,
                },
              ]}
            >
              <View style={styles.settingRow}>
                <View style={styles.settingInfo}>
                  <Text
                    style={[styles.settingLabel, { color: colors.textPrimary }]}
                  >
                    {t('settings_guard_title', appLanguage)}
                  </Text>
                  <Text
                    style={[styles.settingSub, { color: colors.textMuted }]}
                  >
                    {t('settings_guard_sub', appLanguage)}
                  </Text>
                  {guardModeEnabled && !isBatteryUnrestricted && (
                    <TouchableOpacity
                      onPress={handleRequestBatteryExemption}
                      activeOpacity={0.8}
                      style={{
                        marginTop: 6,
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: 8,
                        backgroundColor: 'rgba(245, 158, 11, 0.14)',
                        borderWidth: 1,
                        borderColor: 'rgba(245, 158, 11, 0.4)',
                        alignSelf: 'flex-start',
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 10.5,
                          fontWeight: '700',
                          color: '#F59E0B',
                        }}
                      >
                        Battery saver active — tap to allow Unrestricted
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
                <Switch
                  value={guardModeEnabled}
                  onValueChange={toggleGuardMode}
                  trackColor={{ false: '#334155', true: colors.primary }}
                  thumbColor="#FFFFFF"
                />
              </View>

              <View
                style={[styles.divider, { backgroundColor: colors.border }]}
              />

              <View style={styles.settingRow}>
                <View style={styles.settingInfo}>
                  <Text
                    style={[styles.settingLabel, { color: colors.textPrimary }]}
                  >
                    {t('settings_shake_title', appLanguage)}
                  </Text>
                  <Text
                    style={[styles.settingSub, { color: colors.textMuted }]}
                  >
                    {t('settings_shake_sub', appLanguage)}
                  </Text>
                </View>
                <Switch
                  value={shakeTriggerEnabled}
                  onValueChange={toggleShakeTrigger}
                  trackColor={{ false: '#334155', true: colors.warning }}
                  thumbColor="#FFFFFF"
                />
              </View>

              <View
                style={[styles.divider, { backgroundColor: colors.border }]}
              />

              {flavorInfo.volumeTriggerSupported ? (
                <>
                <TouchableOpacity
                  style={styles.actionItem}
                  onPress={handleConfigureVolumeTrigger}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <View style={{ flex: 1, paddingRight: 10 }}>
                      <Text
                        style={[
                          styles.settingLabel,
                          { color: colors.textPrimary },
                        ]}
                      >
                        Volume Pattern (Up · Up · Down)
                      </Text>
                      <Text
                        style={[styles.settingSub, { color: colors.textMuted }]}
                      >
                        Key-event-only Accessibility trigger · works screen off
                      </Text>
                    </View>
                    <Text
                      style={{
                        color: volumeTriggerEnabled ? '#10B981' : '#F59E0B',
                        fontSize: 12,
                        fontWeight: '700',
                      }}
                    >
                      {volumeTriggerEnabled ? 'Enabled' : 'Enable ›'}
                    </Text>
                  </View>
                </TouchableOpacity>
                <View
                  style={[styles.divider, { backgroundColor: colors.border }]}
                />
                <TouchableOpacity
                  style={styles.actionItem}
                  onPress={handleConfigureVolumeTrigger}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <View style={{ flex: 1, paddingRight: 10 }}>
                      <Text
                        style={[
                          styles.settingLabel,
                          { color: colors.textPrimary },
                        ]}
                      >
                        Safora Quick SOS Button
                      </Text>
                      <Text
                        style={[styles.settingSub, { color: colors.textMuted }]}
                      >
                        Optional 1-tap floating Accessibility SOS button
                      </Text>
                    </View>
                    <Text
                      style={{
                        color: quickSosButtonEnabled ? '#10B981' : '#F59E0B',
                        fontSize: 12,
                        fontWeight: '700',
                      }}
                    >
                      {quickSosButtonEnabled ? 'Enabled' : 'Enable ›'}
                    </Text>
                  </View>
                </TouchableOpacity>
                </>
              ) : (
                <View style={styles.actionItem}>
                  <Text
                    style={[styles.settingLabel, { color: colors.textMuted }]}
                  >
                    Volume Pattern Trigger
                  </Text>
                  <Text
                    style={[styles.settingSub, { color: colors.textMuted }]}
                  >
                    Not included in Play Safe build. Use Guard Mode, the
                    &ldquo;Safora SOS&rdquo; Quick Settings tile, or the Home
                    Screen widget. (SMS alerts open your phone&apos;s SMS app.)
                  </Text>
                </View>
              )}

              <View
                style={[styles.divider, { backgroundColor: colors.border }]}
              />

              <View style={styles.actionItem}>
                <Text
                  style={[styles.settingSub, { color: colors.textMuted }]}
                >
                  Tip: You can also add the &ldquo;Safora SOS&rdquo; Quick
                  Settings tile or Home Screen widget for 1-tap dispatch without
                  opening the app.
                </Text>
              </View>
            </View>
          </>
        )}

        {/* Section 2: OEM Battery & Lock-Screen Protection (Android only) */}
        {Platform.OS === 'android' && (
          <>
        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
          {t('settings_section_battery', appLanguage)}
        </Text>
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: isBatteryUnrestricted
                ? 'rgba(16, 185, 129, 0.4)'
                : 'rgba(245, 158, 11, 0.4)',
            },
          ]}
        >
          <View style={{ padding: 14 }}>
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 8,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Feather
                  name={isBatteryUnrestricted ? 'shield' : 'zap'}
                  size={14}
                  color={
                    isBatteryUnrestricted ? colors.brandEmerald : colors.warning
                  }
                  style={{ marginRight: 6 }}
                />
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '800',
                    color: colors.textPrimary,
                  }}
                >
                  {isBatteryUnrestricted
                    ? 'Background Protection Active'
                    : 'Background Limits Detected'}
                </Text>
              </View>
              <View
                style={{
                  backgroundColor: isBatteryUnrestricted
                    ? 'rgba(16, 185, 129, 0.15)'
                    : 'rgba(245, 158, 11, 0.15)',
                  borderColor: isBatteryUnrestricted
                    ? 'rgba(16, 185, 129, 0.4)'
                    : 'rgba(245, 158, 11, 0.4)',
                  borderWidth: 1,
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 6,
                }}
              >
                <Text
                  style={{
                    color: isBatteryUnrestricted ? '#10B981' : '#F59E0B',
                    fontSize: 10,
                    fontWeight: '800',
                  }}
                >
                  {isBatteryUnrestricted ? 'UNRESTRICTED' : 'ACTION NEEDED'}
                </Text>
              </View>
            </View>

            <Text
              style={{
                fontSize: 12,
                color: colors.textMuted,
                lineHeight: 18,
                marginBottom: 12,
              }}
            >
              {isBatteryUnrestricted
                ? 'Your device allows SAFORA to run continuously with the screen locked. Emergency SOS broadcasts and Safe Walk live audio streaming will never be paused.'
                : `${
                    deviceInfo?.manufacturer
                      ? deviceInfo.manufacturer.toUpperCase()
                      : 'Your device'
                  } battery saver may freeze GPS tracking and locked-screen microphone recording after 2-3 minutes. Allow Unrestricted activity for guaranteed locked-screen safety.`}
            </Text>

            <View style={{ flexDirection: 'row', gap: 10 }}>
              {!isBatteryUnrestricted && (
                <TouchableOpacity
                  style={{
                    flex: 1,
                    backgroundColor: colors.primary,
                    paddingVertical: 9,
                    borderRadius: 10,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                  onPress={handleRequestBatteryExemption}
                  activeOpacity={0.8}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Feather
                      name="zap"
                      size={13}
                      color="#FFFFFF"
                      style={{ marginRight: 5 }}
                    />
                    <Text
                      style={{
                        color: '#FFFFFF',
                        fontSize: 12,
                        fontWeight: '700',
                      }}
                    >
                      Remove Limits
                    </Text>
                  </View>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={{
                  flex: 1,
                  backgroundColor: colors.backgroundInput,
                  borderColor: colors.border,
                  borderWidth: 1,
                  paddingVertical: 9,
                  borderRadius: 10,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                onPress={() => setShowBatteryGuideModal(true)}
                activeOpacity={0.8}
              >
                <Text
                  style={{
                    color: colors.textPrimary,
                    fontSize: 12,
                    fontWeight: '700',
                  }}
                >
                  Setup Guide ›
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
          </>
        )}

        {/* Section 3: Location & Radar */}
        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
          {t('settings_section_location', appLanguage)}
        </Text>
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
            },
          ]}
        >
          <View style={styles.settingRow}>
            <View style={styles.settingInfo}>
              <Text
                style={[styles.settingLabel, { color: colors.textPrimary }]}
              >
                High-Accuracy GPS Buffer
              </Text>
              <Text style={[styles.settingSub, { color: colors.textMuted }]}>
                Prefer high-accuracy GPS locks for location lookups
              </Text>
            </View>
            <Switch
              value={highAccuracyGps}
              onValueChange={toggleHighAccuracyGps}
              trackColor={{ false: '#334155', true: colors.primary }}
              thumbColor="#FFFFFF"
            />
          </View>
        </View>

        {/* Section 3: Notifications */}
        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
          {t('settings_section_notifications', appLanguage)}
        </Text>
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
            },
          ]}
        >
          <View style={styles.settingRow}>
            <View style={styles.settingInfo}>
              <Text
                style={[styles.settingLabel, { color: colors.textPrimary }]}
              >
                Proximity Hazard Alerts
              </Text>
              <Text style={[styles.settingSub, { color: colors.textMuted }]}>
                Show nearby high-severity hazard alert banner on the map
              </Text>
            </View>
            <Switch
              value={hazardAlerts}
              onValueChange={toggleHazardAlerts}
              trackColor={{ false: '#334155', true: colors.primary }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={[styles.divider, { backgroundColor: colors.border }]} />

          <View style={styles.settingRow}>
            <View style={styles.settingInfo}>
              <Text
                style={[styles.settingLabel, { color: colors.textPrimary }]}
              >
                Safe Walk Arrival Confirmations
              </Text>
              <Text style={[styles.settingSub, { color: colors.textMuted }]}>
                Show arrival confirmation modal when you complete a Safe Walk
              </Text>
            </View>
            <Switch
              value={reachedNotification}
              onValueChange={toggleReachedNotification}
              trackColor={{ false: '#334155', true: colors.primary }}
              thumbColor="#FFFFFF"
            />
          </View>
        </View>

        {/* Section 4: App Theme & Language (LOC-1) */}
        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
          {t('settings_section_appearance', appLanguage)}{' '}
          {t('language_label', appLanguage).toUpperCase()}
        </Text>
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
            },
          ]}
        >
          <View style={styles.themeRow}>
            {[
              { id: 'light', label: 'Light', icon: 'sun' },
              { id: 'dark', label: 'Dark', icon: 'moon' },
              { id: 'system', label: 'Auto', icon: 'settings' },
            ].map(item => {
              const isSelected = themeMode === item.id;
              return (
                <TouchableOpacity
                  key={item.id}
                  style={[
                    styles.themeBtn,
                    {
                      backgroundColor: isSelected
                        ? colors.primary
                        : colors.backgroundInput,
                      borderColor: isSelected
                        ? colors.primaryLight
                        : colors.border,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                    },
                  ]}
                  onPress={() => setThemeMode(item.id as any)}
                  activeOpacity={0.8}
                >
                  <Feather
                    name={item.icon}
                    size={13}
                    color={isSelected ? '#FFFFFF' : colors.textSecondary}
                    style={{ marginRight: 5 }}
                  />
                  <Text
                    style={[
                      styles.themeBtnText,
                      { color: isSelected ? '#FFFFFF' : colors.textSecondary },
                      isSelected && { fontWeight: '800' },
                    ]}
                  >
                    {item.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <View style={{ paddingVertical: 10 }}>
            <Text
              style={[
                styles.settingLabel,
                { color: colors.textPrimary, marginBottom: 8 },
              ]}
            >
              {t('language_label', appLanguage)}
            </Text>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              {getSupportedLanguages().map(lang => {
                const selected = appLanguage === lang.code;
                return (
                  <TouchableOpacity
                    key={lang.code}
                    style={[
                      styles.themeBtn,
                      {
                        backgroundColor: selected
                          ? colors.primary
                          : colors.backgroundInput,
                        borderColor: selected
                          ? colors.primaryLight
                          : colors.border,
                      },
                    ]}
                    onPress={() => handleSelectLanguage(lang.code)}
                  >
                    <Text
                      style={[
                        styles.themeBtnText,
                        { color: selected ? '#FFFFFF' : colors.textSecondary },
                        selected && { fontWeight: '800' },
                      ]}
                    >
                      {lang.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        </View>

        {/* Section 5: Security & Credentials */}
        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
          {t('settings_section_security', appLanguage)}
        </Text>
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
            },
          ]}
        >
          <TouchableOpacity
            style={styles.actionItem}
            onPress={() => {
              if (isGuest) {
                Alert.alert(
                  'Feature Locked in Guest Mode',
                  'Guest explorers do not have an account password. Would you like to sign in or create a verified citizen account?',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Sign In / Switch Account',
                      onPress: () => navigation.navigate('AccountSelect'),
                    },
                  ],
                );
              } else if (isGoogleOnlyUser) {
                Alert.alert(
                  'Managed by Google',
                  'This account uses Google Sign-In and does not have a Safora password. Manage your password in your Google Account settings.',
                );
              } else {
                setShowPasswordModal(true);
              }
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Feather
                  name="key"
                  size={14}
                  color={
                    isGuest || isGoogleOnlyUser
                      ? colors.textMuted
                      : colors.textPrimary
                  }
                  style={{ marginRight: 8 }}
                />
                <Text
                  style={[
                    styles.actionItemText,
                    {
                      color:
                        isGuest || isGoogleOnlyUser
                          ? colors.textMuted
                          : colors.textPrimary,
                    },
                  ]}
                >
                  Change Account Password
                </Text>
              </View>
              <Text
                style={{
                  color:
                    isGuest || isGoogleOnlyUser
                      ? colors.textMuted
                      : colors.primary,
                  fontSize: 13,
                  fontWeight: '700',
                }}
              >
                {isGuest
                  ? 'Locked (Guest)'
                  : isGoogleOnlyUser
                    ? 'Google Sign-In'
                    : 'Update ›'}
              </Text>
            </View>
          </TouchableOpacity>

          <View style={[styles.divider, { backgroundColor: colors.border }]} />

          <TouchableOpacity
            style={styles.actionItem}
            onPress={handleOpenDuressPinModal}
          >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <View style={{ flex: 1, paddingRight: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Feather
                    name="lock"
                    size={14}
                    color={isGuest ? colors.textMuted : colors.textPrimary}
                    style={{ marginRight: 8 }}
                  />
                  <Text
                    style={[
                      styles.actionItemText,
                      {
                        color: isGuest ? colors.textMuted : colors.textPrimary,
                      },
                    ]}
                  >
                    Calculator Duress PIN
                  </Text>
                </View>
                <Text
                  style={{
                    color: colors.textMuted,
                    fontSize: 11,
                    marginTop: 2,
                  }}
                >
                  4–6 digit silent SOS code stored in encrypted device Keychain
                  (no default PIN)
                </Text>
              </View>
              <View
                style={{
                  backgroundColor: isGuest
                    ? 'rgba(100, 116, 139, 0.15)'
                    : hasDuressPin
                      ? 'rgba(16, 185, 129, 0.15)'
                      : 'rgba(245, 158, 11, 0.15)',
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 8,
                }}
              >
                <Text
                  style={{
                    color: isGuest
                      ? colors.textMuted
                      : hasDuressPin
                        ? '#10B981'
                        : '#F59E0B',
                    fontSize: 12,
                    fontWeight: '700',
                  }}
                >
                  {isGuest
                    ? 'Locked'
                    : hasDuressPin
                      ? 'Configured'
                      : 'Set PIN ›'}
                </Text>
              </View>
            </View>
          </TouchableOpacity>

          <View style={[styles.divider, { backgroundColor: colors.border }]} />

          <TouchableOpacity
            style={styles.actionItem}
            onPress={handleOpenCodewordModal}
          >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <View style={{ flex: 1, paddingRight: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Feather
                    name="message-square"
                    size={14}
                    color={isGuest ? colors.textMuted : colors.textPrimary}
                    style={{ marginRight: 8 }}
                  />
                  <Text
                    style={[
                      styles.actionItemText,
                      {
                        color: isGuest ? colors.textMuted : colors.textPrimary,
                      },
                    ]}
                  >
                    Chat Duress Codeword
                  </Text>
                </View>
                <Text
                  style={{
                    color: colors.textMuted,
                    fontSize: 11,
                    marginTop: 2,
                  }}
                >
                  Ordinary 3+ word phrase checked on-device to trigger silent SOS
                </Text>
              </View>
              <View
                style={{
                  backgroundColor: isGuest
                    ? 'rgba(100, 116, 139, 0.15)'
                    : hasDuressCodeword
                      ? 'rgba(16, 185, 129, 0.15)'
                      : 'rgba(245, 158, 11, 0.15)',
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 8,
                }}
              >
                <Text
                  style={{
                    color: isGuest
                      ? colors.textMuted
                      : hasDuressCodeword
                        ? '#10B981'
                        : '#F59E0B',
                    fontSize: 12,
                    fontWeight: '700',
                  }}
                >
                  {isGuest
                    ? 'Locked'
                    : hasDuressCodeword
                      ? 'Configured'
                      : 'Set Phrase ›'}
                </Text>
              </View>
            </View>
          </TouchableOpacity>

          <View style={[styles.divider, { backgroundColor: colors.border }]} />

          <TouchableOpacity style={styles.actionItem} onPress={handleManageMic}>
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <View style={{ flex: 1, paddingRight: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Feather
                    name="mic"
                    size={14}
                    color={colors.textPrimary}
                    style={{ marginRight: 8 }}
                  />
                  <Text
                    style={[
                      styles.actionItemText,
                      { color: colors.textPrimary },
                    ]}
                  >
                    Microphone Evidence Permission
                  </Text>
                </View>
                <Text
                  style={{
                    color: colors.textMuted,
                    fontSize: 11,
                    marginTop: 2,
                  }}
                >
                  Captures 30s ambient audio during emergency SOS broadcasts
                </Text>
              </View>
              <View
                style={{
                  backgroundColor: micGranted
                    ? 'rgba(16, 185, 129, 0.15)'
                    : 'rgba(239, 68, 68, 0.15)',
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 8,
                }}
              >
                <Text
                  style={{
                    color: micGranted ? '#10B981' : '#EF4444',
                    fontSize: 12,
                    fontWeight: '700',
                  }}
                >
                  {micGranted ? 'Allowed' : 'Enable ›'}
                </Text>
              </View>
            </View>
          </TouchableOpacity>
        </View>

        {/* Section 5b: Anti-Coercion & Privacy Controls (D8 & D10) */}
        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
          {t('settings_section_privacy', appLanguage)}
        </Text>
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
            },
          ]}
        >
          <TouchableOpacity
            style={styles.actionItem}
            onPress={handleOpenVisibility}
          >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text
                  style={[styles.actionItemText, { color: colors.textPrimary }]}
                >
                  Who can see me right now
                </Text>
                <Text
                  style={{
                    color: colors.textMuted,
                    fontSize: 11,
                    marginTop: 2,
                  }}
                >
                  Review active guardians, walks, check-ins, and SOS alerts
                </Text>
              </View>
              <Text
                style={{
                  color: colors.primary,
                  fontSize: 13,
                  fontWeight: '700',
                }}
              >
                Inspect ›
              </Text>
            </View>
          </TouchableOpacity>

          <View style={[styles.divider, { backgroundColor: colors.border }]} />

          <TouchableOpacity
            style={[styles.actionItem, { opacity: isRunningSafeExit ? 0.6 : 1 }]}
            onPress={handleTriggerSafeExit}
            disabled={isRunningSafeExit}
          >
            <Text style={[styles.actionItemText, { color: '#EF4444' }]}>
              Safe Exit: Remove all guardians &amp; end active walks
            </Text>
            <Text
              style={{
                color: colors.textMuted,
                fontSize: 11,
                marginTop: 2,
              }}
            >
              Instantly revokes location/alert sharing while keeping your
              account intact
            </Text>
          </TouchableOpacity>
        </View>

        {/* Section 6: Legal & Safety Policies */}
        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
          {t('settings_section_legal', appLanguage)}
        </Text>
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
            },
          ]}
        >
          <TouchableOpacity
            style={styles.actionItem}
            onPress={() => navigation.navigate('Terms')}
          >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Feather
                  name="shield"
                  size={14}
                  color={colors.textPrimary}
                  style={{ marginRight: 8 }}
                />
                <Text
                  style={[styles.actionItemText, { color: colors.textPrimary }]}
                >
                  Safety Terms & Privacy Policy
                </Text>
              </View>
              <Text
                style={{
                  color: colors.primary,
                  fontSize: 13,
                  fontWeight: '700',
                }}
              >
                View ›
              </Text>
            </View>
          </TouchableOpacity>
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <TouchableOpacity
            style={styles.actionItem}
            onPress={() => {
              setReportModalInitialTab('new');
              setShowReportProblemModal(true);
            }}
            activeOpacity={0.7}
          >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Feather
                  name="message-square"
                  size={14}
                  color={colors.textPrimary}
                  style={{ marginRight: 8 }}
                />
                <Text
                  style={[styles.actionItemText, { color: colors.textPrimary }]}
                >
                  Report a Problem
                </Text>
              </View>
              <Text
                style={{
                  color: colors.primary,
                  fontSize: 13,
                  fontWeight: '700',
                }}
              >
                Send ›
              </Text>
            </View>
          </TouchableOpacity>
        </View>

        {/* Section 7: Data & Actions */}
        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
          {t('settings_section_storage', appLanguage)}
        </Text>
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
            },
          ]}
        >
          <TouchableOpacity
            style={styles.actionItem}
            onPress={handleClearCache}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Feather
                name="trash-2"
                size={14}
                color={colors.textPrimary}
                style={{ marginRight: 8 }}
              />
              <Text
                style={[styles.actionItemText, { color: colors.textPrimary }]}
              >
                Clear Local Map Cache & Routes
              </Text>
            </View>
          </TouchableOpacity>
        </View>

        {/* Sign Out Button */}
        <TouchableOpacity
          style={styles.signOutBtn}
          onPress={handleConfirmLogout}
        >
          <Text style={styles.signOutText}>
            {isGuest ? 'Exit Guest Mode' : 'Sign Out of SAFORA'}
          </Text>
        </TouchableOpacity>

        {/* Sign Out From All Devices */}
        {!isGuest && (
          <TouchableOpacity
            style={[
              styles.signOutBtn,
              {
                marginTop: 8,
                backgroundColor: 'rgba(239, 68, 68, 0.08)',
                borderColor: 'rgba(239, 68, 68, 0.3)',
              },
            ]}
            onPress={handleLogoutAllDevices}
            disabled={isLoggingOutAll}
            activeOpacity={0.8}
          >
            <Text style={[styles.signOutText, { color: '#F87171', fontSize: 13, opacity: isLoggingOutAll ? 0.5 : 1 }]}>
              {isLoggingOutAll ? 'Signing out...' : t('settings_sign_out_all', appLanguage)}
            </Text>
          </TouchableOpacity>
        )}

        {/* Delete Account & Data */}
        {!isGuest && user?.deletionStatus !== 'pending_review' && (
          <TouchableOpacity
            style={styles.deleteAccountBtn}
            onPress={handleDeleteAccount}
            activeOpacity={0.8}
          >
            <Feather
              name="trash-2"
              size={13}
              color="#EF4444"
              style={{ marginRight: 6 }}
            />
            <Text style={styles.deleteAccountText}>
              Request Account Deletion (7-Day Grace)
            </Text>
          </TouchableOpacity>
        )}

        <Text style={styles.versionFooter}>
          SAFORA Beta • v2.0.0{'\n'}Do not rely on Safora as your only safety
          measure. In an emergency, call 112.
        </Text>
      </ScrollView>

      {/* D8: Who Can See Me Right Now Modal */}
      <Modal
        visible={showVisibilityModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowVisibilityModal(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.75)',
            justifyContent: 'center',
            padding: 22,
          }}
        >
          <View
            style={{
              backgroundColor: colors.backgroundCard,
              borderRadius: 20,
              borderWidth: 1,
              borderColor: colors.border,
              padding: 20,
              maxHeight: '75%',
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 12,
              }}
            >
              <Text
                style={{
                  color: colors.textPrimary,
                  fontSize: 16,
                  fontWeight: '800',
                }}
              >
                Who Can See Me Right Now
              </Text>
              <TouchableOpacity onPress={() => setShowVisibilityModal(false)}>
                <Feather name="x" size={18} color={colors.textMuted} />
              </TouchableOpacity>
            </View>
            {visibilityLoading ? (
              <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                Checking active sharing...
              </Text>
            ) : visibilityError ? (
              <Text style={{ color: '#EF4444', fontSize: 13 }}>
                {visibilityError}
              </Text>
            ) : (
              <ScrollView contentContainerStyle={{ gap: 10 }}>
                <Text
                  style={{
                    color: colors.textPrimary,
                    fontSize: 13,
                    fontWeight: '700',
                    marginBottom: 4,
                  }}
                >
                  Active Guardians:{' '}
                  {Array.isArray(visibilityData?.activeGuardians)
                    ? visibilityData.activeGuardians.length
                    : Array.isArray(visibilityData?.guardians)
                      ? visibilityData.guardians.length
                      : 0}
                </Text>
                <Text
                  style={{
                    color: colors.textSecondary,
                    fontSize: 12.5,
                    marginBottom: 8,
                  }}
                >
                  Active Walks:{' '}
                  {Array.isArray(visibilityData?.activeJourneys)
                    ? visibilityData.activeJourneys.length
                    : Array.isArray(visibilityData?.journeys)
                      ? visibilityData.journeys.length
                      : 0}{' '}
                  · Check-ins:{' '}
                  {Array.isArray(visibilityData?.activeCheckins)
                    ? visibilityData.activeCheckins.length
                    : 0}{' '}
                  · Active SOS:{' '}
                  {Array.isArray(visibilityData?.activeSosAlerts)
                    ? visibilityData.activeSosAlerts.length
                    : 0}
                </Text>
                {(
                  visibilityData?.activeGuardians ||
                  visibilityData?.guardians ||
                  []
                ).map((g: any, idx: number) => (
                  <Text
                    key={String(g.id ?? idx)}
                    style={{
                      color: colors.textSecondary,
                      fontSize: 12.5,
                      paddingVertical: 3,
                    }}
                  >
                    • {g.name || 'Guardian'} ({g.relationship || g.status || 'Active'})
                  </Text>
                ))}
              </ScrollView>
            )}
            <TouchableOpacity
              style={{
                marginTop: 14,
                backgroundColor: colors.primary,
                paddingVertical: 11,
                borderRadius: 12,
                alignItems: 'center',
              }}
              onPress={() => setShowVisibilityModal(false)}
            >
              <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '800' }}>
                Close
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Change Password Modal */}
      <ChangePasswordModal
        visible={showPasswordModal}
        onClose={() => setShowPasswordModal(false)}
      />

      {/* CHT-4 Chat Duress Codeword Modal */}
      <Modal
        visible={showCodewordModal}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isSavingCodeword) setShowCodewordModal(false);
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.75)',
            paddingBottom: Platform.OS === 'android' ? keyboardHeight : 0,
          }}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              flexGrow: 1,
              justifyContent: 'center',
              padding: 24,
            }}
          >
          <View
            style={{
              backgroundColor: colors.backgroundCard,
              borderRadius: 20,
              borderWidth: 1,
              borderColor: colors.border,
              padding: 22,
            }}
          >
            <Text
              style={{
                fontSize: 17,
                fontWeight: '800',
                color: colors.textPrimary,
                marginBottom: 8,
              }}
            >
              Chat Duress Codeword
            </Text>
            <Text
              style={{
                fontSize: 12,
                color: colors.textSecondary,
                lineHeight: 18,
                marginBottom: 14,
              }}
            >
              Choose an ordinary 3+ word phrase (min 10 chars, e.g. &ldquo;send
              me the blue umbrella photo&rdquo;). Synced encrypted to your
              account so it restores on reinstall.
            </Text>
            {hasDuressCodeword && savedCodeword ? (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  backgroundColor: colors.backgroundInput,
                  borderColor: 'rgba(16, 185, 129, 0.35)',
                  borderWidth: 1,
                  borderRadius: 12,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  marginBottom: 12,
                  gap: 8,
                }}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    style={{
                      fontSize: 10,
                      fontWeight: '800',
                      color: '#10B981',
                      textTransform: 'uppercase',
                      letterSpacing: 0.6,
                    }}
                  >
                    Current Saved Phrase
                  </Text>
                  <Text
                    style={{
                      fontSize: 13.5,
                      fontWeight: '700',
                      color: colors.textPrimary,
                      marginTop: 2,
                    }}
                    numberOfLines={2}
                  >
                    {revealCodeword ? savedCodeword : '••••••••••••••••'}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => {
                    if (revealCodeword) {
                      setRevealCodeword(false);
                      return;
                    }
                    Alert.alert(
                      'Show Saved Codeword?',
                      'Make sure nobody else can see your screen before revealing your silent chat codeword.',
                      [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Show', onPress: () => setRevealCodeword(true) },
                      ],
                    );
                  }}
                  style={{ padding: 6 }}
                  accessibilityLabel={
                    revealCodeword ? 'Hide saved codeword' : 'Show saved codeword'
                  }
                >
                  <Feather
                    name={revealCodeword ? 'eye-off' : 'eye'}
                    size={18}
                    color={colors.textSecondary}
                  />
                </TouchableOpacity>
              </View>
            ) : null}
            <TextInput
              value={codewordInput}
              onChangeText={t => {
                setCodewordInput(t);
                if (codewordError) setCodewordError(null);
              }}
              placeholder="Enter 3+ word phrase"
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              style={{
                backgroundColor: colors.backgroundInput,
                borderColor: codewordError ? '#EF4444' : colors.border,
                borderWidth: 1,
                borderRadius: 12,
                paddingHorizontal: 14,
                paddingVertical: 11,
                fontSize: 14,
                color: colors.textPrimary,
                marginBottom: 8,
              }}
            />
            {codewordError && (
              <Text style={{ color: '#EF4444', fontSize: 12, marginBottom: 8 }}>
                {codewordError}
              </Text>
            )}
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
              <TouchableOpacity
                style={{
                  flex: 1,
                  backgroundColor: colors.backgroundInput,
                  borderColor: colors.border,
                  borderWidth: 1,
                  paddingVertical: 12,
                  borderRadius: 12,
                  alignItems: 'center',
                }}
                onPress={() => setShowCodewordModal(false)}
              >
                <Text style={{ color: colors.textSecondary, fontWeight: '700' }}>
                  Cancel
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{
                  flex: 1,
                  backgroundColor: colors.primary,
                  paddingVertical: 12,
                  borderRadius: 12,
                  alignItems: 'center',
                }}
                onPress={handleSaveCodeword}
                disabled={isSavingCodeword}
              >
                <Text style={{ color: '#FFFFFF', fontWeight: '800', opacity: isSavingCodeword ? 0.6 : 1 }}>
                  {isSavingCodeword ? 'Saving...' : 'Save Phrase'}
                </Text>
              </TouchableOpacity>
            </View>
            {hasDuressCodeword && (
              <TouchableOpacity
                style={{
                  marginTop: 12,
                  paddingVertical: 10,
                  borderRadius: 12,
                  alignItems: 'center',
                  backgroundColor: 'rgba(239, 68, 68, 0.1)',
                  borderWidth: 1,
                  borderColor: 'rgba(239, 68, 68, 0.3)',
                }}
                onPress={handleRemoveCodeword}
              >
                <Text style={{ color: '#EF4444', fontSize: 12, fontWeight: '700' }}>
                  Remove Codeword Phrase
                </Text>
              </TouchableOpacity>
            )}
          </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>

      {/* Hardened Account Deletion Modal (SEC-6) */}
      <Modal
        visible={showDeleteModal}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isDeletingAccount) setShowDeleteModal(false);
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.78)',
            paddingBottom: Platform.OS === 'android' ? keyboardHeight : 0,
          }}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              flexGrow: 1,
              justifyContent: 'center',
              padding: 24,
            }}
          >
          <View
            style={{
              backgroundColor: colors.backgroundCard,
              borderRadius: 18,
              borderWidth: 1,
              borderColor: 'rgba(239,68,68,0.4)',
              padding: 20,
              gap: 12,
            }}
          >
            <Text style={{ color: '#F59E0B', fontSize: 17, fontWeight: '900' }}>
              Request Account Deletion
            </Text>
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 12.5,
                lineHeight: 18.5,
              }}
            >
              Submitting creates a pending deletion request with a 7-day grace
              period and sends you a confirmation email. You can cancel anytime
              from Profile or Settings during this window. Permanent deletion
              and a final confirmation email happen only once reviewed and
              approved by an admin.
            </Text>

            {deleteError ? (
              <Text style={{ color: '#F87171', fontSize: 12, fontWeight: '700' }}>
                {deleteError}
              </Text>
            ) : null}

            <Text style={{ color: colors.textPrimary, fontSize: 12, fontWeight: '700' }}>
              {isGoogleOnlyUser
                ? `Type "${user?.email || ''}" to confirm:`
                : 'Re-enter your password to confirm:'}
            </Text>

            <TextInput
              style={{
                backgroundColor: colors.backgroundInput,
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 12,
                paddingHorizontal: 12,
                paddingVertical: 10,
                color: colors.textPrimary,
                fontSize: 14,
              }}
              placeholder={
                isGoogleOnlyUser ? user?.email || 'you@example.com' : 'Password'
              }
              placeholderTextColor={colors.textMuted}
              secureTextEntry={!isGoogleOnlyUser}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType={isGoogleOnlyUser ? 'email-address' : 'default'}
              value={isGoogleOnlyUser ? deleteConfirmEmail : deletePassword}
              onChangeText={
                isGoogleOnlyUser ? setDeleteConfirmEmail : setDeletePassword
              }
              editable={!isDeletingAccount}
            />

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
              <TouchableOpacity
                style={{
                  flex: 1,
                  paddingVertical: 12,
                  borderRadius: 12,
                  backgroundColor: colors.backgroundInput,
                  borderWidth: 1,
                  borderColor: colors.border,
                  alignItems: 'center',
                }}
                onPress={() => setShowDeleteModal(false)}
                disabled={isDeletingAccount}
              >
                <Text
                  style={{
                    color: colors.textSecondary,
                    fontWeight: '700',
                    fontSize: 13,
                  }}
                >
                  Cancel
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{
                  flex: 1.4,
                  paddingVertical: 12,
                  borderRadius: 12,
                  backgroundColor: '#DC2626',
                  alignItems: 'center',
                  opacity: isDeletingAccount ? 0.6 : 1,
                }}
                onPress={handleConfirmDeleteAccount}
                disabled={isDeletingAccount}
              >
                <Text
                  style={{
                    color: '#FFFFFF',
                    fontWeight: '800',
                    fontSize: 13,
                  }}
                >
                  {isDeletingAccount ? 'Submitting...' : 'Request Deletion'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>

      {/* Calculator Duress PIN Configuration Modal */}
      <Modal
        visible={showDuressPinModal}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isSavingDuressPin) setShowDuressPinModal(false);
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.75)',
            paddingBottom: Platform.OS === 'android' ? keyboardHeight : 0,
          }}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              flexGrow: 1,
              justifyContent: 'center',
              padding: 24,
            }}
          >
          <View
            style={{
              backgroundColor: colors.backgroundCard,
              borderRadius: 20,
              borderWidth: 1,
              borderColor: colors.border,
              padding: 22,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 8,
              }}
            >
              <Text
                style={{
                  fontSize: 17,
                  fontWeight: '800',
                  color: colors.textPrimary,
                }}
              >
                Calculator Duress PIN
              </Text>
              <TouchableOpacity
                onPress={() => setShowDuressPinModal(false)}
                style={{ padding: 4 }}
              >
                <Feather name="x" size={18} color={colors.textMuted} />
              </TouchableOpacity>
            </View>

            <Text
              style={{
                fontSize: 12,
                color: colors.textSecondary,
                lineHeight: 18,
                marginBottom: 14,
              }}
            >
              Set a unique 4–6 digit PIN to trigger silent SOS when you enter it
              and press "=" in the Calculator decoy. Synced encrypted to your
              account so it restores on reinstall.
            </Text>

            {hasDuressPin && savedDuressPin ? (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  backgroundColor: colors.backgroundInput,
                  borderColor: 'rgba(16, 185, 129, 0.35)',
                  borderWidth: 1,
                  borderRadius: 12,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  marginBottom: 12,
                  gap: 8,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      fontSize: 10,
                      fontWeight: '800',
                      color: '#10B981',
                      textTransform: 'uppercase',
                      letterSpacing: 0.6,
                    }}
                  >
                    Current Saved PIN
                  </Text>
                  <Text
                    style={{
                      fontSize: 17,
                      fontWeight: '900',
                      letterSpacing: revealDuressPin ? 5 : 3,
                      color: colors.textPrimary,
                      marginTop: 2,
                    }}
                  >
                    {revealDuressPin
                      ? savedDuressPin
                      : '•'.repeat(savedDuressPin.length)}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => {
                    if (revealDuressPin) {
                      setRevealDuressPin(false);
                      return;
                    }
                    Alert.alert(
                      'Show Saved PIN?',
                      'Make sure nobody else can see your screen before revealing your calculator duress PIN.',
                      [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Show', onPress: () => setRevealDuressPin(true) },
                      ],
                    );
                  }}
                  style={{ padding: 6 }}
                  accessibilityLabel={
                    revealDuressPin ? 'Hide saved PIN' : 'Show saved PIN'
                  }
                >
                  <Feather
                    name={revealDuressPin ? 'eye-off' : 'eye'}
                    size={18}
                    color={colors.textSecondary}
                  />
                </TouchableOpacity>
              </View>
            ) : null}

            <TextInput
              value={duressPinInput}
              onChangeText={text => {
                setDuressPinInput(text.replace(/[^0-9]/g, '').slice(0, 6));
                if (duressPinError) setDuressPinError(null);
              }}
              keyboardType="number-pad"
              secureTextEntry
              maxLength={6}
              placeholder="Enter 4–6 digit PIN"
              placeholderTextColor={colors.textMuted}
              style={{
                backgroundColor: colors.backgroundInput,
                borderColor: duressPinError ? '#EF4444' : colors.border,
                borderWidth: 1,
                borderRadius: 12,
                paddingHorizontal: 14,
                paddingVertical: 12,
                fontSize: 18,
                fontWeight: '700',
                letterSpacing: 4,
                color: colors.textPrimary,
                marginBottom: 8,
              }}
            />

            {duressPinError && (
              <Text
                style={{
                  color: '#EF4444',
                  fontSize: 12,
                  marginBottom: 10,
                  lineHeight: 16,
                }}
              >
                {duressPinError}
              </Text>
            )}

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
              <TouchableOpacity
                style={{
                  flex: 1,
                  backgroundColor: colors.backgroundInput,
                  borderColor: colors.border,
                  borderWidth: 1,
                  paddingVertical: 12,
                  borderRadius: 12,
                  alignItems: 'center',
                }}
                onPress={() => setShowDuressPinModal(false)}
              >
                <Text
                  style={{
                    color: colors.textSecondary,
                    fontSize: 13,
                    fontWeight: '700',
                  }}
                >
                  Cancel
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={{
                  flex: 1,
                  backgroundColor: colors.primary,
                  paddingVertical: 12,
                  borderRadius: 12,
                  alignItems: 'center',
                }}
                onPress={handleSaveDuressPin}
                disabled={isSavingDuressPin}
              >
                <Text
                  style={{
                    color: '#FFFFFF',
                    fontSize: 13,
                    fontWeight: '800',
                    opacity: isSavingDuressPin ? 0.6 : 1,
                  }}
                >
                  {isSavingDuressPin ? 'Saving...' : 'Save PIN'}
                </Text>
              </TouchableOpacity>
            </View>

            {hasDuressPin && (
              <TouchableOpacity
                style={{
                  marginTop: 12,
                  paddingVertical: 10,
                  borderRadius: 12,
                  alignItems: 'center',
                  backgroundColor: 'rgba(239, 68, 68, 0.1)',
                  borderWidth: 1,
                  borderColor: 'rgba(239, 68, 68, 0.3)',
                }}
                onPress={handleRemoveDuressPin}
              >
                <Text
                  style={{
                    color: '#EF4444',
                    fontSize: 12,
                    fontWeight: '700',
                  }}
                >
                  Remove Configured PIN
                </Text>
              </TouchableOpacity>
            )}
          </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>

      {/* OEM Battery Optimization Guide Modal */}
      <Modal
        visible={showBatteryGuideModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowBatteryGuideModal(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.75)',
            justifyContent: 'flex-end',
          }}
        >
          <View
            style={{
              backgroundColor: colors.backgroundCard,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: 24,
              borderTopWidth: 1,
              borderColor: colors.border,
              maxHeight: '85%',
            }}
          >
            {(() => {
              const guide = BatteryOptimizationService.getManufacturerGuide(
                deviceInfo?.manufacturer,
              );
              return (
                <ScrollView showsVerticalScrollIndicator={false}>
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 12,
                    }}
                  >
                    <View style={{ flex: 1, paddingRight: 10 }}>
                      <Text
                        style={{
                          fontSize: 16,
                          fontWeight: '800',
                          color: colors.textPrimary,
                        }}
                      >
                        {guide.brandName}
                      </Text>
                      <Text
                        style={{
                          fontSize: 12,
                          color: colors.textMuted,
                          marginTop: 2,
                        }}
                      >
                        {guide.title}
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => setShowBatteryGuideModal(false)}
                      style={{ padding: 6 }}
                    >
                      <Feather name="x" size={18} color={colors.textMuted} />
                    </TouchableOpacity>
                  </View>

                  <View
                    style={{
                      backgroundColor: 'rgba(245, 158, 11, 0.1)',
                      borderColor: 'rgba(245, 158, 11, 0.3)',
                      borderWidth: 1,
                      borderRadius: 12,
                      padding: 12,
                      marginBottom: 16,
                      flexDirection: 'row',
                      alignItems: 'center',
                    }}
                  >
                    <Feather
                      name="alert-triangle"
                      size={14}
                      color="#F59E0B"
                      style={{ marginRight: 8 }}
                    />
                    <Text
                      style={{
                        fontSize: 12,
                        color: '#F59E0B',
                        lineHeight: 18,
                        flex: 1,
                      }}
                    >
                      {guide.description}
                    </Text>
                  </View>

                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '800',
                      color: colors.textSecondary,
                      marginBottom: 10,
                      letterSpacing: 0.5,
                    }}
                  >
                    STEP-BY-STEP INSTRUCTIONS:
                  </Text>

                  <View style={{ marginBottom: 20 }}>
                    {guide.steps.map((step, idx) => (
                      <View
                        key={idx}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'flex-start',
                          marginBottom: 10,
                        }}
                      >
                        <View
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: 11,
                            backgroundColor: colors.primary,
                            alignItems: 'center',
                            justifyContent: 'center',
                            marginRight: 10,
                            marginTop: 1,
                          }}
                        >
                          <Text
                            style={{
                              color: '#FFFFFF',
                              fontSize: 11,
                              fontWeight: '800',
                            }}
                          >
                            {idx + 1}
                          </Text>
                        </View>
                        <Text
                          style={{
                            flex: 1,
                            fontSize: 13,
                            color: colors.textPrimary,
                            lineHeight: 20,
                          }}
                        >
                          {step}
                        </Text>
                      </View>
                    ))}
                  </View>

                  <TouchableOpacity
                    style={{
                      backgroundColor: colors.primary,
                      paddingVertical: 14,
                      borderRadius: 14,
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginBottom: 10,
                    }}
                    onPress={handleOpenManufacturerSettings}
                    activeOpacity={0.8}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Feather
                        name="settings"
                        size={14}
                        color="#FFFFFF"
                        style={{ marginRight: 6 }}
                      />
                      <Text
                        style={{
                          color: '#FFFFFF',
                          fontSize: 14,
                          fontWeight: '800',
                        }}
                      >
                        Open Device Power Settings
                      </Text>
                    </View>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={{
                      backgroundColor: colors.backgroundInput,
                      borderColor: colors.border,
                      borderWidth: 1,
                      paddingVertical: 12,
                      borderRadius: 14,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                    onPress={() => setShowBatteryGuideModal(false)}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={{
                        color: colors.textSecondary,
                        fontSize: 13,
                        fontWeight: '700',
                      }}
                    >
                      Done / Close
                    </Text>
                  </TouchableOpacity>
                </ScrollView>
              );
            })()}
          </View>
        </View>
      </Modal>

      <ReportProblemModal
        visible={showReportProblemModal}
        initialTab={reportModalInitialTab}
        onClose={() => setShowReportProblemModal(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  backButton: {
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  backText: {
    fontSize: 14,
    fontWeight: '800',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '900',
  },
  scrollContent: {
    padding: 18,
    gap: 12,
    paddingBottom: 44,
  },
  deletionBanner: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 8,
    marginBottom: 4,
  },
  deletionBannerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  deletionBannerTitle: {
    color: '#F59E0B',
    fontSize: 13.5,
    fontWeight: '800',
    flex: 1,
  },
  deletionBannerBody: {
    fontSize: 12,
    lineHeight: 17,
  },
  deletionCancelBtn: {
    marginTop: 2,
    backgroundColor: '#F59E0B',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 40,
  },
  deletionCancelBtnText: {
    color: '#0F172A',
    fontSize: 12.5,
    fontWeight: '800',
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.1,
    marginTop: 14,
    marginBottom: 2,
    marginLeft: 4,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  settingRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 13,
  },
  settingInfo: {
    flex: 1,
    marginRight: 14,
  },
  settingLabel: {
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 2,
  },
  settingSub: {
    fontSize: 11,
    lineHeight: 16,
  },
  divider: {
    height: 1,
  },
  themeRow: {
    flexDirection: 'row',
    gap: 10,
    paddingVertical: 10,
  },
  themeBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
    borderWidth: 1,
  },
  themeBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  actionItem: {
    paddingVertical: 14,
  },
  actionItemText: {
    fontSize: 13,
    fontWeight: '700',
  },
  signOutBtn: {
    marginTop: 14,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.35)',
  },
  signOutText: {
    color: '#EF4444',
    fontSize: 14,
    fontWeight: '800',
  },
  deleteAccountBtn: {
    marginTop: 10,
    paddingVertical: 12,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(239, 68, 68, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.25)',
  },
  deleteAccountText: {
    color: '#EF4444',
    fontSize: 13,
    fontWeight: '700',
  },
  versionFooter: {
    textAlign: 'center',
    fontSize: 11,
    color: '#64748B',
    marginTop: 10,
  },
});
