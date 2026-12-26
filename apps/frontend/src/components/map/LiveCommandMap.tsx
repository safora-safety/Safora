import React, { useState } from 'react';
import { MapContainer, TileLayer, useMap } from 'react-leaflet';
import { HazardReport } from '@safora/shared-types';
import { HazardMarker } from './HazardMarker';
import { SosBeacon } from './SosBeacon';
import { Layers } from 'lucide-react';

interface LiveCommandMapProps {
  hazards?: HazardReport[];
  sosAlerts?: any[];
  center?: [number, number];
  zoom?: number;
  onInspectPhoto?: (url: string) => void;
  onSelectSos?: (sos: any) => void;
}

// Controller to smoothly pan to center on coordinate updates (only when numeric values change)
function MapCenterController({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap();
  React.useEffect(() => {
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      map.setView([lat, lng], map.getZoom());
    }
  }, [lat, lng, map]);
  return null;
}

type TileMode = 'matrix' | 'tactical' | 'satellite' | 'osm';

const resolveInitialTileMode = (raw?: string | null): TileMode => {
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

export const LiveCommandMap: React.FC<LiveCommandMapProps> = ({
  hazards = [],
  sosAlerts = [],
  center = [30.3165, 78.0322], // Standard campus coordinates
  zoom = 14,
  onInspectPhoto,
  onSelectSos,
}) => {
  const [tileMode, setTileMode] = useState<TileMode>(() =>
    resolveInitialTileMode(
      typeof window !== 'undefined' ? localStorage.getItem('safora_map_layer') : null
    )
  );

  React.useEffect(() => {
    const syncLayer = () => {
      setTileMode(resolveInitialTileMode(localStorage.getItem('safora_map_layer')));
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

  const tileConfigs: Record<
    'matrix' | 'tactical' | 'satellite' | 'osm',
    { url: string; attribution: string; className?: string; label: string; maxZoom?: number; subdomains?: string }
  > = {
    matrix: {
      url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a> | SAFORA Operations',
      className: 'dark-canvas-tiles',
      label: 'Dark Canvas',
      maxZoom: 20,
      subdomains: 'abcd',
    },
    tactical: {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      attribution: '&copy; Esri, DeLorme, NAVTEQ | SAFORA Operations',
      className: '',
      label: 'Tactical Gray',
      maxZoom: 16,
    },
    satellite: {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      attribution: '&copy; Esri, Maxar | SAFORA Operations',
      className: '',
      label: 'Satellite',
      maxZoom: 18,
    },
    osm: {
      url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
      className: '',
      label: 'Street Map',
      maxZoom: 20,
      subdomains: 'abcd',
    },
  };

  const validHazards = hazards.filter(
    (hazard) =>
      Number.isFinite(Number(hazard.latitude)) &&
      Number.isFinite(Number(hazard.longitude))
  );
  const validSosAlerts = sosAlerts.filter(
    (sos) =>
      Number.isFinite(Number(sos.latitude)) &&
      Number.isFinite(Number(sos.longitude))
  );
  const waterloggingCount = validHazards.filter((h) =>
    (h.category || '').toLowerCase().includes('water')
  ).length;
  const generalHazardCount = validHazards.length - waterloggingCount;

  return (
    <div className="relative w-full h-full min-h-[340px] sm:min-h-[420px] rounded-2xl overflow-hidden border border-white/10 shadow-2xl isolate z-0">
      <MapContainer
        center={center}
        zoom={zoom}
        minZoom={3}
        maxBounds={[[-85, -180], [85, 180]]}
        maxBoundsViscosity={1.0}
        worldCopyJump={false}
        scrollWheelZoom={true}
        className="w-full h-full"
        style={{ minHeight: '340px', background: '#070A11' }}
      >
        <MapCenterController lat={center[0]} lng={center[1]} />
        <TileLayer
          key={tileMode}
          attribution={tileConfigs[tileMode].attribution}
          url={tileConfigs[tileMode].url}
          className={tileConfigs[tileMode].className}
          maxZoom={tileConfigs[tileMode].maxZoom}
          subdomains={tileConfigs[tileMode].subdomains || 'abc'}
          minZoom={3}
          noWrap={true}
          bounds={[[-85, -180], [85, 180]]}
        />

        {/* Hazard Incident Pins */}
        {validHazards.map((hazard) => (
          <HazardMarker
            key={`hazard-${hazard.id}`}
            report={{
              ...hazard,
              latitude: Number(hazard.latitude),
              longitude: Number(hazard.longitude),
            }}
            onInspectPhoto={onInspectPhoto}
          />
        ))}

        {/* Emergency SOS Pulsing Beacons */}
        {validSosAlerts.map((sos) => (
          <SosBeacon
            key={`sos-${sos.id || sos.alertId}`}
            id={sos.id || sos.alertId}
            latitude={Number(sos.latitude)}
            longitude={Number(sos.longitude)}
            userName={sos.senderName || sos.userName || 'Emergency Alert'}
            batteryPercentage={sos.batteryPercentage}
            audioUrl={sos.audioUrl}
            createdAt={sos.createdAt || sos.timestamp}
            onSelect={() => onSelectSos && onSelectSos(sos)}
          />
        ))}
      </MapContainer>

      {/* Top Overlay Bar: Status Pill (left, clear of zoom controls) + Layer Selector (right) */}
      <div className="pointer-events-none absolute top-3 left-14 right-3 z-10 flex items-start justify-between gap-2">
        <div className="pointer-events-auto hidden md:flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-obsidian-850/90 backdrop-blur-md border border-white/10 shadow-xl text-[11px] font-mono shrink-0">
          <span className="flex items-center gap-1.5 text-emerald-300 font-semibold">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            Live Grid
          </span>
          <span className="h-3 w-px bg-white/15" aria-hidden="true" />
          <span className="text-gray-300 whitespace-nowrap">
            {tileConfigs[tileMode].label}
          </span>
        </div>

        {/* Floating Tactical Layer Selector Controls */}
        <div
          role="group"
          aria-label="Map layer selector"
          className="pointer-events-auto ml-auto flex max-w-full flex-wrap items-center gap-1 p-1 rounded-xl bg-obsidian-850/92 backdrop-blur-md border border-white/10 shadow-xl justify-end"
        >
          <div className="hidden sm:flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-gray-400 border-r border-white/10 mr-0.5">
            <Layers className="w-3.5 h-3.5 text-indigo-400" />
            <span className="hidden lg:inline">Layer</span>
          </div>
          {(['matrix', 'tactical', 'satellite', 'osm'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={tileMode === mode}
              onClick={() => setTileMode(mode)}
              className={`px-2.5 py-1 rounded-lg text-[10px] sm:text-[11px] font-mono font-medium transition-all whitespace-nowrap ${
                tileMode === mode
                  ? 'bg-indigo-600 text-white shadow-md ring-1 ring-indigo-400/40'
                  : 'text-gray-400 hover:text-white hover:bg-white/5'
              }`}
            >
              {tileConfigs[mode].label}
            </button>
          ))}
        </div>
      </div>

      {/* Live Map Legend */}
      <div className="absolute bottom-3 left-3 z-10 bg-obsidian-850/92 backdrop-blur-md border border-white/10 px-3 py-2 rounded-xl shadow-xl flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[10px] sm:text-[11px] max-w-[calc(100%-1.5rem)] md:max-w-[calc(100%-14rem)]">
        <div className="flex items-center gap-2 whitespace-nowrap">
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-red-500" />
          </span>
          <span className="text-gray-200 font-medium">SOS Beacon</span>
          <span className="font-mono text-[10px] text-red-300/90">{validSosAlerts.length}</span>
        </div>
        <span className="hidden sm:inline h-3 w-px bg-white/15" aria-hidden="true" />
        <div className="flex items-center gap-2 whitespace-nowrap">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" />
          <span className="text-gray-200 font-medium">Hazard</span>
          <span className="font-mono text-[10px] text-amber-300/90">{generalHazardCount}</span>
        </div>
        <span className="hidden sm:inline h-3 w-px bg-white/15" aria-hidden="true" />
        <div className="flex items-center gap-2 whitespace-nowrap">
          <span className="w-2.5 h-2.5 rounded-full bg-cyan-500 shrink-0" />
          <span className="text-gray-200 font-medium">Waterlogging</span>
          <span className="font-mono text-[10px] text-cyan-300/90">{waterloggingCount}</span>
        </div>
      </div>
    </div>
  );
};
