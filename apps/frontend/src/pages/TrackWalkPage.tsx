import React, { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import L from 'leaflet';
import { MapPin, Navigation, ShieldAlert, Clock, RefreshCw } from 'lucide-react';
import { API_BASE_URL } from '../services/api';
import { isValidCoord, formatSafeDate } from '../utils/coord';

interface Coord {
  latitude: number;
  longitude: number;
}

interface TrackingPayload {
  walkerFirstName: string;
  status: 'active' | 'deviated' | 'completed' | 'cancelled' | string;
  mode: string;
  type: string;
  currentLocation: Coord | null;
  destination: Coord | null;
  plannedRoute: Coord[];
  startedAt: string;
  lastUpdatedAt: string | null;
  endedAt: string | null;
  expiresAt: string;
}

const NORMALIZED_API_BASE = (() => {
  const base = API_BASE_URL.trim().replace(/\/+$/, '');
  return base.endsWith('/api') ? base : `${base}/api`;
})();

function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Waiting for GPS update';
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return 'Waiting for GPS update';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  return formatSafeDate(iso);
}

function buildPopupEl(text: string): HTMLElement {
  const el = document.createElement('span');
  el.textContent = text;
  return el;
}

export const TrackWalkPage: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const [data, setData] = useState<TrackingPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [, setTick] = useState(0);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const walkerMarkerRef = useRef<L.CircleMarker | null>(null);
  const destMarkerRef = useRef<L.CircleMarker | null>(null);
  const routeLineRef = useRef<L.Polyline | null>(null);
  const fittedRef = useRef(false);

  const destroyMap = () => {
    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
      walkerMarkerRef.current = null;
      destMarkerRef.current = null;
      routeLineRef.current = null;
      fittedRef.current = false;
    }
  };

  // Reset state & destroy map whenever the token param changes
  useEffect(() => {
    setData(null);
    setError(null);
    setLoading(Boolean(token));
    destroyMap();
    if (!token) {
      setError('This tracking link is invalid or unavailable.');
      setLoading(false);
    }
    return () => {
      destroyMap();
    };
  }, [token]);

  // Refresh relative timestamp display every 15s
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Poll /api/track/:token with AbortController, backoff, and visibility pause
  useEffect(() => {
    if (!token) return;

    let cancelled = false;
    let timer: number | undefined;
    let backoffMs = 5000;
    let activeController: AbortController | null = null;

    const scheduleNext = (delayMs: number) => {
      if (cancelled) return;
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (document.hidden) {
          scheduleNext(10_000);
          return;
        }
        load();
      }, delayMs);
    };

    const load = async () => {
      if (cancelled) return;
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;

      try {
        const res = await fetch(
          `${NORMALIZED_API_BASE}/track/${encodeURIComponent(token)}`,
          {
            cache: 'no-store',
            signal: controller.signal,
          },
        );
        if (cancelled) return;

        if (res.status === 404 || res.status === 410) {
          destroyMap();
          setData(null);
          setError('This tracking link has expired, been revoked, or does not exist.');
          setLoading(false);
          return;
        }

        if (!res.ok) {
          backoffMs = Math.min(30_000, Math.round(backoffMs * 1.6));
          setError('Connection hiccup — retrying automatically…');
          setLoading(false);
          scheduleNext(backoffMs);
          return;
        }

        const json = await res.json();
        if (cancelled) return;
        if (!json?.tracking) {
          setError('Unable to load live tracking details. Retrying…');
          setLoading(false);
          backoffMs = Math.min(30_000, Math.round(backoffMs * 1.6));
          scheduleNext(backoffMs);
          return;
        }

        backoffMs = 5000;
        setData(json.tracking as TrackingPayload);
        setError(null);
        setLoading(false);

        if (
          json.tracking.status === 'active' ||
          json.tracking.status === 'deviated'
        ) {
          scheduleNext(5000);
        }
      } catch (err: any) {
        if (cancelled || err?.name === 'AbortError') return;
        backoffMs = Math.min(30_000, Math.round(backoffMs * 1.6));
        setError('Unable to reach Safora right now — retrying…');
        setLoading(false);
        scheduleNext(backoffMs);
      }
    };

    const onVisibility = () => {
      if (!document.hidden && !cancelled) {
        scheduleNext(500);
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    load();

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      activeController?.abort();
      if (timer) window.clearTimeout(timer);
    };
  }, [token]);

  // Render/update Leaflet map safely (no HTML string interpolation in popups)
  useEffect(() => {
    if (!data || !mapContainerRef.current) {
      if (!data) destroyMap();
      return;
    }

    const walker = data.currentLocation;
    const dest = data.destination;
    const hasWalker = walker != null && isValidCoord(walker.latitude, walker.longitude);
    const hasDest = dest != null && isValidCoord(dest.latitude, dest.longitude);
    const validRoute = (data.plannedRoute || []).filter((p) =>
      isValidCoord(p.latitude, p.longitude),
    );

    if (!hasWalker && !hasDest && validRoute.length === 0) return;

    const initialCenter: [number, number] = hasWalker
      ? [walker!.latitude, walker!.longitude]
      : hasDest
        ? [dest!.latitude, dest!.longitude]
        : [validRoute[0].latitude, validRoute[0].longitude];

    if (!mapRef.current) {
      mapRef.current = L.map(mapContainerRef.current, {
        zoomControl: true,
        attributionControl: true,
      }).setView(initialCenter, 15);

      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: 'Tiles &copy; Esri',
          maxZoom: 19,
          className: 'dark-canvas-tiles',
        },
      ).addTo(mapRef.current);
    }

    const map = mapRef.current;
    const isTerminal = data.status === 'completed' || data.status === 'cancelled';
    const markerColor =
      data.status === 'deviated'
        ? '#EF4444'
        : data.status === 'completed'
          ? '#10B981'
          : data.status === 'cancelled'
            ? '#64748B'
            : '#4F46E5';
    const popupLabel = isTerminal
      ? `${data.walkerFirstName}'s last known position`
      : `${data.walkerFirstName}'s live position`;

    if (hasWalker) {
      const walkerLatLng: [number, number] = [walker!.latitude, walker!.longitude];
      if (!walkerMarkerRef.current) {
        walkerMarkerRef.current = L.circleMarker(walkerLatLng, {
          radius: 10,
          color: '#FFFFFF',
          weight: 3,
          fillColor: markerColor,
          fillOpacity: 1,
        })
          .bindPopup(buildPopupEl(popupLabel))
          .addTo(map);
      } else {
        walkerMarkerRef.current.setLatLng(walkerLatLng);
        walkerMarkerRef.current.setStyle({ fillColor: markerColor });
        walkerMarkerRef.current.setPopupContent(buildPopupEl(popupLabel));
      }
    } else if (walkerMarkerRef.current) {
      map.removeLayer(walkerMarkerRef.current);
      walkerMarkerRef.current = null;
    }

    if (hasDest) {
      const destLatLng: [number, number] = [dest!.latitude, dest!.longitude];
      if (!destMarkerRef.current) {
        destMarkerRef.current = L.circleMarker(destLatLng, {
          radius: 8,
          color: '#FFFFFF',
          weight: 2,
          fillColor: '#10B981',
          fillOpacity: 1,
        })
          .bindPopup(buildPopupEl('Destination'))
          .addTo(map);
      } else {
        destMarkerRef.current.setLatLng(destLatLng);
      }
    } else if (destMarkerRef.current) {
      map.removeLayer(destMarkerRef.current);
      destMarkerRef.current = null;
    }

    if (validRoute.length >= 2) {
      const latlngs: [number, number][] = validRoute.map((p) => [
        p.latitude,
        p.longitude,
      ]);
      if (!routeLineRef.current) {
        routeLineRef.current = L.polyline(latlngs, {
          color: '#6366F1',
          weight: 4,
          opacity: 0.75,
        }).addTo(map);
      } else {
        routeLineRef.current.setLatLngs(latlngs);
      }
    } else if (routeLineRef.current) {
      map.removeLayer(routeLineRef.current);
      routeLineRef.current = null;
    }

    if (!fittedRef.current) {
      const pts: [number, number][] = [];
      if (hasWalker) pts.push([walker!.latitude, walker!.longitude]);
      if (hasDest) pts.push([dest!.latitude, dest!.longitude]);
      validRoute.forEach((p) => pts.push([p.latitude, p.longitude]));
      if (pts.length >= 2) {
        map.fitBounds(L.latLngBounds(pts).pad(0.2), { maxZoom: 16 });
      } else if (pts.length === 1) {
        map.setView(pts[0], 15);
      }
      fittedRef.current = true;
    }
  }, [data]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-sm font-medium">
          <RefreshCw className="w-4 h-4 animate-spin text-indigo-400" />
          Loading live location…
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center space-y-3">
          <ShieldAlert className="w-10 h-10 text-amber-400 mx-auto" />
          <h1 className="text-lg font-bold">Live Link Unavailable</h1>
          <p className="text-sm text-slate-400 break-words">{error}</p>
          <p className="text-xs text-slate-500 pt-2">
            In an emergency, call <strong>112</strong> immediately. Safora does not replace 112.
          </p>
        </div>
      </div>
    );
  }

  if (!data) return null;

  const isTerminal = data.status === 'completed' || data.status === 'cancelled';
  const hasWalkerCoords =
    data.currentLocation != null &&
    isValidCoord(data.currentLocation.latitude, data.currentLocation.longitude);

  const statusTone =
    data.status === 'deviated'
      ? 'bg-red-500/20 text-red-300 border-red-500/40'
      : data.status === 'completed'
        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
        : data.status === 'cancelled'
          ? 'bg-slate-700/40 text-slate-300 border-slate-600'
          : 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40';

  const statusLabel =
    data.status === 'deviated'
      ? 'Off Planned Route'
      : data.status === 'completed'
        ? 'Reached Safely'
        : data.status === 'cancelled'
          ? 'Ended'
          : 'Live Tracking';

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="px-4 py-3 border-b border-slate-800 bg-slate-900/95 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-sm text-white break-words">
              {data.walkerFirstName}&apos;s Safe Journey
            </span>
            <span className={`shrink-0 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${statusTone}`}>
              {statusLabel}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400 mt-0.5">
            <span className="flex items-center gap-1 capitalize">
              <Navigation className="w-3 h-3" /> {data.mode}
            </span>
            <span className="flex items-center gap-1">
              <Clock className="w-3 h-3" />{' '}
              {isTerminal && data.endedAt
                ? `Ended ${formatSafeDate(data.endedAt)}`
                : `Updated ${formatRelativeTime(data.lastUpdatedAt)}`}
            </span>
          </div>
        </div>
        {hasWalkerCoords && (
          <a
            href={`https://maps.google.com/?q=${data.currentLocation!.latitude.toFixed(5)},${data.currentLocation!.longitude.toFixed(5)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
          >
            <MapPin className="w-3.5 h-3.5" /> Open Maps
          </a>
        )}
      </header>

      {error && (
        <div className="px-4 py-2 bg-amber-950/80 border-b border-amber-500/40 text-amber-200 text-xs text-center">
          {error}
        </div>
      )}

      <div ref={mapContainerRef} className="flex-1 min-h-[420px] w-full" />

      <footer className="px-4 py-2.5 border-t border-slate-800 bg-slate-900 text-center text-[11px] text-slate-400">
        {isTerminal
          ? 'Journey ended — showing last known location'
          : 'Private read-only view · Refreshes every 5s'}{' '}
        &middot; Safora does not replace calling <strong>112</strong>.
      </footer>
    </div>
  );
};

export default TrackWalkPage;
