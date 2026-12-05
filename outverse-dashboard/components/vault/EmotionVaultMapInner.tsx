'use client';

import { useEffect, useMemo, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Circle, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { formatBottleTimeLeft } from '@/utils/bottleTime';
import 'leaflet/dist/leaflet.css';
import MapZoomBridgeInner from './MapZoomBridgeInner';
import type { VaultMapStyle } from '@/lib/vaultMapStyle';
import type { RegionMood } from '@/lib/vaultRegionMood';

export type VaultMapMarker = {
  id: number | string;
  lat: number;
  lng: number;
  color: string;
  emoji: string;
  label?: string;
  expiresAt?: string;
  isMine?: boolean;
  message?: string | null;
  senderName?: string | null;
  emotion?: string;
};

function bottleDivIcon(emoji: string, color: string, cosmic: boolean, isMine: boolean) {
  const mine = isMine ? ' vault-bottle-pin--mine' : '';
  return L.divIcon({
    className: 'vault-bottle-pin-wrapper',
    html: `<div class="vault-bottle-pin${cosmic ? ' vault-bottle-pin--cosmic' : ''}${mine}" style="--pin-color:${color}"><span class="vault-bottle-pin__ring"></span><span class="vault-bottle-pin__emoji">${emoji}</span></div>`,
    iconSize: [44, 44],
    iconAnchor: [22, 22],
  });
}

function pickDivIcon() {
  return L.divIcon({
    className: 'vault-bottle-pin-wrapper',
    html: `<div class="vault-pick-pin"><span>📍</span></div>`,
    iconSize: [36, 36],
    iconAnchor: [18, 36],
  });
}

type FlyTarget = { lat: number; lng: number; zoom: number } | null;

function MapFlyTo({ target }: { target: FlyTarget }) {
  const map = useMap();
  useEffect(() => {
    if (!target) return;
    map.flyTo([target.lat, target.lng], target.zoom, { duration: 1.1 });
  }, [target, map]);
  return null;
}

function FitBoundsOnMarkers({ markers }: { markers: VaultMapMarker[] }) {
  const map = useMap();
  const key = markers.map((m) => m.id).join(',');
  const fittedKey = useRef<string | null>(null);
  useEffect(() => {
    if (markers.length === 0) return;
    if (fittedKey.current === key) return;
    if (markers.length === 1) {
      map.setView([markers[0].lat, markers[0].lng], 5);
    } else {
      const bounds = L.latLngBounds(markers.map((m) => [m.lat, m.lng]));
      const span = Math.max(
        Math.abs(bounds.getNorth() - bounds.getSouth()),
        Math.abs(bounds.getEast() - bounds.getWest()),
      );
      map.fitBounds(bounds.pad(0.2), { maxZoom: span > 40 ? 3 : span > 10 ? 5 : 12 });
    }
    fittedKey.current = key;
  }, [key, markers, map]);
  return null;
}

function MapClickPicker({
  enabled,
  onPick,
}: {
  enabled: boolean;
  onPick?: (lat: number, lng: number) => void;
}) {
  useMapEvents({
    click(e) {
      if (!enabled || !onPick) return;
      onPick(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

function BottleMapMarker({ marker: m, cosmic }: { marker: VaultMapMarker; cosmic: boolean }) {
  const isMine = !!m.isMine;
  const icon = useMemo(
    () => bottleDivIcon(m.emoji, m.color, cosmic, isMine),
    [m.emoji, m.color, cosmic, isMine],
  );
  const timeLeft = m.expiresAt ? formatBottleTimeLeft(m.expiresAt) : null;
  const hasMessage = !!m.message && m.message.trim().length > 0;

  return (
    <Marker position={[m.lat, m.lng]} icon={icon}>
      <Popup className={`vault-map-popup${cosmic ? ' vault-map-popup--cosmic' : ''}`}>
        <div className="vault-map-popup-inner">
          {isMine && (
            <span
              className="inline-block text-[10px] font-bold px-2 py-0.5 rounded-full mb-1"
              style={{ background: 'rgba(124,58,237,0.2)', color: '#7C3AED' }}
            >
              Your bottle
            </span>
          )}
          <div className="text-lg leading-none mb-1">{m.emoji} 🍶</div>
          <strong>{m.label || 'Mood'}</strong>
          {hasMessage && (
            <p className="text-sm mt-2 leading-relaxed max-w-[220px] whitespace-pre-wrap">
              {m.message}
            </p>
          )}
          {timeLeft && (
            <p className="vault-map-popup-ttl text-xs mt-2 opacity-80">
              Vanishes in {timeLeft}
            </p>
          )}
          <p className="text-[10px] mt-2 opacity-60">Anonymous traveler</p>        </div>
      </Popup>
    </Marker>
  );
}

function RegionMoodLayer({ regions }: { regions: RegionMood[] }) {
  if (!regions.length) return null;
  return (
    <>
      {regions.map((r) => (
        <Circle
          key={r.id}
          center={[r.lat, r.lng]}
          radius={Math.min(1800, 700 + r.count * 180)}
          pathOptions={{
            color: r.color,
            fillColor: r.color,
            fillOpacity: 0.18,
            weight: 2,
            opacity: 0.55,
          }}
        >
          <Popup>
            <div className="text-sm">
              <div className="text-base mb-1">
                {r.emoji} <strong>This area feels {r.label}</strong>
              </div>
              <p className="opacity-80">
                {r.count} drifting {r.count === 1 ? 'bottle' : 'bottles'} nearby
              </p>
            </div>
          </Popup>
        </Circle>
      ))}
    </>
  );
}

type Props = {
  markers: VaultMapMarker[];
  regions?: RegionMood[];
  variant: 'light' | 'dark';
  mapStyle: VaultMapStyle;
  flyTarget: FlyTarget;
  className?: string;
  onMapReady?: (map: L.Map) => void;
  pickMode?: boolean;
  onPickLocation?: (lat: number, lng: number) => void;
  pickPreview?: { lat: number; lng: number } | null;
};

function tileFor(mapStyle: VaultMapStyle) {
  void mapStyle;
  // CARTO retired anonymous (key-free) access to basemaps.cartocdn.com, so
  // both styles use the standard OSM tile server now — the cosmic look is
  // already produced by the CSS filter on .leaflet-tile-pane (globals.css),
  // not by a separate dark tile source.
  return {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  };
}

export default function EmotionVaultMapInner({
  markers,
  regions = [],
  variant,
  mapStyle,
  flyTarget,
  className = '',
  onMapReady,
  pickMode = false,
  onPickLocation,
  pickPreview = null,
}: Props) {
  void variant;
  const defaultCenter: [number, number] = markers.length
    ? [markers[0].lat, markers[0].lng]
    : [1.31, 103.92];
  const defaultZoom = markers.length ? 12 : 3;

  const tile = useMemo(() => tileFor(mapStyle), [mapStyle]);
  const cosmic = mapStyle === 'cosmic';
  const pickIcon = useMemo(() => pickDivIcon(), []);

  return (
    <MapContainer
      center={defaultCenter}
      zoom={defaultZoom}
      className={`vault-leaflet-map vault-leaflet-map--${mapStyle} ${className}${pickMode ? ' vault-leaflet-map--picking' : ''}`}
      scrollWheelZoom
      zoomControl={false}
    >
      <TileLayer key={mapStyle} url={tile.url} attribution={tile.attribution} />
      {onMapReady && <MapZoomBridgeInner onMap={(m) => onMapReady(m as L.Map)} />}
      <FitBoundsOnMarkers markers={markers} />
      <MapFlyTo target={flyTarget} />
      <MapClickPicker enabled={pickMode} onPick={onPickLocation} />
      <RegionMoodLayer regions={regions} />
      {markers.map((m) => (
        <BottleMapMarker key={m.id} marker={m} cosmic={cosmic} />
      ))}
      {pickPreview && (
        <Marker position={[pickPreview.lat, pickPreview.lng]} icon={pickIcon} />
      )}
    </MapContainer>
  );
}
