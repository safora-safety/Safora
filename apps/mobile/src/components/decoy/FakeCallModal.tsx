import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  Vibration,
  StatusBar,
  Platform,
  Animated,
  Easing,
} from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import {
  FakeCallService,
  FakeCallLanguage,
} from '../../services/FakeCallService';
import { typography } from '../../theme/typography';
import { Feather } from '../common/Icon';

interface FakeCallModalProps {
  visible: boolean;
  onClose: () => void;
  callerName?: string;
  callerNumber?: string;
}

const DTMF_KEYS: Array<{ digit: string; letters: string }> = [
  { digit: '1', letters: '' },
  { digit: '2', letters: 'ABC' },
  { digit: '3', letters: 'DEF' },
  { digit: '4', letters: 'GHI' },
  { digit: '5', letters: 'JKL' },
  { digit: '6', letters: 'MNO' },
  { digit: '7', letters: 'PQRS' },
  { digit: '8', letters: 'TUV' },
  { digit: '9', letters: 'WXYZ' },
  { digit: '*', letters: '' },
  { digit: '0', letters: '+' },
  { digit: '#', letters: '' },
];

export const FakeCallModal: React.FC<FakeCallModalProps> = ({
  visible,
  onClose,
  callerName = 'Mom',
  callerNumber = '+91 98765 43210',
}) => {
  const insets = useSafeAreaInsets();
  const topInset = Math.max(
    insets.top,
    Platform.OS === 'android' ? StatusBar.currentHeight || 28 : 0,
  );
  const [callState, setCallState] = useState<'incoming' | 'connected' | 'ended'>(
    'incoming',
  );
  const [callSeconds, setCallSeconds] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isSpeaker, setIsSpeaker] = useState(false);
  const [isOnHold, setIsOnHold] = useState(false);
  const [showKeypad, setShowKeypad] = useState(false);
  const [dtmfDigits, setDtmfDigits] = useState('');
  const [statusToast, setStatusToast] = useState<string | null>(null);
  const [language, setLanguage] = useState<FakeCallLanguage>('en');

  const endTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const ringOneAnim = useRef(new Animated.Value(0)).current;
  const ringTwoAnim = useRef(new Animated.Value(0)).current;
  const acceptPulseAnim = useRef(new Animated.Value(1)).current;

  // Load language preference
  useEffect(() => {
    FakeCallService.getPreferredLanguage().then(setLanguage);
  }, [visible]);

  // Clear timers helper
  const clearEndTimer = () => {
    if (endTimerRef.current) {
      clearTimeout(endTimerRef.current);
      endTimerRef.current = null;
    }
  };

  const clearToastTimer = () => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
  };

  // Concentric incoming ring pulse + Accept button pulse
  useEffect(() => {
    if (!visible || callState !== 'incoming') {
      ringOneAnim.setValue(0);
      ringTwoAnim.setValue(0);
      acceptPulseAnim.setValue(1);
      return;
    }

    const ringOneLoop = Animated.loop(
      Animated.timing(ringOneAnim, {
        toValue: 1,
        duration: 2100,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    );

    const ringTwoLoop = Animated.loop(
      Animated.sequence([
        Animated.delay(900),
        Animated.timing(ringTwoAnim, {
          toValue: 1,
          duration: 2100,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]),
    );

    const acceptPulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(acceptPulseAnim, {
          toValue: 1.07,
          duration: 680,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(acceptPulseAnim, {
          toValue: 1,
          duration: 680,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );

    ringOneLoop.start();
    ringTwoLoop.start();
    acceptPulseLoop.start();

    return () => {
      ringOneLoop.stop();
      ringTwoLoop.stop();
      acceptPulseLoop.stop();
    };
  }, [visible, callState, ringOneAnim, ringTwoAnim, acceptPulseAnim]);

  // Vibration pattern while ringing
  useEffect(() => {
    if (visible && callState === 'incoming') {
      Vibration.vibrate([500, 1000, 500, 1000], true);
    } else {
      Vibration.cancel();
    }
    return () => {
      Vibration.cancel();
    };
  }, [visible, callState]);

  // Stop fake call audio & timers when modal closes or unmounts
  useEffect(() => {
    if (!visible) {
      Vibration.cancel();
      clearEndTimer();
      clearToastTimer();
      FakeCallService.stopFakeCallAudio();
    }
    return () => {
      Vibration.cancel();
      clearEndTimer();
      clearToastTimer();
      FakeCallService.stopFakeCallAudio();
    };
  }, [visible]);

  // Call timer when connected and not on hold
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | undefined;
    if (visible && callState === 'connected' && !isOnHold) {
      interval = setInterval(() => {
        setCallSeconds(s => s + 1);
      }, 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [visible, callState, isOnHold]);

  // Reset on open
  useEffect(() => {
    if (visible) {
      clearEndTimer();
      clearToastTimer();
      setCallState('incoming');
      setCallSeconds(0);
      setIsMuted(false);
      setIsSpeaker(false);
      setIsOnHold(false);
      setShowKeypad(false);
      setDtmfDigits('');
      setStatusToast(null);
    }
  }, [visible]);

  const showTransientToast = (msg: string) => {
    clearToastTimer();
    setStatusToast(msg);
    toastTimerRef.current = setTimeout(() => {
      setStatusToast(null);
      toastTimerRef.current = null;
    }, 1800);
  };

  const handleAccept = () => {
    Vibration.cancel();
    setCallState('connected');
    setIsOnHold(false);
    FakeCallService.startFakeCallAudio(language, isSpeaker);
  };

  const handleEndCall = () => {
    if (callState === 'ended') return;
    Vibration.cancel();
    FakeCallService.stopFakeCallAudio();
    setShowKeypad(false);
    setStatusToast(null);
    setCallState('ended');
    clearEndTimer();
    endTimerRef.current = setTimeout(() => {
      endTimerRef.current = null;
      onClose();
    }, 450);
  };

  const toggleSpeaker = () => {
    const next = !isSpeaker;
    setIsSpeaker(next);
    if (callState === 'connected' && !isOnHold) {
      FakeCallService.startFakeCallAudio(language, next);
    }
  };

  const toggleHold = () => {
    const next = !isOnHold;
    setIsOnHold(next);
    if (callState !== 'connected') return;
    if (next) {
      FakeCallService.stopFakeCallAudio();
    } else {
      FakeCallService.startFakeCallAudio(language, isSpeaker);
    }
  };

  const toggleLanguage = () => {
    const next: FakeCallLanguage = language === 'en' ? 'hi' : 'en';
    setLanguage(next);
    FakeCallService.setPreferredLanguage(next);
    if (callState === 'connected' && !isOnHold) {
      FakeCallService.startFakeCallAudio(next, isSpeaker);
    }
  };

  const handleAddCall = () => {
    showTransientToast('Unable to add another call');
  };

  const handleDtmfPress = (digit: string) => {
    setDtmfDigits(prev => (prev.length < 20 ? prev + digit : prev));
  };

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60)
      .toString()
      .padStart(2, '0');
    const s = (sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  const avatarInitial = (() => {
    const chars = Array.from((callerName || 'M').trim());
    return chars[0] ? chars[0].toUpperCase() : 'M';
  })();

  const ringOneScale = ringOneAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.85],
  });
  const ringOneOpacity = ringOneAnim.interpolate({
    inputRange: [0, 0.2, 1],
    outputRange: [0.45, 0.35, 0],
  });
  const ringTwoScale = ringTwoAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.95],
  });
  const ringTwoOpacity = ringTwoAnim.interpolate({
    inputRange: [0, 0.2, 1],
    outputRange: [0.4, 0.3, 0],
  });

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={false}
      statusBarTranslucent
      onRequestClose={handleEndCall}
    >
      <StatusBar barStyle="light-content" />
      <SafeAreaView
        style={[
          styles.container,
          {
            paddingTop: topInset,
            paddingBottom: Math.max(insets.bottom, 18),
          },
        ]}
      >
        {/* Subtle ambient OLED radial glow tints */}
        <View
          pointerEvents="none"
          style={[
            styles.ambientGlowTop,
            callState === 'connected'
              ? styles.ambientGlowEmerald
              : callState === 'ended'
                ? styles.ambientGlowDim
                : styles.ambientGlowBlue,
          ]}
        />
        <View
          pointerEvents="none"
          style={[
            styles.ambientGlowBottom,
            callState === 'connected'
              ? styles.ambientGlowBottomEmerald
              : styles.ambientGlowBottomBlue,
          ]}
        />

        {callState === 'incoming' ? (
          <View style={styles.incomingView}>
            {/* Discreet corner language toggle */}
            <View style={styles.topUtilityRow}>
              <View style={styles.topSpacer} />
              <TouchableOpacity
                style={styles.discreetLangPill}
                onPress={toggleLanguage}
                activeOpacity={0.6}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessibilityRole="button"
                accessibilityLabel="Toggle call language"
              >
                <Text
                  style={[
                    styles.discreetLangText,
                    language === 'en' && styles.discreetLangTextActive,
                  ]}
                >
                  EN
                </Text>
                <Text style={styles.discreetLangSep}>/</Text>
                <Text
                  style={[
                    styles.discreetLangText,
                    language === 'hi' && styles.discreetLangTextActive,
                  ]}
                >
                  HI
                </Text>
              </TouchableOpacity>
            </View>

            {/* Caller info + animated concentric rings */}
            <View style={styles.callerHeaderIncoming}>
              <View style={styles.avatarRingStage}>
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.pulseRing,
                    {
                      opacity: ringOneOpacity,
                      transform: [{ scale: ringOneScale }],
                    },
                  ]}
                />
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.pulseRing,
                    styles.pulseRingOuter,
                    {
                      opacity: ringTwoOpacity,
                      transform: [{ scale: ringTwoScale }],
                    },
                  ]}
                />
                <View style={styles.avatarLarge}>
                  <Text style={styles.avatarInitials}>{avatarInitial}</Text>
                </View>
              </View>

              <Text style={styles.callerNameText} numberOfLines={1}>
                {callerName}
              </Text>
              <Text style={styles.callerNumberText}>
                Mobile · {callerNumber}
              </Text>
              <Text style={styles.incomingStatusText}>Incoming call</Text>
            </View>

            {/* Bottom authentic Decline / Accept controls */}
            <View style={styles.actionsRow}>
              <View style={styles.actionItem}>
                <TouchableOpacity
                  style={[styles.actionBtn, styles.declineBtn]}
                  onPress={handleEndCall}
                  activeOpacity={0.82}
                  accessibilityRole="button"
                  accessibilityLabel="Decline incoming call"
                >
                  <Feather name="phone-off" size={28} color="#FFFFFF" />
                </TouchableOpacity>
                <Text style={styles.btnLabel}>Decline</Text>
              </View>

              <View style={styles.actionItem}>
                <Animated.View
                  style={{ transform: [{ scale: acceptPulseAnim }] }}
                >
                  <TouchableOpacity
                    style={[styles.actionBtn, styles.acceptBtn]}
                    onPress={handleAccept}
                    activeOpacity={0.82}
                    accessibilityRole="button"
                    accessibilityLabel="Accept incoming call"
                  >
                    <Feather name="phone" size={28} color="#FFFFFF" />
                  </TouchableOpacity>
                </Animated.View>
                <Text style={styles.btnLabel}>Accept</Text>
              </View>
            </View>
          </View>
        ) : callState === 'ended' ? (
          <View style={styles.endedView}>
            <View style={[styles.avatarLarge, styles.endedAvatar]}>
              <Text style={styles.avatarInitialsDim}>{avatarInitial}</Text>
            </View>
            <Text style={styles.callerNameText} numberOfLines={1}>
              {callerName}
            </Text>
            <Text style={styles.endedStatusText}>Call ended</Text>
          </View>
        ) : (
          <View style={styles.connectedView}>
            {/* In-call header */}
            <View style={styles.callerHeaderConnected}>
              {!showKeypad && (
                <View style={[styles.avatarLarge, styles.connectedAvatar]}>
                  <Text style={styles.avatarInitials}>{avatarInitial}</Text>
                </View>
              )}
              <Text style={styles.callerNameText} numberOfLines={1}>
                {callerName}
              </Text>
              <Text
                style={[
                  styles.connectedDuration,
                  typography.tabularNums,
                  isOnHold && styles.connectedDurationHold,
                ]}
              >
                {formatDuration(callSeconds)}
              </Text>
              <View style={styles.hdRow}>
                <View
                  style={[
                    styles.hdDot,
                    isOnHold && { backgroundColor: '#F59E0B' },
                  ]}
                />
                <Text style={styles.hdText}>
                  {isOnHold ? 'On hold' : 'HD Audio'}
                </Text>
              </View>
              {statusToast ? (
                <View style={styles.toastPill}>
                  <Text style={styles.toastText}>{statusToast}</Text>
                </View>
              ) : null}
            </View>

            {/* Either DTMF Keypad overlay OR 6-button Call Control Grid */}
            {showKeypad ? (
              <View style={styles.keypadWrap}>
                <View style={styles.dtmfDisplayRow}>
                  <Text
                    style={[styles.dtmfDisplayText, typography.tabularNums]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                  >
                    {dtmfDigits || ' '}
                  </Text>
                  {dtmfDigits.length > 0 && (
                    <TouchableOpacity
                      onPress={() => setDtmfDigits(prev => prev.slice(0, -1))}
                      style={styles.dtmfBackspaceBtn}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      accessibilityRole="button"
                      accessibilityLabel="Backspace digit"
                    >
                      <Feather name="delete" size={20} color="#CBD5E1" />
                    </TouchableOpacity>
                  )}
                </View>

                <View style={styles.dtmfGrid}>
                  {DTMF_KEYS.map(item => (
                    <TouchableOpacity
                      key={item.digit}
                      style={styles.dtmfKey}
                      onPress={() => handleDtmfPress(item.digit)}
                      activeOpacity={0.65}
                      accessibilityRole="button"
                      accessibilityLabel={`Dial ${item.digit}`}
                    >
                      <Text style={styles.dtmfDigit}>{item.digit}</Text>
                      {item.letters ? (
                        <Text style={styles.dtmfLetters}>{item.letters}</Text>
                      ) : (
                        <Text style={styles.dtmfLettersSpacer}> </Text>
                      )}
                    </TouchableOpacity>
                  ))}
                </View>

                <TouchableOpacity
                  onPress={() => setShowKeypad(false)}
                  style={styles.hideKeypadBtn}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel="Hide keypad"
                >
                  <Text style={styles.hideKeypadText}>Hide</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.inCallGrid}>
                {/* 1. Mute */}
                <View style={styles.gridItem}>
                  <TouchableOpacity
                    style={[styles.gridBtn, isMuted && styles.gridBtnActive]}
                    onPress={() => setIsMuted(v => !v)}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel={isMuted ? 'Unmute call' : 'Mute call'}
                  >
                    <Feather
                      name={isMuted ? 'mic-off' : 'mic'}
                      size={24}
                      color={isMuted ? '#05070B' : '#F8FAFC'}
                    />
                  </TouchableOpacity>
                  <Text
                    style={[
                      styles.gridBtnLabel,
                      isMuted && styles.gridBtnLabelBright,
                    ]}
                  >
                    Mute
                  </Text>
                </View>

                {/* 2. Keypad */}
                <View style={styles.gridItem}>
                  <TouchableOpacity
                    style={styles.gridBtn}
                    onPress={() => setShowKeypad(true)}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel="Open keypad"
                  >
                    <Feather name="grid" size={24} color="#F8FAFC" />
                  </TouchableOpacity>
                  <Text style={styles.gridBtnLabel}>Keypad</Text>
                </View>

                {/* 3. Speaker */}
                <View style={styles.gridItem}>
                  <TouchableOpacity
                    style={[styles.gridBtn, isSpeaker && styles.gridBtnActive]}
                    onPress={toggleSpeaker}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel={
                      isSpeaker ? 'Turn speaker off' : 'Turn speaker on'
                    }
                  >
                    <Feather
                      name={isSpeaker ? 'volume-2' : 'volume-1'}
                      size={24}
                      color={isSpeaker ? '#05070B' : '#F8FAFC'}
                    />
                  </TouchableOpacity>
                  <Text
                    style={[
                      styles.gridBtnLabel,
                      isSpeaker && styles.gridBtnLabelBright,
                    ]}
                  >
                    Speaker
                  </Text>
                </View>

                {/* 4. Hold */}
                <View style={styles.gridItem}>
                  <TouchableOpacity
                    style={[styles.gridBtn, isOnHold && styles.gridBtnActive]}
                    onPress={toggleHold}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel={isOnHold ? 'Resume call' : 'Hold call'}
                  >
                    <Feather
                      name={isOnHold ? 'play' : 'pause'}
                      size={24}
                      color={isOnHold ? '#05070B' : '#F8FAFC'}
                    />
                  </TouchableOpacity>
                  <Text
                    style={[
                      styles.gridBtnLabel,
                      isOnHold && styles.gridBtnLabelBright,
                    ]}
                  >
                    Hold
                  </Text>
                </View>

                {/* 5. Add call */}
                <View style={styles.gridItem}>
                  <TouchableOpacity
                    style={styles.gridBtn}
                    onPress={handleAddCall}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel="Add call"
                  >
                    <Feather name="user-plus" size={23} color="#F8FAFC" />
                  </TouchableOpacity>
                  <Text style={styles.gridBtnLabel}>Add call</Text>
                </View>

                {/* 6. Audio (discreet EN/HI toggle) */}
                <View style={styles.gridItem}>
                  <TouchableOpacity
                    style={styles.gridBtn}
                    onPress={toggleLanguage}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel="Switch audio"
                  >
                    <Feather name="headphones" size={23} color="#F8FAFC" />
                    <Text style={styles.audioLangMicro}>
                      {language.toUpperCase()}
                    </Text>
                  </TouchableOpacity>
                  <Text style={styles.gridBtnLabel}>Audio</Text>
                </View>
              </View>
            )}

            {/* End Call Button */}
            <View style={styles.endCallWrapper}>
              <TouchableOpacity
                style={[styles.actionBtn, styles.declineBtn, styles.endBtnSize]}
                onPress={handleEndCall}
                activeOpacity={0.82}
                accessibilityRole="button"
                accessibilityLabel="End call"
              >
                <Feather name="phone-off" size={30} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
          </View>
        )}
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#05070B',
    overflow: 'hidden',
  },
  ambientGlowTop: {
    position: 'absolute',
    top: -120,
    alignSelf: 'center',
    width: 420,
    height: 420,
    borderRadius: 210,
  },
  ambientGlowBlue: {
    backgroundColor: 'rgba(37, 99, 235, 0.14)',
  },
  ambientGlowEmerald: {
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
  },
  ambientGlowDim: {
    backgroundColor: 'rgba(148, 163, 184, 0.05)',
  },
  ambientGlowBottom: {
    position: 'absolute',
    bottom: -160,
    right: -100,
    width: 360,
    height: 360,
    borderRadius: 180,
  },
  ambientGlowBottomBlue: {
    backgroundColor: 'rgba(14, 165, 233, 0.08)',
  },
  ambientGlowBottomEmerald: {
    backgroundColor: 'rgba(16, 185, 129, 0.07)',
  },
  incomingView: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 28,
    paddingTop: 12,
    paddingBottom: 38,
  },
  topUtilityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 30,
  },
  topSpacer: { width: 48 },
  discreetLangPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.07)',
  },
  discreetLangText: {
    fontSize: 10,
    fontWeight: '600',
    color: 'rgba(148, 163, 184, 0.45)',
    letterSpacing: 0.4,
  },
  discreetLangTextActive: {
    color: 'rgba(226, 232, 240, 0.78)',
    fontWeight: '700',
  },
  discreetLangSep: {
    fontSize: 10,
    color: 'rgba(148, 163, 184, 0.25)',
  },
  callerHeaderIncoming: {
    alignItems: 'center',
    marginTop: -40,
  },
  avatarRingStage: {
    width: 176,
    height: 176,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  pulseRing: {
    position: 'absolute',
    width: 106,
    height: 106,
    borderRadius: 53,
    borderWidth: 1.5,
    borderColor: 'rgba(56, 189, 248, 0.55)',
    backgroundColor: 'rgba(56, 189, 248, 0.06)',
  },
  pulseRingOuter: {
    borderColor: 'rgba(16, 185, 129, 0.4)',
    backgroundColor: 'rgba(16, 185, 129, 0.04)',
  },
  avatarLarge: {
    width: 104,
    height: 104,
    borderRadius: 52,
    backgroundColor: '#161E2E',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  connectedAvatar: {
    width: 88,
    height: 88,
    borderRadius: 44,
    marginBottom: 16,
    borderColor: 'rgba(16, 185, 129, 0.4)',
  },
  endedAvatar: {
    marginBottom: 18,
    opacity: 0.55,
    borderColor: 'rgba(148, 163, 184, 0.2)',
  },
  avatarInitials: {
    fontSize: 40,
    fontWeight: '600',
    color: '#F1F5F9',
  },
  avatarInitialsDim: {
    fontSize: 40,
    fontWeight: '500',
    color: '#94A3B8',
  },
  callerNameText: {
    fontSize: 32,
    fontWeight: '600',
    color: '#F8FAFC',
    letterSpacing: -0.3,
    marginBottom: 6,
    maxWidth: '92%',
    textAlign: 'center',
  },
  callerNumberText: {
    fontSize: 15,
    color: 'rgba(203, 213, 225, 0.72)',
    marginBottom: 10,
    letterSpacing: 0.2,
  },
  incomingStatusText: {
    fontSize: 14,
    color: '#94A3B8',
    fontWeight: '400',
    letterSpacing: 0.3,
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 22,
    marginBottom: 18,
  },
  actionItem: {
    alignItems: 'center',
    gap: 10,
  },
  actionBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    justifyContent: 'center',
    alignItems: 'center',
  },
  endBtnSize: {
    width: 74,
    height: 74,
    borderRadius: 37,
  },
  acceptBtn: {
    backgroundColor: '#16A34A',
    shadowColor: '#22C55E',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.45,
    shadowRadius: 16,
    elevation: 10,
  },
  declineBtn: {
    backgroundColor: '#DC2626',
    shadowColor: '#EF4444',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.45,
    shadowRadius: 16,
    elevation: 10,
  },
  btnLabel: {
    color: 'rgba(241, 245, 249, 0.85)',
    fontSize: 13,
    fontWeight: '500',
  },
  endedView: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  endedStatusText: {
    fontSize: 15,
    color: '#94A3B8',
    marginTop: 6,
    fontWeight: '500',
  },
  connectedView: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingTop: 34,
    paddingBottom: 34,
  },
  callerHeaderConnected: {
    alignItems: 'center',
  },
  connectedDuration: {
    fontSize: 18,
    color: '#E2E8F0',
    fontWeight: '500',
    letterSpacing: 1.2,
    marginTop: 2,
  },
  connectedDurationHold: {
    color: '#FBBF24',
  },
  hdRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
  },
  hdDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10B981',
  },
  hdText: {
    fontSize: 12,
    color: '#94A3B8',
    fontWeight: '500',
    letterSpacing: 0.4,
  },
  toastPill: {
    marginTop: 12,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  toastText: {
    color: '#E2E8F0',
    fontSize: 12,
    fontWeight: '500',
  },
  inCallGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    rowGap: 26,
  },
  gridItem: {
    width: '30%',
    alignItems: 'center',
    gap: 8,
  },
  gridBtn: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  gridBtnActive: {
    backgroundColor: '#F8FAFC',
  },
  audioLangMicro: {
    position: 'absolute',
    bottom: 11,
    fontSize: 8.5,
    fontWeight: '700',
    color: 'rgba(226, 232, 240, 0.72)',
    letterSpacing: 0.5,
  },
  gridBtnLabel: {
    fontSize: 12,
    color: 'rgba(226, 232, 240, 0.78)',
    fontWeight: '400',
  },
  gridBtnLabelBright: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  keypadWrap: {
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  dtmfDisplayRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    marginBottom: 14,
    paddingHorizontal: 16,
  },
  dtmfDisplayText: {
    flex: 1,
    textAlign: 'center',
    color: '#F8FAFC',
    fontSize: 28,
    fontWeight: '400',
    letterSpacing: 3,
  },
  dtmfBackspaceBtn: {
    position: 'absolute',
    right: 12,
    padding: 8,
  },
  dtmfGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    width: '100%',
    maxWidth: 276,
    rowGap: 14,
  },
  dtmfKey: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dtmfDigit: {
    fontSize: 28,
    fontWeight: '400',
    color: '#F8FAFC',
    lineHeight: 32,
  },
  dtmfLetters: {
    fontSize: 9,
    fontWeight: '600',
    color: '#94A3B8',
    letterSpacing: 1.4,
    marginTop: 1,
  },
  dtmfLettersSpacer: {
    fontSize: 9,
    marginTop: 1,
  },
  hideKeypadBtn: {
    marginTop: 16,
    paddingHorizontal: 18,
    paddingVertical: 6,
  },
  hideKeypadText: {
    color: '#E2E8F0',
    fontSize: 14,
    fontWeight: '500',
  },
  endCallWrapper: {
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 14,
  },
});

export default FakeCallModal;
