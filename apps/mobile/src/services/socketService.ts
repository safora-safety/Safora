import { io, Socket } from 'socket.io-client';
import { API_BASE_URL, refreshAccessTokenSingleFlight } from './apiClient';
import { getAccessToken } from './tokenService';

let socket: Socket | null = null;
let socketAuthRefreshInFlight = false;
let lastSocketAuthRefreshAt = 0;
const pendingAudioChunks: any[] = [];
const MAX_PENDING_AUDIO_CHUNKS = 50;

// Socket host is origin of API_BASE_URL (stripping trailing /api)
const SOCKET_URL = API_BASE_URL.replace(/\/api\/?$/, '');

const activeRooms = new Set<string | number>();
const activeSosRooms = new Set<string | number>();
const activeChatRooms = new Set<string>();
const eventListeners = new Map<string, Set<(payload: any) => void>>();

function registerListener(
  event: string,
  cb: (payload: any) => void,
): () => void {
  if (!eventListeners.has(event)) {
    eventListeners.set(event, new Set());
  }
  eventListeners.get(event)!.add(cb);

  if (socket) {
    socket.on(event, cb);
  }

  return () => {
    eventListeners.get(event)?.delete(cb);
    if (socket) {
      socket.off(event, cb);
    }
  };
}

export async function ensureSocketConnected(
  timeoutMs = 4000,
): Promise<Socket | null> {
  if (socket?.connected) {
    return socket;
  }
  try {
    const token = await getAccessToken();
    if (token && token !== 'guest-session-token') {
      const s = connectSocket(token);
      if (s.connected) {
        return s;
      }
      return new Promise<Socket | null>(resolve => {
        let finished = false;
        const onConnect = () => {
          if (!finished) {
            finished = true;
            clearTimeout(timer);
            resolve(s);
          }
        };
        const timer = setTimeout(() => {
          if (!finished) {
            finished = true;
            s.off('connect', onConnect);
            console.warn(
              '[Socket.IO Mobile] ensureSocketConnected timed out waiting for connect event (will continue background reconnect)',
            );
            resolve(s);
          }
        }, timeoutMs);

        s.once('connect', onConnect);

        if (!s.connected) {
          s.connect();
        }
      });
    }
  } catch (err) {
    console.warn('[Socket.IO Mobile] Failed to read token or connect:', err);
  }
  return socket;
}

export function connectSocket(jwt: string): Socket {
  if (socket) {
    const prevToken = (socket.auth as any)?.token;
    (socket.auth as any) = { token: jwt };
    if (prevToken !== jwt) {
      socket.disconnect();
      socket.connect();
    } else if (!socket.connected) {
      socket.connect();
    }
    return socket;
  }

  socket = io(SOCKET_URL, {
    auth: { token: jwt },
    reconnection: true,
    reconnectionAttempts: 30,
    reconnectionDelay: 1000,
    timeout: 20000,
    transports: ['websocket', 'polling'],
  });

  socket.on('connect', () => {
    console.log('[Socket.IO Mobile] Connected to server:', socket?.id);

    // Re-attach all registered listeners
    eventListeners.forEach((callbacks, event) => {
      callbacks.forEach(cb => {
        socket?.off(event, cb);
        socket?.on(event, cb);
      });
    });

    // Auto-rejoin active journey & SOS rooms
    activeRooms.forEach(id => {
      socket?.emit('journey:join', { journeyId: id });
    });
    activeSosRooms.forEach(id => {
      socket?.emit('sos:join', { alertId: id });
    });
    activeChatRooms.forEach(threadId => {
      socket?.emit('chat:join', { threadId });
    });

    // Flush any pending emergency audio slices
    while (pendingAudioChunks.length > 0) {
      const item = pendingAudioChunks.shift();
      if (item) {
        console.log(
          `[Socket.IO Mobile] Flushing queued audio chunk #${item.seq} for alert ${item.alertId}`,
        );
        socket?.emit('sos:audio_chunk', item);
      }
    }
  });

  socket.on('connect_error', err => {
    const msg = String(err?.message || '');
    console.warn('[Socket.IO Mobile] Connection error:', msg);
    const isAuthError = /auth|jwt|token|unauthori/i.test(msg);
    const now = Date.now();
    if (
      isAuthError &&
      !socketAuthRefreshInFlight &&
      now - lastSocketAuthRefreshAt > 5000
    ) {
      socketAuthRefreshInFlight = true;
      lastSocketAuthRefreshAt = now;
      const failedToken = (socket?.auth as any)?.token ?? null;
      refreshAccessTokenSingleFlight(failedToken)
        .then(result => {
          if (result.status === 'ok' && socket) {
            (socket.auth as any) = { token: result.token };
            if (!socket.connected) {
              socket.connect();
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          socketAuthRefreshInFlight = false;
        });
    }
  });

  socket.on('disconnect', reason => {
    console.log('[Socket.IO Mobile] Disconnected:', reason);
  });

  return socket;
}

export function joinJourneyRoom(journeyId: number | string): void {
  activeRooms.add(journeyId);
  if (socket) {
    socket.emit('journey:join', { journeyId });
  }
}

export function leaveJourneyRoom(journeyId: number | string): void {
  activeRooms.delete(journeyId);
  if (socket) {
    socket.emit('journey:leave', { journeyId });
  }
}

export function onJourneyLocation(cb: (payload: any) => void): () => void {
  return registerListener('journey:location', cb);
}

export function onJourneyStart(cb: (payload: any) => void): () => void {
  return registerListener('journey:start', cb);
}

export function onJourneyEnded(cb: (payload: any) => void): () => void {
  return registerListener('journey:ended', cb);
}

export function onSosAlert(cb: (payload: any) => void): () => void {
  return registerListener('sos:alert', cb);
}

export function emitSosAudioChunk(data: {
  alertId: string | number;
  seq: number;
  totalChunksExpected?: number;
  durationSec?: number;
  mimeType?: string;
  data: string;
  isLast: boolean;
}): void {
  if (socket?.connected) {
    socket.emit('sos:audio_chunk', data);
  } else {
    if (pendingAudioChunks.length >= MAX_PENDING_AUDIO_CHUNKS) {
      pendingAudioChunks.shift();
    }
    pendingAudioChunks.push(data);
    ensureSocketConnected(4000).catch(() => {});
  }
}

export function onSosAudioChunkAck(cb: (payload: any) => void): () => void {
  return registerListener('sos:audio_chunk_ack', cb);
}

export function joinSosAlertRoom(alertId: string | number): void {
  if (!alertId) return;
  activeSosRooms.add(alertId);
  if (socket?.connected) {
    socket.emit('sos:join', { alertId });
  } else {
    ensureSocketConnected(4000)
      .then(s => {
        if (s?.connected && activeSosRooms.has(alertId)) {
          s.emit('sos:join', { alertId });
        }
      })
      .catch(() => {});
  }
}

export function leaveSosAlertRoom(alertId: string | number): void {
  activeSosRooms.delete(alertId);
  if (socket) {
    socket.emit('sos:leave', { alertId });
  }
}

export function onSosLiveAudioChunk(cb: (payload: any) => void): () => void {
  return registerListener('sos:live_audio_chunk', cb);
}

export function onSosAudio(cb: (payload: any) => void): () => void {
  return registerListener('sos:audio', cb);
}

export function onSosAcked(cb: (payload: any) => void): () => void {
  return registerListener('sos:acked', cb);
}

export function onSosStatus(cb: (payload: any) => void): () => void {
  return registerListener('sos:status', cb);
}

// V2 Phase 7: Real-time chat thread helpers (CHT-1 / CHT-2)
export function joinChatThreadRoom(threadId: string): void {
  if (!threadId) return;
  activeChatRooms.add(threadId);
  if (socket?.connected) {
    socket.emit('chat:join', { threadId });
  } else {
    ensureSocketConnected(4000)
      .then(s => {
        if (s?.connected && activeChatRooms.has(threadId)) {
          s.emit('chat:join', { threadId });
        }
      })
      .catch(() => {});
  }
}

export function leaveChatThreadRoom(threadId: string): void {
  activeChatRooms.delete(threadId);
  if (socket) {
    socket.emit('chat:leave', { threadId });
  }
}

export function onChatMessage(
  cb: (payload: { threadId: string; message: any }) => void,
): () => void {
  return registerListener('chat:message', cb);
}

export function onChatRead(
  cb: (payload: { threadId: string; readerId: number; readAt: string }) => void,
): () => void {
  return registerListener('chat:read', cb);
}

export function onChatDeleted(
  cb: (payload: { threadId: string; messageId: number }) => void,
): () => void {
  return registerListener('chat:deleted', cb);
}

export function clearPendingAudioChunks(): void {
  pendingAudioChunks.length = 0;
}

export function disconnectSocket(options?: { clearRooms?: boolean }): void {
  if (options?.clearRooms !== false) {
    activeRooms.clear();
    activeSosRooms.clear();
    activeChatRooms.clear();
    clearPendingAudioChunks();
  }
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}

export function getSocket(): Socket | null {
  return socket;
}
