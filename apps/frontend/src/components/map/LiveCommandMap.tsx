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
    { url: string; attribution: string; className?: string; label: string; maxZoom?: number }
  > = {
    matrix: {
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> | SAFORA Operations',
      className: 'dark-matrix-tiles',
      label: 'Dark Matrix',
      maxZoom: 19,
    },
    tactical: {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      attribution: '&copy; Esri, DeLorme, NAVTEQ | SAFORA Operations',
      className: '',
      label: 'Tactical Gray',
      maxZoom: 18,
    },
    satellite: {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      attribution: '&copy; Esri, Maxar | SAFORA Operations',
      className: '',
      label: 'Satellite',
      maxZoom: 18,
    },
    osm: {
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> | SAFORA Operations',
      className: '',
      label: 'Street Map',
      maxZoom: 19,
    },
  };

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
          minZoom={3}
          noWrap={true}
          bounds={[[-85, -180], [85, 180]]}
        />

        {/* Hazard Incident Pins */}
        {hazards
          .filter(
            (hazard) =>
              Number.isFinite(Number(hazard.latitude)) &&
              Number.isFinite(Number(hazard.longitude))
          )
          .map((hazard) => (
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
        {sosAlerts
          .filter(
            (sos) =>
              Number.isFinite(Number(sos.latitude)) &&
              Number.isFinite(Number(sos.longitude))
          )
          .map((sos) => (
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

      {/* Floating Tactical Layer Selector Controls */}
      <div className="absolute top-3 right-3 z-10 flex flex-wrap items-center gap-1 p-1 rounded-xl bg-obsidian-850/95 backdrop-blur-md border border-white/10 shadow-xl max-w-[calc(100%-4rem)] justify-end">
        <div className="hidden sm:flex items-center gap-1 px-1.5 text-gray-400">
          <Layers className="w-3.5 h-3.5 text-indigo-400" />
        </div>
        {(['matrix', 'tactical', 'satellite', 'osm'] as const).map((mode) => (
          <button
            key={mode}
            onClick={() => setTileMode(mode)}
            className={`px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg text-[10px] sm:text-[11px] font-mono font-medium transition-all ${
              tileMode === mode
                ? 'bg-indigo-600 text-white shadow-md'
                : 'text-gray-400 hover:text-white hover:bg-white/5'
            }`}
          >
            {tileConfigs[mode].label}
          </button>
        ))}
      </div>

      {/* Live Map Legend */}
      <div className="absolute bottom-3 left-3 z-10 bg-obsidian-850/90 backdrop-blur-md border border-white/10 p-2 sm:p-3 rounded-xl shadow-xl flex flex-wrap items-center gap-2 sm:gap-4 text-[10px] sm:text-xs max-w-[calc(100%-1.5rem)]">
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-red-500 animate-ping"></span>
          <span className="text-gray-300 font-medium">SOS Beacon</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-amber-500"></span>
          <span className="text-gray-300 font-medium">Hazard</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-cyan-500"></span>
          <span className="text-gray-300 font-medium">Waterlogging</span>
        </div>
      </div>
    </div>
  );
};
