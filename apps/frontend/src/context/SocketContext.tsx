import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Socket } from 'socket.io-client';
import { socketService } from '../services/socketService';
import { sosService } from '../services/sosService';
import { useAuth } from './AuthContext';

export interface InboundSosAlert {
  alertId: string | number;
  userId: string | number | null;
  userName?: string;
  latitude: number;
  longitude: number;
  batteryPercentage?: number;
  audioUrl?: string;
  isTest?: boolean;
  source?: string;
  timestamp: string;
}

export interface SosAckedEvent {
  alertId: string | number;
  ackedByUserId?: string | number;
  ackedByName?: string;
  tier?: number;
  ackedAt?: string;
}

export interface LiveAudioChunk {
  alertId: string | number;
  seq: number;
  totalChunksExpected?: number;
  durationSec?: number;
  mimeType?: string;
  data: string;
  isLast: boolean;
  timestamp: string;
}

export interface SosStatusUpdate {
  alertId: string | number;
  status: 'dispatched' | 'acknowledged' | 'resolved';
  timestamp?: string;
}

interface SocketContextType {
  socket: Socket | null;
  isConnected: boolean;
  activeEmergency: InboundSosAlert | null;
  latestLiveAudioChunk: LiveAudioChunk | null;
  liveAudioChunksByAlert: Record<string, LiveAudioChunk[]>;
  lastSosStatusUpdate: SosStatusUpdate | null;
  lastSosAcked: SosAckedEvent | null;
  dismissEmergency: () => void;
  broadcastTestSos: (lat: number, lng: number) => Promise<void>;
  joinAlertRoom: (alertId: string | number) => void;
  leaveAlertRoom: (alertId: string | number) => void;
  unlockAudio: () => void;
  isAudioUnlocked: boolean;
  stopLiveAudioPlayback: () => void;
  isVoiceClarityEnabled: boolean;
  toggleVoiceClarity: () => void;
}

const SocketContext = createContext<SocketContextType | undefined>(undefined);

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binaryString = window.atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}

interface QueuedAudioChunk {
  alertId: string | number;
  seq: number;
  data: string;
  mimeType: string;
  buffer?: AudioBuffer | null;
}

let webAudioContext: AudioContext | null = null;
const audioQueuesByAlert = new Map<string, QueuedAudioChunk[]>();
let activePlaybackAlertId: string | null = null;
const enqueuedOrPlayedChunkKeys = new Set<string>();
const MAX_CHUNK_KEY_CACHE = 200;
const MAX_CHUNKS_PER_ALERT = 60;
const MAX_RETAINED_ALERTS = 20;
let isPlayingFromQueue = false;
let playbackGeneration = 0;
let audioBlockedCallback: (() => void) | null = null;
let currentBufferSource: AudioBufferSourceNode | null = null;
let currentGainNode: GainNode | null = null;
let currentHtml5Audio: HTMLAudioElement | null = null;

function getOrCreateAlertQueue(alertId: string | number): QueuedAudioChunk[] {
  const key = String(alertId);
  let queue = audioQueuesByAlert.get(key);
  if (!queue) {
    queue = [];
    audioQueuesByAlert.set(key, queue);
  }
  return queue;
}

function getTotalQueuedChunks(): number {
  let total = 0;
  for (const queue of audioQueuesByAlert.values()) {
    total += queue.length;
  }
  return total;
}

function dequeueNextAudioChunk(): QueuedAudioChunk | undefined {
  if (activePlaybackAlertId) {
    const activeQueue = audioQueuesByAlert.get(activePlaybackAlertId);
    if (activeQueue && activeQueue.length > 0) {
      return activeQueue.shift();
    }
    audioQueuesByAlert.delete(activePlaybackAlertId);
    activePlaybackAlertId = null;
  }

  for (const [alertKey, queue] of audioQueuesByAlert.entries()) {
    if (queue.length > 0) {
      activePlaybackAlertId = alertKey;
      return queue.shift();
    }
    audioQueuesByAlert.delete(alertKey);
  }

  return undefined;
}

// Admin Jitter Buffer & Out-of-Order Sequencer Engine
interface AlertSequenceState {
  lastPlayedSeq: number;
  expectedSeq: number;
  heldChunks: Map<number, QueuedAudioChunk>;
  jitterTimer: ReturnType<typeof setTimeout> | null;
}

const alertSequenceStates = new Map<string, AlertSequenceState>();
const JITTER_BUFFER_WINDOW_MS = 450; // 450ms playout buffer for out-of-order cellular retransmissions

function getAlertSequenceState(alertId: string | number): AlertSequenceState {
  const key = String(alertId);
  let state = alertSequenceStates.get(key);
  if (!state) {
    state = {
      lastPlayedSeq: 0,
      expectedSeq: 1,
      heldChunks: new Map<number, QueuedAudioChunk>(),
      jitterTimer: null,
    };
    alertSequenceStates.set(key, state);
  }
  return state;
}

function flushJitterBufferForAlert(alertId: string | number) {
  const key = String(alertId);
  const state = alertSequenceStates.get(key);
  if (!state) return;
  state.jitterTimer = null;

  if (state.heldChunks.size === 0) return;

  // Find lowest held seq to unblock playback
  const sortedHeldSeqs = Array.from(state.heldChunks.keys()).sort((a, b) => a - b);
  const lowestSeq = sortedHeldSeqs[0];

  console.warn(
    `[SocketContext] Jitter buffer playout window expired (${JITTER_BUFFER_WINDOW_MS}ms) for alert ${alertId}. Missing slice #${state.expectedSeq} skipped to resume live stream. Advancing expected sequence to #${lowestSeq}.`
  );

  state.expectedSeq = lowestSeq;

  // Flush all contiguous chunks starting from lowestSeq
  const alertQueue = getOrCreateAlertQueue(alertId);
  while (state.heldChunks.has(state.expectedSeq)) {
    const nextHeld = state.heldChunks.get(state.expectedSeq)!;
    state.heldChunks.delete(state.expectedSeq);
    alertQueue.push(nextHeld);
    state.expectedSeq++;
  }

  // If there are still higher chunks held separated by another gap, reschedule timer
  if (state.heldChunks.size > 0) {
    state.jitterTimer = setTimeout(() => {
      flushJitterBufferForAlert(alertId);
    }, JITTER_BUFFER_WINDOW_MS);
  }

  alertQueue.sort((a, b) => a.seq - b.seq);
  if (!isPlayingFromQueue) {
    processAudioQueue();
  }
}

export function pauseLiveAudioPlayback() {
  playbackGeneration++;
  if (currentBufferSource) {
    const oldSource = currentBufferSource;
    currentBufferSource = null;
    try {
      oldSource.onended = null;
      oldSource.stop();
      oldSource.disconnect();
    } catch {}
  }
  if (currentGainNode) {
    const oldGain = currentGainNode;
    currentGainNode = null;
    try {
      oldGain.disconnect();
    } catch {}
  }
  if (currentHtml5Audio) {
    const oldAudio = currentHtml5Audio;
    currentHtml5Audio = null;
    try {
      oldAudio.onended = null;
      oldAudio.onerror = null;
      oldAudio.pause();
      oldAudio.src = '';
    } catch {}
  }
  // Keep queued/unplayed chunks intact across transient disconnects so nothing is dropped
  isPlayingFromQueue = false;

  // Cancel pending jitter timers while disconnected; onConnect re-arms them
  for (const [, state] of alertSequenceStates.entries()) {
    if (state.jitterTimer) {
      clearTimeout(state.jitterTimer);
      state.jitterTimer = null;
    }
  }
}

export function stopLiveAudioPlayback() {
  pauseLiveAudioPlayback();
  audioQueuesByAlert.clear();
  activePlaybackAlertId = null;
  enqueuedOrPlayedChunkKeys.clear();

  // Purge all out-of-order queues and sequence tracking
  for (const [, state] of alertSequenceStates.entries()) {
    state.heldChunks.clear();
  }
  alertSequenceStates.clear();
}

function getWebAudioContext(): AudioContext {
  if (!webAudioContext || webAudioContext.state === 'closed') {
    webAudioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
  }
  return webAudioContext;
}

// Web Audio Voice Clarity & Noise Suppression DSP Chain
let isVoiceClarityGlobalEnabled = typeof window !== 'undefined'
  ? localStorage.getItem('safora_voice_clarity') !== 'false'
  : true;

let liveHighPassFilter: BiquadFilterNode | null = null;
let livePeakingFilter: BiquadFilterNode | null = null;
let liveCompressor: DynamicsCompressorNode | null = null;

function getVoiceClarityDspChain(ctx: AudioContext): AudioNode {
  if (!liveHighPassFilter || liveHighPassFilter.context !== ctx) {
    liveHighPassFilter = ctx.createBiquadFilter();
    liveHighPassFilter.type = 'highpass';
  }
  if (!livePeakingFilter || livePeakingFilter.context !== ctx) {
    livePeakingFilter = ctx.createBiquadFilter();
    livePeakingFilter.type = 'peaking';
  }
  if (!liveCompressor || liveCompressor.context !== ctx) {
    liveCompressor = ctx.createDynamicsCompressor();
  }

  const now = ctx.currentTime;
  if (isVoiceClarityGlobalEnabled) {
    // 175 Hz High-pass: cuts pocket friction, coat rustle, handling thumps, wind rumble
    liveHighPassFilter.frequency.setValueAtTime(175, now);
    liveHighPassFilter.Q.setValueAtTime(0.707, now);

    // 2.4 kHz Peaking EQ: boosts human consonant & vocal intelligibility
    livePeakingFilter.frequency.setValueAtTime(2400, now);
    livePeakingFilter.Q.setValueAtTime(1.1, now);
    livePeakingFilter.gain.setValueAtTime(3.5, now);

    // Dynamics Compressor: levels quiet whispers, tames loud screams/bursts
    liveCompressor.threshold.setValueAtTime(-24, now);
    liveCompressor.knee.setValueAtTime(12, now);
    liveCompressor.ratio.setValueAtTime(4, now);
    liveCompressor.attack.setValueAtTime(0.003, now);
    liveCompressor.release.setValueAtTime(0.25, now);
  } else {
    // Transparent bypass
    liveHighPassFilter.frequency.setValueAtTime(20, now);
    liveHighPassFilter.Q.setValueAtTime(0.707, now);

    livePeakingFilter.frequency.setValueAtTime(2400, now);
    livePeakingFilter.gain.setValueAtTime(0, now);

    liveCompressor.threshold.setValueAtTime(0, now);
    liveCompressor.ratio.setValueAtTime(1, now);
  }

  // Connect pipeline: highpass -> peaking -> compressor -> destination
  try {
    liveHighPassFilter.disconnect();
    livePeakingFilter.disconnect();
    liveCompressor.disconnect();
  } catch {}

  liveHighPassFilter.connect(livePeakingFilter);
  livePeakingFilter.connect(liveCompressor);
  liveCompressor.connect(ctx.destination);

  return liveHighPassFilter;
}

async function processAudioQueue() {
  if (getTotalQueuedChunks() === 0) {
    isPlayingFromQueue = false;
    activePlaybackAlertId = null;
    return;
  }

  const gen = playbackGeneration;

  // Acquire playback lock synchronously BEFORE awaiting ctx.resume() to avoid race conditions
  isPlayingFromQueue = true;

  const ctx = getWebAudioContext();

  // If AudioContext is suspended, attempt to resume. If blocked by browser, preserve queue until user interacts!
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {}
    if (gen !== playbackGeneration) return;
    if ((ctx.state as AudioContextState) !== 'running') {
      console.warn('[SocketContext] AudioContext suspended waiting for user gesture — preserving chunks in queue');
      isPlayingFromQueue = false;
      audioBlockedCallback?.();
      return;
    }
  }

  const nextItem = dequeueNextAudioChunk();
  if (!nextItem) {
    isPlayingFromQueue = false;
    return;
  }

  // Update chronological playback tracking for this alert
  const seqState = alertSequenceStates.get(String(nextItem.alertId));
  if (seqState) {
    seqState.lastPlayedSeq = Math.max(seqState.lastPlayedSeq, nextItem.seq);
  }

  try {
    if (currentBufferSource) {
      const oldSource = currentBufferSource;
      currentBufferSource = null;
      try {
        oldSource.onended = null;
        oldSource.stop();
        oldSource.disconnect();
      } catch {}
    }
    if (currentGainNode) {
      const oldGain = currentGainNode;
      currentGainNode = null;
      try { oldGain.disconnect(); } catch {}
    }
    if (currentHtml5Audio) {
      const oldAudio = currentHtml5Audio;
      currentHtml5Audio = null;
      try {
        oldAudio.onended = null;
        oldAudio.onerror = null;
        oldAudio.pause();
        oldAudio.src = '';
      } catch {}
    }

    // Pipe 1: Web Audio API AudioBuffer playback (gapless, micro-fades, no autoplay restriction once context is running)
    let buffer = nextItem.buffer;
    if (!buffer) {
      try {
        const rawBuf = base64ToArrayBuffer(nextItem.data);
        buffer = await ctx.decodeAudioData(rawBuf);
      } catch (decodeErr) {
        console.warn(`[SocketContext] Web Audio decoding failed for chunk #${nextItem.seq}:`, decodeErr);
      }
      if (gen !== playbackGeneration) return;
    }

    if (buffer) {
      const source = ctx.createBufferSource();
      source.buffer = buffer;

      // Gentle micro-fades (6ms) at slice boundaries to completely eliminate PCM edge clicks
      const gainNode = ctx.createGain();
      const now = ctx.currentTime;
      const duration = buffer.duration;
      gainNode.gain.setValueAtTime(0.001, now);
      gainNode.gain.exponentialRampToValueAtTime(1.0, now + 0.006);
      if (duration > 0.02) {
        gainNode.gain.setValueAtTime(1.0, now + duration - 0.006);
        gainNode.gain.exponentialRampToValueAtTime(0.001, now + duration);
      }

      const dspInputNode = getVoiceClarityDspChain(ctx);
      source.connect(gainNode);
      gainNode.connect(dspInputNode);
      currentBufferSource = source;
      currentGainNode = gainNode;

      source.onended = () => {
        if (currentBufferSource !== source) return;
        try {
          source.disconnect();
          gainNode.disconnect();
        } catch {}
        currentBufferSource = null;
        currentGainNode = null;
        if (gen !== playbackGeneration) return;
        processAudioQueue();
      };
      source.start(0);
      return;
    }

    // Pipe 2: HTML5 Audio element fallback
    const dataUri = `data:${nextItem.mimeType || 'audio/wav'};base64,${nextItem.data}`;
    const audio = new Audio(dataUri);
    currentHtml5Audio = audio;
    audio.onended = () => {
      if (currentHtml5Audio !== audio) return;
      currentHtml5Audio = null;
      if (gen !== playbackGeneration) return;
      processAudioQueue();
    };
    audio.onerror = () => {
      if (currentHtml5Audio !== audio) return;
      currentHtml5Audio = null;
      if (gen !== playbackGeneration) return;
      processAudioQueue();
    };
    await audio.play();
  } catch (err: any) {
    if (gen !== playbackGeneration) return;
    console.warn(`[SocketContext] Error playing queued audio chunk #${nextItem.seq}:`, err);
    currentBufferSource = null;
    currentGainNode = null;
    if (currentHtml5Audio) {
      try {
        currentHtml5Audio.onended = null;
        currentHtml5Audio.onerror = null;
        currentHtml5Audio.pause();
        currentHtml5Audio.src = '';
      } catch {}
      currentHtml5Audio = null;
    }
    const isAutoplayBlocked =
      err?.name === 'NotAllowedError' ||
      /not allowed|user gesture|autoplay/i.test(String(err?.message || ''));
    if (isAutoplayBlocked) {
      // Pause queue cleanly instead of recursing in an infinite busy loop
      const alertQueue = getOrCreateAlertQueue(nextItem.alertId);
      alertQueue.unshift(nextItem);
      alertQueue.sort((a, b) => a.seq - b.seq);
      isPlayingFromQueue = false;
      audioBlockedCallback?.();
      return;
    }
    processAudioQueue();
  }
}

async function enqueueAndPlayChunk(chunk: LiveAudioChunk) {
  try {
    const soundEnabled = localStorage.getItem('safora_sound_alerts') !== 'false';
    if (!soundEnabled || !chunk.data) return;

    // Dual-transport deduplication: ensure native OkHttp and Socket.IO identical chunks don't play twice
    const chunkKey = `${chunk.alertId}:${chunk.seq}`;
    if (enqueuedOrPlayedChunkKeys.has(chunkKey)) {
      console.log(`[SocketContext] Deduplicated incoming audio slice #${chunk.seq} for alert ${chunk.alertId}`);
      return;
    }
    enqueuedOrPlayedChunkKeys.add(chunkKey);
    if (enqueuedOrPlayedChunkKeys.size > MAX_CHUNK_KEY_CACHE) {
      const overflow = enqueuedOrPlayedChunkKeys.size - MAX_CHUNK_KEY_CACHE;
      const it = enqueuedOrPlayedChunkKeys.values();
      for (let i = 0; i < overflow; i++) {
        const key = it.next().value;
        if (key) enqueuedOrPlayedChunkKeys.delete(key);
      }
    }

    const state = getAlertSequenceState(chunk.alertId);

    // If slice sequence has already played (obsolete late arrival), drop it immediately
    if (state.lastPlayedSeq > 0 && chunk.seq <= state.lastPlayedSeq) {
      console.log(
        `[SocketContext] Dropping late/obsolete audio slice #${chunk.seq} (already played up to #${state.lastPlayedSeq})`
      );
      return;
    }

    // Pre-decode audio buffer in background for instant gapless playback
    const gen = playbackGeneration;
    let decodedBuffer: AudioBuffer | null = null;
    try {
      const ctx = getWebAudioContext();
      if (ctx.state === 'running') {
        const rawBuf = base64ToArrayBuffer(chunk.data);
        decodedBuffer = await ctx.decodeAudioData(rawBuf);
      }
    } catch {}

    // Abort if playback was stopped / reset / logged out during async decode
    if (gen !== playbackGeneration) {
      return;
    }

    const queuedItem: QueuedAudioChunk = {
      alertId: chunk.alertId,
      seq: chunk.seq,
      data: chunk.data,
      mimeType: chunk.mimeType || 'audio/wav',
      buffer: decodedBuffer,
    };

    // Jitter Buffer & Out-of-Order Sequencer Engine (per-alert isolated queue):
    const alertQueue = getOrCreateAlertQueue(chunk.alertId);
    if (chunk.seq === state.expectedSeq) {
      // In-order slice arrived
      alertQueue.push(queuedItem);
      state.expectedSeq++;

      // Unblock any previously held subsequent contiguous slices
      while (state.heldChunks.has(state.expectedSeq)) {
        const nextHeld = state.heldChunks.get(state.expectedSeq)!;
        state.heldChunks.delete(state.expectedSeq);
        alertQueue.push(nextHeld);
        console.log(`[SocketContext] Jitter buffer unblocked held slice #${nextHeld.seq} for alert ${chunk.alertId}`);
        state.expectedSeq++;
      }

      // If all held chunks resolved, cancel timer
      if (state.heldChunks.size === 0 && state.jitterTimer) {
        clearTimeout(state.jitterTimer);
        state.jitterTimer = null;
      } else if (state.heldChunks.size > 0 && !state.jitterTimer) {
        // If there's another gap further ahead, start jitter window for next missing slice
        state.jitterTimer = setTimeout(() => {
          flushJitterBufferForAlert(chunk.alertId);
        }, JITTER_BUFFER_WINDOW_MS);
      }

      alertQueue.sort((a, b) => a.seq - b.seq);
      if (!isPlayingFromQueue) {
        processAudioQueue();
      }
    } else if (chunk.seq > state.expectedSeq) {
      // Gap detected (e.g. Expected #2, but received #3 due to LTE tower handover or parallel TCP paths)
      state.heldChunks.set(chunk.seq, queuedItem);
      console.warn(
        `[SocketContext] Jitter buffer holding out-of-order slice #${chunk.seq} for alert ${chunk.alertId} (waiting for slice #${state.expectedSeq}, hold window: ${JITTER_BUFFER_WINDOW_MS}ms)`
      );

      // Start playout timer if not already running
      if (!state.jitterTimer) {
        state.jitterTimer = setTimeout(() => {
          flushJitterBufferForAlert(chunk.alertId);
        }, JITTER_BUFFER_WINDOW_MS);
      }
    } else {
      // chunk.seq < state.expectedSeq but > state.lastPlayedSeq
      // (arrived before playout queue finished, but after a timeout advanced expectedSeq)
      alertQueue.push(queuedItem);
      alertQueue.sort((a, b) => a.seq - b.seq);
      if (!isPlayingFromQueue) {
        processAudioQueue();
      }
    }
  } catch (err) {
    console.warn('[SocketContext] Audio queueing failed for live chunk:', err);
  }
}

export const SocketProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { token } = useAuth();
  const [socket, setSocket] = useState<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [activeEmergency, setActiveEmergency] = useState<InboundSosAlert | null>(null);
  const [latestLiveAudioChunk, setLatestLiveAudioChunk] = useState<LiveAudioChunk | null>(null);
  const [liveAudioChunksByAlert, setLiveAudioChunksByAlert] = useState<Record<string, LiveAudioChunk[]>>({});
  const [lastSosStatusUpdate, setLastSosStatusUpdate] = useState<SosStatusUpdate | null>(null);
  const [lastSosAcked, setLastSosAcked] = useState<SosAckedEvent | null>(null);
  const [isAudioUnlocked, setIsAudioUnlocked] = useState(false);
  const [isVoiceClarityEnabled, setIsVoiceClarityEnabled] = useState<boolean>(() => isVoiceClarityGlobalEnabled);
  const joinedAlertRoomsRef = React.useRef<Set<string>>(new Set());

  const toggleVoiceClarity = () => {
    isVoiceClarityGlobalEnabled = !isVoiceClarityGlobalEnabled;
    try {
      localStorage.setItem('safora_voice_clarity', String(isVoiceClarityGlobalEnabled));
    } catch {}
    setIsVoiceClarityEnabled(isVoiceClarityGlobalEnabled);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('safora:voice-clarity-toggle', { detail: { enabled: isVoiceClarityGlobalEnabled } })
      );
    }
    if (webAudioContext && webAudioContext.state === 'running') {
      getVoiceClarityDspChain(webAudioContext);
    }
  };

  useEffect(() => {
    const syncVoiceClarity = (e: Event) => {
      if (e.type === 'storage') {
        const storageEvent = e as StorageEvent;
        if (storageEvent.key !== 'safora_voice_clarity' && storageEvent.key !== null) {
          return;
        }
      }
      const detail = (e as CustomEvent<{ enabled?: boolean }>).detail;
      const enabled =
        typeof detail?.enabled === 'boolean'
          ? detail.enabled
          : (() => {
              try {
                return localStorage.getItem('safora_voice_clarity') !== 'false';
              } catch {
                return true;
              }
            })();
      isVoiceClarityGlobalEnabled = enabled;
      setIsVoiceClarityEnabled(enabled);
      if (webAudioContext && webAudioContext.state === 'running') {
        getVoiceClarityDspChain(webAudioContext);
      }
    };

    window.addEventListener('safora:voice-clarity-toggle', syncVoiceClarity);
    window.addEventListener('storage', syncVoiceClarity);
    return () => {
      window.removeEventListener('safora:voice-clarity-toggle', syncVoiceClarity);
      window.removeEventListener('storage', syncVoiceClarity);
    };
  }, []);

  useEffect(() => {
    audioBlockedCallback = () => setIsAudioUnlocked(false);
    let attachedCtx: AudioContext | null = null;
    const syncAudioState = () => {
      const running = Boolean(webAudioContext && webAudioContext.state === 'running');
      setIsAudioUnlocked(running);
      if (webAudioContext && webAudioContext !== attachedCtx) {
        if (attachedCtx) attachedCtx.onstatechange = null;
        attachedCtx = webAudioContext;
        attachedCtx.onstatechange = () => {
          setIsAudioUnlocked(attachedCtx?.state === 'running');
        };
      }
    };
    const handleUserGesture = () => {
      try {
        const ctx = getWebAudioContext();
        if (ctx !== attachedCtx) {
          if (attachedCtx) attachedCtx.onstatechange = null;
          attachedCtx = ctx;
          attachedCtx.onstatechange = () => {
            setIsAudioUnlocked(attachedCtx?.state === 'running');
          };
        }
        if (ctx.state === 'suspended') {
          ctx.resume().then(() => {
            if (ctx.state === 'running') {
              setIsAudioUnlocked(true);
              if (getTotalQueuedChunks() > 0 && !isPlayingFromQueue) {
                processAudioQueue();
              }
            } else {
              setIsAudioUnlocked(false);
            }
          }).catch(() => {
            setIsAudioUnlocked(false);
          });
        } else {
          syncAudioState();
          if (ctx.state === 'running' && getTotalQueuedChunks() > 0 && !isPlayingFromQueue) {
            processAudioQueue();
          }
        }
      } catch {
        setIsAudioUnlocked(false);
      }
    };
    syncAudioState();
    window.addEventListener('click', handleUserGesture, { passive: true });
    window.addEventListener('keydown', handleUserGesture, { passive: true });
    window.addEventListener('touchstart', handleUserGesture, { passive: true });
    return () => {
      audioBlockedCallback = null;
      if (attachedCtx) attachedCtx.onstatechange = null;
      window.removeEventListener('click', handleUserGesture);
      window.removeEventListener('keydown', handleUserGesture);
      window.removeEventListener('touchstart', handleUserGesture);
    };
  }, []);

  const isAuthenticated = Boolean(token);
  const latestTokenRef = React.useRef<string | null>(token);
  const lastConnectedTokenRef = React.useRef<string | null>(null);
  latestTokenRef.current = token;

  // Update auth token in-place on silent 15-min refresh WITHOUT stopping live SOS audio or wiping state/rooms
  useEffect(() => {
    if (isAuthenticated && token && socket && lastConnectedTokenRef.current !== token) {
      lastConnectedTokenRef.current = token;
      socketService.connect(token);
    }
  }, [token, isAuthenticated, socket]);

  useEffect(() => {
    if (!isAuthenticated) {
      stopLiveAudioPlayback();
      joinedAlertRoomsRef.current.clear();
      lastConnectedTokenRef.current = null;
      setActiveEmergency(null);
      setLatestLiveAudioChunk(null);
      setLiveAudioChunksByAlert({});
      setLastSosStatusUpdate(null);
      setLastSosAcked(null);
      setIsConnected(false);
      setSocket(null);
      return;
    }

    lastConnectedTokenRef.current = latestTokenRef.current;
    const s = socketService.connect(latestTokenRef.current);
    if (!s) {
      return;
    }
    setSocket(s);

    const onConnect = () => {
      setIsConnected(true);
      // Re-join any alert rooms that were active before reconnect
      for (const roomId of joinedAlertRoomsRef.current) {
        s.emit('sos:join', { alertId: roomId });
      }
      // Resume any queued or held audio chunks paused during a transient disconnect
      for (const [alertId, state] of alertSequenceStates.entries()) {
        if (state.heldChunks.size > 0 && !state.jitterTimer) {
          state.jitterTimer = setTimeout(() => {
            flushJitterBufferForAlert(alertId);
          }, JITTER_BUFFER_WINDOW_MS);
        }
      }
      if (!isPlayingFromQueue && audioQueuesByAlert.size > 0) {
        processAudioQueue();
      }
    };
    const onDisconnect = () => {
      setIsConnected(false);
      pauseLiveAudioPlayback();
    };

    s.on('connect', onConnect);
    s.on('disconnect', onDisconnect);

    // Listen to real-time incoming emergency alerts
    s.on('sos:alert', (data: InboundSosAlert) => {
      console.log('[Socket] LIVE EMERGENCY RECEIVED:', data);
      setActiveEmergency(data);

      // Play audio chime if dispatcher has enabled sound alerts
      const soundEnabled = localStorage.getItem('safora_sound_alerts') !== 'false';
      if (soundEnabled) {
        try {
          const audioCtx = getWebAudioContext();
          const playChime = () => {
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(880, audioCtx.currentTime); // A5 note
            osc.frequency.exponentialRampToValueAtTime(440, audioCtx.currentTime + 0.8);
            gain.gain.setValueAtTime(0.3, audioCtx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.8);
            osc.connect(gain);
            gain.connect(audioCtx.destination);
            osc.onended = () => {
              try {
                osc.disconnect();
                gain.disconnect();
              } catch {}
            };
            osc.start();
            osc.stop(audioCtx.currentTime + 0.8);
          };
          if (audioCtx.state === 'suspended') {
            audioCtx.resume().then(playChime).catch(() => {});
          } else {
            playChime();
          }
        } catch {
          // Audio playback prevented by autoplay policies until interaction
        }
      }
    });

    // Listen for progressive 5-second live audio slices streamed from device
    s.on('sos:live_audio_chunk', (chunk: LiveAudioChunk) => {
      console.log(
        `[Socket] LIVE AUDIO CHUNK #${chunk.seq} received for alert ${chunk.alertId}`,
      );
      setLatestLiveAudioChunk(chunk);
      setLiveAudioChunksByAlert(prev => {
        const key = String(chunk.alertId);
        const existing = prev[key] || [];
        if (existing.some(c => c.seq === chunk.seq)) return prev;
        const updated = [...existing, chunk]
          .sort((a, b) => a.seq - b.seq)
          .slice(-MAX_CHUNKS_PER_ALERT);
        const next: Record<string, LiveAudioChunk[]> = { ...prev, [key]: updated };
        const keys = Object.keys(next);
        if (keys.length > MAX_RETAINED_ALERTS) {
          for (const staleKey of keys.slice(0, keys.length - MAX_RETAINED_ALERTS)) {
            if (staleKey !== key) delete next[staleKey];
          }
        }
        return next;
      });
      // Evidence voice auto-play is intentionally disabled; operators play live slices on demand.
      // Incoming slices remain buffered in liveAudioChunksByAlert above.
    });

    // Listen for final stitched / master audio evidence attachment
    s.on('sos:audio', (data: { alertId: string | number; audioUrl: string }) => {
      console.log('[Socket] AUDIO ATTACHED TO SOS ALERT:', data);
      setActiveEmergency(prev => {
        if (prev && String(prev.alertId) === String(data.alertId)) {
          return { ...prev, audioUrl: data.audioUrl };
        }
        return prev;
      });
    });

    // Listen for real-time SOS status transitions emitted to staff room
    s.on('sos:status', (data: { alertId?: string | number; id?: string | number; status: 'dispatched' | 'acknowledged' | 'resolved'; timestamp?: string }) => {
      const targetId = data?.alertId ?? data?.id;
      if (targetId == null || !data?.status) return;
      setLastSosStatusUpdate({
        alertId: targetId,
        status: data.status,
        timestamp: data.timestamp || new Date().toISOString(),
      });
      if (data.status === 'resolved') {
        setActiveEmergency(prev =>
          prev && String(prev.alertId) === String(targetId) ? null : prev
        );
      }
    });

    // Listen for real-time SOS acknowledgement events
    s.on('sos:acked', (data: SosAckedEvent) => {
      if (data?.alertId == null) return;
      setLastSosAcked({
        alertId: data.alertId,
        ackedByUserId: data.ackedByUserId,
        ackedByName: data.ackedByName,
        tier: data.tier,
        ackedAt: data.ackedAt || new Date().toISOString(),
      });
    });

    return () => {
      s.off('connect', onConnect);
      s.off('disconnect', onDisconnect);
      s.off('sos:alert');
      s.off('sos:live_audio_chunk');
      s.off('sos:audio');
      s.off('sos:status');
      s.off('sos:acked');
      stopLiveAudioPlayback();
      joinedAlertRoomsRef.current.clear();
      lastConnectedTokenRef.current = null;
      setActiveEmergency(null);
      setLatestLiveAudioChunk(null);
      setLiveAudioChunksByAlert({});
      setLastSosStatusUpdate(null);
      setLastSosAcked(null);
      socketService.disconnect();
    };
  }, [isAuthenticated]);

  const dismissEmergency = () => {
    setActiveEmergency(null);
    stopLiveAudioPlayback();
  };

  const joinAlertRoom = useCallback((alertId: string | number) => {
    if (!alertId) return;
    const roomKey = String(alertId);
    joinedAlertRoomsRef.current.add(roomKey);
    if (socket) {
      socket.emit('sos:join', { alertId });
    }
  }, [socket]);

  const leaveAlertRoom = useCallback((alertId: string | number) => {
    if (!alertId) return;
    const roomKey = String(alertId);
    joinedAlertRoomsRef.current.delete(roomKey);
    if (socket) {
      socket.emit('sos:leave', { alertId });
    }
  }, [socket]);

  const unlockAudio = () => {
    try {
      const ctx = getWebAudioContext();
      if (ctx.state === 'running') {
        setIsAudioUnlocked(true);
        if (getTotalQueuedChunks() > 0 && !isPlayingFromQueue) {
          processAudioQueue();
        }
        return;
      }
      ctx.resume().then(() => {
        const running = ctx.state === 'running';
        setIsAudioUnlocked(running);
        if (running && getTotalQueuedChunks() > 0 && !isPlayingFromQueue) {
          processAudioQueue();
        }
      }).catch(() => {
        setIsAudioUnlocked(false);
      });
    } catch {
      setIsAudioUnlocked(false);
    }
  };

  const broadcastTestSos = async (lat: number, lng: number) => {
    await sosService.triggerDispatcherSOS(lat, lng);
    console.log('[SocketContext] Verified test SOS triggered via REST dispatch API');
  };

  return (
    <SocketContext.Provider
      value={{
        socket,
        isConnected,
        activeEmergency,
        latestLiveAudioChunk,
        liveAudioChunksByAlert,
        lastSosStatusUpdate,
        lastSosAcked,
        dismissEmergency,
        broadcastTestSos,
        joinAlertRoom,
        leaveAlertRoom,
        unlockAudio,
        isAudioUnlocked,
        stopLiveAudioPlayback,
        isVoiceClarityEnabled,
        toggleVoiceClarity,
      }}
    >
      {children}
    </SocketContext.Provider>
  );
};

export const useSocket = (): SocketContextType => {
  const context = useContext(SocketContext);
  if (!context) {
    throw new Error('useSocket must be used within a SocketProvider');
  }
  return context;
};

