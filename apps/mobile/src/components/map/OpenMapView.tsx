import React, {
  useRef,
  useEffect,
  forwardRef,
  useImperativeHandle,
  useState,
} from 'react';
import {
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  ViewStyle,
  ActivityIndicator,
  Linking,
} from 'react-native';
import WebView from 'react-native-webview';
import { Feather } from '../common/Icon';
import { apiClient } from '../../services/apiClient';

export type MapLayerType = 'default' | 'tactical' | 'satellite' | 'street';

export interface SafePlaceMarkerItem {
  id: string | number;
  name: string;
  latitude: number;
  longitude: number;
  type?: string;
  isVerifiedStop?: boolean;
  phone?: string | null;
  openingHours?: string | null;
  distanceMeters?: number;
}

export interface MapMarkerItem {
  id: string | number;
  latitude: number;
  longitude: number;
  title?: string;
  description?: string;
  icon?: string;
  color?: string;
  isUser?: boolean;
}

export interface MapClusterItem {
  clusterId: number;
  pointCount: number;
  avgSeverity: number;
  centerLatitude: number;
  centerLongitude: number;
  reportIds?: number[];
}

export interface MapPoiItem {
  name: string;
  latitude: number;
  longitude: number;
  category?: string;
  cuisine?: string;
  openingHours?: string;
  phone?: string;
}

export interface OpenMapViewProps {
  center: { latitude: number; longitude: number };
  zoom?: number;
  isDark?: boolean;
  mapLayer?: MapLayerType;
  showLayerSwitcher?: boolean;
  layerSwitcherTop?: number;
  onLayerChange?: (layer: MapLayerType) => void;
  markers?: MapMarkerItem[];
  clusters?: MapClusterItem[];
  safePlaces?: SafePlaceMarkerItem[];
  polyline?: Array<{ latitude: number; longitude: number }>;
  polylineColor?: string;
  polylineDash?: boolean;
  alternatePolylines?: Array<{
    coordinates: Array<{ latitude: number; longitude: number }>;
    color?: string;
  }>;
  showCorridorHalo?: boolean;
  corridorHaloColor?: string;
  tilt3D?: boolean;
  onMarkerPress?: (markerId: string | number) => void;
  onMapPress?: (coord: { latitude: number; longitude: number }) => void;
  onPoiPress?: (poi: MapPoiItem) => void;
  onOfflineCached?: (tileCount: number) => void;
  style?: ViewStyle;
}

export interface OpenMapViewRef {
  recenter: (latitude: number, longitude: number, zoom?: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  cache10km: (latitude: number, longitude: number) => void;
  setMapLayer: (layer: MapLayerType) => void;
  set3DTilt: (enabled: boolean) => void;
  setSafePlaces: (places: SafePlaceMarkerItem[]) => void;
}

const generateHtml = (
  initialCenter: { latitude: number; longitude: number },
  initialZoom: number,
  isDark: boolean,
  initialLayer: MapLayerType = 'default',
) => {
  const safeLat = Number.isFinite(initialCenter?.latitude)
    ? initialCenter.latitude
    : 30.3165;
  const safeLng = Number.isFinite(initialCenter?.longitude)
    ? initialCenter.longitude
    : 78.0322;
  const safeZoom =
    Number.isFinite(initialZoom) && initialZoom > 0 ? initialZoom : 15;
  const bgColor =
    initialLayer === 'satellite'
      ? '#000000'
      : initialLayer === 'street'
        ? '#F8FAFC'
        : initialLayer === 'tactical'
          ? '#111827'
          : isDark
            ? '#070A11'
            : '#F8FAFC';

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { width: 100%; height: 100%; margin: 0; padding: 0; background: ${bgColor}; overflow: hidden; }
    #map { position: absolute; top: 0; bottom: 0; left: 0; right: 0; width: 100%; height: 100%; background: ${bgColor}; overflow: hidden; }
    .leaflet-control-attribution {
      background: rgba(7, 10, 17, 0.72) !important;
      color: rgba(226, 232, 240, 0.9) !important;
      font-size: 9px !important;
      padding: 2px 6px !important;
      border-radius: 6px 0 0 0 !important;
      max-width: 78vw !important;
      white-space: nowrap !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
    }
    .leaflet-control-attribution a {
      color: #93C5FD !important;
      text-decoration: none !important;
    }
    .leaflet-control-zoom { display: none !important; }
    
    /* Crisp deep-obsidian dark inversion for key-free Esri World_Street_Map fallback tiles */
    .dark-canvas-tiles .leaflet-tile,
    .leaflet-tile.dark-canvas-tiles,
    .leaflet-layer.dark-canvas-tiles .leaflet-tile {
      filter: invert(100%) hue-rotate(180deg) brightness(86%) contrast(116%) saturate(65%) !important;
    }

    /* Watermark-free High-Tech Dark Matrix Leaflet Tiles */
    .dark-matrix-tiles .leaflet-tile,
    .leaflet-tile.dark-matrix-tiles,
    .leaflet-layer.dark-matrix-tiles .leaflet-tile,
    .dark-matrix-layer .leaflet-tile {
      filter: invert(100%) hue-rotate(195deg) brightness(78%) contrast(128%) saturate(38%) !important;
    }

    /* Subtle Google Maps-style local POI pills (zoom >= 16, collision-culled) */
    .safora-poi-chip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 1.5px 6px 1.5px 2.5px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.88);
      border: 1px solid rgba(255, 255, 255, 0.22);
      color: #F8FAFC;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 9.5px;
      font-weight: 700;
      line-height: 1.15;
      white-space: nowrap;
      max-width: 120px;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);
      pointer-events: auto;
      cursor: pointer;
    }
    .safora-poi-chip.light {
      background: rgba(255, 255, 255, 0.95);
      border: 1px solid rgba(15, 23, 42, 0.14);
      color: #0F172A;
      box-shadow: 0 2px 6px rgba(15, 23, 42, 0.14);
    }
    .safora-poi-dot {
      width: 14px;
      height: 14px;
      border-radius: 7px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: #FFFFFF;
      font-size: 8px;
      font-weight: 900;
      flex-shrink: 0;
    }
    .safora-poi-dot-only {
      width: 16px;
      height: 16px;
      border-radius: 8px;
      border: 1.5px solid #FFFFFF;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: #FFFFFF;
      font-size: 8px;
      font-weight: 900;
      box-shadow: 0 2px 5px rgba(0, 0, 0, 0.35);
      pointer-events: auto;
      cursor: pointer;
    }
    .safora-poi-name {
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 92px;
    }

    /* User pulse marker */
    .user-pulse {
      position: relative;
      width: 32px;
      height: 32px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .user-pulse::before {
      content: '';
      position: absolute;
      width: 100%;
      height: 100%;
      border-radius: 50%;
      background: rgba(56, 189, 248, 0.35);
      border: 2px solid #38BDF8;
      animation: pulse-ring 1.8s infinite ease-out;
    }
    .user-dot {
      width: 14px;
      height: 14px;
      border-radius: 50%;
      background: #38BDF8;
      border: 2.5px solid #FFFFFF;
      box-shadow: 0 0 8px rgba(56, 189, 248, 0.8);
      z-index: 2;
    }
    @keyframes pulse-ring {
      0% { transform: scale(0.6); opacity: 1; }
      100% { transform: scale(1.6); opacity: 0; }
    }

    /* Walker marker */
    .walker-marker {
      width: 36px;
      height: 36px;
      border-radius: 18px;
      background: #4F46E5;
      border: 2px solid #FFFFFF;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 18px;
      box-shadow: 0 4px 10px rgba(0,0,0,0.4);
    }

    /* Destination pin */
    .dest-marker {
      width: 36px;
      height: 36px;
      border-radius: 18px;
      background: #EF4444;
      border: 2px solid #FFFFFF;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 18px;
      box-shadow: 0 4px 10px rgba(239, 68, 68, 0.45);
    }

    /* Hazard Pin */
    .hazard-pin {
      width: 34px;
      height: 34px;
      border-radius: 17px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
      border: 2.5px solid #FFFFFF;
      box-shadow: 0 4px 12px rgba(0,0,0,0.5);
      cursor: pointer;
      transition: transform 0.15s ease;
    }
    .hazard-pin:active {
      transform: scale(1.15);
    }
  </style>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <script>
    if (typeof L === 'undefined') {
      document.write('<script src="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js"><\\/script>');
      document.write('<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css" />');
    }
  </script>
</head>
<body>
  <div id="map"></div>
  <script>
    window.onerror = function(msg, url, line) {
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'error',
          message: msg + ' at ' + url + ':' + line
        }));
      }
    };

    var map = null;
    var tileLayer = null;
    var markersMap = {};
    var safePlacesLayer = null;
    var poiLayer = null;
    var lastPoiElements = [];
    var poiFetchTimer = null;
    var poiAbortCtrl = null;
    var poiReqSeq = 0;
    var poiCache = [];
    var POI_CACHE_MAX = 30;
    var POI_CACHE_TTL_MS = 15 * 60 * 1000;
    var POI_MIN_ZOOM = 16;
    var OVERPASS_MIRRORS = [
      'https://overpass-api.de/api/interpreter',
      'https://lz4.overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter'
    ];
    var polylineLayer = null;
    var currentIsDark = ${JSON.stringify(Boolean(isDark))};
    var currentLayer = ${JSON.stringify(initialLayer)};
    var leafletInitRetries = 0;
    var MAX_LEAFLET_RETRIES = 15;
    var baseLayerInitialized = false;

    function sanitizeColor(value, fallback) {
      if (typeof value !== 'string') return fallback;
      return /^#[0-9a-fA-F]{3,8}$|^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(\s*,\s*(0|1|0?\.\d+))?\s*\)$/.test(value.trim())
        ? value.trim()
        : fallback;
    }

    function isValidCoord(lat, lng) {
      return typeof lat === 'number' && typeof lng === 'number' && isFinite(lat) && isFinite(lng);
    }

    function getTileConfig(layerType, isDark) {
      if (layerType === 'satellite') {
        return {
          kind: 'raster',
          url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          className: '',
          maxNativeZoom: 17,
          bg: '#000000',
          attribution: 'Imagery © <a href="https://www.esri.com">Esri</a>, © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        };
      }
      if (layerType === 'tactical') {
        // Use Esri World_Street_Map with crisp dark-matrix inversion instead of sparse
        // World_Dark_Gray_Base (which shows "Map data not yet available" in many Indian cities).
        return {
          kind: 'raster',
          url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
          className: 'dark-matrix-tiles',
          maxNativeZoom: 16,
          bg: '#090D16',
          attribution: '&copy; <a href="https://www.esri.com">Esri</a>, &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        };
      }
      if (layerType === 'street') {
        return {
          kind: 'raster',
          url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
          className: '',
          maxNativeZoom: 16,
          bg: '#F8FAFC',
          attribution: '&copy; <a href="https://www.esri.com">Esri</a>, &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        };
      }
      // Key-free Esri World_Street_Map capped at maxNativeZoom 16 so Leaflet smoothly
      // overzooms instead of requesting missing placeholder tiles at zoom 17-18.
      return {
        kind: 'raster',
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
        className: isDark ? 'dark-canvas-tiles' : '',
        maxNativeZoom: 16,
        bg: isDark ? '#070A11' : '#F8FAFC',
        attribution: '&copy; <a href="https://www.esri.com">Esri</a>, &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      };
    }

    function createRasterFallback(cfg) {
      return L.tileLayer(cfg.fallbackUrl || cfg.url, {
        maxZoom: 20,
        minZoom: 3,
        maxNativeZoom: cfg.maxNativeZoom || 16,
        subdomains: cfg.fallbackSubdomains || 'abc',
        className: cfg.fallbackClassName != null ? cfg.fallbackClassName : (cfg.className || ''),
        noWrap: true,
        keepBuffer: 4,
        updateWhenIdle: true,
        bounds: [[-85, -180], [85, 180]],
        crossOrigin: true,
        attribution: cfg.attribution
      });
    }

    function attachBaseLayer(cfg) {
      var raster = createRasterFallback(cfg);
      raster.addTo(map);
      return raster;
    }

    function initMap() {
      if (map) return;
      if (typeof L === 'undefined') {
        if (leafletInitRetries < MAX_LEAFLET_RETRIES) {
          leafletInitRetries++;
          setTimeout(initMap, 200);
        } else if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'error',
            message: 'Map library failed to load offline'
          }));
        }
        return;
      }

      map = L.map('map', {
        zoomControl: false,
        attributionControl: true,
        center: [${safeLat}, ${safeLng}],
        zoom: ${safeZoom},
        minZoom: 3,
        maxBounds: [[-85, -180], [85, 180]],
        maxBoundsViscosity: 1.0,
        worldCopyJump: false,
        fadeAnimation: false
      });
      if (map.attributionControl) {
        map.attributionControl.setPrefix(false);
      }

      var cfg = getTileConfig(currentLayer, currentIsDark);
      tileLayer = attachBaseLayer(cfg);
      baseLayerInitialized = true;

      // Force Leaflet to re-measure viewport dimensions after WebView container layout settles
      function ensureMapSized() {
        if (!map) return;
        map.invalidateSize(false);
      }
      setTimeout(ensureMapSized, 50);
      setTimeout(ensureMapSized, 150);
      setTimeout(ensureMapSized, 350);
      setTimeout(ensureMapSized, 700);
      setTimeout(ensureMapSized, 1500);

      if (window.ResizeObserver) {
        try {
          var ro = new ResizeObserver(function() {
            ensureMapSized();
          });
          ro.observe(document.getElementById('map'));
        } catch(e) {}
      }
      window.addEventListener('resize', ensureMapSized);

      map.on('click', function(e) {
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'mapPress',
            coordinate: { latitude: e.latlng.lat, longitude: e.latlng.lng }
          }));
        }
      });

      map.on('moveend zoomend', function() {
        if (lastPoiElements.length > 0) {
          renderPois(lastPoiElements);
        }
        schedulePoiFetch();
      });
      schedulePoiFetch();

      // Google Maps style one-handed gestures:
      // 1. Two-finger tap -> Zoom out by 1 level
      // 2. Double-tap and drag -> Zoom in / out smoothly
      var mapContainer = document.getElementById('map');
      if (mapContainer) {
        var lastTapTime = 0;
        var lastTapX = 0;
        var lastTapY = 0;
        var isDoubleTapDragging = false;
        var dragStartY = 0;
        var dragStartZoom = 0;
        var twoFingerTapCandidate = false;
        var touchStartTime = 0;

        mapContainer.addEventListener('touchstart', function(e) {
          var now = Date.now();
          if (e.touches.length === 2) {
            twoFingerTapCandidate = true;
            touchStartTime = now;
            return;
          }
          twoFingerTapCandidate = false;

          if (e.touches.length === 1) {
            var touch = e.touches[0];
            var dist = Math.hypot(touch.clientX - lastTapX, touch.clientY - lastTapY);
            if (now - lastTapTime < 340 && dist < 45) {
              // Second tap started - enter one-finger zoom mode
              isDoubleTapDragging = true;
              dragStartY = touch.clientY;
              dragStartZoom = map.getZoom();
              map.dragging.disable();
              e.preventDefault();
            }
            lastTapTime = now;
            lastTapX = touch.clientX;
            lastTapY = touch.clientY;
          }
        }, { passive: false });

        mapContainer.addEventListener('touchmove', function(e) {
          if (isDoubleTapDragging && e.touches.length === 1) {
            var currentY = e.touches[0].clientY;
            var deltaY = currentY - dragStartY; // dragging down zooms in, up zooms out
            var newZoom = Math.max(3, Math.min(19, dragStartZoom + (deltaY / 65)));
            map.setZoom(newZoom, { animate: false });
            e.preventDefault();
          }
          if (twoFingerTapCandidate && e.touches.length === 2) {
            twoFingerTapCandidate = false;
          }
        }, { passive: false });

        mapContainer.addEventListener('touchend', function(e) {
          if (isDoubleTapDragging) {
            isDoubleTapDragging = false;
            map.dragging.enable();
          }
          if (twoFingerTapCandidate && (Date.now() - touchStartTime < 280)) {
            twoFingerTapCandidate = false;
            map.zoomOut(1);
          }
        });

        mapContainer.addEventListener('touchcancel', function() {
          if (isDoubleTapDragging) {
            isDoubleTapDragging = false;
            map.dragging.enable();
          }
          twoFingerTapCandidate = false;
        });
      }

      setTimeout(function() {
        if (window.cacheSurrounding10km) {
          window.cacheSurrounding10km(${safeLat}, ${safeLng});
        }
      }, 1000);

      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'mapReady' }));
      }
    }

    function escHtml(val) {
      return String(val || '').replace(/[&<>"']/g, function(ch) {
        return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] || ch;
      });
    }

    function clearPoiLayer() {
      if (poiLayer && map) {
        try { map.removeLayer(poiLayer); } catch (e) {}
      }
      poiLayer = null;
    }

    function poiMetaForTags(tags) {
      var amenity = String(tags.amenity || '').toLowerCase();
      var shop = String(tags.shop || '').toLowerCase();
      var tourism = String(tags.tourism || '').toLowerCase();
      if (amenity === 'restaurant' || amenity === 'fast_food' || amenity === 'food_court') {
        return { bg: '#F97316', glyph: 'R', label: amenity.replace(/_/g, ' ') };
      }
      if (amenity === 'cafe' || amenity === 'ice_cream') {
        return { bg: '#EA580C', glyph: 'C', label: amenity.replace(/_/g, ' ') };
      }
      if (amenity === 'bank' || amenity === 'atm') {
        return { bg: '#7C3AED', glyph: '₹', label: amenity.toUpperCase() };
      }
      if (amenity === 'fuel') {
        return { bg: '#D97706', glyph: 'F', label: 'Fuel Station' };
      }
      if (amenity === 'pharmacy') {
        return { bg: '#0891B2', glyph: 'Rx', label: 'Pharmacy' };
      }
      if (tourism === 'hotel' || tourism === 'hostel' || tourism === 'guest_house') {
        return { bg: '#EC4899', glyph: 'H', label: tourism.replace(/_/g, ' ') };
      }
      if (shop) {
        return { bg: '#0EA5E9', glyph: 'S', label: shop.replace(/_/g, ' ') + ' shop' };
      }
      return { bg: '#64748B', glyph: '•', label: amenity || 'Place' };
    }

    function rectsOverlap(a, b, pad) {
      return !(
        a.x2 + pad < b.x1 ||
        b.x2 + pad < a.x1 ||
        a.y2 + pad < b.y1 ||
        b.y2 + pad < a.y1
      );
    }

    function sendPoiPress(payload) {
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'poiPress',
          poi: payload
        }));
      }
    }

    function renderPois(elements) {
      if (!map) return;
      clearPoiLayer();
      if (map.getZoom() < POI_MIN_ZOOM || !Array.isArray(elements) || elements.length === 0) return;

      var isLightChip = (currentLayer === 'street') || (currentLayer === 'default' && !currentIsDark);
      var center = map.getCenter();
      var bounds = map.getBounds();
      var named = [];
      for (var i = 0; i < elements.length; i++) {
        var el = elements[i];
        var tags = el && el.tags ? el.tags : null;
        if (!tags || !tags.name || typeof tags.name !== 'string') continue;
        var lat = typeof el.lat === 'number' ? el.lat : (el.center && typeof el.center.lat === 'number' ? el.center.lat : NaN);
        var lng = typeof el.lon === 'number' ? el.lon : (el.center && typeof el.center.lon === 'number' ? el.center.lon : NaN);
        if (!isValidCoord(lat, lng)) continue;
        if (!bounds.contains([lat, lng])) continue;
        var dLat = lat - center.lat;
        var dLng = lng - center.lng;
        named.push({ lat: lat, lng: lng, tags: tags, distSq: dLat * dLat + dLng * dLng });
      }
      named.sort(function(a, b) { return a.distSq - b.distSq; });
      if (named.length > 40) named = named.slice(0, 40);
      if (named.length === 0) return;

      var placedLabelRects = [];
      var placedDots = [];
      poiLayer = L.layerGroup();

      for (var j = 0; j < named.length; j++) {
        var item = named[j];
        var pt = map.latLngToContainerPoint([item.lat, item.lng]);
        // Skip POIs whose base dot collides directly with an already placed dot
        var dotBlocked = false;
        for (var d = 0; d < placedDots.length; d++) {
          var dx = pt.x - placedDots[d].x;
          var dy = pt.y - placedDots[d].y;
          if (dx * dx + dy * dy < 22 * 22) {
            dotBlocked = true;
            break;
          }
        }
        if (dotBlocked) continue;

        var meta = poiMetaForTags(item.tags);
        var rawName = item.tags.name.trim();
        var safeName = escHtml(rawName);
        var estWidth = Math.min(120, Math.max(46, 26 + rawName.length * 5.6));
        var labelRect = {
          x1: pt.x - 8,
          y1: pt.y - 10,
          x2: pt.x - 8 + estWidth,
          y2: pt.y + 10
        };

        var showLabel = true;
        for (var r = 0; r < placedLabelRects.length; r++) {
          if (rectsOverlap(labelRect, placedLabelRects[r], 4)) {
            showLabel = false;
            break;
          }
        }

        // Prevent dot-only POI from sitting right on top of a placed label pill
        if (!showLabel) {
          var dotRect = { x1: pt.x - 9, y1: pt.y - 9, x2: pt.x + 9, y2: pt.y + 9 };
          var overLabel = false;
          for (var r2 = 0; r2 < placedLabelRects.length; r2++) {
            if (rectsOverlap(dotRect, placedLabelRects[r2], 2)) {
              overLabel = true;
              break;
            }
          }
          if (overLabel) continue;
        }

        placedDots.push(pt);
        if (showLabel) {
          placedLabelRects.push(labelRect);
        }

        var icon = showLabel
          ? L.divIcon({
              className: 'custom-div-icon',
              html: '<div class="safora-poi-chip' + (isLightChip ? ' light' : '') + '"><span class="safora-poi-dot" style="background:' + meta.bg + ';">' + meta.glyph + '</span><span class="safora-poi-name">' + safeName + '</span></div>',
              iconSize: [0, 0],
              iconAnchor: [8, 9]
            })
          : L.divIcon({
              className: 'custom-div-icon',
              html: '<div class="safora-poi-dot-only" style="background:' + meta.bg + ';">' + meta.glyph + '</div>',
              iconSize: [16, 16],
              iconAnchor: [8, 8]
            });

        var phoneVal = item.tags.phone || item.tags['contact:phone'] || '';
        var poiPayload = {
          name: rawName,
          latitude: item.lat,
          longitude: item.lng,
          category: meta.label,
          cuisine: item.tags.cuisine ? String(item.tags.cuisine).replace(/;/g, ', ') : '',
          openingHours: item.tags.opening_hours || '',
          phone: phoneVal
        };

        var m = L.marker([item.lat, item.lng], {
          icon: icon,
          zIndexOffset: showLabel ? -180 : -220
        });
        (function(payload) {
          m.on('click', function(ev) {
            if (ev && ev.originalEvent && typeof ev.originalEvent.stopPropagation === 'function') {
              ev.originalEvent.stopPropagation();
            }
            sendPoiPress(payload);
          });
        })(poiPayload);
        poiLayer.addLayer(m);
      }
      poiLayer.addTo(map);
    }

    function schedulePoiFetch() {
      if (poiFetchTimer) {
        clearTimeout(poiFetchTimer);
        poiFetchTimer = null;
      }
      if (!map || map.getZoom() < POI_MIN_ZOOM) {
        if (poiAbortCtrl) {
          try { poiAbortCtrl.abort(); } catch (e) {}
          poiAbortCtrl = null;
        }
        clearPoiLayer();
        return;
      }
      poiFetchTimer = setTimeout(fetchNearbyPois, 450);
    }

    function fetchOverpassWithFallback(query, mySeq, mirrorIdx) {
      if (mySeq !== poiReqSeq || !map || map.getZoom() < POI_MIN_ZOOM) return Promise.resolve(null);
      if (mirrorIdx >= OVERPASS_MIRRORS.length) return Promise.resolve(null);
      var endpoint = OVERPASS_MIRRORS[mirrorIdx] + '?data=' + encodeURIComponent(query);
      var localCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      poiAbortCtrl = localCtrl;
      var timedOut = false;
      var timer = setTimeout(function() {
        timedOut = true;
        if (localCtrl) {
          try { localCtrl.abort(); } catch (e) {}
        }
      }, 6000);
      return fetch(endpoint, {
        signal: localCtrl ? localCtrl.signal : undefined,
        headers: { 'Accept': 'application/json' }
      })
        .then(function(res) {
          clearTimeout(timer);
          if (!res.ok) {
            throw new Error('HTTP ' + res.status);
          }
          return res.json();
        })
        .then(function(data) {
          if (data && Array.isArray(data.elements)) return data.elements;
          throw new Error('Bad JSON');
        })
        .catch(function() {
          clearTimeout(timer);
          if (mySeq !== poiReqSeq) return null;
          // Try next Overpass mirror on timeout, network error, 429, or 5xx
          if (timedOut || mirrorIdx + 1 < OVERPASS_MIRRORS.length) {
            return fetchOverpassWithFallback(query, mySeq, mirrorIdx + 1);
          }
          return null;
        });
    }

    function fetchNearbyPois() {
      if (!map || map.getZoom() < POI_MIN_ZOOM) return;
      var bounds = map.getBounds();
      var s = bounds.getSouth();
      var w = bounds.getWest();
      var n = bounds.getNorth();
      var e = bounds.getEast();
      if ((n - s) > 0.04 || (e - w) > 0.04) return;

      var now = Date.now();
      for (var c = poiCache.length - 1; c >= 0; c--) {
        var entry = poiCache[c];
        var ttl = entry.elements.length > 0 ? POI_CACHE_TTL_MS : 60 * 1000;
        if (now - entry.ts > ttl) {
          poiCache.splice(c, 1);
          continue;
        }
        // Cache containment hit: gentle panning inside already-fetched neighborhood is instant
        if (entry.s <= s && entry.w <= w && entry.n >= n && entry.e >= e) {
          lastPoiElements = entry.elements;
          renderPois(lastPoiElements);
          return;
        }
      }

      if (poiAbortCtrl) {
        try { poiAbortCtrl.abort(); } catch (err) {}
        poiAbortCtrl = null;
      }
      var mySeq = ++poiReqSeq;
      // Pad bbox slightly so neighboring pans stay instant cache hits
      var ps = s - 0.004;
      var pw = w - 0.004;
      var pn = n + 0.004;
      var pe = e + 0.004;
      var bbox = ps.toFixed(4) + ',' + pw.toFixed(4) + ',' + pn.toFixed(4) + ',' + pe.toFixed(4);
      var query = '[out:json][timeout:10];(node["name"]["amenity"~"restaurant|cafe|fast_food|bank|atm|fuel|pharmacy"](' + bbox + ');node["name"]["shop"](' + bbox + ');node["name"]["tourism"~"hotel|hostel|guest_house"](' + bbox + '););out 80;';

      fetchOverpassWithFallback(query, mySeq, 0).then(function(elements) {
        if (mySeq !== poiReqSeq || !Array.isArray(elements)) return;
        lastPoiElements = elements;
        poiCache.push({ s: ps, w: pw, n: pn, e: pe, ts: Date.now(), elements: elements });
        if (poiCache.length > POI_CACHE_MAX) poiCache.shift();
        renderPois(elements);
      });
    }

    // MAP-1: Tile prefetching to tile.openstreetmap.org removed for tile-policy compliance.
    // Offline map packs will be delivered via PMTiles (MAP-2).
    window.cacheSurrounding10km = function() {};

    window.setMapLayer = function(layerType, forceRefresh) {
      if (!map) return;
      if (!forceRefresh && baseLayerInitialized && tileLayer && layerType === currentLayer) {
        return;
      }
      currentLayer = layerType;
      var cfg = getTileConfig(layerType, currentIsDark);
      if (tileLayer) {
        try { map.removeLayer(tileLayer); } catch (e) {}
        tileLayer = null;
      }
      tileLayer = attachBaseLayer(cfg);
      baseLayerInitialized = true;

      document.body.style.background = cfg.bg;
      var mapEl = document.getElementById('map');
      if (mapEl) mapEl.style.background = cfg.bg;

      if (polylineLayer) {
        polylineLayer.bringToFront();
      }
      schedulePoiFetch();
    };

    window.updateMapTheme = function(isDark) {
      currentIsDark = isDark;
      if (currentLayer === 'default') {
        window.setMapLayer('default', true);
      }
    };

    window.setRemoteStyleUrls = function() {
      // Active client basemap uses key-free Esri World_Street_Map raster tiles.
    };

    window.setSafePlaces = function(placesList) {
      if (!map) return;
      if (safePlacesLayer) {
        try { map.removeLayer(safePlacesLayer); } catch (e) {}
        safePlacesLayer = null;
      }
      if (!Array.isArray(placesList) || placesList.length === 0) return;
      safePlacesLayer = L.layerGroup();

      function esc(val) {
        return String(val || '').replace(/[&<>"']/g, function(ch) {
          return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] || ch;
        });
      }

      function metaFor(p) {
        if (p.isVerifiedStop) return { bg: '#10B981', glyph: '✓', label: 'Verified Safe Stop' };
        var t = String(p.type || '').toLowerCase();
        if (t === 'police') return { bg: '#2563EB', glyph: 'P', label: 'Police Station' };
        if (t === 'hospital') return { bg: '#DC2626', glyph: '+', label: 'Hospital' };
        if (t === 'clinic') return { bg: '#E11D48', glyph: '+', label: 'Clinic' };
        if (t === 'pharmacy') return { bg: '#0891B2', glyph: 'Rx', label: 'Pharmacy' };
        if (t === 'fire_station') return { bg: '#EA580C', glyph: 'F', label: 'Fire Station' };
        if (t === 'fuel') return { bg: '#D97706', glyph: 'G', label: 'Fuel Station' };
        if (t === 'transit') return { bg: '#7C3AED', glyph: 'T', label: 'Transit Station' };
        return { bg: '#0EA5E9', glyph: 'S', label: 'Safe Place' };
      }

      placesList.forEach(function(p) {
        if (!p || !isValidCoord(Number(p.latitude), Number(p.longitude))) return;
        var lat = Number(p.latitude);
        var lng = Number(p.longitude);
        var meta = metaFor(p);
        var icon = L.divIcon({
          className: 'custom-div-icon',
          html: '<div style="width:26px;height:26px;border-radius:13px;background:' + meta.bg + ';border:2px solid #FFFFFF;color:#FFFFFF;font-size:' + (meta.glyph.length > 1 ? '9px' : '11px') + ';font-weight:900;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,0.5);">' + meta.glyph + '</div>',
          iconSize: [26, 26],
          iconAnchor: [13, 13]
        });

        var safeName = esc(p.name || meta.label);
        var distStr = '';
        if (typeof p.distanceMeters === 'number' && isFinite(p.distanceMeters)) {
          distStr = p.distanceMeters >= 1000
            ? (p.distanceMeters / 1000).toFixed(1) + ' km away'
            : Math.round(p.distanceMeters) + ' m away';
        }
        var lines = ['<div style="font-family:system-ui,sans-serif;min-width:160px;line-height:1.4;">'];
        lines.push('<div style="font-weight:800;font-size:13px;color:#0F172A;">' + safeName + '</div>');
        lines.push('<div style="font-size:11px;font-weight:700;color:' + meta.bg + ';margin-top:2px;">' + esc(meta.label) + (distStr ? ' · ' + esc(distStr) : '') + '</div>');
        if (p.openingHours) {
          lines.push('<div style="font-size:11px;color:#475569;margin-top:3px;">Hours: ' + esc(p.openingHours) + '</div>');
        }
        if (p.phone) {
          var telHref = String(p.phone).replace(/[^+\d]/g, '');
          if (telHref.length >= 3) {
            lines.push('<div style="margin-top:4px;"><a href="tel:' + telHref + '" style="font-size:11px;font-weight:700;color:#2563EB;text-decoration:none;">Call: ' + esc(p.phone) + '</a></div>');
          }
        }
        lines.push('</div>');

        var m = L.marker([lat, lng], { icon: icon });
        m.bindTooltip(safeName + (distStr ? ' · ' + distStr : ''), { direction: 'top' });
        m.bindPopup(lines.join(''));
        safePlacesLayer.addLayer(m);
      });
      safePlacesLayer.addTo(map);
    };

    window.invalidateMapSize = function() {
      if (map) {
        map.invalidateSize(false);
      }
    };

    window.recenterMap = function(lat, lng, zoom) {
      if (map && isValidCoord(lat, lng)) {
        map.invalidateSize(false);
        var targetZoom = (typeof zoom === 'number' && isFinite(zoom) && zoom > 0) ? zoom : map.getZoom();
        map.setView([lat, lng], targetZoom, { animate: false });
        if (window.cacheSurrounding10km) {
          window.cacheSurrounding10km(lat, lng);
        }
      }
    };

    window.zoomIn = function() {
      if (map) map.zoomIn();
    };

    window.zoomOut = function() {
      if (map) map.zoomOut();
    };

    window.renderMarkers = function(markersList) {
      if (!map) return;
      for (var id in markersMap) {
        map.removeLayer(markersMap[id]);
      }
      markersMap = {};

      markersList.forEach(function(m) {
        if (!m || !isValidCoord(Number(m.latitude), Number(m.longitude))) return;
        var lat = Number(m.latitude);
        var lng = Number(m.longitude);
        var htmlIcon = '';
        var iconSize = [34, 34];
        var iconAnchor = [17, 17];

        if (m.icon === 'walk' || m.icon === 'walking') {
          var walkBg = sanitizeColor(m.color, '#4F46E5');
          htmlIcon = '<div class="walker-marker" style="background:' + walkBg + ';"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"></path><path d="M6 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2"></path></svg></div>';
          iconSize = [36, 36];
          iconAnchor = [18, 18];
        } else if (m.icon === 'car') {
          var carBg = sanitizeColor(m.color, '#4F46E5');
          htmlIcon = '<div class="walker-marker" style="background:' + carBg + ';"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17h14v-5l-2-5H7l-2 5v5z"></path><circle cx="7.5" cy="17.5" r="1.5"></circle><circle cx="16.5" cy="17.5" r="1.5"></circle><path d="M5 12h14"></path></svg></div>';
          iconSize = [36, 36];
          iconAnchor = [18, 18];
        } else if (m.icon === 'bicycle') {
          var bicycleBg = sanitizeColor(m.color, '#4F46E5');
          htmlIcon = '<div class="walker-marker" style="background:' + bicycleBg + ';"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.5" cy="17.5" r="3.5"></circle><circle cx="18.5" cy="17.5" r="3.5"></circle><path d="M15 6a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm-3 11.5V14l-3-3 4-3 2 3h2"></path></svg></div>';
          iconSize = [36, 36];
          iconAnchor = [18, 18];
        } else if (m.icon === 'bike' || m.icon === 'motorcycle') {
          var motoBg = sanitizeColor(m.color, '#4F46E5');
          htmlIcon = '<div class="walker-marker" style="background:' + motoBg + ';"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.5" cy="16.5" r="3"></circle><circle cx="18.5" cy="16.5" r="3"></circle><path d="M8.5 16.5h6l2-5.5h-4l-2 3H8"></path><path d="M14 7h4"></path></svg></div>';
          iconSize = [36, 36];
          iconAnchor = [18, 18];
        } else if (m.icon === 'scooter') {
          var scootBg = sanitizeColor(m.color, '#4F46E5');
          htmlIcon = '<div class="walker-marker" style="background:' + scootBg + ';"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="17" r="2.5"></circle><circle cx="18" cy="17" r="2.5"></circle><path d="M8.5 17h7"></path><path d="M15.5 17L14 7h3"></path><path d="M6 14.5l1.5-2.5H11"></path></svg></div>';
          iconSize = [36, 36];
          iconAnchor = [18, 18];
        } else if (m.isUser) {
          htmlIcon = '<div class="user-pulse"><div class="user-dot"></div></div>';
          iconSize = [32, 32];
          iconAnchor = [16, 16];
        } else if (m.icon === 'pin' || m.icon === 'dest') {
          var pinBg = sanitizeColor(m.color, '#EF4444');
          htmlIcon = '<div class="dest-marker" style="background:' + pinBg + ';"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg></div>';
          iconSize = [36, 36];
          iconAnchor = [18, 18];
        } else {
          var bg = sanitizeColor(m.color, '#F59E0B');
          var hazardSvg = '';
          switch (m.icon) {
            case 'lightbulb':
              hazardSvg = '<path d="M9 18h6"></path><path d="M10 22h4"></path><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.2 1 2v.3h6v-.3c0-.8.4-1.5 1-2A7 7 0 0 0 12 2z"></path>';
              break;
            case 'road':
              hazardSvg = '<path d="M6 20L9 4"></path><path d="M18 20L15 4"></path><line x1="12" y1="6" x2="12" y2="8"></line><line x1="12" y1="11" x2="12" y2="13"></line><line x1="12" y1="16" x2="12" y2="18"></line>';
              break;
            case 'droplet':
              hazardSvg = '<path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"></path>';
              break;
            case 'eye-off':
              hazardSvg = '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"></path><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"></path><line x1="1" y1="1" x2="23" y2="23"></line>';
              break;
            case 'car':
              hazardSvg = '<path d="M5 17h14v-5l-2-5H7l-2 5v5z"></path><circle cx="7.5" cy="17.5" r="1.5"></circle><circle cx="16.5" cy="17.5" r="1.5"></circle><path d="M5 12h14"></path>';
              break;
            case 'shield-off':
              hazardSvg = '<path d="M19.69 14a6.9 6.9 0 0 0 .31-2V5l-8-3-3.16 1.18"></path><path d="M4.73 4.73L4 5v7c0 6 8 10 8 10a20.29 20.29 0 0 0 5.62-4.38"></path><line x1="1" y1="1" x2="23" y2="23"></line>';
              break;
            case 'alert-octagon':
              hazardSvg = '<polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"></polygon><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line>';
              break;
            case 'compass':
              hazardSvg = '<circle cx="12" cy="12" r="10"></circle><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"></polygon>';
              break;
            case 'wifi-off':
              hazardSvg = '<line x1="1" y1="1" x2="23" y2="23"></line><path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55"></path><path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39"></path><path d="M8.53 16.11a6 6 0 0 1 6.95 0"></path><line x1="12" y1="20" x2="12.01" y2="20"></line>';
              break;
            default:
              hazardSvg = '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line>';
              break;
          }
          htmlIcon = '<div class="hazard-pin" style="background:' + bg + ';"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' + hazardSvg + '</svg></div>';
        }

        var customIcon = L.divIcon({
          className: 'custom-div-icon',
          html: htmlIcon,
          iconSize: iconSize,
          iconAnchor: iconAnchor
        });

        if (markersMap[m.id]) {
          map.removeLayer(markersMap[m.id]);
        }

        var marker = L.marker([lat, lng], { icon: customIcon }).addTo(map);

        marker.on('click', function(e) {
          L.DomEvent.stopPropagation(e);
          if (window.ReactNativeWebView) {
            window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'markerPress',
              markerId: m.id
            }));
          }
        });

        markersMap[m.id] = marker;
      });
    };

    var alternatePolylinesLayer = null;
    window.renderAlternatePolylines = function(altList) {
      if (!map) return;
      if (alternatePolylinesLayer) {
        map.removeLayer(alternatePolylinesLayer);
        alternatePolylinesLayer = null;
      }
      if (!Array.isArray(altList) || altList.length === 0) return;
      alternatePolylinesLayer = L.layerGroup();
      altList.forEach(function(item) {
        if (!item || !Array.isArray(item.coordinates) || item.coordinates.length < 2) return;
        var latlngs = item.coordinates
          .filter(function(p) { return p && isValidCoord(Number(p.latitude), Number(p.longitude)); })
          .map(function(p) { return [Number(p.latitude), Number(p.longitude)]; });
        if (latlngs.length < 2) return;
        L.polyline(latlngs, {
          color: sanitizeColor(item.color, '#94A3B8'),
          weight: 4,
          opacity: 0.45,
          dashArray: '6, 8'
        }).addTo(alternatePolylinesLayer);
      });
      alternatePolylinesLayer.addTo(map);
      if (polylineLayer && typeof polylineLayer.bringToFront === 'function') {
        polylineLayer.bringToFront();
      }
    };

    var corridorHaloLayer = null;
    window.renderPolyline = function(points, color, isDashed, showHalo, haloColor) {
      if (!map) return;
      if (polylineLayer) {
        map.removeLayer(polylineLayer);
        polylineLayer = null;
      }
      if (corridorHaloLayer) {
        map.removeLayer(corridorHaloLayer);
        corridorHaloLayer = null;
      }
      if (!points || points.length < 2) return;

      var latlngs = points
        .filter(function(p) { return p && isValidCoord(Number(p.latitude), Number(p.longitude)); })
        .map(function(p) { return [Number(p.latitude), Number(p.longitude)]; });
      if (latlngs.length < 2) return;

      // 150m Corridor Halo Buffer
      if (showHalo) {
        corridorHaloLayer = L.polyline(latlngs, {
          color: sanitizeColor(haloColor, '#10B981'),
          weight: 42,
          opacity: 0.22,
          lineCap: 'round',
          lineJoin: 'round'
        }).addTo(map);
      }

      polylineLayer = L.polyline(latlngs, {
        color: sanitizeColor(color, '#4F46E5'),
        weight: 5,
        opacity: 0.95,
        dashArray: isDashed ? '8, 8' : undefined
      }).addTo(map);
    };

    window.set3DTilt = function(enabled) {
      var mapEl = document.getElementById('map');
      if (!mapEl) return;
      // Keep map flat and edge-to-edge without 3D trapezoid distortion
      mapEl.style.transform = 'none';
      document.body.style.perspective = 'none';
    };

    var clustersLayer = null;
    window.renderClusters = function(clustersList) {
      if (!map) return;
      if (clustersLayer) {
        map.removeLayer(clustersLayer);
        clustersLayer = null;
      }
      if (!clustersList || !clustersList.length) return;

      clustersLayer = L.layerGroup();
      clustersList.forEach(function(c) {
        if (!c || !isValidCoord(Number(c.centerLatitude), Number(c.centerLongitude))) return;
        var radius = Math.min(600, 150 + ((c.pointCount || 2) - 2) * 50);
        var sev = Number(c.avgSeverity || 3);
        var color = sev >= 3.5 ? '#EF4444' : (sev >= 2.5 ? '#F59E0B' : '#10B981');

        var circle = L.circle([Number(c.centerLatitude), Number(c.centerLongitude)], {
          radius: radius,
          color: color,
          fillColor: color,
          fillOpacity: 0.35,
          weight: 2
        });

        circle.bindTooltip('<b>Hazard Hotspot</b><br/>' + (c.pointCount || 1) + ' reports (Avg Severity ' + sev + ')', {
          permanent: false,
          direction: 'top'
        });

        clustersLayer.addLayer(circle);
      });
      clustersLayer.addTo(map);
    };

    function startMap() {
      if (document.readyState === 'complete' || document.readyState === 'interactive') {
        initMap();
      } else {
        window.addEventListener('DOMContentLoaded', initMap);
        window.addEventListener('load', initMap);
      }
    }
    startMap();
    setTimeout(startMap, 300);
  </script>
</body>
</html>`;
};

export const OpenMapView = forwardRef<OpenMapViewRef, OpenMapViewProps>(
  (
    {
      center,
      zoom = 15,
      isDark = true,
      mapLayer = 'default',
      showLayerSwitcher = true,
      layerSwitcherTop,
      onLayerChange,
      markers = [],
      clusters = [],
      safePlaces = [],
      polyline,
      polylineColor = '#4F46E5',
      polylineDash = false,
      alternatePolylines,
      showCorridorHalo = false,
      corridorHaloColor = '#10B981',
      tilt3D = false,
      onMarkerPress,
      onMapPress,
      onPoiPress,
      onOfflineCached,
      style,
    },
    ref,
  ) => {
    const webViewRef = useRef<any>(null);
    const [isMapLoaded, setIsMapLoaded] = useState(false);
    const isMapLoadedRef = useRef(false);
    const pendingRecenterRef = useRef<{
      latitude: number;
      longitude: number;
      zoom?: number;
    } | null>(null);
    const [activeLayer, setActiveLayer] = useState<MapLayerType>(mapLayer);
    const [isLayerMenuOpen, setIsLayerMenuOpen] = useState(false);
    const [mapLoadError, setMapLoadError] = useState(false);
    const [webViewKey, setWebViewKey] = useState(0);
    const remoteStyleRef = useRef<{ light?: string; dark?: string } | null>(
      null,
    );

    // MAP-1: Best-effort fetch of remote map style URLs from /api/geo/config
    useEffect(() => {
      let cancelled = false;
      apiClient
        .get<{
          success: boolean;
          styleUrl?: string;
          darkStyleUrl?: string;
        }>('/geo/config', { timeout: 6000 })
        .then(res => {
          if (cancelled) return;
          const light = res.data?.styleUrl;
          const dark = res.data?.darkStyleUrl;
          if (
            (typeof light === 'string' && light.startsWith('https://')) ||
            (typeof dark === 'string' && dark.startsWith('https://'))
          ) {
            remoteStyleRef.current = { light, dark };
            webViewRef.current?.injectJavaScript(
              `if (window.setRemoteStyleUrls) { window.setRemoteStyleUrls(${JSON.stringify(light || '')}, ${JSON.stringify(dark || '')}); }; true;`,
            );
          }
        })
        .catch(() => {
          // Keep OpenFreeMap defaults silently
        });
      return () => {
        cancelled = true;
      };
    }, []);

    useImperativeHandle(ref, () => ({
      recenter: (latitude: number, longitude: number, newZoom?: number) => {
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
        const targetZoom = newZoom || zoom;
        if (!isMapLoadedRef.current) {
          pendingRecenterRef.current = {
            latitude,
            longitude,
            zoom: targetZoom,
          };
          return;
        }
        const script = `if (window.recenterMap) { window.recenterMap(${JSON.stringify(latitude)}, ${JSON.stringify(longitude)}, ${JSON.stringify(targetZoom)}); }; true;`;
        webViewRef.current?.injectJavaScript(script);
      },
      zoomIn: () => {
        const script = `if (window.zoomIn) { window.zoomIn(); }; true;`;
        webViewRef.current?.injectJavaScript(script);
      },
      zoomOut: () => {
        const script = `if (window.zoomOut) { window.zoomOut(); }; true;`;
        webViewRef.current?.injectJavaScript(script);
      },
      cache10km: (latitude: number, longitude: number) => {
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
        const script = `if (window.cacheSurrounding10km) { window.cacheSurrounding10km(${JSON.stringify(latitude)}, ${JSON.stringify(longitude)}); }; true;`;
        webViewRef.current?.injectJavaScript(script);
      },
      setMapLayer: (layer: MapLayerType) => {
        switchLayer(layer);
      },
      set3DTilt: (enabled: boolean) => {
        const script = `if (window.set3DTilt) { window.set3DTilt(${JSON.stringify(Boolean(enabled))}); }; true;`;
        webViewRef.current?.injectJavaScript(script);
      },
      setSafePlaces: (places: SafePlaceMarkerItem[]) => {
        const script = `if (window.setSafePlaces) { window.setSafePlaces(${JSON.stringify(places || [])}); }; true;`;
        webViewRef.current?.injectJavaScript(script);
      },
    }));

    const switchLayer = (layer: MapLayerType) => {
      setActiveLayer(layer);
      onLayerChange?.(layer);
      const script = `if (window.setMapLayer) { window.setMapLayer(${JSON.stringify(layer)}); }; true;`;
      webViewRef.current?.injectJavaScript(script);
    };

    // Prop-driven layer changes
    useEffect(() => {
      if (mapLayer && mapLayer !== activeLayer) {
        switchLayer(mapLayer);
      }
    }, [mapLayer]);

    // Send markers update to WebView whenever markers prop changes
    useEffect(() => {
      if (!isMapLoaded) return;
      const script = `if (window.renderMarkers) { window.renderMarkers(${JSON.stringify(markers)}); }; true;`;
      webViewRef.current?.injectJavaScript(script);
    }, [markers, isMapLoaded]);

    // Send clusters update whenever clusters prop changes
    useEffect(() => {
      if (!isMapLoaded) return;
      const script = `if (window.renderClusters) { window.renderClusters(${JSON.stringify(clusters || [])}); }; true;`;
      webViewRef.current?.injectJavaScript(script);
    }, [clusters, isMapLoaded]);

    // Send safe places / verified safe stops overlay update
    useEffect(() => {
      if (!isMapLoaded) return;
      const script = `if (window.setSafePlaces) { window.setSafePlaces(${JSON.stringify(safePlaces || [])}); }; true;`;
      webViewRef.current?.injectJavaScript(script);
    }, [safePlaces, isMapLoaded]);

    // Send alternate route polylines behind active route
    useEffect(() => {
      if (!isMapLoaded) return;
      const script = `if (window.renderAlternatePolylines) { window.renderAlternatePolylines(${JSON.stringify(alternatePolylines || [])}); }; true;`;
      webViewRef.current?.injectJavaScript(script);
    }, [alternatePolylines, isMapLoaded]);

    // Send polyline update whenever polyline changes
    useEffect(() => {
      if (!isMapLoaded) return;
      const script = `if (window.renderPolyline) { window.renderPolyline(${JSON.stringify(polyline || [])}, ${JSON.stringify(polylineColor)}, ${JSON.stringify(Boolean(polylineDash))}, ${JSON.stringify(Boolean(showCorridorHalo))}, ${JSON.stringify(corridorHaloColor)}); }; true;`;
      webViewRef.current?.injectJavaScript(script);
    }, [
      polyline,
      polylineColor,
      polylineDash,
      showCorridorHalo,
      corridorHaloColor,
      isMapLoaded,
    ]);

    // Send 3D tilt update whenever tilt3D changes
    useEffect(() => {
      if (!isMapLoaded) return;
      const script = `if (window.set3DTilt) { window.set3DTilt(${Boolean(tilt3D)}); }; true;`;
      webViewRef.current?.injectJavaScript(script);
    }, [tilt3D, isMapLoaded]);

    // Send theme update whenever isDark changes
    useEffect(() => {
      if (!isMapLoaded) return;
      const script = `if (window.updateMapTheme) { window.updateMapTheme(${isDark}); }; true;`;
      webViewRef.current?.injectJavaScript(script);
    }, [isDark, isMapLoaded]);

    const initialHtmlRef = useRef<string>(
      generateHtml(center, zoom, isDark, activeLayer),
    );
    const currentCenterRef = useRef(center);
    currentCenterRef.current = center;

    const prevCenterRef = useRef<{ lat: number; lng: number }>({
      lat: center.latitude,
      lng: center.longitude,
    });

    // Smoothly pan map on center GPS coordinate updates without reloading the WebView
    useEffect(() => {
      if (!isMapLoaded) return;
      const latDiff = Math.abs(prevCenterRef.current.lat - center.latitude);
      const lngDiff = Math.abs(prevCenterRef.current.lng - center.longitude);
      if (latDiff > 0.00003 || lngDiff > 0.00003) {
        prevCenterRef.current = { lat: center.latitude, lng: center.longitude };
        const script = `if (window.recenterMap) { window.recenterMap(${center.latitude}, ${center.longitude}, ${zoom}); }; true;`;
        webViewRef.current?.injectJavaScript(script);
      }
    }, [center.latitude, center.longitude, zoom, isMapLoaded]);

    const handleMessage = (event: { nativeEvent: { data: string } }) => {
      try {
        const data = JSON.parse(event.nativeEvent.data);
        if (data.type === 'mapReady') {
          isMapLoadedRef.current = true;
          setIsMapLoaded(true);
          setMapLoadError(false);
          const pending = pendingRecenterRef.current;
          pendingRecenterRef.current = null;
          const c = pending
            ? { latitude: pending.latitude, longitude: pending.longitude }
            : currentCenterRef.current;
          const initZoom = pending?.zoom || zoom;
          prevCenterRef.current = { lat: c.latitude, lng: c.longitude };
          const initScript = `
            if (window.invalidateMapSize) { window.invalidateMapSize(); }
            if (window.recenterMap) { window.recenterMap(${JSON.stringify(c.latitude)}, ${JSON.stringify(c.longitude)}, ${JSON.stringify(initZoom)}); }
            if (window.renderMarkers) { window.renderMarkers(${JSON.stringify(markers)}); }
            if (window.renderClusters) { window.renderClusters(${JSON.stringify(clusters || [])}); }
            if (window.setSafePlaces) { window.setSafePlaces(${JSON.stringify(safePlaces || [])}); }
            if (window.setRemoteStyleUrls && ${JSON.stringify(Boolean(remoteStyleRef.current))}) { window.setRemoteStyleUrls(${JSON.stringify(remoteStyleRef.current?.light || '')}, ${JSON.stringify(remoteStyleRef.current?.dark || '')}); }
            if (window.renderAlternatePolylines) { window.renderAlternatePolylines(${JSON.stringify(alternatePolylines || [])}); }
            if (window.renderPolyline) { window.renderPolyline(${JSON.stringify(polyline || [])}, ${JSON.stringify(polylineColor)}, ${JSON.stringify(Boolean(polylineDash))}, ${JSON.stringify(Boolean(showCorridorHalo))}, ${JSON.stringify(corridorHaloColor)}); }
            if (window.set3DTilt) { window.set3DTilt(${JSON.stringify(Boolean(tilt3D))}); }
            if (window.updateMapTheme) { window.updateMapTheme(${JSON.stringify(Boolean(isDark))}); }
            if (window.setMapLayer) { window.setMapLayer(${JSON.stringify(activeLayer)}); }
            true;
          `;
          webViewRef.current?.injectJavaScript(initScript);
        } else if (data.type === 'markerPress' && onMarkerPress) {
          onMarkerPress(data.markerId);
        } else if (data.type === 'mapPress' && onMapPress) {
          onMapPress(data.coordinate);
        } else if (data.type === 'poiPress' && onPoiPress && data.poi) {
          onPoiPress(data.poi);
        } else if (data.type === 'offlineCacheComplete' && onOfflineCached) {
          onOfflineCached(data.tileCount);
        } else if (data.type === 'error') {
          console.warn('[OpenMapView Web Error]:', data.message);
        }
      } catch {
        // Ignore JSON parse errors
      }
    };

    const handleLayout = () => {
      if (isMapLoaded) {
        webViewRef.current?.injectJavaScript(
          'if (window.invalidateMapSize) { window.invalidateMapSize(); }; true;',
        );
      }
    };

    return (
      <View style={[styles.container, style]} onLayout={handleLayout}>
        <WebView
          key={webViewKey}
          ref={webViewRef}
          originWhitelist={['*']}
          onShouldStartLoadWithRequest={req => {
            const url = (req?.url || '').trim();
            if (!url || url === 'about:blank' || /^data:/i.test(url)) {
              return true;
            }
            if (
              /^(https?:\/\/|tel:|mailto:|sms:|smsto:|geo:|intent:)/i.test(url)
            ) {
              Linking.openURL(url).catch(() => {});
              return false;
            }
            return false;
          }}
          source={{
            html: initialHtmlRef.current,
          }}
          style={styles.webView}
          javaScriptEnabled={true}
          domStorageEnabled={true}
          cacheEnabled={true}
          mixedContentMode="never"
          allowFileAccess={false}
          allowUniversalAccessFromFileURLs={false}
          androidLayerType="hardware"
          scalesPageToFit={false}
          scrollEnabled={false}
          overScrollMode="never"
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
          onLoadEnd={() => {
            webViewRef.current?.injectJavaScript(
              'if (window.invalidateMapSize) { window.invalidateMapSize(); }; true;',
            );
          }}
          onRenderProcessGone={() => {
            isMapLoadedRef.current = false;
            setIsMapLoaded(false);
            setWebViewKey(k => k + 1);
          }}
          onError={() => {
            isMapLoadedRef.current = false;
            setIsMapLoaded(false);
            setMapLoadError(true);
          }}
          onMessage={handleMessage}
        />

        {mapLoadError && (
          <View
            style={[
              styles.loadingContainer,
              {
                backgroundColor: isDark ? '#0B1120' : '#F8FAFC',
                paddingHorizontal: 24,
                gap: 12,
                zIndex: 1000,
              },
            ]}
          >
            <Feather name="wifi-off" size={32} color="#EF4444" />
            <Text
              style={{
                color: isDark ? '#F8FAFC' : '#0F172A',
                fontSize: 15,
                fontWeight: '800',
                textAlign: 'center',
              }}
            >
              Map Failed to Load
            </Text>
            <Text
              style={{
                color: isDark ? '#94A3B8' : '#475569',
                fontSize: 12.5,
                textAlign: 'center',
              }}
            >
              Check your internet connection and retry loading the map tiles.
            </Text>
            <TouchableOpacity
              style={{
                backgroundColor: '#4F46E5',
                paddingHorizontal: 18,
                paddingVertical: 10,
                borderRadius: 12,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
              }}
              onPress={() => {
                setMapLoadError(false);
                isMapLoadedRef.current = false;
                setIsMapLoaded(false);
                setWebViewKey(k => k + 1);
              }}
            >
              <Feather name="refresh-cw" size={14} color="#FFFFFF" />
              <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 13 }}>
                Retry Map
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Floating Layer Switcher (Satellite / Street / Default) */}
        {showLayerSwitcher && (
          <View
            style={[
              styles.layerSwitcherContainer,
              { top: layerSwitcherTop ?? 14 },
            ]}
          >
            {isLayerMenuOpen ? (
              <View style={styles.layerExpandedMenu}>
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    borderBottomWidth: 1,
                    borderBottomColor: 'rgba(255, 255, 255, 0.1)',
                    marginBottom: 4,
                  }}
                >
                  <Text
                    style={{
                      color: '#94A3B8',
                      fontSize: 10,
                      fontWeight: '800',
                      letterSpacing: 0.5,
                    }}
                  >
                    MAP STYLE
                  </Text>
                  <TouchableOpacity
                    onPress={() => setIsLayerMenuOpen(false)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Feather name="x" size={14} color="#94A3B8" />
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  style={[
                    styles.layerOptionBtn,
                    activeLayer === 'default' && styles.layerOptionBtnActive,
                  ]}
                  onPress={() => {
                    switchLayer('default');
                    setIsLayerMenuOpen(false);
                  }}
                  activeOpacity={0.8}
                >
                  <Feather
                    name="zap"
                    size={14}
                    color="#F59E0B"
                    style={{ marginRight: 8 }}
                  />
                  <Text
                    style={[
                      styles.layerOptionText,
                      activeLayer === 'default' && styles.layerOptionTextActive,
                    ]}
                  >
                    {isDark ? 'Dark Matrix' : 'Default'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.layerOptionBtn,
                    activeLayer === 'tactical' && styles.layerOptionBtnActive,
                  ]}
                  onPress={() => {
                    switchLayer('tactical');
                    setIsLayerMenuOpen(false);
                  }}
                  activeOpacity={0.8}
                >
                  <Feather
                    name="shield"
                    size={14}
                    color="#10B981"
                    style={{ marginRight: 8 }}
                  />
                  <Text
                    style={[
                      styles.layerOptionText,
                      activeLayer === 'tactical' &&
                        styles.layerOptionTextActive,
                    ]}
                  >
                    Tactical Gray
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.layerOptionBtn,
                    activeLayer === 'satellite' && styles.layerOptionBtnActive,
                  ]}
                  onPress={() => {
                    switchLayer('satellite');
                    setIsLayerMenuOpen(false);
                  }}
                  activeOpacity={0.8}
                >
                  <Feather
                    name="globe"
                    size={14}
                    color="#38BDF8"
                    style={{ marginRight: 8 }}
                  />
                  <Text
                    style={[
                      styles.layerOptionText,
                      activeLayer === 'satellite' &&
                        styles.layerOptionTextActive,
                    ]}
                  >
                    Satellite
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.layerOptionBtn,
                    activeLayer === 'street' && styles.layerOptionBtnActive,
                  ]}
                  onPress={() => {
                    switchLayer('street');
                    setIsLayerMenuOpen(false);
                  }}
                  activeOpacity={0.8}
                >
                  <Feather
                    name="map"
                    size={14}
                    color="#6366F1"
                    style={{ marginRight: 8 }}
                  />
                  <Text
                    style={[
                      styles.layerOptionText,
                      activeLayer === 'street' && styles.layerOptionTextActive,
                    ]}
                  >
                    Street Map
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.layerFab}
                onPress={() => setIsLayerMenuOpen(true)}
                activeOpacity={0.85}
              >
                <Feather
                  name={
                    activeLayer === 'satellite'
                      ? 'globe'
                      : activeLayer === 'street'
                        ? 'map'
                        : activeLayer === 'tactical'
                          ? 'shield'
                          : 'zap'
                  }
                  size={16}
                  color="#FFFFFF"
                  style={{ marginRight: 6 }}
                />
                <Text style={styles.layerFabLabel}>
                  {activeLayer === 'satellite'
                    ? 'Satellite'
                    : activeLayer === 'street'
                      ? 'Street'
                      : activeLayer === 'tactical'
                        ? 'Tactical'
                        : isDark
                          ? 'Dark Matrix'
                          : 'Light Street'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    );
  },
);

const styles = StyleSheet.create({
  container: {
    flex: 1,
    position: 'relative',
    overflow: 'hidden',
  },
  webView: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  loadingContainer: {
    ...(StyleSheet.absoluteFill as object),
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0B1120',
  },
  layerSwitcherContainer: {
    position: 'absolute',
    right: 14,
    zIndex: 999,
  },
  layerFab: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.88)',
    paddingVertical: 7,
    paddingHorizontal: 11,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 8,
  },
  layerFabIcon: {
    fontSize: 16,
    marginRight: 5,
  },
  layerFabLabel: {
    color: '#F8FAFC',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  layerExpandedMenu: {
    flexDirection: 'column',
    alignItems: 'stretch',
    backgroundColor: 'rgba(15, 23, 42, 0.96)',
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.45,
    shadowRadius: 10,
    elevation: 12,
    minWidth: 140,
  },
  layerOptionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 12,
    marginVertical: 2,
  },
  layerOptionBtnActive: {
    backgroundColor: '#4F46E5',
    shadowColor: '#4F46E5',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.4,
    shadowRadius: 4,
    elevation: 4,
  },
  layerOptionIcon: {
    fontSize: 14,
    marginRight: 4,
  },
  layerOptionText: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '600',
  },
  layerOptionTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  layerCloseBtn: {
    paddingHorizontal: 8,
    paddingVertical: 6,
    marginLeft: 2,
  },
  layerCloseText: {
    color: '#94A3B8',
    fontSize: 14,
    fontWeight: '700',
  },
});

export default OpenMapView;
