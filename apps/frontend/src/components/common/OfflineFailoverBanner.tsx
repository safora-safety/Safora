import React, { useEffect, useRef } from 'react';
import { WifiOff, RefreshCw } from 'lucide-react';
import { useSocket } from '../../context/SocketContext';
import { socketService } from '../../services/socketService';

interface OfflineFailoverBannerProps {
  onManualReconnect?: () => void;
  isOfflineOverride?: boolean;
}

export const OfflineFailoverBanner: React.FC<OfflineFailoverBannerProps> = ({
  onManualReconnect,
  isOfflineOverride,
}) => {
  const { isConnected } = useSocket();
  const [isReconnecting, setIsReconnecting] = React.useState(false);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const effectiveConnected = isOfflineOverride !== undefined ? !isOfflineOverride : isConnected;

  useEffect(() => {
    if (effectiveConnected) {
      setIsReconnecting(false);
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    }
  }, [effectiveConnected]);

  useEffect(() => {
    return () => {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };
  }, []);

  if (effectiveConnected) return null;

  const handleForceReconnect = () => {
    setIsReconnecting(true);
    if (onManualReconnect) {
      onManualReconnect();
    } else {
      socketService.connect();
    }
    if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = setTimeout(() => {
      setIsReconnecting(false);
      reconnectTimerRef.current = null;
    }, 5000);
  };

  return (
    <div
      role="alert"
      className="bg-amber-500/15 border-b border-amber-500/40 px-4 py-2 text-amber-200 text-xs font-mono flex flex-wrap items-center justify-between gap-2 sm:gap-3 backdrop-blur-md animate-fade-in"
    >
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        <WifiOff className="w-4 h-4 text-amber-400 shrink-0 animate-pulse" />
        <div>
          <span className="font-bold text-amber-300">
            Real-Time Dispatch Connection Interrupted:
          </span>{' '}
          Live WebSocket updates are paused while reconnecting. Shown data may be stale until connection is restored.
        </div>
      </div>

      <button
        type="button"
        onClick={handleForceReconnect}
        className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 hover:text-white transition-colors text-[11px] font-semibold shrink-0"
      >
        <RefreshCw className={`w-3 h-3 ${isReconnecting ? 'animate-spin' : ''}`} />
        <span>Reconnect Now</span>
      </button>
    </div>
  );
};
