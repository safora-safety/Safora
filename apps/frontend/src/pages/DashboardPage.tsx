import React, { useState, useEffect, useRef } from 'react';
import { reportService } from '../services/reportService';
import { sosService, AdminSosAlert } from '../services/sosService';
import { journeyService, ActiveJourney } from '../services/journeyService';
import { useSocket } from '../context/SocketContext';
import { useAuth } from '../context/AuthContext';
import { HazardReport } from '@safora/shared-types';
import { StatCard } from '../components/common/StatCard';
import { LiveCommandMap } from '../components/map/LiveCommandMap';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import { isValidCoord, formatSafeDate } from '../utils/coord';
import { toSafeHttpUrl } from '../utils/safeUrl';
import {
  Flame,
  Footprints,
  AlertTriangle,
  Activity,
  RefreshCw,
  Radio,
  ExternalLink,
  ChevronRight,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';

const readRefreshIntervalMs = (): number => {
  const raw = parseInt(localStorage.getItem('safora_refresh_interval') || '15', 10);
  const seconds = Number.isFinite(raw) ? Math.max(10, raw) : 15;
  return seconds * 1000;
};

const readShowResolvedRadar = (): boolean => {
  return localStorage.getItem('safora_show_resolved_radar') === 'true';
};

export const DashboardPage: React.FC = () => {
  const [hazards, setHazards] = useState<HazardReport[]>([]);
  const [sosAlerts, setSosAlerts] = useState<AdminSosAlert[]>([]);
  const [activeJourneys, setActiveJourneys] = useState<ActiveJourney[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [inspectedPhoto, setInspectedPhoto] = useState<string | null>(null);
  const [isTriggeringDrill, setIsTriggeringDrill] = useState(false);
  const [drillFeedback, setDrillFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [refreshIntervalMs, setRefreshIntervalMs] = useState<number>(readRefreshIntervalMs);
  const [showResolvedOnRadar, setShowResolvedOnRadar] = useState<boolean>(readShowResolvedRadar);
  const drillFeedbackTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const { activeEmergency, broadcastTestSos } = useSocket();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const navigate = useNavigate();

  useEffect(() => {
    return () => {
      if (drillFeedbackTimerRef.current) {
        clearTimeout(drillFeedbackTimerRef.current);
        drillFeedbackTimerRef.current = null;
      }
    };
  }, []);

  const handleTriggerDrillSos = async () => {
    if (isTriggeringDrill) return;
    const confirmed = window.confirm(
      'Create an isolated SOS test drill record at Dehradun (30.3165, 78.0322)? Test drills do NOT alert real guardians or trigger live dispatcher alarms.'
    );
    if (!confirmed) return;
    setIsTriggeringDrill(true);
    setDrillFeedback(null);
    try {
      await broadcastTestSos(30.3165, 78.0322);
      setDrillFeedback({ type: 'success', message: 'Isolated SOS test drill recorded (view via Include Tests).' });
    } catch (err: any) {
      setDrillFeedback({
        type: 'error',
        message: err?.response?.data?.message || 'Failed to trigger simulated SOS drill.',
      });
    } finally {
      setIsTriggeringDrill(false);
    }
    if (drillFeedbackTimerRef.current) clearTimeout(drillFeedbackTimerRef.current);
    drillFeedbackTimerRef.current = setTimeout(() => {
      setDrillFeedback(null);
      drillFeedbackTimerRef.current = null;
    }, 4500);
  };

  const loadReqIdRef = useRef(0);

  const loadData = async (silent = false) => {
    const reqId = ++loadReqIdRef.current;
    if (!silent) setIsLoading(true);
    setLoadError(null);
    const t0 = Date.now();
    try {
      const [hazardsRes, sosRes, journeysRes] = await Promise.allSettled([
        reportService.getReports(100),
        sosService.getAdminAlerts(),
        journeyService.getActiveJourneys(),
      ]);

      if (reqId !== loadReqIdRef.current) return;

      const failures: string[] = [];
      if (hazardsRes.status === 'fulfilled') {
        setHazards(hazardsRes.value);
      } else {
        failures.push('hazards');
      }

      if (sosRes.status === 'fulfilled') {
        setSosAlerts(sosRes.value);
      } else {
        failures.push('SOS alerts');
      }

      if (journeysRes.status === 'fulfilled') {
        setActiveJourneys(Array.isArray(journeysRes.value) ? journeysRes.value : []);
      } else {
        failures.push('Safe Walks');
      }

      if (failures.length > 0) {
        setLoadError(`Unable to refresh ${failures.join(', ')} from the backend API.`);
      }
      setLatencyMs(Date.now() - t0);
    } catch (err) {
      if (reqId !== loadReqIdRef.current) return;
      console.warn('Could not load operational data:', err);
      setLoadError('Unable to reach backend services. Please retry.');
    } finally {
      if (reqId === loadReqIdRef.current) {
        setIsLoading(false);
      }
    }
  };

  useEffect(() => {
    const syncSettings = () => {
      setRefreshIntervalMs(readRefreshIntervalMs());
      setShowResolvedOnRadar(readShowResolvedRadar());
    };
    const handleStorage = (e: StorageEvent) => {
      if (
        e.key === null ||
        e.key === 'safora_refresh_interval' ||
        e.key === 'safora_show_resolved_radar'
      ) {
        syncSettings();
      }
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener('safora:settings-updated', syncSettings);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('safora:settings-updated', syncSettings);
    };
  }, []);

  useEffect(() => {
    loadData(false);
    const interval = setInterval(() => {
      if (document.hidden) return;
      loadData(true);
    }, refreshIntervalMs);
    const onVisibilityChange = () => {
      if (!document.hidden) loadData(true);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [refreshIntervalMs]);

  const mapHazards = showResolvedOnRadar
    ? hazards
    : hazards.filter((h) => h.status === 'active');
  const pendingHazardsCount = hazards.filter((h) => h.status === 'active').length;
  const unresolvedSosAlerts = sosAlerts.filter((s) => s.status !== 'resolved');
  const activeEmergencyAlreadyListed =
    activeEmergency != null &&
    unresolvedSosAlerts.some((s) => String(s.id) === String(activeEmergency.alertId));
  const activeSosCount =
    unresolvedSosAlerts.length + (activeEmergency && !activeEmergencyAlreadyListed ? 1 : 0);

  return (
    <div className="p-3 sm:p-6 space-y-4 sm:space-y-6">
      {/* Top Controls & Status Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">
            Tactical Operations Command
          </h1>
          <p className="text-xs text-gray-400 font-mono mt-0.5">
            Geospatial Radar &amp; Incident Monitoring &bull; Dehradun Regional Grid
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <button
            onClick={handleTriggerDrillSos}
            disabled={isTriggeringDrill}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-red-600/20 hover:bg-red-600/30 border border-red-500/40 text-red-300 font-semibold text-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            title="Simulate an emergency SOS broadcast drill on WebSocket"
          >
            <Radio className="w-3.5 h-3.5 text-red-400" />
            <span>{isTriggeringDrill ? 'Triggering...' : 'Simulate SOS Drill'}</span>
          </button>

          <button
            onClick={() => loadData(false)}
            disabled={isLoading}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-gray-300 font-semibold text-xs transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh Grid</span>
          </button>
        </div>
      </div>

      {/* Drill Feedback Banner */}
      {drillFeedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-mono flex items-center justify-between gap-2.5 ${
            drillFeedback.type === 'success'
              ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
              : 'bg-red-950/60 border-red-500/40 text-red-200'
          }`}
        >
          <span>{drillFeedback.message}</span>
          <button
            onClick={() => setDrillFeedback(null)}
            className="text-xs opacity-75 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Error Banner */}
      {loadError && (
        <div className="p-3.5 rounded-xl bg-red-950/60 border border-red-500/40 text-red-200 text-xs font-mono flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            onClick={() => loadData(false)}
            className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold transition-colors shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* KPI Cards — All fully interactive */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="Active SOS Beacons"
          value={activeSosCount}
          subtitle="Awaiting response · Click to view"
          icon={Flame}
          variant="danger"
          pulse={activeEmergency !== null || activeSosCount > 0}
          onClick={() => navigate('/sos')}
        />
        <StatCard
          title="Safe Walks in Progress"
          value={activeJourneys.length}
          subtitle="Real-time corridor tracking · Click to view"
          icon={Footprints}
          variant="indigo"
          onClick={() => navigate('/safewalks')}
        />
        <StatCard
          title="Pending Hazard Reports"
          value={pendingHazardsCount}
          subtitle="Awaiting review · Click to moderate"
          icon={AlertTriangle}
          variant="warning"
          onClick={() => navigate('/hazards')}
        />
        <StatCard
          title="Backend Latency"
          value={latencyMs != null ? `${latencyMs} ms` : 'Measuring...'}
          subtitle={isAdmin ? 'Live telemetry probe · Click for health' : 'Live telemetry probe'}
          icon={Activity}
          variant={latencyMs != null && latencyMs < 120 ? 'success' : 'info'}
          onClick={isAdmin ? () => navigate('/diagnostics') : undefined}
        />
      </div>

      {/* Main Command Center Layout: Map + Real-time Incident Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Central Map Canvas (2 cols) */}
        <div className="lg:col-span-2 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm uppercase font-mono tracking-wider font-bold text-gray-300">
              Live Geospatial Operations Map
            </h2>
            <span className="text-xs text-indigo-400 font-mono">
              {mapHazards.length} hazards &bull; {unresolvedSosAlerts.length} active SOS
            </span>
          </div>

          <div className="h-[360px] sm:h-[460px] lg:h-[520px]">
            <LiveCommandMap
              hazards={mapHazards}
              sosAlerts={unresolvedSosAlerts}
              onInspectPhoto={(url) => {
                const safe = toSafeHttpUrl(url);
                if (safe) setInspectedPhoto(safe);
              }}
              onSelectSos={() => navigate('/sos')}
            />
          </div>
        </div>

        {/* Sidebar Feed: High Priority Alerts & Quick Action Queue (1 col) */}
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm uppercase font-mono tracking-wider font-bold text-gray-300">
              Priority Incident Queue
            </h2>
            <button
              onClick={() => navigate('/sos')}
              className="text-xs text-indigo-400 hover:text-indigo-300 flex items-center gap-1 font-medium"
            >
              <span>View All</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
            {/* Loading State when Queue is empty */}
            {isLoading && !activeEmergency && sosAlerts.length === 0 && hazards.filter((h) => h.severity >= 3).length === 0 && (
              <div className="p-6 rounded-xl bg-obsidian-800/60 border border-white/10 text-center space-y-2">
                <RefreshCw className="w-5 h-5 animate-spin text-indigo-400 mx-auto" />
                <p className="text-xs font-mono text-gray-400">Loading priority incidents...</p>
              </div>
            )}

            {/* Empty State */}
            {!isLoading && !activeEmergency && sosAlerts.length === 0 && hazards.filter((h) => h.severity >= 3).length === 0 && (
              <div className="p-6 rounded-xl bg-obsidian-800/60 border border-white/10 text-center space-y-1.5">
                <Activity className="w-5 h-5 text-emerald-400 mx-auto" />
                <p className="text-sm font-semibold text-white">No Priority Incidents</p>
                <p className="text-xs font-mono text-gray-400">
                  No active SOS beacons or high-severity hazards right now.
                </p>
              </div>
            )}

            {/* Active WebSocket Inbound if any */}
            {activeEmergency && (
              <div className="p-4 rounded-xl bg-red-950/60 border-2 border-red-500 text-white space-y-2 animate-pulse-slow shadow-lg">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Badge variant={activeEmergency.isTest ? 'info' : 'danger'} pulse={!activeEmergency.isTest}>
                      {activeEmergency.isTest ? 'DRILL SOS BEACON' : 'LIVE SOS BEACON'}
                    </Badge>
                    {activeEmergency.isTest && (
                      <span className="px-1.5 py-0.5 rounded bg-sky-600/30 border border-sky-400/50 text-[10px] font-mono font-bold text-sky-200">
                        DRILL
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] font-mono text-red-300">NOW</span>
                </div>
                <div className="font-bold text-sm">{activeEmergency.userName || 'Citizen in Distress'}</div>
                <div className="text-xs text-red-200 font-mono">
                  GPS:{' '}
                  {isValidCoord(activeEmergency.latitude, activeEmergency.longitude)
                    ? `${Number(activeEmergency.latitude).toFixed(4)}, ${Number(activeEmergency.longitude).toFixed(4)}`
                    : 'N/A'}
                </div>
                <button
                  onClick={() => navigate('/sos')}
                  className="w-full mt-2 py-1.5 px-3 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold text-xs transition-colors"
                >
                  Open Dispatch Queue
                </button>
              </div>
            )}

            {/* Inbound SOS List (deduped against activeEmergency banner above) */}
            {sosAlerts
              .filter(
                (sos) =>
                  !activeEmergency ||
                  String(sos.id) !== String(activeEmergency.alertId)
              )
              .slice(0, 3)
              .map((sos) => (
              <div
                key={`sos-card-${sos.id}`}
                onClick={() => navigate('/sos')}
                className="p-4 rounded-xl bg-obsidian-800/80 border border-red-500/30 hover:border-red-500/60 hover:bg-obsidian-750 transition-all cursor-pointer space-y-2"
              >
                <div className="flex items-center justify-between">
                  <Badge variant={sos.status === 'resolved' ? 'success' : sos.status === 'acknowledged' ? 'warning' : 'danger'} size="sm">
                    {sos.status.toUpperCase()}
                  </Badge>
                  <span className="text-[10px] font-mono text-gray-400">
                    {sos.createdAt
                      ? formatSafeDate(sos.createdAt, {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : 'Recent'}
                  </span>
                </div>
                <div className="font-semibold text-sm text-white">{sos.userName || 'Citizen Beacon'}</div>
                <p className="text-xs text-gray-300 line-clamp-2">
                  {sos.isTest
                    ? 'System verification drill.'
                    : sos.source === 'watchdog'
                    ? sos.escalationReason === 'lost_contact'
                      ? 'Watchdog escalation: lost contact (12 min).'
                      : sos.escalationReason === 'overdue'
                      ? 'Watchdog escalation: walk overdue past ETA.'
                      : sos.escalationReason === 'checkin'
                      ? 'Watchdog escalation: missed safety check-in.'
                      : 'Watchdog escalation: route deviation unconfirmed.'
                    : `GPS: ${
                        isValidCoord(sos.latitude, sos.longitude)
                          ? `${Number(sos.latitude).toFixed(4)}, ${Number(sos.longitude).toFixed(4)}`
                          : 'N/A'
                      }`}
                </p>
                <div className="flex items-center justify-between pt-1 border-t border-white/5 text-[11px] text-gray-400">
                  <span className="font-mono">
                    Battery: {sos.batteryPercentage != null ? `${sos.batteryPercentage}%` : 'N/A'}
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate('/sos');
                    }}
                    className="text-indigo-400 hover:text-indigo-300 font-medium"
                  >
                    Respond &rarr;
                  </button>
                </div>
              </div>
            ))}

            {/* Recent High-Severity Hazards */}
            {hazards
              .filter((h) => h.severity >= 3)
              .slice(0, 4)
              .map((h) => (
                <div
                  key={`hazard-card-${h.id}`}
                  onClick={() => navigate('/hazards')}
                  className="p-4 rounded-xl bg-obsidian-800/80 border border-white/10 hover:border-white/30 hover:bg-obsidian-750 transition-all cursor-pointer space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <Badge variant={h.status === 'active' ? 'warning' : 'success'} size="sm">
                      {(h.category || 'other').replace(/_/g, ' ')}
                    </Badge>
                    <span className="text-xs font-mono font-bold text-amber-400">
                      Sev {h.severity}/5
                    </span>
                  </div>
                  <div className="font-semibold text-sm text-white">{h.title}</div>
                  {h.description && (
                    <p className="text-xs text-gray-400 line-clamp-1">{h.description}</p>
                  )}
                  {(() => {
                    const safeUrl = toSafeHttpUrl(h.photoUrl);
                    if (!safeUrl) return null;
                    return (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setInspectedPhoto(safeUrl);
                        }}
                        className="text-xs text-indigo-400 hover:text-indigo-300 flex items-center gap-1 font-medium pt-1"
                      >
                        <span>View Photo Evidence</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    );
                  })()}
                </div>
              ))}
          </div>
        </div>
      </div>

      {/* Photo Inspector Modal */}
      <Modal
        isOpen={Boolean(toSafeHttpUrl(inspectedPhoto))}
        onClose={() => setInspectedPhoto(null)}
        title="Hazard Evidence Photo"
        maxWidth="2xl"
      >
        {(() => {
          const safePhoto = toSafeHttpUrl(inspectedPhoto);
          if (!safePhoto) return null;
          return (
            <div className="space-y-4">
              <img
                src={safePhoto}
                alt="Hazard Evidence"
                className="w-full max-h-[65vh] object-contain rounded-xl border border-white/10 bg-black/50"
              />
              <div className="flex justify-between items-center text-xs text-gray-400">
                <span>Verified Cloudinary Media Vault asset</span>
                <a
                  href={safePhoto}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-indigo-400 hover:text-indigo-300 flex items-center gap-1 font-semibold"
                >
                  Open Original in New Tab <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          );
        })()}
      </Modal>
    </div>
  );
};
