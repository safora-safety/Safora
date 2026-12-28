import { io, Socket } from 'socket.io-client';
import { performSingleFlightRefresh, REFRESH_TOKEN_KEY, TOKEN_KEY } from './api';

export const SOCKET_URL =
  import.meta.env.VITE_SOCKET_URL || 'https://safora-backend.onrender.com';

class SocketService {
  private socket: Socket | null = null;
  private isConnected = false;
  private currentToken: string | null = null;
  private authRefreshInFlight = false;
  private lastAuthRefreshAt = 0;

  private tryRefreshSocketAuth(failedToken?: string | null): void {
    const now = Date.now();
    if (this.authRefreshInFlight || now - this.lastAuthRefreshAt < 5000) return;
    if (!localStorage.getItem(REFRESH_TOKEN_KEY)) return;
    this.authRefreshInFlight = true;
    this.lastAuthRefreshAt = now;
    performSingleFlightRefresh(failedToken)
      .then((result) => {
        if (result.status === 'ok' && this.socket) {
          this.currentToken = result.token;
          this.socket.auth = { token: result.token };
          if (!this.socket.connected) {
            this.socket.connect();
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        this.authRefreshInFlight = false;
      });
  }

  connect(explicitToken?: string | null): Socket | null {
    const token = explicitToken || localStorage.getItem('safora_admin_token');
    if (!token) {
      console.log('[Socket.IO] No admin JWT token available. Skipping connection.');
      return null;
    }

    if (this.socket) {
      const tokenChanged = this.currentToken !== token;
      this.currentToken = token;
      this.socket.auth = { token };
      if (tokenChanged) {
        // Re-authenticate on the existing Socket instance so listeners & rooms remain attached
        this.socket.disconnect();
        this.socket.connect();
      } else if (!this.socket.connected) {
        this.socket.connect();
      }
      return this.socket;
    }
    this.currentToken = token;

    this.socket = io(SOCKET_URL, {
      transports: ['websocket', 'polling'],
      auth: {
        token,
      },
      reconnectionAttempts: Infinity,
      reconnectionDelay: 2000,
      reconnectionDelayMax: 15000,
      autoConnect: true,
    });

    this.socket.on('connect', () => {
      this.isConnected = true;
      console.log(`[Socket.IO] Connected to backend operations socket: ${this.socket?.id}`);
    });

    this.socket.on('disconnect', (reason) => {
      this.isConnected = false;
      console.log(`[Socket.IO] Disconnected: ${reason}`);
      if (reason === 'io server disconnect') {
        const latestToken = localStorage.getItem(TOKEN_KEY);
        if (latestToken && latestToken !== this.currentToken) {
          this.currentToken = latestToken;
          if (this.socket) {
            this.socket.auth = { token: latestToken };
            this.socket.connect();
          }
        } else {
          this.tryRefreshSocketAuth(this.currentToken);
        }
      }
    });

    this.socket.on('connect_error', (error) => {
      console.warn('[Socket.IO] Connection error:', error.message);
      if (/auth|jwt|token|unauthori/i.test(String(error?.message || ''))) {
        this.tryRefreshSocketAuth(this.currentToken);
      }
    });

    return this.socket;
  }

  getSocket(): Socket | null {
    return this.socket;
  }

  getStatus(): boolean {
    return this.isConnected;
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
      this.isConnected = false;
    }
    this.currentToken = null;
  }
}

export const socketService = new SocketService();
