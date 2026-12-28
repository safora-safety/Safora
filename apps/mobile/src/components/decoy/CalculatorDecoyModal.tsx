import React, { useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  Vibration,
  StatusBar,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SosService } from '../../services/sosService';
import { getCurrentCoordinates } from '../../services/locationService';
import { AudioRecorderService } from '../../services/audioRecorderService';
import { getDuressPin } from '../../services/duressPinService';
import { typography } from '../../theme/typography';
import Feather from 'react-native-vector-icons/Feather';

interface CalculatorDecoyModalProps {
  visible: boolean;
  onClose: () => void;
  duressPin?: string;
}

export const CalculatorDecoyModal: React.FC<CalculatorDecoyModalProps> = ({
  visible,
  onClose,
  duressPin,
}) => {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = 16;
  const buttonGap = 12;
  const maxWidthBtn = Math.floor(
    (windowWidth - horizontalPadding * 2 - buttonGap * 3) / 4,
  );
  const maxHeightBtn = Math.floor((windowHeight * 0.56 - buttonGap * 4) / 5);
  const buttonSize = Math.max(48, Math.min(76, maxWidthBtn, maxHeightBtn));
  const zeroButtonWidth = buttonSize * 2 + buttonGap;
  const buttonFontSize = Math.max(22, Math.min(32, Math.round(buttonSize * 0.42)));

  const [display, setDisplay] = useState('0');
  const [prevVal, setPrevVal] = useState<number | null>(null);
  const [operator, setOperator] = useState<string | null>(null);
  const [clearOnNext, setClearOnNext] = useState(false);
  const [configuredPin, setConfiguredPin] = useState<string | null>(null);
  const cancelledRef = useRef(false);
  const rawDigitBufferRef = useRef('');
  const duressInFlightRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const retryResolveRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    // Always reset calculator input/state when opening or closing the decoy modal
    rawDigitBufferRef.current = '';
    setDisplay('0');
    setPrevVal(null);
    setOperator(null);
    setClearOnNext(false);

    if (!visible) return;
    if (duressPin !== undefined) {
      setConfiguredPin(null);
      return;
    }
    // Clear stale cached PIN immediately while loading fresh value from Keychain
    setConfiguredPin(null);
    let cancelled = false;
    getDuressPin()
      .then(pin => {
        if (!cancelled) {
          setConfiguredPin(pin);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setConfiguredPin(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [visible, duressPin]);

  const activeDuressPin = duressPin !== undefined ? duressPin : configuredPin;

  useEffect(() => {
    cancelledRef.current = false;
    return () => {
      cancelledRef.current = true;
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      if (retryResolveRef.current) {
        const resolvePending = retryResolveRef.current;
        retryResolveRef.current = null;
        resolvePending();
      }
    };
  }, []);

  const handleNumber = (digit: string) => {
    if (clearOnNext) {
      rawDigitBufferRef.current = digit;
      setDisplay(digit);
      setClearOnNext(false);
    } else {
      if (rawDigitBufferRef.current.length < 9) {
        rawDigitBufferRef.current += digit;
      }
      if (display === '0') {
        setDisplay(digit);
      } else if (display.length < 9) {
        setDisplay(display + digit);
      }
    }
  };

  const handleOperator = (op: string) => {
    rawDigitBufferRef.current = '';
    setPrevVal(parseFloat(display));
    setOperator(op);
    setClearOnNext(true);
  };

  const handleClear = () => {
    rawDigitBufferRef.current = '';
    setDisplay('0');
    setPrevVal(null);
    setOperator(null);
    setClearOnNext(false);
  };

  const dispatchSilentSosWithRetry = async (
    coords: { latitude: number; longitude: number },
    attemptsLeft = 3,
  ): Promise<string | number | undefined> => {
    const delays = [5000, 15000, 30000];
    for (let attempt = 0; attempt < attemptsLeft; attempt++) {
      if (cancelledRef.current) return undefined;
      try {
        const res = await SosService.triggerSOS({
          latitude: coords.latitude,
          longitude: coords.longitude,
        });
        if (res?.alert?.id) {
          return res.alert.id;
        }
      } catch {
        if (attempt < attemptsLeft - 1 && !cancelledRef.current) {
          await new Promise<void>(resolve => {
            retryResolveRef.current = resolve;
            retryTimerRef.current = setTimeout(() => {
              retryTimerRef.current = null;
              retryResolveRef.current = null;
              resolve();
            }, delays[attempt] || 10000);
          });
        }
      }
    }
    return undefined;
  };

  const handleEqual = async () => {
    // Secret Duress Check (only when a custom PIN is configured — no default PIN!)
    // Use raw digit buffer so leading-zero PINs like "0482" match accurately
    const enteredPin = rawDigitBufferRef.current;
    rawDigitBufferRef.current = '';
    if (
      activeDuressPin &&
      activeDuressPin.length >= 4 &&
      enteredPin === activeDuressPin &&
      operator === null
    ) {
      setDisplay('0');
      setPrevVal(null);
      setOperator(null);
      if (duressInFlightRef.current) {
        return;
      }
      duressInFlightRef.current = true;
      // Discreet single micro-pulse to confirm trigger without notifying attacker
      Vibration.vibrate(100);

      // Start silent ambient audio ONLY if mic permission is already granted
      // (NEVER pop a visible SAFORA permission dialog in front of an attacker!)
      // Trigger silent background SOS with retry queue
      (async () => {
        try {
          let audioStarted = false;
          try {
            const hasMicPermission =
              await AudioRecorderService.isPermissionGranted();
            if (hasMicPermission && !cancelledRef.current) {
              audioStarted = await AudioRecorderService.startRecording();
            }
          } catch {
            // Stay completely stealthy
          }

          const coords = await getCurrentCoordinates();
          if (cancelledRef.current) return;
          const alertId = await dispatchSilentSosWithRetry(coords, 3);
          if (alertId && audioStarted && !cancelledRef.current) {
            AudioRecorderService.setAlertId(alertId);
          }
        } catch {
          // Silently fails without suspicious error dialogs
        } finally {
          duressInFlightRef.current = false;
        }
      })();
      return;
    }

    if (operator && prevVal !== null) {
      const current = parseFloat(display);
      let result = 0;
      switch (operator) {
        case '+':
          result = prevVal + current;
          break;
        case '−':
          result = prevVal - current;
          break;
        case '×':
          result = prevVal * current;
          break;
        case '÷':
          result = current !== 0 ? prevVal / current : 0;
          break;
      }
      const formatted = Math.round(result * 100000) / 100000;
      setDisplay(String(formatted).slice(0, 9));
      setPrevVal(null);
      setOperator(null);
      setClearOnNext(true);
    }
  };

  const buttons = [
    [
      { label: 'C', type: 'function', action: handleClear },
      {
        label: '±',
        type: 'function',
        action: () => {
          rawDigitBufferRef.current = '';
          const num = parseFloat(display);
          if (!Number.isFinite(num) || num === 0) {
            setDisplay('0');
          } else {
            setDisplay(String(-num));
          }
        },
      },
      {
        label: '%',
        type: 'function',
        action: () => {
          rawDigitBufferRef.current = '';
          setDisplay(String(parseFloat(display) / 100));
        },
      },
      { label: '÷', type: 'operator', action: () => handleOperator('÷') },
    ],
    [
      { label: '7', type: 'number', action: () => handleNumber('7') },
      { label: '8', type: 'number', action: () => handleNumber('8') },
      { label: '9', type: 'number', action: () => handleNumber('9') },
      { label: '×', type: 'operator', action: () => handleOperator('×') },
    ],
    [
      { label: '4', type: 'number', action: () => handleNumber('4') },
      { label: '5', type: 'number', action: () => handleNumber('5') },
      { label: '6', type: 'number', action: () => handleNumber('6') },
      { label: '−', type: 'operator', action: () => handleOperator('−') },
    ],
    [
      { label: '1', type: 'number', action: () => handleNumber('1') },
      { label: '2', type: 'number', action: () => handleNumber('2') },
      { label: '3', type: 'number', action: () => handleNumber('3') },
      { label: '+', type: 'operator', action: () => handleOperator('+') },
    ],
    [
      { label: '0', type: 'zero', action: () => handleNumber('0') },
      {
        label: '.',
        type: 'number',
        action: () => {
          rawDigitBufferRef.current = '';
          if (!display.includes('.')) setDisplay(display + '.');
        },
      },
      { label: '=', type: 'operator', action: handleEqual },
    ],
  ];

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent={false}
      onRequestClose={onClose}
    >
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.container}>
        {/* Stealth Header */}
        <View style={styles.header}>
          <TouchableOpacity
            onPress={onClose}
            style={styles.exitBtn}
            hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
            activeOpacity={0.7}
            accessibilityLabel="Close Calculator"
          >
            <Feather name="x" size={20} color="#94A3B8" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Calculator</Text>
          <View style={{ width: 42 }} />
        </View>

        {/* Calculator Display */}
        <View style={styles.displayArea}>
          <Text
            style={[styles.displayText, typography.tabularNums]}
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            {display}
          </Text>
        </View>

        {/* Keypad Grid */}
        <View style={styles.keypad}>
          {buttons.map((row, rIdx) => (
            <View key={rIdx} style={styles.row}>
              {row.map(btn => {
                const isZero = btn.type === 'zero';
                const isOp = btn.type === 'operator';
                const isFunc = btn.type === 'function';

                return (
                  <TouchableOpacity
                    key={btn.label}
                    style={[
                      styles.button,
                      {
                        width: isZero ? zeroButtonWidth : buttonSize,
                        height: buttonSize,
                        borderRadius: buttonSize / 2,
                      },
                      isZero && {
                        alignItems: 'flex-start',
                        paddingLeft: Math.round(buttonSize * 0.39),
                      },
                      isOp && styles.opButton,
                      isFunc && styles.funcButton,
                    ]}
                    onPress={btn.action}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={[
                        styles.buttonText,
                        { fontSize: buttonFontSize },
                        isFunc && styles.funcText,
                        isOp && styles.opText,
                      ]}
                    >
                      {btn.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          ))}
        </View>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
    justifyContent: 'space-between',
    paddingBottom: 24,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 14,
  },
  exitBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#1E293B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  exitText: {
    color: '#94A3B8',
    fontSize: 16,
    fontWeight: '700',
  },
  headerTitle: {
    color: '#64748B',
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: 0.5,
  },
  displayArea: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'flex-end',
    paddingHorizontal: 24,
    paddingBottom: 16,
  },
  displayText: {
    color: '#FFFFFF',
    fontSize: 72,
    fontWeight: '300',
  },
  keypad: {
    paddingHorizontal: 16,
    gap: 12,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  button: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: '#333333',
    alignItems: 'center',
    justifyContent: 'center',
  },
  zeroButton: {
    width: 164,
    alignItems: 'flex-start',
    paddingLeft: 30,
  },
  funcButton: {
    backgroundColor: '#A5A5A5',
  },
  opButton: {
    backgroundColor: '#FF9F0A',
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: 32,
    fontWeight: '400',
  },
  funcText: {
    color: '#000000',
  },
  opText: {
    color: '#FFFFFF',
  },
});

export default CalculatorDecoyModal;
