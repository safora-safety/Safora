import {
  PermissionsAndroid,
  Platform,
  AppState,
  AppStateStatus,
  DeviceEventEmitter,
  NativeModules,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Sound } from 'react-native-nitro-sound';
import { SosService } from './sosService';
import {
  emitSosAudioChunk,
  joinSosAlertRoom,
  ensureSocketConnected,
} from './socketService';
import { getAccessToken } from './tokenService';

let isRecording = false;
let isStarting = false;
let isNativeAudioActive = false;
let pipelineGeneration = 0;
let currentPipelineAlertId: string | number | null = null;
let pipelineIntervalTimer: any = null;
let appStateSubscription: any = null;
let chunkSubscription: any = null;
let masterCompletionSubscription: any = null;
let failureSubscription: any = null;
const pendingChunkBuffer: any[] = [];
const MAX_PENDING_CHUNK_BUFFER = 60;
let pendingMasterUpload: { alertId: string | number; filePath: string } | null =
  null;

const TOTAL_DURATION_SEC = 30;
const MIC_PERMISSION_PROMPTED_KEY = '@safora_mic_permission_prompted';
const PENDING_MASTER_AUDIO_KEY = '@safora_pending_master_audio';
const MAX_PENDING_MASTER_AUDIO = 5;
const MAX_PENDING_AUDIO_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_PENDING_AUDIO_RETRIES = 5;

interface PendingMasterAudioEntry {
  alertId: string | number;
  filePath: string;
  queuedAt: number;
  retries?: number;
}

let isRecoveringEvidence = false;

async function readPendingMasterAudioQueue(): Promise<PendingMasterAudioEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(PENDING_MASTER_AUDIO_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function savePendingMasterAudioQueue(
  queue: PendingMasterAudioEntry[],
): Promise<void> {
  try {
    if (queue.length === 0) {
      await AsyncStorage.removeItem(PENDING_MASTER_AUDIO_KEY);
    } else {
      await AsyncStorage.setItem(
        PENDING_MASTER_AUDIO_KEY,
        JSON.stringify(queue.slice(-MAX_PENDING_MASTER_AUDIO)),
      );
    }
  } catch {}
}

async function persistFailedMasterAudio(
  alertId: string | number,
  filePath: string,
): Promise<void> {
  if (!alertId || !filePath) return;
  const list = await readPendingMasterAudioQueue();
  if (list.some(e => e.filePath === filePath && String(e.alertId) === String(alertId))) {
    return;
  }
  list.push({ alertId, filePath, queuedAt: Date.now() });
  await savePendingMasterAudioQueue(list);
}

async function deleteLocalAudioFileSafe(filePath: string): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await NativeModules.SafeWalkService?.deleteLocalAudioFile?.(filePath);
  } catch {}
}

export class AudioRecorderService {
  /**
   * Request microphone recording permission on Android with explicit user consent.
   */
  static async requestPermission(): Promise<boolean> {
    if (Platform.OS !== 'android') return true;
    try {
      const granted = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        {
          title: 'Microphone Consent for Safety Evidence',
          message:
            'SAFORA captures ambient audio when an emergency SOS is triggered. This evidence is stored securely and shared only with your emergency contacts and verified dispatchers. Do you allow microphone access for this safety feature?',
          buttonNeutral: 'Ask Later',
          buttonNegative: 'Deny',
          buttonPositive: 'Allow & Consent',
        },
      );
      return granted === PermissionsAndroid.RESULTS.GRANTED;
    } catch {
      return false;
    }
  }

  /**
   * Prompt user for microphone permission at most once unless forced.
   * Persists prompt state in AsyncStorage under @safora_mic_permission_prompted.
   */
  static async requestPermissionOnce(force = false): Promise<boolean> {
    if (Platform.OS !== 'android') return true;
    try {
      if (!force) {
        const alreadyPrompted = await AsyncStorage.getItem(
          MIC_PERMISSION_PROMPTED_KEY,
        );
        if (alreadyPrompted === 'true') {
          return await PermissionsAndroid.check(
            PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
          );
        }
      }

      await AsyncStorage.setItem(MIC_PERMISSION_PROMPTED_KEY, 'true');
      return await this.requestPermission();
    } catch {
      return false;
    }
  }

  /**
   * Check whether microphone permission is currently granted on the device.
   */
  static async isPermissionGranted(): Promise<boolean> {
    if (Platform.OS !== 'android') return true;
    try {
      return await PermissionsAndroid.check(
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      );
    } catch {
      return false;
    }
  }

  /**
   * Record that the consent modal was shown or dismissed by the user.
   */
  static async markConsentDecided(): Promise<void> {
    try {
      await AsyncStorage.setItem(MIC_PERMISSION_PROMPTED_KEY, 'true');
    } catch {
      // Ignore storage error
    }
  }

  /**
   * Dual-Pipe Emergency Audio Recording:
   * Pipe 1: Slices 5-second PCM/WAV chunks and emits them over Socket.IO (sos:audio_chunk).
   * Pipe 2: Maintains continuous 30-second unbroken master WAV recording for Cloudinary archival.
   */
  static async startRecording(
    alertId?: string | number,
    totalSeconds = TOTAL_DURATION_SEC,
  ): Promise<boolean> {
    if (isStarting) {
      return false;
    }
    isStarting = true;
    const myGen = ++pipelineGeneration;
    try {
      let hasPermission = await this.isPermissionGranted();
      if (myGen !== pipelineGeneration) return false;
      if (!hasPermission) {
        console.log(
          '[AudioRecorder] Microphone permission not yet granted, prompting user...',
        );
        hasPermission = await this.requestPermission();
      }
      if (!hasPermission || myGen !== pipelineGeneration) {
        if (!hasPermission) {
          console.warn(
            '[AudioRecorder] Microphone permission missing or denied, skipping audio recording',
          );
        }
        return false;
      }

      // Stop any previously running session safely
      if (isRecording || chunkSubscription || masterCompletionSubscription) {
        await this.stopSilent(false);
        if (myGen !== pipelineGeneration) return false;
      }

      // Pre-warm Socket.IO connection in background (non-blocking)
      ensureSocketConnected(4000).catch(() => {});

      if (alertId && alertId !== 'emergency' && alertId !== 'sos_emergency') {
        currentPipelineAlertId = alertId;
      }
      if (currentPipelineAlertId) {
        joinSosAlertRoom(currentPipelineAlertId);
      }

      // 1. Listen for native 5s audio slice events (Pipe 1)
      chunkSubscription = DeviceEventEmitter.addListener(
        'onSosAudioChunk',
        (chunk: any) => {
          if (myGen !== pipelineGeneration) return;
          if (chunk && chunk.data) {
            const resolvedId =
              chunk.alertId &&
              chunk.alertId !== 'emergency' &&
              chunk.alertId !== 'sos_emergency'
                ? chunk.alertId
                : currentPipelineAlertId;

            if (
              resolvedId &&
              resolvedId !== 'emergency' &&
              resolvedId !== 'sos_emergency'
            ) {
              console.log(
                `[AudioRecorder] Emitting live audio slice #${chunk.seq} (alert ${resolvedId}) over Socket.IO`,
              );
              emitSosAudioChunk({
                ...chunk,
                alertId: resolvedId,
              });
            } else {
              console.log(
                `[AudioRecorder] Buffering live audio slice #${chunk.seq} while alert ID resolves...`,
              );
              if (pendingChunkBuffer.length >= MAX_PENDING_CHUNK_BUFFER) {
                pendingChunkBuffer.shift();
              }
              pendingChunkBuffer.push(chunk);
            }
          }
        },
      );

      // 2. Listen for native master 30s completion (Pipe 2)
      masterCompletionSubscription = DeviceEventEmitter.addListener(
        'onSosAudioMasterCompleted',
        async ({
          alertId: finishedAlertId,
          filePath,
          success,
          bytesRecorded,
          alreadyUploaded,
        }: any) => {
          if (myGen !== pipelineGeneration) return;
          const targetAlertId =
            finishedAlertId &&
            finishedAlertId !== 'emergency' &&
            finishedAlertId !== 'sos_emergency'
              ? finishedAlertId
              : currentPipelineAlertId;

          console.log(
            `[AudioRecorder] Native master audio completed for alert ${targetAlertId} (${filePath}, success=${success}, bytes=${bytesRecorded}, alreadyUploaded=${Boolean(alreadyUploaded)})`,
          );

          if (alreadyUploaded) {
            if (myGen === pipelineGeneration) {
              AudioRecorderService.cleanupPipeline();
            }
            return;
          }

          if (success && filePath) {
            if (
              targetAlertId &&
              targetAlertId !== 'emergency' &&
              targetAlertId !== 'sos_emergency'
            ) {
              await AudioRecorderService.uploadAndAttachMaster(
                targetAlertId,
                filePath,
              );
              if (myGen === pipelineGeneration) {
                AudioRecorderService.cleanupPipeline();
              }
            } else {
              console.log(
                `[AudioRecorder] Master audio ready (${filePath}) but alert ID still pending. Stashing upload for when setAlertId resolves.`,
              );
              pendingMasterUpload = { alertId: '', filePath };
            }
          } else if (myGen === pipelineGeneration) {
            AudioRecorderService.cleanupPipeline();
          }
        },
      );

      // 3. Listen for native hardware failure so fallback recorder activates immediately
      failureSubscription = DeviceEventEmitter.addListener(
        'onSosAudioFailed',
        async ({ alertId: failedAlertId, error }: any) => {
          if (myGen !== pipelineGeneration) return;
          console.warn(
            `[AudioRecorder] Native AudioRecord unavailable (${error}) for alert ${failedAlertId}. Activating fallback Sound.startRecorder()`,
          );
          isNativeAudioActive = false;
          try {
            await Sound.startRecorder();
            if (myGen !== pipelineGeneration) {
              try {
                await Sound.stopRecorder();
              } catch {}
              return;
            }
            isRecording = true;
            if (pipelineIntervalTimer) {
              clearTimeout(pipelineIntervalTimer);
            }
            pipelineIntervalTimer = setTimeout(async () => {
              if (myGen !== pipelineGeneration) return;
              if (isRecording) {
                console.log(
                  `[AudioRecorder] Fallback JS timer triggered after ${totalSeconds}s`,
                );
                await AudioRecorderService.stopAndUpload(currentPipelineAlertId);
              } else {
                AudioRecorderService.cleanupPipeline();
              }
            }, (totalSeconds + 1) * 1000);
          } catch (fallbackErr) {
            console.error(
              '[AudioRecorder] Fallback recorder failed too:',
              fallbackErr,
            );
          }
        },
      );

      // Register AppState listener ONLY for fallback JS recorder (native service runs in foreground)
      if (!appStateSubscription) {
        appStateSubscription = AppState.addEventListener(
          'change',
          async (nextAppState: AppStateStatus) => {
            // Only stop if pure JS recording without foreground service
            if (
              (nextAppState === 'background' || nextAppState === 'inactive') &&
              isRecording &&
              !isNativeAudioActive
            ) {
              console.log(
                '[AudioRecorder] App backgrounded in JS fallback mode — flushing audio recording immediately',
              );
              await this.stopAndUpload(currentPipelineAlertId);
            }
          },
        );
      }

      // 3. Start native foreground service dual-sink audio recorder
      if (
        Platform.OS === 'android' &&
        NativeModules.SafeWalkService?.startEmergencyAudio
      ) {
        try {
          const nativeId = String(
            currentPipelineAlertId || alertId || 'sos_emergency',
          );
          const token = await getAccessToken();
          if (myGen !== pipelineGeneration) return false;
          if (
            token &&
            NativeModules.SafeWalkService?.startEmergencyAudioWithToken
          ) {
            await NativeModules.SafeWalkService.startEmergencyAudioWithToken(
              nativeId,
              token,
            );
          } else {
            await NativeModules.SafeWalkService.startEmergencyAudio(nativeId);
          }
          if (myGen !== pipelineGeneration) {
            NativeModules.SafeWalkService?.stopEmergencyAudio?.().catch?.(
              () => {},
            );
            return false;
          }
          isNativeAudioActive = true;
          isRecording = true;
          console.log(
            `[AudioRecorder] Dual-sink native audio started for alert ${nativeId}`,
          );
        } catch (nativeErr) {
          if (myGen !== pipelineGeneration) return false;
          console.warn(
            '[AudioRecorder] Native recorder error, falling back to NitroSound:',
            nativeErr,
          );
          await Sound.startRecorder();
          if (myGen !== pipelineGeneration) {
            Sound.stopRecorder().catch(() => {});
            return false;
          }
          isNativeAudioActive = false;
          isRecording = true;
        }
      } else {
        // Fallback for non-Android / emulator
        await Sound.startRecorder();
        if (myGen !== pipelineGeneration) {
          Sound.stopRecorder().catch(() => {});
          return false;
        }
        isNativeAudioActive = false;
        isRecording = true;
      }

      // Safety fallback timer to stop recording if not stopped by native completion
      const fallbackMs = isNativeAudioActive
        ? (totalSeconds + 4) * 1000 // 34s: allows native thread to complete all 30s & finalize WAV header
        : (totalSeconds + 1) * 1000;

      pipelineIntervalTimer = setTimeout(async () => {
        if (myGen !== pipelineGeneration) return;
        if (isRecording) {
          console.log(
            `[AudioRecorder] Fallback timer triggered after ${totalSeconds}s`,
          );
          await this.stopAndUpload(currentPipelineAlertId);
        } else {
          this.cleanupPipeline();
        }
      }, fallbackMs);

      return true;
    } catch (err) {
      console.warn('[AudioRecorder] Failed to start audio recording:', err);
      if (myGen === pipelineGeneration) {
        isRecording = false;
        this.cleanupPipeline();
      }
      return false;
    } finally {
      isStarting = false;
    }
  }

  /**
   * Dynamically associate the active audio pipeline with an asynchronous alert ID
   */
  static setAlertId(alertId: string | number): void {
    if (!alertId || alertId === 'emergency' || alertId === 'sos_emergency') {
      return;
    }
    const myGen = pipelineGeneration;
    currentPipelineAlertId = alertId;
    joinSosAlertRoom(alertId);

    // Notify native Android service so any subsequent chunks/master completion carry real alertId
    if (Platform.OS === 'android') {
      getAccessToken()
        .then(token => {
          if (myGen !== pipelineGeneration) return;
          if (
            token &&
            NativeModules.SafeWalkService?.updateEmergencyAlertIdWithToken
          ) {
            NativeModules.SafeWalkService.updateEmergencyAlertIdWithToken(
              String(alertId),
              token,
            ).catch(() => {});
          } else if (NativeModules.SafeWalkService?.updateEmergencyAlertId) {
            NativeModules.SafeWalkService.updateEmergencyAlertId(
              String(alertId),
            ).catch(() => {});
          }
        })
        .catch(() => {
          if (myGen !== pipelineGeneration) return;
          if (NativeModules.SafeWalkService?.updateEmergencyAlertId) {
            NativeModules.SafeWalkService.updateEmergencyAlertId(
              String(alertId),
            ).catch(() => {});
          }
        });
    }

    console.log(
      `[AudioRecorder] Pipeline associated with alert ID: ${alertId}. Flushing ${pendingChunkBuffer.length} buffered chunk(s)...`,
    );

    // Flush any 5s slices that arrived while the REST SOS endpoint was responding
    while (pendingChunkBuffer.length > 0) {
      const chunk = pendingChunkBuffer.shift();
      if (chunk && chunk.data) {
        console.log(
          `[AudioRecorder] Emitting buffered live audio slice #${chunk.seq} for alert ${alertId}`,
        );
        emitSosAudioChunk({
          ...chunk,
          alertId,
        });
      }
    }

    // Flush pending master upload if recording finished before alert ID arrived
    if (pendingMasterUpload && pendingMasterUpload.filePath) {
      const { filePath } = pendingMasterUpload;
      const myGen = pipelineGeneration;
      pendingMasterUpload = null;
      console.log(
        `[AudioRecorder] Alert ID now known (${alertId}). Uploading pending master audio: ${filePath}`,
      );
      AudioRecorderService.uploadAndAttachMaster(alertId, filePath).finally(
        () => {
          if (myGen === pipelineGeneration) {
            AudioRecorderService.cleanupPipeline();
          }
        },
      );
    }
  }

  /**
   * Compatibility alias
   */
  static async startStreamingPipeline(
    alertId?: string | number,
    totalSeconds = TOTAL_DURATION_SEC,
  ): Promise<boolean> {
    return this.startRecording(alertId, totalSeconds);
  }

  /**
   * Upload the 30-second master audio recording to Cloudinary and link to alert
   */
  private static async uploadAndAttachMaster(
    alertId: string | number,
    filePath: string,
    options?: { skipPersistOnFail?: boolean },
  ): Promise<string | null> {
    try {
      console.log(
        `[AudioRecorder] Uploading complete 30s master evidence: ${filePath}`,
      );
      const uri = filePath.startsWith('file://')
        ? filePath
        : `file://${filePath}`;
      const { audioUrl } = await SosService.uploadAudio(uri);
      if (audioUrl && alertId) {
        await SosService.attachAudioToAlert(alertId, audioUrl);
        console.log(
          `[AudioRecorder] Master audio evidence successfully attached to alert ${alertId}:`,
          audioUrl,
        );
        await deleteLocalAudioFileSafe(filePath);
      }
      return audioUrl;
    } catch (err) {
      console.warn(
        '[AudioRecorder] Failed to upload master audio evidence:',
        err,
      );
      if (!options?.skipPersistOnFail) {
        await persistFailedMasterAudio(alertId, filePath);
      }
      return null;
    }
  }

  /**
   * Stop ambient recording and upload final evidence to Cloudinary
   */
  static async stopAndUpload(
    alertId?: string | number | null,
  ): Promise<string | null> {
    const targetAlert = alertId || currentPipelineAlertId;

    if (!isRecording) {
      this.cleanupPipeline();
      return null;
    }

    const myGen = pipelineGeneration;
    try {
      if (
        isNativeAudioActive &&
        NativeModules.SafeWalkService?.stopEmergencyAudio
      ) {
        // Stop native recording; the native service writes the WAV header and emits onSosAudioMasterCompleted
        isRecording = false;
        await NativeModules.SafeWalkService.stopEmergencyAudio().catch(
          () => {},
        );
        return null;
      }

      isRecording = false;
      const uri = await Sound.stopRecorder();
      if (myGen === pipelineGeneration) {
        this.cleanupPipeline();
      }
      if (!uri) return null;

      if (targetAlert) {
        return await this.uploadAndAttachMaster(targetAlert, uri);
      }
      return null;
    } catch (err) {
      console.warn(
        '[AudioRecorder] Failed to stop & upload audio evidence:',
        err,
      );
      if (myGen === pipelineGeneration) {
        this.cleanupPipeline();
      }
      return null;
    }
  }

  /**
   * Stop recording silently without uploading (for aborts/cancellations)
   */
  static async stopSilent(bumpGeneration = true): Promise<void> {
    if (bumpGeneration) {
      pipelineGeneration++;
    }
    const wasRecording = isRecording;
    isRecording = false;

    try {
      if (wasRecording) {
        if (
          isNativeAudioActive &&
          NativeModules.SafeWalkService?.stopEmergencyAudio
        ) {
          await NativeModules.SafeWalkService.stopEmergencyAudio().catch(
            () => {},
          );
        } else {
          await Sound.stopRecorder().catch(() => {});
        }
      }
    } catch {
      // Ignore
    } finally {
      this.cleanupPipeline();
    }
  }

  /**
   * Clean up timers, state, subscriptions, and storage references
   */
  private static cleanupPipeline(): void {
    if (pipelineIntervalTimer) {
      clearTimeout(pipelineIntervalTimer);
      pipelineIntervalTimer = null;
    }
    if (appStateSubscription) {
      appStateSubscription.remove();
      appStateSubscription = null;
    }
    if (chunkSubscription) {
      chunkSubscription.remove();
      chunkSubscription = null;
    }
    if (masterCompletionSubscription) {
      masterCompletionSubscription.remove();
      masterCompletionSubscription = null;
    }
    if (failureSubscription) {
      failureSubscription.remove();
      failureSubscription = null;
    }
    isRecording = false;
    isNativeAudioActive = false;
    currentPipelineAlertId = null;
    pendingMasterUpload = null;
    pendingChunkBuffer.length = 0;
  }

  /**
   * Retry uploading any master WAV recordings that failed while offline or on transient error.
   */
  static async recoverPendingEvidence(): Promise<void> {
    if (isRecoveringEvidence) return;
    isRecoveringEvidence = true;
    try {
      let queue = await readPendingMasterAudioQueue();
      // Merge any failed native-only master WAV uploads from background/killed-app SOS sessions
      if (Platform.OS === 'android') {
        try {
          const rawNative =
            await NativeModules.SafeWalkService?.consumeFailedMasterAudio?.();
          if (rawNative && typeof rawNative === 'string') {
            const parsedNative = JSON.parse(rawNative);
            if (Array.isArray(parsedNative) && parsedNative.length > 0) {
              for (const n of parsedNative) {
                if (
                  n?.alertId &&
                  n?.filePath &&
                  !queue.some(
                    e =>
                      e.filePath === n.filePath &&
                      String(e.alertId) === String(n.alertId),
                  )
                ) {
                  queue.push({
                    alertId: n.alertId,
                    filePath: String(n.filePath),
                    queuedAt: Number(n.queuedAt) || Date.now(),
                  });
                }
              }
              await savePendingMasterAudioQueue(queue);
            }
          }
        } catch {}
      }
      if (queue.length === 0) return;
      const remaining: PendingMasterAudioEntry[] = [];
      const now = Date.now();
      let stopOnAuth = false;
      for (const entry of queue) {
        const retries = entry.retries ?? 0;
        const ageMs = entry.queuedAt > 0 ? now - entry.queuedAt : 0;
        if (
          ageMs > MAX_PENDING_AUDIO_AGE_MS ||
          retries >= MAX_PENDING_AUDIO_RETRIES
        ) {
          console.warn(
            `[AudioRecorder] Dropping expired/exhausted pending master audio (ageMs=${ageMs}, retries=${retries}) for alert ${entry.alertId}`,
          );
          await deleteLocalAudioFileSafe(entry.filePath);
          continue;
        }
        if (stopOnAuth) {
          remaining.push(entry);
          continue;
        }
        try {
          const uri = entry.filePath.startsWith('file://')
            ? entry.filePath
            : `file://${entry.filePath}`;
          const { audioUrl } = await SosService.uploadAudio(uri);
          if (audioUrl && entry.alertId) {
            await SosService.attachAudioToAlert(entry.alertId, audioUrl);
            await deleteLocalAudioFileSafe(entry.filePath);
            console.log(
              `[AudioRecorder] Recovered pending master audio for alert ${entry.alertId}`,
            );
          } else {
            const nextRetries = retries + 1;
            if (nextRetries >= MAX_PENDING_AUDIO_RETRIES) {
              console.warn(
                `[AudioRecorder] Dropping pending master audio after ${nextRetries} retries for alert ${entry.alertId}`,
              );
              await deleteLocalAudioFileSafe(entry.filePath);
            } else {
              remaining.push({ ...entry, retries: nextRetries });
            }
          }
        } catch (err: any) {
          const status = err?.response?.status;
          if (status === 401) {
            stopOnAuth = true;
            remaining.push(entry);
          } else if (
            status === 400 ||
            status === 403 ||
            status === 404 ||
            status === 413 ||
            status === 422
          ) {
            console.warn(
              `[AudioRecorder] Dropping unrecoverable master audio (HTTP ${status}) for alert ${entry.alertId}`,
            );
            await deleteLocalAudioFileSafe(entry.filePath);
          } else {
            const nextRetries = retries + 1;
            if (nextRetries >= MAX_PENDING_AUDIO_RETRIES) {
              console.warn(
                `[AudioRecorder] Dropping pending master audio after ${nextRetries} retries for alert ${entry.alertId}`,
              );
              await deleteLocalAudioFileSafe(entry.filePath);
            } else {
              remaining.push({ ...entry, retries: nextRetries });
            }
          }
        }
      }
      await savePendingMasterAudioQueue(remaining);
    } finally {
      isRecoveringEvidence = false;
    }
  }

  static isCurrentlyRecording(): boolean {
    return isRecording;
  }
}
