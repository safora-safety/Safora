import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { Shield, LogOut, Clock, Menu, X, Search, Keyboard, Volume2, VolumeX } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

interface NavbarProps {
  onToggleMobileMenu?: () => void;
  isMobileMenuOpen?: boolean;
  onOpenCommandPalette?: () => void;
  onOpenShortcuts?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  onToggleMobileMenu,
  isMobileMenuOpen = false,
  onOpenCommandPalette,
  onOpenShortcuts,
}) => {
  const { user, logout } = useAuth();
  const { isConnected } = useSocket();
  const [currentTime, setCurrentTime] = useState<string>('');
  const [timeZone, setTimeZone] = useState<'IST' | 'UTC'>('IST');
  const [soundMuted, setSoundMuted] = useState<boolean>(() => {
    return localStorage.getItem('safora_sound_alerts') === 'false';
  });
  const navigate = useNavigate();

  useEffect(() => {
    const handleSoundToggleEvent = (e: CustomEvent<{ muted: boolean }> | Event) => {
      const isMuted = localStorage.getItem('safora_sound_alerts') === 'false';
      setSoundMuted(isMuted);
    };

    window.addEventListener('safora:sound-toggle', handleSoundToggleEvent as EventListener);
    window.addEventListener('storage', handleSoundToggleEvent as EventListener);
    return () => {
      window.removeEventListener('safora:sound-toggle', handleSoundToggleEvent as EventListener);
      window.removeEventListener('storage', handleSoundToggleEvent as EventListener);
    };
  }, []);

  const toggleSoundMute = () => {
    const newMuted = !soundMuted;
    setSoundMuted(newMuted);
    localStorage.setItem('safora_sound_alerts', newMuted ? 'false' : 'true');
    window.dispatchEvent(new CustomEvent('safora:sound-toggle', { detail: { muted: newMuted } }));
  };

  const formatClock = (tz: 'IST' | 'UTC') => {
    const now = new Date();
    return tz === 'IST'
      ? now.toLocaleTimeString('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour12: false,
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      : now.toLocaleTimeString('en-GB', {
          timeZone: 'UTC',
          hour12: false,
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
  };

  useEffect(() => {
    setCurrentTime(formatClock(timeZone));
    const timer = setInterval(() => {
      setCurrentTime(formatClock(timeZone));
    }, 1000);
    return () => clearInterval(timer);
  }, [timeZone]);

  return (
    <header className="h-16 border-b border-white/10 bg-obsidian-850/90 backdrop-blur-xl px-4 sm:px-6 flex items-center justify-between sticky top-0 z-30">
      {/* Brand & Command Level */}
      <div className="flex items-center gap-3 sm:gap-4">
        {onToggleMobileMenu && (
          <button
            type="button"
            onClick={onToggleMobileMenu}
            className="p-2 -ml-1 rounded-xl bg-obsidian-750/80 hover:bg-obsidian-700 border border-white/10 text-gray-300 hover:text-white transition-colors md:hidden focus:outline-none"
            aria-label="Toggle Navigation Drawer"
          >
            {isMobileMenuOpen ? (
              <X className="w-5 h-5 text-indigo-400" />
            ) : (
              <Menu className="w-5 h-5" />
            )}
          </button>
        )}

        <button
          type="button"
          className="flex items-center gap-2.5 cursor-pointer text-left focus:outline-none focus:ring-2 focus:ring-indigo-500/50 rounded-xl pr-1"
          onClick={() => navigate('/')}
          aria-label="Go to Operations Command dashboard"
        >
          <div className="p-2 rounded-xl bg-indigo-600/20 border border-indigo-500/40 text-indigo-400 shadow-indigo-950/50 shadow-md">
            <Shield className="w-5 h-5 text-indigo-400" />
          </div>
          <div>
            <span className="font-extrabold tracking-wider text-base text-white">SAFORA</span>
            <span className="text-[10px] tracking-widest text-indigo-400 uppercase font-mono block -mt-1 font-semibold">
              Operations Command
            </span>
          </div>
        </button>

        <div className="h-6 w-px bg-white/10 mx-2 hidden sm:block"></div>

        {/* Backend & Socket Health Beacon */}
        {user?.role === 'admin' ? (
          <button
            type="button"
            onClick={() => navigate('/diagnostics')}
            className="hidden md:flex items-center gap-2 px-3 py-1 rounded-full bg-obsidian-700/60 hover:bg-obsidian-700 border border-white/5 text-xs font-mono transition-colors cursor-pointer"
            title="Click to view live server telemetry & diagnostics"
          >
            <span className="relative flex h-2 w-2">
              {isConnected ? (
                <>
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                </>
              ) : (
                <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
              )}
            </span>
            <span className="text-gray-300">
              {isConnected ? 'LIVE DISPATCH WSS' : 'CONNECTING...'}
            </span>
          </button>
        ) : (
          <div
            className="hidden md:flex items-center gap-2 px-3 py-1 rounded-full bg-obsidian-700/60 border border-white/5 text-xs font-mono cursor-default"
            title="Live WebSocket Dispatch Connection Status"
          >
            <span className="relative flex h-2 w-2">
              {isConnected ? (
                <>
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                </>
              ) : (
                <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
              )}
            </span>
            <span className="text-gray-300">
              {isConnected ? 'LIVE DISPATCH WSS' : 'CONNECTING...'}
            </span>
          </div>
        )}

        {/* Command Palette Quick Launcher */}
        {onOpenCommandPalette && (
          <button
            type="button"
            onClick={onOpenCommandPalette}
            className="hidden lg:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-obsidian-750/70 hover:bg-obsidian-700 border border-white/10 text-xs font-mono text-gray-400 hover:text-white transition-colors"
            title="Open Command Palette (Ctrl + K)"
          >
            <Search className="w-3.5 h-3.5 text-indigo-400" />
            <span>Search CAD / Actions</span>
            <kbd className="px-1.5 py-0.5 rounded text-[10px] bg-obsidian-850 border border-white/10 text-gray-400 font-semibold">
              ⌘K
            </kbd>
          </button>
        )}
      </div>

      {/* Clock & Operator Controls */}
      <div className="flex items-center gap-2.5 sm:gap-4">
        {/* Tactical Audio Alert Mute Switch */}
        <button
          type="button"
          onClick={toggleSoundMute}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border transition-colors text-xs font-mono ${
            soundMuted
              ? 'bg-amber-500/10 border-amber-500/30 text-amber-300 hover:bg-amber-500/20'
              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'
          }`}
          title={
            soundMuted
              ? 'Tactical Chimes: MUTED (Press M to unmute)'
              : 'Tactical Chimes: ACTIVE (Press M to mute)'
          }
        >
          {soundMuted ? (
            <VolumeX className="w-4 h-4 text-amber-400" />
          ) : (
            <Volume2 className="w-4 h-4 text-emerald-400" />
          )}
          <span className="hidden xl:inline text-[11px] font-semibold">
            {soundMuted ? 'MUTED' : 'CHIMES ON'}
          </span>
          <kbd className="hidden xl:inline px-1 py-0.5 rounded text-[9px] bg-black/40 border border-white/10 text-gray-400">
            M
          </kbd>
        </button>

        {/* Keyboard Shortcuts Trigger */}
        {onOpenShortcuts && (
          <button
            type="button"
            onClick={onOpenShortcuts}
            className="hidden sm:flex items-center justify-center p-2 rounded-xl bg-obsidian-750/70 hover:bg-obsidian-700 border border-white/10 text-gray-400 hover:text-white transition-colors"
            title="Dispatcher Keyboard Shortcuts (?)"
          >
            <Keyboard className="w-4 h-4" />
          </button>
        )}
        {/* Tactical Clock */}
        <button
          onClick={() => setTimeZone(timeZone === 'IST' ? 'UTC' : 'IST')}
          className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-obsidian-700/50 border border-white/10 hover:border-white/20 transition-colors text-xs font-mono text-gray-300"
          title="Click to toggle IST / UTC"
        >
          <Clock className="w-3.5 h-3.5 text-indigo-400" />
          <span>{currentTime || '00:00:00'}</span>
          <span className="text-indigo-400 font-bold text-[10px]">{timeZone}</span>
        </button>

        {/* Operator Profile */}
        <div className="flex items-center gap-3 pl-2 border-l border-white/10">
          <div className="text-right hidden sm:block">
            <div className="text-xs font-semibold text-white">
              {user?.name || 'Command Dispatcher'}
            </div>
            <span
              className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[9px] uppercase font-mono font-bold tracking-wider border ${
                user?.role === 'admin'
                  ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40'
                  : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
              }`}
            >
              {user?.role || 'Unknown'}
            </span>
          </div>

          <button
            type="button"
            onClick={logout}
            aria-label="Sign out of Command Center"
            className="p-2 rounded-xl bg-obsidian-700/60 hover:bg-red-500/20 border border-white/10 hover:border-red-500/30 text-gray-400 hover:text-red-400 transition-colors"
            title="Sign out of Command Center"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
};
