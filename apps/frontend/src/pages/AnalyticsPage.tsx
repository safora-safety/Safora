import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
  CartesianGrid,
} from 'recharts';
import {
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  Clock,
  Flame,
  Footprints,
  FileText,
  MapPin,
  Download,
  Timer,
  CheckCircle2,
  AlertCircle,
  BellRing,
} from 'lucide-react';
import { StatCard } from '../components/common/StatCard';
import { parseBlobErrorMessage } from '../services/api';
import { reportService, AnalyticsData, HazardCluster } from '../services/reportService';
import { sosService, ResponseTimeAnalyticsData } from '../services/sosService';
import { LiveCommandMap } from '../components/map/LiveCommandMap';
import { HazardReport } from '@safora/shared-types';

const SEVERITY_COLORS = ['#10B981', '#3B82F6', '#F59E0B', '#F97316', '#EF4444'];
const CATEGORY_COLORS = ['#F59E0B', '#EF4444', '#06B6D4', '#8B5CF6', '#EC4899', '#10B981'];
const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const formatDurationSec = (sec: number | null | undefined): string => {
  if (sec == null || !Number.isFinite(sec)) return 'N/A';
  if (sec < 60) return `${Math.round(sec)}s`;
  const mins = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  if (mins < 60) return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
};

type TimeRange = '24h' | '7d' | '30d' | 'all';

const readClusterEps = (): number => {
  const raw = parseInt(localStorage.getItem('safora_cluster_radius') || '330', 10);
  const meters = Number.isFinite(raw) ? Math.min(2000, Math.max(50, raw)) : 330;
  return Number((meters / 111000).toFixed(4));
};

const readShowResolvedRadar = (): boolean => {
  return localStorage.getItem('safora_show_resolved_radar') === 'true';
};

export const AnalyticsPage: React.FC = () => {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [hazards, setHazards] = useState<HazardReport[]>([]);
  const [clusters, setClusters] = useState<HazardCluster[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string>('');
  const [timeRange, setTimeRange] = useState<TimeRange>('7d');
  const [clusterEps, setClusterEps] = useState<number>(readClusterEps);
  const [showResolvedOnRadar, setShowResolvedOnRadar] = useState<boolean>(readShowResolvedRadar);
  const [responseStats, setResponseStats] = useState<ResponseTimeAnalyticsData | null>(null);
  const [responseError, setResponseError] = useState<string | null>(null);
  const [isExportingCsv, setIsExportingCsv] = useState(false);

  useEffect(() => {
    const syncRadarPrefs = () => {
      setClusterEps(readClusterEps());
      setShowResolvedOnRadar(readShowResolvedRadar());
    };
    const handleStorage = (e: StorageEvent) => {
      if (
        e.key === null ||
        e.key === 'safora_cluster_radius' ||
        e.key === 'safora_show_resolved_radar'
      ) {
        syncRadarPrefs();
      }
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener('safora:settings-updated', syncRadarPrefs);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('safora:settings-updated', syncRadarPrefs);
    };
  }, []);

  const analyticsReqIdRef = useRef(0);

  const fetchAnalytics = async () => {
    const reqId = ++analyticsReqIdRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const [analyticsRes, reportsRes, clustersRes, responseRes] = await Promise.allSettled([
        reportService.getAnalyticsSummary(timeRange),
        reportService.getReports(100),
        reportService.getClusters(clusterEps),
        sosService.getResponseTimeAnalytics(),
      ]);

      if (reqId !== analyticsReqIdRef.current) return;

      const failures: string[] = [];

      if (analyticsRes.status === 'fulfilled') {
        setData(analyticsRes.value);
      } else {
        setData(null);
        failures.push('analytics summary');
      }

      if (reportsRes.status === 'fulfilled') {
        setHazards(reportsRes.value || []);
      } else {
        setHazards([]);
        failures.push('hazard reports');
      }

      if (clustersRes.status === 'fulfilled') {
        setClusters(clustersRes.value || []);
      } else {
        setClusters([]);
        failures.push('spatial clusters');
      }

      if (responseRes.status === 'fulfilled') {
        setResponseStats(responseRes.value);
        setResponseError(null);
      } else {
        setResponseStats(null);
        setResponseError('Unable to load SOS response-time analytics.');
      }

      if (failures.length > 0) {
        setError(`Failed to load ${failures.join(', ')} from the backend API.`);
      }

      setLastUpdated(new Date().toLocaleTimeString());
    } catch (err) {
      if (reqId !== analyticsReqIdRef.current) return;
      console.error('Failed to fetch analytics:', err);
      setError('Unable to reach the analytics backend. Please retry.');
    } finally {
      if (reqId === analyticsReqIdRef.current) {
        setIsLoading(false);
      }
    }
  };

  useEffect(() => {
    fetchAnalytics();
  }, [timeRange, clusterEps]);

  const rawCategoryData = data?.categoryData || [];

  const totalCategoryIncidents = useMemo(
    () => rawCategoryData.reduce((acc, curr) => acc + (curr.count || 0), 0),
    [rawCategoryData]
  );

  const categoryPieData = useMemo(() => {
    if (totalCategoryIncidents === 0) return [];
    return rawCategoryData.map((item, index) => ({
      ...item,
      percentage: ((item.count / totalCategoryIncidents) * 100).toFixed(1),
      fill: item.fill || CATEGORY_COLORS[index % CATEGORY_COLORS.length],
    }));
  }, [rawCategoryData, totalCategoryIncidents]);

  const severityData = data?.severityData || [];
  const hourlyTrend = data?.hourlyTrend || [];
  const kpis = data?.kpis || null;

  const sosByHourData = useMemo(() => {
    const map = new Map<number, number>();
    for (const item of responseStats?.byHour || []) {
      map.set(item.hour, item.count);
    }
    return Array.from({ length: 24 }, (_, hour) => ({
      hour: `${String(hour).padStart(2, '0')}:00`,
      alerts: map.get(hour) || 0,
    }));
  }, [responseStats]);

  const sosByDayData = useMemo(() => {
    const map = new Map<number, number>();
    for (const item of responseStats?.byDayOfWeek || []) {
      map.set(item.day, item.count);
    }
    return DAY_LABELS.map((label, day) => ({
      day: label,
      alerts: map.get(day) || 0,
    }));
  }, [responseStats]);

  const handleExportResponseCsv = async () => {
    setIsExportingCsv(true);
    try {
      await sosService.downloadResponseTimeCsv();
    } catch (err) {
      console.error('Failed to export response times CSV:', err);
      const msg = await parseBlobErrorMessage(
        err,
        'Failed to export SOS response-time CSV.',
      );
      setResponseError(msg);
    } finally {
      setIsExportingCsv(false);
    }
  };

  // Real PostGIS DBSCAN spatial clusters from /api/reports/clusters
  const riskCorridors = useMemo(() => {
    return clusters.map((cluster) => {
      const avgSev = Number(cluster.avgSeverity ?? 0);
      let riskLevel = 'Low';
      let riskBadgeClass = 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30';
      if (avgSev >= 4) {
        riskLevel = 'Critical';
        riskBadgeClass = 'bg-red-500/20 text-red-400 border-red-500/30';
      } else if (avgSev >= 3) {
        riskLevel = 'High';
        riskBadgeClass = 'bg-orange-500/20 text-orange-400 border-orange-500/30';
      } else if (avgSev >= 2) {
        riskLevel = 'Moderate';
        riskBadgeClass = 'bg-amber-500/20 text-amber-400 border-amber-500/30';
      }

      const matchingReports = hazards.filter((h) => cluster.reportIds?.includes(Number(h.id)));
      const categoryFreq: Record<string, number> = {};
      for (const report of matchingReports) {
        const key = report.category || 'other';
        categoryFreq[key] = (categoryFreq[key] || 0) + 1;
      }
      const dominantEntry = Object.entries(categoryFreq).sort((a, b) => b[1] - a[1])[0];
      const dominantType = dominantEntry ? dominantEntry[0].replace(/_/g, ' ') : 'Mixed';

      return {
        id: cluster.clusterId,
        name: `Cluster #${cluster.clusterId + 1}`,
        hotspot:
          Number.isFinite(cluster.centerLatitude) && Number.isFinite(cluster.centerLongitude)
            ? `${cluster.centerLatitude.toFixed(4)}, ${cluster.centerLongitude.toFixed(4)}`
            : 'N/A',
        hazardCount: cluster.pointCount,
        avgSeverity: Number.isFinite(avgSev) ? avgSev.toFixed(1) : 'N/A',
        dominantType,
        riskLevel,
        riskBadgeClass,
        centerLatitude: cluster.centerLatitude,
        centerLongitude: cluster.centerLongitude,
      };
    });
  }, [clusters, hazards]);

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-white tracking-tight">
            Safety Intelligence & Heatmap Analytics
          </h1>
          <p className="text-xs text-gray-400 font-mono mt-0.5">
            PostGIS spatial density telemetry, hazard categorization, and peak hour dispatch metrics
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Time range selector */}
          <div className="flex items-center bg-obsidian-850 border border-white/10 rounded-xl p-1 gap-1">
            {(['24h', '7d', '30d', 'all'] as TimeRange[]).map((range) => (
              <button
                key={range}
                onClick={() => setTimeRange(range)}
                className={`px-2.5 py-1 text-xs font-mono font-medium rounded-lg transition-all ${
                  timeRange === range
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-gray-400 hover:text-white hover:bg-white/5'
                }`}
              >
                {range === '24h' ? '24 Hours' : range === '7d' ? '7 Days' : range === '30d' ? '30 Days' : 'All Time'}
              </button>
            ))}
          </div>

          {lastUpdated && (
            <span className="text-xs font-mono text-gray-400 flex items-center gap-1.5 hidden md:flex">
              <Clock className="w-3.5 h-3.5 text-indigo-400" />
              Sync: {lastUpdated}
            </span>
          )}

          <button
            onClick={fetchAnalytics}
            disabled={isLoading}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="p-4 rounded-2xl bg-red-950/60 border border-red-500/40 text-red-200 text-xs font-mono flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            onClick={fetchAnalytics}
            className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold transition-colors shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* KPI Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="Overall Campus Safety Index"
          value={isLoading && !kpis ? 'Loading...' : kpis?.safetyIndex ?? 'N/A'}
          subtitle={kpis ? 'Calculated live from active risks' : 'Unavailable'}
          icon={ShieldCheck}
          variant="success"
        />
        <StatCard
          title="Active Field Hazards"
          value={
            isLoading && !kpis
              ? 'Loading...'
              : kpis
              ? `${kpis.activeReports} / ${kpis.totalReports} total`
              : 'N/A'
          }
          subtitle={kpis ? `${kpis.resolvedReports} resolved to date` : 'Unavailable'}
          icon={FileText}
          variant="warning"
        />
        <StatCard
          title="SOS Emergencies Filed"
          value={isLoading && !kpis ? 'Loading...' : kpis?.totalSos ?? 'N/A'}
          subtitle={
            kpis
              ? `Avg Guardian Ack: ${
                  kpis.averageDispatchSla && kpis.averageDispatchSla !== 'N/A'
                    ? kpis.averageDispatchSla
                    : formatDurationSec(responseStats?.avgTimeToAckSec)
                }`
              : 'Unavailable'
          }
          icon={Flame}
          variant="danger"
        />
        <StatCard
          title="Active Walk Escorts"
          value={isLoading && !kpis ? 'Loading...' : kpis?.activeJourneys ?? 'N/A'}
          subtitle={kpis ? `Peak Corridor: ${kpis.peakRiskHours}` : 'Unavailable'}
          icon={Footprints}
          variant="indigo"
        />
      </div>

      {/* ADM-3: SOS Response-Time Analytics */}
      <div className="p-6 rounded-2xl bg-obsidian-850 border border-white/10 space-y-5 shadow-xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-red-500/15 text-red-400">
                <Timer className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-bold text-white uppercase font-mono tracking-wider">
                SOS Response-Time Analytics (All-Time)
              </h3>
            </div>
            <p className="text-xs text-gray-400 font-mono mt-1">
              All-time non-drill operational SOS metrics: acknowledgment speed, resolution duration, guardian response, and false alarm rate
            </p>
          </div>
          <button
            onClick={handleExportResponseCsv}
            disabled={isExportingCsv || !responseStats}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-indigo-300 font-mono font-semibold text-xs transition-colors disabled:opacity-40 self-start sm:self-auto"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isExportingCsv ? 'Exporting...' : 'Export CSV'}</span>
          </button>
        </div>

        {responseError && (
          <div className="p-3 rounded-xl bg-red-950/50 border border-red-500/30 text-red-300 text-xs font-mono">
            {responseError}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3.5">
          <StatCard
            title="Total Alerts"
            value={isLoading && !responseStats ? '—' : responseStats?.totalAlerts ?? 'N/A'}
            subtitle={responseStats ? `${responseStats.resolvedAlerts} resolved` : 'Operational'}
            icon={Flame}
            variant="danger"
          />
          <StatCard
            title="Avg Ack Time"
            value={isLoading && !responseStats ? '—' : formatDurationSec(responseStats?.avgTimeToAckSec)}
            subtitle="Guardian ack SLA"
            icon={BellRing}
            variant="warning"
          />
          <StatCard
            title="Avg Resolve Time"
            value={isLoading && !responseStats ? '—' : formatDurationSec(responseStats?.avgTimeToResolveSec)}
            subtitle="Trigger to close"
            icon={CheckCircle2}
            variant="success"
          />
          <StatCard
            title="Guardian Ack Rate"
            value={
              isLoading && !responseStats
                ? '—'
                : responseStats && Number.isFinite(Number(responseStats.guardianAckRate))
                ? `${Math.round(Number(responseStats.guardianAckRate) * 100)}%`
                : 'N/A'
            }
            subtitle="Verified acks"
            icon={ShieldCheck}
            variant="indigo"
          />
          <StatCard
            title="False Alarm Rate"
            value={
              isLoading && !responseStats
                ? '—'
                : responseStats && Number.isFinite(Number(responseStats.falseAlarmRate))
                ? `${(Number(responseStats.falseAlarmRate) * 100).toFixed(1)}%`
                : 'N/A'
            }
            subtitle={responseStats ? `${responseStats.falseAlarmCount} flagged` : 'Flagged drills'}
            icon={AlertCircle}
            variant="info"
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="p-4 rounded-xl bg-obsidian-900/60 border border-white/5 space-y-3">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-gray-300 font-bold uppercase">SOS Alerts by Hour (IST)</span>
              <span className="text-[10px] text-gray-500">00:00 – 23:00</span>
            </div>
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={sosByHourData} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1F293D" />
                  <XAxis dataKey="hour" stroke="#6B7280" fontSize={10} interval={3} tickLine={false} />
                  <YAxis stroke="#6B7280" fontSize={10} tickLine={false} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0E1424',
                      borderColor: '#23304A',
                      borderRadius: '8px',
                      color: '#FFF',
                    }}
                  />
                  <Bar dataKey="alerts" fill="#6366F1" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-obsidian-900/60 border border-white/5 space-y-3">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-gray-300 font-bold uppercase">SOS Alerts by Day of Week</span>
              <span className="text-[10px] text-gray-500">Sun – Sat</span>
            </div>
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={sosByDayData} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1F293D" />
                  <XAxis dataKey="day" stroke="#6B7280" fontSize={11} tickLine={false} />
                  <YAxis stroke="#6B7280" fontSize={10} tickLine={false} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0E1424',
                      borderColor: '#23304A',
                      borderRadius: '8px',
                      color: '#FFF',
                    }}
                  />
                  <Bar dataKey="alerts" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>

      {/* Interactive Leaflet Danger Density & Spatial Distribution Heatmap */}
      <div className="p-6 rounded-2xl bg-obsidian-850 border border-white/10 space-y-4 shadow-xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-indigo-500/20 text-indigo-400">
                <MapPin className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-bold text-white uppercase font-mono tracking-wider">
                Interactive Danger Density &amp; Spatial Clusters Map (Current Active)
              </h3>
            </div>
            <p className="text-xs text-gray-400 mt-1 font-mono">
              Current active snapshot (not filtered by time range). PostGIS geospatial coordinates with category tagging and severity radius.
              {!showResolvedOnRadar ? ' Resolved pins hidden per Settings.' : ' Showing resolved pins per Settings.'}
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-mono text-gray-400">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse"></span>
              Critical (Lvl 4-5)
            </span>
            <span className="flex items-center gap-1.5 ml-2">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500"></span>
              Moderate (Lvl 2-3)
            </span>
            <span className="flex items-center gap-1.5 ml-2">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
              Low (Lvl 1)
            </span>
          </div>
        </div>

        <div className="h-96 rounded-xl overflow-hidden border border-white/10 relative">
          <LiveCommandMap
            hazards={showResolvedOnRadar ? hazards : hazards.filter((h) => h.status === 'active')}
            center={[30.3165, 78.0322]}
            zoom={13}
          />
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Incident Proportion by Category (Donut PieChart) */}
        <div className="p-6 rounded-2xl bg-obsidian-850 border border-white/10 space-y-4 shadow-xl">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white uppercase font-mono tracking-wider">
              Hazard Category Proportion & Share
            </h3>
            <span className="text-[10px] font-mono text-gray-400">Total: {totalCategoryIncidents} Reports</span>
          </div>

          {categoryPieData.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs font-mono text-gray-500">
              {isLoading ? 'Loading category breakdown...' : 'No category data available from the backend.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 items-center gap-4">
              <div className="h-64 flex items-center justify-center">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={categoryPieData}
                      cx="50%"
                      cy="50%"
                      innerRadius={55}
                      outerRadius={85}
                      paddingAngle={3}
                      dataKey="count"
                    >
                      {categoryPieData.map((entry, index) => (
                        <Cell key={`donut-cell-${index}`} fill={entry.fill} stroke="#0B0F19" strokeWidth={2} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0E1424',
                        borderColor: '#23304A',
                        borderRadius: '8px',
                        color: '#FFF',
                      }}
                      formatter={(value: any, name: any, item: any) => [
                        `${value} incidents (${item?.payload?.percentage ?? '0.0'}%)`,
                        name,
                      ]}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              {/* Category breakdown pills */}
              <div className="space-y-2.5">
                {categoryPieData.map((cat, idx) => (
                  <div
                    key={`cat-legend-${idx}`}
                    className="flex items-center justify-between p-2 rounded-lg bg-obsidian-900/60 border border-white/5 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="w-3 h-3 rounded-full flex-shrink-0"
                        style={{ backgroundColor: cat.fill }}
                      />
                      <span className="text-gray-300 font-medium">{cat.name}</span>
                    </div>
                    <div className="flex items-center gap-2 font-mono">
                      <span className="text-white font-bold">{cat.count}</span>
                      <span className="text-gray-400 text-[10px]">({cat.percentage}%)</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Hourly Incident Frequency Trend */}
        <div className="p-6 rounded-2xl bg-obsidian-850 border border-white/10 space-y-4 shadow-xl">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white uppercase font-mono tracking-wider">
              Night Corridor Hourly Incident Frequency
            </h3>
            <span className="text-[10px] font-mono text-gray-400">Peak Transit Watch</span>
          </div>
          {hourlyTrend.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs font-mono text-gray-500">
              {isLoading ? 'Loading hourly trend...' : 'No hourly incident trend data available.'}
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={hourlyTrend} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1F293D" />
                  <XAxis dataKey="time" stroke="#6B7280" fontSize={11} tickLine={false} />
                  <YAxis stroke="#6B7280" fontSize={11} tickLine={false} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0E1424',
                      borderColor: '#23304A',
                      borderRadius: '8px',
                      color: '#FFF',
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="incidents"
                    stroke="#6366F1"
                    strokeWidth={3}
                    dot={{ fill: '#6366F1', r: 4 }}
                    activeDot={{ r: 6 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Top Risk Corridors & Vulnerable Zones Table */}
      <div className="p-6 rounded-2xl bg-obsidian-850 border border-white/10 space-y-4 shadow-xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-amber-500/20 text-amber-400">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-bold text-white uppercase font-mono tracking-wider">
              High-Risk Spatial Clusters (DBSCAN • Current Active)
            </h3>
          </div>
          <span className="text-[10px] font-mono text-gray-400">Live PostGIS clusters</span>
        </div>

        {riskCorridors.length === 0 ? (
          <div className="py-10 text-center text-xs font-mono text-gray-500 border border-dashed border-white/10 rounded-xl">
            {isLoading
              ? 'Querying PostGIS DBSCAN spatial clusters...'
              : 'No active spatial hazard clusters detected right now.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead>
                <tr className="border-b border-white/10 text-gray-400 uppercase tracking-wider text-[11px]">
                  <th className="py-3 px-4">Cluster</th>
                  <th className="py-3 px-4">Centroid (Lat, Lng)</th>
                  <th className="py-3 px-4">Active Reports</th>
                  <th className="py-3 px-4">Avg Severity</th>
                  <th className="py-3 px-4">Dominant Type</th>
                  <th className="py-3 px-4">Risk Rating</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-gray-300">
                {riskCorridors.map((corridor) => (
                  <tr key={corridor.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="py-3 px-4 font-bold text-white font-sans">{corridor.name}</td>
                    <td className="py-3 px-4 text-gray-400">{corridor.hotspot}</td>
                    <td className="py-3 px-4 font-bold text-indigo-400">{corridor.hazardCount}</td>
                    <td className="py-3 px-4">
                      <span className="text-amber-400 font-bold">{corridor.avgSeverity}</span> / 5.0
                    </td>
                    <td className="py-3 px-4 text-gray-300 font-sans capitalize">{corridor.dominantType}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${corridor.riskBadgeClass}`}
                      >
                        {corridor.riskLevel}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Severity Breakdown Bar & Proportions */}
      <div className="p-6 rounded-2xl bg-obsidian-850 border border-white/10 space-y-4 shadow-xl">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-white uppercase font-mono tracking-wider">
            Hazard Severity Breakdown (Level 1 to Level 5)
          </h3>
          <span className="text-[10px] font-mono text-gray-400">Safety Risk Hierarchy</span>
        </div>

        {severityData.length === 0 ? (
          <div className="py-8 text-center text-xs font-mono text-gray-500">
            {isLoading ? 'Loading severity breakdown...' : 'No severity distribution data available.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 pt-2">
            {severityData.map((item, idx) => (
              <div
                key={`severity-metric-${item.severity}`}
                className="p-4 rounded-xl bg-obsidian-900/80 border border-white/5 space-y-1.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono text-gray-400">Lvl {item.severity}</span>
                  <span
                    className="w-2.5 h-2.5 rounded-full"
                    style={{ backgroundColor: SEVERITY_COLORS[idx % SEVERITY_COLORS.length] }}
                  ></span>
                </div>
                <div className="text-xl font-black text-white font-mono">{item.reports}</div>
                <span className="text-[10px] text-gray-400 block truncate">{item.level}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
