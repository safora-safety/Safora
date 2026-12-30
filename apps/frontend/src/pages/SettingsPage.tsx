import React, { useState, useEffect, useRef } from 'react';
import { apiClient } from '../services/api';
import { journeyService } from '../services/journeyService';
import { useAuth } from '../context/AuthContext';
import {
  KeyRound,
  Bell,
  CheckCircle2,
  AlertCircle,
  Eye,
  EyeOff,
  Lock,
  Server,
  RefreshCw,
  Volume2,
  SlidersHorizontal,
  Map,
  Zap,
  Megaphone,
  Trash2,
} from 'lucide-react';

const readBoundedInt = (key: string, fallback: number, min: number, max: number): number => {
  const parsed = parseInt(localStorage.getItem(key) || '', 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
};

export const SettingsPage: React.FC = () => {
  const { user, updateToken } = useAuth();

  // Password state
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showOldPassword, setShowOldPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Status & Feedback
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Operational Preference toggles
  const [soundAlerts, setSoundAlerts] = useState<boolean>(() => {
    return localStorage.getItem('safora_sound_alerts') !== 'false';
  });
  const [autoRefreshInterval, setAutoRefreshInterval] = useState<number>(() => {
    return readBoundedInt('safora_refresh_interval', 15, 10, 300);
  });
  const [playingChime, setPlayingChime] = useState(false);
  const chimeFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chimeAudioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    const handleSoundEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ muted?: boolean }>).detail;
      if (typeof detail?.muted === 'boolean') {
        setSoundAlerts(!detail.muted);
      } else {
        setSoundAlerts(localStorage.getItem('safora_sound_alerts') !== 'false');
      }
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'safora_sound_alerts' || e.key === null) {
        setSoundAlerts(localStorage.getItem('safora_sound_alerts') !== 'false');
      }
    };
    window.addEventListener('safora:sound-toggle', handleSoundEvent);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('safora:sound-toggle', handleSoundEvent);
      window.removeEventListener('storage', handleStorage);
      if (chimeFallbackTimerRef.current) {
        clearTimeout(chimeFallbackTimerRef.current);
        chimeFallbackTimerRef.current = null;
      }
      if (chimeAudioCtxRef.current) {
        chimeAudioCtxRef.current.close().catch(() => {});
        chimeAudioCtxRef.current = null;
      }
    };
  }, []);

  // Safety Escalation & Geofence Thresholds
  const [deviationThreshold, setDeviationThreshold] = useState<number>(() => {
    return readBoundedInt('safora_deviation_threshold', 150, 20, 1000);
  });
  const [deviationInput, setDeviationInput] = useState<string>(() => {
    return String(readBoundedInt('safora_deviation_threshold', 150, 20, 1000));
  });
  const [isSavingDeviation, setIsSavingDeviation] = useState(false);
  const [watchdogTimeout, setWatchdogTimeout] = useState<number>(() => {
    return readBoundedInt('safora_watchdog_timeout', 60, 15, 600);
  });
  const [audioRecordingDuration, setAudioRecordingDuration] = useState<number>(() => {
    return readBoundedInt('safora_audio_duration', 30, 10, 300);
  });

  // Map & Radar Visual Preferences
  const [defaultMapLayer, setDefaultMapLayer] = useState<string>(() => {
    return localStorage.getItem('safora_map_layer') || 'default';
  });
  const [clusterDensityRadius, setClusterDensityRadius] = useState<number>(() => {
    return readBoundedInt('safora_cluster_radius', 330, 50, 2000);
  });
  const [showResolvedOnRadar, setShowResolvedOnRadar] = useState<boolean>(() => {
    return localStorage.getItem('safora_show_resolved_radar') === 'true';
  });

  // Local Portal Advisory Draft (browser-local only; not broadcast server-side)
  const [broadcastMessage, setBroadcastMessage] = useState(() => {
    return localStorage.getItem('safora_emergency_broadcast') || '';
  });

  const handleTestChime = () => {
    let cleanedUp = false;
    const finish = (ctx?: AudioContext | null) => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (chimeFallbackTimerRef.current) {
        clearTimeout(chimeFallbackTimerRef.current);
        chimeFallbackTimerRef.current = null;
      }
      if (ctx) {
        ctx.close().catch(() => {});
        if (chimeAudioCtxRef.current === ctx) {
          chimeAudioCtxRef.current = null;
        }
      }
      setPlayingChime(false);
    };

    try {
      setPlayingChime(true);
      const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtxClass) {
        finish(null);
        return;
      }
      const audioCtx = new AudioCtxClass();
      chimeAudioCtxRef.current = audioCtx;

      // Guarantee button never sticks on "Playing..." if audio is blocked or suspended
      chimeFallbackTimerRef.current = setTimeout(() => {
        finish(audioCtx);
      }, 1500);

      const startTone = () => {
        if (cleanedUp) return;
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(880, audioCtx.currentTime); // A5 note
        osc.frequency.exponentialRampToValueAtTime(440, audioCtx.currentTime + 0.8);
        gain.gain.setValueAtTime(0.35, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.8);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.onended = () => {
          try {
            osc.disconnect();
            gain.disconnect();
          } catch {}
          finish(audioCtx);
        };
        osc.start();
        osc.stop(audioCtx.currentTime + 0.8);
      };

      if (audioCtx.state === 'suspended') {
        audioCtx.resume().then(startTone).catch(() => finish(audioCtx));
      } else {
        startTone();
      }
    } catch (err) {
      console.warn('Audio test failed:', err);
      finish(chimeAudioCtxRef.current);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSuccessMessage(null);
    setErrorMessage(null);

    if (!oldPassword) {
      setErrorMessage('Please enter your current password.');
      return;
    }

    if (newPassword.length < 8) {
      setErrorMessage('New password must be at least 8 characters long.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMessage('New passwords do not match. Please verify.');
      return;
    }

    if (newPassword === oldPassword) {
      setErrorMessage('New password must be different from your current password.');
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await apiClient.post('/auth/change-password', {
        old_password: oldPassword,
        new_password: newPassword,
      });

      if (response.data?.success) {
        if (response.data.token) {
          updateToken(response.data.token, response.data.refreshToken);
        }
        setSuccessMessage('Password changed successfully! Your account credentials have been updated.');
        setOldPassword('');
        setNewPassword('');
        setConfirmPassword('');
      } else {
        setErrorMessage(response.data?.message || 'Failed to update password.');
      }
    } catch (err: any) {
      setErrorMessage(
        err.response?.data?.message ||
          err.response?.data?.error ||
          'Failed to change password. Please ensure your current password is correct.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // Fetch backend corridor deviation threshold on mount
  useEffect(() => {
    journeyService
      .getCorridorConfig()
      .then((threshold) => {
        if (threshold) {
          setDeviationThreshold(threshold);
          setDeviationInput(String(threshold));
          localStorage.setItem('safora_deviation_threshold', String(threshold));
        }
      })
      .catch(() => {
        setErrorMessage('Could not load current corridor deviation threshold from the server.');
      });
  }, []);

  const handleSoundToggle = (val: boolean) => {
    setSoundAlerts(val);
    localStorage.setItem('safora_sound_alerts', val ? 'true' : 'false');
    window.dispatchEvent(new CustomEvent('safora:sound-toggle', { detail: { muted: !val } }));
  };

  const handleIntervalChange = (val: number) => {
    const clamped = Number.isFinite(val) ? Math.max(10, Math.round(val)) : 15;
    setAutoRefreshInterval(clamped);
    localStorage.setItem('safora_refresh_interval', String(clamped));
    window.dispatchEvent(new CustomEvent('safora:settings-updated'));
  };

  const handleDeviationChange = async (val: number) => {
    setSuccessMessage(null);
    setErrorMessage(null);
    if (!Number.isFinite(val) || val < 20 || val > 1000) {
      setErrorMessage('Route deviation threshold must be between 20 and 1000 meters.');
      return;
    }
    setIsSavingDeviation(true);
    try {
      const updated = await journeyService.updateCorridorConfig(val);
      setDeviationThreshold(updated);
      setDeviationInput(String(updated));
      localStorage.setItem('safora_deviation_threshold', String(updated));
      setSuccessMessage(`Live route deviation threshold updated to ${updated} meters on server & radar.`);
    } catch (err: any) {
      setDeviationInput(String(deviationThreshold));
      setErrorMessage(
        err?.response?.data?.message ||
          `Failed to update route deviation threshold on server (remains ${deviationThreshold}m).`
      );
    } finally {
      setIsSavingDeviation(false);
    }
  };

  const handleWatchdogTimeoutChange = (val: number) => {
    setWatchdogTimeout(val);
    localStorage.setItem('safora_watchdog_timeout', String(val));
    setSuccessMessage(`Local browser preference updated: watchdog reference set to ${val} seconds.`);
  };

  const handleAudioDurationChange = (val: number) => {
    setAudioRecordingDuration(val);
    localStorage.setItem('safora_audio_duration', String(val));
    setSuccessMessage(`Local browser preference updated: audio duration display set to ${val} seconds.`);
  };

  const handleMapLayerChange = (layer: string) => {
    setDefaultMapLayer(layer);
    localStorage.setItem('safora_map_layer', layer);
    window.dispatchEvent(new CustomEvent('safora:settings-updated'));
    setSuccessMessage(`Default map theme updated to '${layer.toUpperCase()}'.`);
  };

  const handleClusterRadiusChange = (radius: number) => {
    setClusterDensityRadius(radius);
    localStorage.setItem('safora_cluster_radius', String(radius));
    window.dispatchEvent(new CustomEvent('safora:settings-updated'));
    setSuccessMessage(`DBSCAN hazard cluster radius updated to ${radius}m.`);
  };

  const handleToggleResolvedRadar = (val: boolean) => {
    setShowResolvedOnRadar(val);
    localStorage.setItem('safora_show_resolved_radar', val ? 'true' : 'false');
    window.dispatchEvent(new CustomEvent('safora:settings-updated'));
  };

  const handleSaveLocalAdvisory = () => {
    localStorage.setItem('safora_emergency_broadcast', broadcastMessage);
    setSuccessMessage('Advisory draft saved locally in this browser (not sent to mobile devices).');
  };

  const handlePurgeCache = () => {
    if (
      !window.confirm(
        'Reset all local telemetry & portal preferences (sound, refresh interval, map layer, drafts) to defaults?'
      )
    ) {
      return;
    }
    const keysToClear = [
      'safora_refresh_interval',
      'safora_map_layer',
      'safora_cluster_radius',
      'safora_show_resolved_radar',
      'safora_sound_alerts',
      'safora_voice_clarity',
      'safora_deviation_threshold',
      'safora_watchdog_timeout',
      'safora_audio_duration',
      'safora_emergency_broadcast',
    ];
    for (const key of keysToClear) {
      localStorage.removeItem(key);
    }
    setAutoRefreshInterval(15);
    setDefaultMapLayer('default');
    setClusterDensityRadius(330);
    setShowResolvedOnRadar(false);
    setSoundAlerts(true);
    setWatchdogTimeout(60);
    setAudioRecordingDuration(30);
    setBroadcastMessage('');
    window.dispatchEvent(new CustomEvent('safora:sound-toggle', { detail: { muted: false } }));
    window.dispatchEvent(new CustomEvent('safora:voice-clarity-toggle', { detail: { enabled: true } }));
    window.dispatchEvent(new CustomEvent('safora:settings-updated'));
    setSuccessMessage('All local telemetry & portal preferences reset to defaults!');
  };

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto space-y-6">
      {/* Page Header */}
      <div>
        <h1 className="text-2xl font-black text-white tracking-tight">
          System Settings &amp; Operations Config
        </h1>
        <p className="text-xs text-gray-400 font-mono mt-0.5">
          Manage operator security, dispatch geofence thresholds, live radar preferences &amp; fleet broadcasts
        </p>
      </div>

      {/* Alerts */}
      {successMessage && (
        <div className="flex items-center gap-3 p-4 rounded-xl bg-emerald-950/80 border border-emerald-500/40 text-emerald-300 text-xs font-mono animate-in fade-in">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div className="flex items-center gap-3 p-4 rounded-xl bg-red-950/80 border border-red-500/40 text-red-300 text-xs font-mono animate-in fade-in">
          <AlertCircle className="w-5 h-5 text-red-400 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Left Column (2 cols) */}
        <div className="md:col-span-2 space-y-6">
          {/* Section 1: Change Password Card */}
          <div className="p-6 rounded-2xl bg-obsidian-850 border border-white/10 shadow-xl space-y-5">
            <div className="flex items-center gap-3 pb-4 border-b border-white/10">
              <div className="w-10 h-10 rounded-xl bg-indigo-600/20 text-indigo-400 border border-indigo-500/30 flex items-center justify-center">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-white">Change Account Password</h2>
                <p className="text-xs text-gray-400">
                  Update your credentials directly. New passwords are encrypted using bcrypt hashing.
                </p>
              </div>
            </div>

            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              {/* Current Password */}
              <div>
                <label className="block text-xs font-mono font-medium text-gray-300 mb-1.5">
                  Current Password
                </label>
                <div className="relative">
                  <input
                    type={showOldPassword ? 'text' : 'password'}
                    value={oldPassword}
                    onChange={(e) => setOldPassword(e.target.value)}
                    required
                    maxLength={128}
                    aria-label="Current password"
                    placeholder="Enter current password"
                    className="w-full pl-3.5 pr-10 py-2.5 bg-obsidian-900 border border-white/10 rounded-xl text-xs text-white placeholder-gray-500 focus:outline-none focus:border-indigo-500 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowOldPassword(!showOldPassword)}
                    aria-label={showOldPassword ? 'Hide current password' : 'Show current password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white"
                  >
                    {showOldPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* New Password */}
              <div>
                <label className="block text-xs font-mono font-medium text-gray-300 mb-1.5">
                  New Password <span className="text-gray-500">(minimum 8 characters)</span>
                </label>
                <div className="relative">
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                    minLength={8}
                    maxLength={128}
                    aria-label="New password"
                    placeholder="Enter strong new password"
                    className="w-full pl-3.5 pr-10 py-2.5 bg-obsidian-900 border border-white/10 rounded-xl text-xs text-white placeholder-gray-500 focus:outline-none focus:border-indigo-500 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white"
                  >
                    {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Confirm New Password */}
              <div>
                <label className="block text-xs font-mono font-medium text-gray-300 mb-1.5">
                  Confirm New Password
                </label>
                <div className="relative">
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    minLength={8}
                    maxLength={128}
                    aria-label="Confirm new password"
                    placeholder="Re-enter new password to verify"
                    className="w-full pl-3.5 pr-10 py-2.5 bg-obsidian-900 border border-white/10 rounded-xl text-xs text-white placeholder-gray-500 focus:outline-none focus:border-indigo-500 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    aria-label={showConfirmPassword ? 'Hide confirm new password' : 'Show confirm new password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white"
                  >
                    {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs transition-colors flex items-center justify-center gap-2 disabled:opacity-50 shadow-lg shadow-indigo-950"
                >
                  {isSubmitting ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Updating Credentials...</span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-4 h-4" />
                      <span>Update Password</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>

          {/* Section 2: Safety Escalation & Geofence Thresholds Card (NEW) */}
          <div className="p-6 rounded-2xl bg-obsidian-850 border border-white/10 shadow-xl space-y-4">
            <div className="flex items-center gap-3 pb-3 border-b border-white/10">
              <div className="w-10 h-10 rounded-xl bg-red-600/20 text-red-400 border border-red-500/30 flex items-center justify-center">
                <SlidersHorizontal className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-white">Safety Escalation &amp; Geofence Rules</h2>
                <p className="text-xs text-gray-400">
                  Configure corridor breach distance thresholds, watchdog timers, and evidence capture
                </p>
              </div>
            </div>

            <div className="space-y-3 font-mono text-xs">
              {/* Deviation Distance */}
              <div className="p-3.5 rounded-xl bg-obsidian-900 border border-white/5 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <span className="text-white font-bold block">Route Deviation Geofence Sensitivity (Server)</span>
                    <span className="text-gray-400 text-[11px] block">
                      {user?.role === 'admin'
                        ? 'Distance walker can stray from corridor before flagging breach (20–1000m, default 150m)'
                        : 'Read-only for moderators (Admin only). Distance before flagging corridor breach.'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={20}
                      max={1000}
                      step={10}
                      disabled={user?.role !== 'admin'}
                      value={deviationInput}
                      onChange={(e) => setDeviationInput(e.target.value)}
                      className="w-24 bg-obsidian-800 border border-white/10 rounded-lg px-2.5 py-1.5 text-white text-xs focus:outline-none focus:border-indigo-500 disabled:opacity-50"
                      aria-label="Route deviation threshold in meters"
                    />
                    <span className="text-gray-400 text-[11px]">m</span>
                    <button
                      type="button"
                      disabled={isSavingDeviation || user?.role !== 'admin'}
                      onClick={() => handleDeviationChange(Number(deviationInput))}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-colors disabled:opacity-50"
                    >
                      {isSavingDeviation ? 'Saving...' : 'Apply'}
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[50, 100, 150, 300, 500, 1000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={isSavingDeviation || user?.role !== 'admin'}
                      onClick={() => {
                        setDeviationInput(String(preset));
                        handleDeviationChange(preset);
                      }}
                      className={`px-2 py-1 rounded-md text-[10px] font-bold border transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                        deviationThreshold === preset
                          ? 'bg-indigo-600/30 border-indigo-500/60 text-indigo-200'
                          : 'bg-obsidian-800 border-white/10 text-gray-400 hover:text-white'
                      }`}
                    >
                      {preset}m{preset === 150 ? ' (default)' : ''}
                    </button>
                  ))}
                </div>
              </div>

              {/* Watchdog Countdown */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between p-3.5 rounded-xl bg-obsidian-900 border border-white/5 gap-2">
                <div>
                  <span className="text-white font-bold block">Watchdog Unresponsive Auto-Escalation</span>
                  <span className="text-gray-400 text-[11px] block">
                    Local browser preference only (server escalation window is managed backend-side)
                  </span>
                </div>
                <select
                  value={watchdogTimeout}
                  onChange={(e) => handleWatchdogTimeoutChange(Number(e.target.value))}
                  className="bg-obsidian-800 border border-white/10 rounded-lg px-3 py-1.5 text-white text-xs focus:outline-none"
                >
                  <option value={45}>45 seconds</option>
                  <option value={60}>60 seconds (Default)</option>
                  <option value={90}>90 seconds</option>
                  <option value={120}>120 seconds</option>
                </select>
              </div>

              {/* Ambient Audio Recording Duration */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between p-3.5 rounded-xl bg-obsidian-900 border border-white/5 gap-2">
                <div>
                  <span className="text-white font-bold block">SOS Ambient Audio Evidence Duration</span>
                  <span className="text-gray-400 text-[11px] block">
                    Local browser preference only (capture duration is controlled by mobile app)
                  </span>
                </div>
                <select
                  value={audioRecordingDuration}
                  onChange={(e) => handleAudioDurationChange(Number(e.target.value))}
                  className="bg-obsidian-800 border border-white/10 rounded-lg px-3 py-1.5 text-white text-xs focus:outline-none"
                >
                  <option value={30}>30 seconds (Default)</option>
                  <option value={45}>45 seconds</option>
                  <option value={60}>60 seconds</option>
                </select>
              </div>
            </div>
          </div>

          {/* Section 3: Operations Radar & Map Display Options Card (NEW) */}
          <div className="p-6 rounded-2xl bg-obsidian-850 border border-white/10 shadow-xl space-y-4">
            <div className="flex items-center gap-3 pb-3 border-b border-white/10">
              <div className="w-10 h-10 rounded-xl bg-cyan-600/20 text-cyan-400 border border-cyan-500/30 flex items-center justify-center">
                <Map className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-white">Operations Radar &amp; Map Display</h2>
                <p className="text-xs text-gray-400">
                  Tailor dispatcher tile layers, hazard cluster grouping, and audit views
                </p>
              </div>
            </div>

            <div className="space-y-3 font-mono text-xs">
              {/* Default Tile Layer */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between p-3.5 rounded-xl bg-obsidian-900 border border-white/5 gap-2">
                <div>
                  <span className="text-white font-bold block">Default Map Layer Theme</span>
                  <span className="text-gray-400 text-[11px] block">Base cartography rendering style on Radar and Hazards pages</span>
                </div>
                <select
                  value={defaultMapLayer}
                  onChange={(e) => handleMapLayerChange(e.target.value)}
                  className="bg-obsidian-800 border border-white/10 rounded-lg px-3 py-1.5 text-white text-xs focus:outline-none"
                >
                  <option value="default">Dark Canvas (Obsidian Night)</option>
                  <option value="tactical">Tactical Gray (Minimalist)</option>
                  <option value="satellite">Satellite Imagery (Aerial)</option>
                  <option value="street">Street Map (Full Color)</option>
                </select>
              </div>

              {/* Cluster Density Radius */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between p-3.5 rounded-xl bg-obsidian-900 border border-white/5 gap-2">
                <div>
                  <span className="text-white font-bold block">DBSCAN Hazard Density Radius</span>
                  <span className="text-gray-400 text-[11px] block">Proximity threshold for clustering hazards into safety heatmaps</span>
                </div>
                <select
                  value={clusterDensityRadius}
                  onChange={(e) => handleClusterRadiusChange(Number(e.target.value))}
                  className="bg-obsidian-800 border border-white/10 rounded-lg px-3 py-1.5 text-white text-xs focus:outline-none"
                >
                  <option value={200}>200m (Block-Level Cluster)</option>
                  <option value={330}>330m (Campus Standard Default)</option>
                  <option value={500}>500m (Neighborhood-Wide)</option>
                </select>
              </div>

              {/* Show Resolved Hazards on Radar */}
              <div className="flex items-center justify-between p-3.5 rounded-xl bg-obsidian-900 border border-white/5">
                <div>
                  <span className="text-white font-bold block">Show Resolved Hazards on Radar</span>
                  <span className="text-gray-400 text-[11px] block">Include closed/resolved pins on map for historical inspection</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleToggleResolvedRadar(!showResolvedOnRadar)}
                  className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-colors ${
                    showResolvedOnRadar
                      ? 'bg-indigo-600 text-white'
                      : 'bg-obsidian-700 text-gray-400'
                  }`}
                >
                  {showResolvedOnRadar ? 'SHOWING (AUDIT)' : 'HIDDEN (ACTIVE ONLY)'}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Audio & Diagnostics & Emergency Broadcast */}
        <div className="space-y-6">
          {/* Audio & Alert Preferences */}
          <div className="p-6 rounded-2xl bg-obsidian-850 border border-white/10 shadow-xl space-y-4">
            <div className="flex items-center gap-3 pb-3 border-b border-white/10">
              <div className="w-10 h-10 rounded-xl bg-amber-600/20 text-amber-400 border border-amber-500/30 flex items-center justify-center">
                <Bell className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Alerts &amp; Audio</h3>
                <span className="text-[11px] font-mono text-gray-400">Incoming incident chimes</span>
              </div>
            </div>

            <div className="space-y-3 font-mono text-xs">
              <div className="flex items-center justify-between p-3 rounded-xl bg-obsidian-900 border border-white/5">
                <div>
                  <span className="text-white font-bold block">Audible SOS Alarm</span>
                  <span className="text-gray-400 text-[11px] block">Play sound on emergency broadcast</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleSoundToggle(!soundAlerts)}
                  className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-colors ${
                    soundAlerts ? 'bg-emerald-600 text-white' : 'bg-obsidian-700 text-gray-400'
                  }`}
                >
                  {soundAlerts ? 'ENABLED' : 'MUTED'}
                </button>
              </div>

              <div className="flex items-center justify-between p-3 rounded-xl bg-obsidian-900 border border-white/5">
                <div>
                  <span className="text-white font-bold block">Browser Chime Test</span>
                  <span className="text-gray-400 text-[11px] block">Synthesizer audio check</span>
                </div>
                <button
                  type="button"
                  onClick={handleTestChime}
                  disabled={playingChime}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/30 text-indigo-300 font-bold text-xs transition-colors flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Volume2 className={`w-3.5 h-3.5 ${playingChime ? 'animate-bounce text-indigo-400' : ''}`} />
                  <span>{playingChime ? 'Playing...' : 'Test Sound'}</span>
                </button>
              </div>

              <div className="flex items-center justify-between p-3 rounded-xl bg-obsidian-900 border border-white/5">
                <div>
                  <span className="text-white font-bold block">Telemetry Auto-Refresh</span>
                  <span className="text-gray-400 text-[11px] block">Background polling rate</span>
                </div>
                <select
                  value={autoRefreshInterval}
                  onChange={(e) => handleIntervalChange(Number(e.target.value))}
                  className="bg-obsidian-800 border border-white/10 rounded-lg px-2.5 py-1 text-white text-xs focus:outline-none"
                >
                  <option value={10}>10s</option>
                  <option value={15}>15s</option>
                  <option value={30}>30s</option>
                  <option value={60}>60s</option>
                </select>
              </div>
            </div>
          </div>

          {/* Automatic Watchdog Scheduler Info Card */}
          <div className="p-6 rounded-2xl bg-obsidian-850 border border-white/10 shadow-xl space-y-4">
            <div className="flex items-center gap-3 pb-3 border-b border-white/10">
              <div className="w-10 h-10 rounded-xl bg-emerald-600/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center">
                <Zap className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Geofence Watchdog Scheduler</h3>
                <span className="text-[11px] font-mono text-gray-400">Automated server-side loop</span>
              </div>
            </div>

            <div className="space-y-3 text-xs font-mono">
              <p className="text-[11px] text-gray-400 leading-relaxed">
                The Safe Walk corridor watchdog runs automatically every <span className="text-emerald-300 font-bold">30 seconds</span> on the backend server. Manual invocation of <span className="text-gray-200">/api/internal/tick</span> is strictly server-to-server and requires the <span className="text-gray-200">X-Internal-Secret</span> header, so it cannot be triggered from the browser console.
              </p>
              <div className="p-3 rounded-xl bg-obsidian-900 border border-emerald-500/20 text-[11px] text-gray-300">
                External schedulers should authenticate with <span className="text-emerald-300">X-Internal-Secret</span> to keep the watchdog ticking during cold starts.
              </div>
            </div>
          </div>

          {/* Local Advisory Notes (Browser-Only) */}
          <div className="p-6 rounded-2xl bg-obsidian-850 border border-white/10 shadow-xl space-y-4">
            <div className="flex items-center gap-3 pb-3 border-b border-white/10">
              <div className="w-10 h-10 rounded-xl bg-amber-600/20 text-amber-400 border border-amber-500/30 flex items-center justify-center">
                <Megaphone className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Advisory Draft (Local Only)</h3>
                <span className="text-[11px] font-mono text-gray-400">Stored in this browser only</span>
              </div>
            </div>

            <div className="space-y-3 text-xs font-mono">
              <p className="text-[11px] text-amber-300/90 leading-relaxed">
                Server-wide fleet broadcasts are not yet implemented. Notes entered here stay strictly in your local browser storage and are not sent to citizens or other operators.
              </p>
              <textarea
                value={broadcastMessage}
                onChange={(e) => setBroadcastMessage(e.target.value)}
                placeholder="Draft a local shift note or advisory template..."
                rows={3}
                className="w-full p-2.5 bg-obsidian-900 border border-white/10 rounded-xl text-xs text-white placeholder-gray-500 focus:outline-none focus:border-amber-500 resize-none font-sans"
              />

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSaveLocalAdvisory}
                  className="flex-1 py-2 px-3 rounded-xl font-bold text-xs transition-colors flex items-center justify-center gap-1.5 bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-200"
                >
                  <Megaphone className="w-3.5 h-3.5" />
                  <span>Save Local Draft</span>
                </button>
              </div>
            </div>
          </div>

          {/* Security & Operator Info */}
          <div className="p-5 rounded-2xl bg-obsidian-850 border border-white/10 shadow-xl space-y-3 font-mono text-xs">
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <span className="text-gray-400">Operator</span>
              <span className="text-white font-bold">{user?.name || 'Administrator'}</span>
            </div>
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <span className="text-gray-400">Role</span>
              <span className="text-emerald-400 font-bold uppercase">{user?.role || 'user'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-gray-400">Clearance</span>
              <span className="text-indigo-400 font-bold uppercase">
                {user?.role === 'admin'
                  ? 'Administrator'
                  : user?.role === 'moderator'
                  ? 'Field Moderator'
                  : 'Standard User'}
              </span>
            </div>

            <button
              type="button"
              onClick={handlePurgeCache}
              className="w-full mt-3 py-2 px-3 rounded-xl bg-white/5 hover:bg-white/10 text-gray-400 hover:text-red-400 border border-white/10 text-[11px] font-bold transition-colors flex items-center justify-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Purge Local Telemetry Storage</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
