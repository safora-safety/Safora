import { io, Socket } from 'socket.io-client';

export const SOCKET_URL =
  import.meta.env.VITE_SOCKET_URL || 'https://safora-backend.onrender.com';

class SocketService {
  private socket: Socket | null = null;
  private isConnected = false;
  private currentToken: string | null = null;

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
    });

    this.socket.on('connect_error', (error) => {
      console.warn('[Socket.IO] Connection error:', error.message);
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
