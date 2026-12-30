import React, { useEffect, useRef, useState } from 'react';
import {
  MapContainer,
  TileLayer,
  Marker,
  useMapEvents,
  useMap,
} from 'react-leaflet';
import L from 'leaflet';
import { Search, MapPin, Crosshair, Loader2, Check } from 'lucide-react';
import { Modal } from '../common/Modal';
import { apiClient } from '../../services/api';
import { isValidCoord } from '../../utils/coord';

interface MapLocationPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  initialLatitude?: string | number;
  initialLongitude?: string | number;
  onSelect: (lat: number, lng: number, label?: string) => void;
}

interface GeoResult {
  name: string;
  displayName?: string;
  latitude: number;
  longitude: number;
}

const DEFAULT_LAT = 30.3165;
const DEFAULT_LNG = 78.0322;

type PickerTileMode = 'matrix' | 'tactical' | 'satellite' | 'osm';

const resolvePickerTileMode = (raw?: string | null): PickerTileMode => {
  switch ((raw || '').toLowerCase().trim()) {
    case 'tactical':
      return 'tactical';
    case 'satellite':
      return 'satellite';
    case 'light':
    case 'street':
    case 'osm':
      return 'osm';
    case 'dark':
    case 'matrix':
    case 'default':
    default:
      return 'matrix';
  }
};

const PICKER_TILE_CONFIGS: Record<
  PickerTileMode,
  { url: string; attribution: string; className?: string; maxZoom: number; maxNativeZoom?: number }
> = {
  matrix: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: '&copy; Esri, HERE, Garmin, OpenStreetMap contributors',
    className: 'dark-canvas-tiles',
    maxZoom: 18,
  },
  tactical: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    attribution: '&copy; Esri, DeLorme, NAVTEQ',
    className: '',
    maxNativeZoom: 16,
    maxZoom: 18,
  },
  satellite: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: '&copy; Esri, Maxar',
    className: '',
    maxZoom: 18,
  },
  osm: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: '&copy; Esri, HERE, Garmin, OpenStreetMap contributors',
    className: '',
    maxZoom: 18,
  },
};

function normalizeLat(lat: number): number {
  return Math.max(-90, Math.min(90, lat));
}

function normalizeLng(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

const pickerPinIcon = L.divIcon({
  className: 'custom-picker-pin',
  html: `<div style="width:28px;height:28px;border-radius:9999px;background:#4f46e5;border:3px solid #ffffff;box-shadow:0 4px 14px rgba(79,70,229,0.65);display:flex;align-items:center;justify-content:center;">
    <div style="width:8px;height:8px;border-radius:9999px;background:#ffffff;"></div>
  </div>`,
  iconSize: [28, 28],
  iconAnchor: [14, 14],
});

const ClickHandler: React.FC<{
  onPick: (lat: number, lng: number) => void;
}> = ({ onPick }) => {
  useMapEvents({
    click(e) {
      onPick(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
};

const RecenterAndResizeMap: React.FC<{
  lat: number;
  lng: number;
  zoom?: number;
  seq: number;
}> = ({ lat, lng, zoom, seq }) => {
  const map = useMap();
  useEffect(() => {
    map.setView([lat, lng], zoom ?? map.getZoom(), { animate: true });
    const t = setTimeout(() => map.invalidateSize(), 150);
    return () => clearTimeout(t);
  }, [lat, lng, zoom, seq, map]);

  useEffect(() => {
    const container = map.getContainer();
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      map.invalidateSize();
    });
    ro.observe(container);
    return () => ro.disconnect();
  }, [map]);

  return null;
};

export const MapLocationPickerModal: React.FC<MapLocationPickerModalProps> = ({
  isOpen,
  onClose,
  title = 'Pick Location on Map',
  initialLatitude,
  initialLongitude,
  onSelect,
}) => {
  const startValid = isValidCoord(initialLatitude, initialLongitude);
  const [lat, setLat] = useState<number>(
    startValid ? normalizeLat(Number(initialLatitude)) : DEFAULT_LAT,
  );
  const [lng, setLng] = useState<number>(
    startValid ? normalizeLng(Number(initialLongitude)) : DEFAULT_LNG,
  );
  const [panTarget, setPanTarget] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    seq: number;
  }>({
    lat: startValid ? normalizeLat(Number(initialLatitude)) : DEFAULT_LAT,
    lng: startValid ? normalizeLng(Number(initialLongitude)) : DEFAULT_LNG,
    zoom: 14,
    seq: 0,
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [results, setResults] = useState<GeoResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [pickedLabel, setPickedLabel] = useState<string | undefined>(undefined);
  const [tileMode, setTileMode] = useState<PickerTileMode>(() =>
    resolvePickerTileMode(
      typeof window !== 'undefined' ? localStorage.getItem('safora_map_layer') : null,
    ),
  );

  useEffect(() => {
    const syncLayer = () => {
      setTileMode(resolvePickerTileMode(localStorage.getItem('safora_map_layer')));
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === 'safora_map_layer') {
        syncLayer();
      }
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener('safora:settings-updated', syncLayer);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('safora:settings-updated', syncLayer);
    };
  }, []);

  const wasOpenRef = useRef(false);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchSeqRef = useRef(0);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;

    if (justOpened) {
      const valid = isValidCoord(initialLatitude, initialLongitude);
      const nextLat = valid ? normalizeLat(Number(initialLatitude)) : DEFAULT_LAT;
      const nextLng = valid ? normalizeLng(Number(initialLongitude)) : DEFAULT_LNG;
      setLat(nextLat);
      setLng(nextLng);
      setPanTarget((prev) => ({
        lat: nextLat,
        lng: nextLng,
        zoom: 14,
        seq: prev.seq + 1,
      }));
      setSearchQuery('');
      setResults([]);
      setSearchError(null);
      setHasSearched(false);
      setLocationError(null);
      setLocating(false);
      setPickedLabel(undefined);
    }

    if (!isOpen && searchAbortRef.current) {
      searchAbortRef.current.abort();
      searchAbortRef.current = null;
    }
  }, [isOpen, initialLatitude, initialLongitude]);

  useEffect(() => {
    return () => {
      if (searchAbortRef.current) {
        searchAbortRef.current.abort();
        searchAbortRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (
        searchWrapRef.current &&
        !searchWrapRef.current.contains(e.target as Node)
      ) {
        setResults([]);
        setHasSearched(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isOpen]);

  const handleSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = searchQuery.trim();
    if (q.length < 2) {
      setResults([]);
      setHasSearched(false);
      setSearchError('Enter at least 2 characters to search.');
      return;
    }

    if (searchAbortRef.current) {
      searchAbortRef.current.abort();
    }
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const seq = ++searchSeqRef.current;

    setSearching(true);
    setSearchError(null);
    setHasSearched(false);
    try {
      const res = await apiClient.get<{
        success?: boolean;
        results?: any[];
      }>('/geo/search', {
        params: { q, lat, lng },
        signal: controller.signal,
      });
      if (seq !== searchSeqRef.current || !isOpenRef.current) return;
      const raw = Array.isArray(res.data?.results) ? res.data.results : [];
      const mapped: GeoResult[] = raw
        .map((r: any) => {
          const name = r.name || r.display_name || r.address || 'Location';
          const subtitle = r.address || r.displayName || r.display_name || r.subtitle || '';
          return {
            name,
            displayName: subtitle && subtitle !== name ? subtitle : '',
            latitude: Number(r.latitude ?? r.lat),
            longitude: Number(r.longitude ?? r.lng ?? r.lon),
          };
        })
        .filter((r) => isValidCoord(r.latitude, r.longitude))
        .slice(0, 6);
      setResults(mapped);
      setHasSearched(true);
    } catch (err: any) {
      if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return;
      if (seq !== searchSeqRef.current || !isOpenRef.current) return;
      setResults([]);
      setSearchError(
        err?.response?.data?.message || 'Search failed. Please try again.',
      );
    } finally {
      if (seq === searchSeqRef.current && isOpenRef.current) {
        setSearching(false);
      }
    }
  };

  const handlePickCoords = (nextLat: number, nextLng: number, label?: string) => {
    setLat(Number(normalizeLat(nextLat).toFixed(6)));
    setLng(Number(normalizeLng(nextLng).toFixed(6)));
    setPickedLabel(label);
    setLocationError(null);
  };

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) {
      setLocationError('Geolocation is not supported by this browser.');
      return;
    }
    setLocating(true);
    setLocationError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!isOpenRef.current) return;
        const nextLat = Number(normalizeLat(pos.coords.latitude).toFixed(6));
        const nextLng = Number(normalizeLng(pos.coords.longitude).toFixed(6));
        handlePickCoords(nextLat, nextLng, 'My Location');
        setPanTarget((prev) => ({
          lat: nextLat,
          lng: nextLng,
          zoom: 15,
          seq: prev.seq + 1,
        }));
        setLocating(false);
      },
      (err) => {
        if (!isOpenRef.current) return;
        setLocating(false);
        setLocationError(err?.message || 'Unable to get current location.');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
    );
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} maxWidth="2xl">
      <div className="space-y-3">
        {/* Search Bar */}
        <div className="relative" ref={searchWrapRef}>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSearch();
                  } else if (e.key === 'Escape' && (results.length > 0 || hasSearched)) {
                    e.stopPropagation();
                    setResults([]);
                    setHasSearched(false);
                  }
                }}
                placeholder="Search place (e.g., Clock Tower Dehradun, ISBT)..."
                className="w-full pl-9 pr-3 py-2 bg-obsidian-900 border border-white/10 rounded-xl text-xs text-white placeholder:text-gray-500 focus:outline-none focus:border-indigo-500"
              />
            </div>
            <button
              type="button"
              onClick={() => handleSearch()}
              disabled={searching}
              className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors disabled:opacity-50 flex items-center gap-1.5"
            >
              {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              <span>Search</span>
            </button>
            <button
              type="button"
              onClick={handleUseMyLocation}
              disabled={locating}
              title="Use current browser location"
              className="p-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 transition-colors disabled:opacity-50"
            >
              {locating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Crosshair className="w-4 h-4" />
              )}
            </button>
          </div>

          {(searchError || locationError) && (
            <div className="mt-1.5 text-[11px] font-mono text-amber-300">
              {searchError || locationError}
            </div>
          )}

          {results.length > 0 && (
            <div className="mt-1.5 rounded-xl bg-obsidian-900 border border-white/15 shadow-2xl overflow-hidden max-h-44 overflow-y-auto">
              {results.map((r, idx) => (
                <button
                  key={`${r.latitude}-${r.longitude}-${idx}`}
                  type="button"
                  onClick={() => {
                    handlePickCoords(r.latitude, r.longitude, r.name);
                    setPanTarget((prev) => ({
                      lat: r.latitude,
                      lng: r.longitude,
                      zoom: 16,
                      seq: prev.seq + 1,
                    }));
                    setResults([]);
                    setHasSearched(false);
                    setSearchQuery(r.name);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-white/5 border-b border-white/5 last:border-b-0 flex items-start gap-2"
                >
                  <MapPin className="w-3.5 h-3.5 text-indigo-400 mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">{r.name}</div>
                    {r.displayName && (
                      <div className="text-[10px] text-gray-400 truncate">{r.displayName}</div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}

          {hasSearched && results.length === 0 && !searching && !searchError && (
            <div className="mt-1.5 text-[11px] font-mono text-gray-400">
              No places found for &ldquo;{searchQuery.trim()}&rdquo;.
            </div>
          )}
        </div>

        {/* Interactive Map */}
        <div className="relative h-72 sm:h-80 w-full rounded-xl overflow-hidden border border-white/10 bg-[#070A11]">
          {isOpen && (
            <MapContainer
              center={[panTarget.lat, panTarget.lng]}
              zoom={panTarget.zoom ?? 14}
              worldCopyJump={false}
              maxBounds={[[-85, -180], [85, 180]]}
              maxBoundsViscosity={1.0}
              className="h-full w-full"
              style={{ background: '#070A11' }}
            >
              <TileLayer
                key={tileMode}
                url={PICKER_TILE_CONFIGS[tileMode].url}
                attribution={PICKER_TILE_CONFIGS[tileMode].attribution}
                className={PICKER_TILE_CONFIGS[tileMode].className}
                maxZoom={PICKER_TILE_CONFIGS[tileMode].maxZoom}
                maxNativeZoom={PICKER_TILE_CONFIGS[tileMode].maxNativeZoom}
                noWrap={true}
                bounds={[[-85, -180], [85, 180]]}
              />
              <ClickHandler onPick={(nextLat, nextLng) => handlePickCoords(nextLat, nextLng)} />
              <RecenterAndResizeMap
                lat={panTarget.lat}
                lng={panTarget.lng}
                zoom={panTarget.zoom}
                seq={panTarget.seq}
              />
              <Marker
                position={[lat, lng]}
                icon={pickerPinIcon}
                draggable
                eventHandlers={{
                  dragend: (e) => {
                    const pos = e.target.getLatLng();
                    handlePickCoords(pos.lat, pos.lng);
                  },
                }}
              />
            </MapContainer>
          )}
          <div className="pointer-events-none absolute top-2.5 left-12 z-[400] px-2.5 py-1 rounded-lg bg-black/75 border border-white/10 text-[10px] font-mono text-gray-200">
            Click map or drag pin to place marker
          </div>
        </div>

        {/* Footer Coordinates + Confirm */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-white/10">
          <div className="text-xs font-mono text-gray-300 flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-indigo-400" />
            <span>
              {lat.toFixed(6)}, {lng.toFixed(6)}
            </span>
            {pickedLabel && (
              <span className="text-[10px] text-indigo-300 truncate max-w-[180px]">
                ({pickedLabel})
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-xl bg-obsidian-700 hover:bg-obsidian-600 text-xs text-gray-200 font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onSelect(lat, lng, pickedLabel);
                onClose();
              }}
              className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Use This Location</span>
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
