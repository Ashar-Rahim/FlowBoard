import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { MapPin } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { MapContainer, Marker, Popup, TileLayer, useMap } from 'react-leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import type { Card } from '@/api/types';
import { EmptyState } from '@/components/ui/empty-state';
import { DUE_STYLES, dueStatus } from '@/features/board/card-utils';
import { useBoardStore } from '@/features/board/store';
import { isLabelColor } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { useOpenCard, useVisibleCards } from './shared';

/** OpenStreetMap tiles by default; point VITE_MAP_TILES_URL at your own provider for production traffic. */
const TILES = (import.meta.env.VITE_MAP_TILES_URL as string | undefined) || 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/** A token-coloured pin (Leaflet's default image icons don't survive bundling). */
function pin(color: string) {
  const c = isLabelColor(color) ? color : 'blue';
  return L.divIcon({
    className: '',
    iconSize: [28, 36],
    iconAnchor: [14, 34],
    popupAnchor: [0, -30],
    html: `<svg width="28" height="36" viewBox="0 0 28 36" aria-hidden="true"><path d="M14 35C14 35 26 21.5 26 13A12 12 0 0 0 2 13C2 21.5 14 35 14 35Z" style="fill:rgb(var(--label-${c}-solid));stroke:rgb(var(--surface));stroke-width:2"/><circle cx="14" cy="13" r="4.5" style="fill:rgb(var(--surface))"/></svg>`,
  });
}

const located = (c: Card) => c.lat !== null && c.lat !== undefined && c.lng !== null && c.lng !== undefined && c.lat !== '' && c.lng !== '';

function FitBounds({ points }: { points: [number, number][] }) {
  const map = useMap();
  const key = points.map((p) => p.join(',')).join(';');
  useEffect(() => {
    if (!points.length) return;
    if (points.length === 1) map.setView(points[0]!, 13);
    else map.fitBounds(L.latLngBounds(points), { padding: [40, 40], maxZoom: 14 });
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

export function MapView() {
  const cards = useVisibleCards();
  const labels = useBoardStore((s) => s.labels);
  const lists = useBoardStore((s) => s.lists);
  const openCard = useOpenCard();
  const placed = useMemo(() => cards.filter(located), [cards]);
  const points = placed.map((c) => [Number(c.lat), Number(c.lng)] as [number, number]);

  if (!placed.length)
    return (
      <div className="grid h-full place-items-center rounded-lg border border-border bg-surface">
        <EmptyState icon={MapPin} title="No cards on the map yet" description="Open a card and choose “Location” to pin it to an address." />
      </div>
    );

  return (
    <div className="relative h-full overflow-hidden rounded-lg border border-border shadow-sm">
      <MapContainer center={points[0]} zoom={11} className="size-full" scrollWheelZoom worldCopyJump>
        <TileLayer url={TILES} attribution={ATTRIBUTION} />
        <FitBounds points={points} />
        <MarkerClusterGroup chunkedLoading showCoverageOnHover={false}>
          {placed.map((c) => {
            const status = dueStatus(c);
            return (
              <Marker key={c.id} position={[Number(c.lat), Number(c.lng)]} icon={pin(labels[c.label_ids[0] ?? '']?.color ?? '')} title={c.title} alt={c.title} keyboard>
                <Popup>
                  <div className="flex w-56 flex-col gap-1.5 font-sans">
                    <div className="text-xs text-muted">{lists[c.list_id]?.title}</div>
                    <div className="text-sm font-semibold text-primary [overflow-wrap:anywhere]">{c.title}</div>
                    {c.location_name && <div className="text-xs text-secondary">{c.location_name}</div>}
                    {status !== 'none' && <span className={cn('w-fit rounded-sm px-1.5 py-0.5 text-xs font-medium', DUE_STYLES[status].className)}>{DUE_STYLES[status].label}</span>}
                    <button type="button" className="mt-1 w-fit text-sm font-medium text-brand-text hover:underline" onClick={() => openCard(c.id)}>
                      Open card →
                    </button>
                  </div>
                </Popup>
              </Marker>
            );
          })}
        </MarkerClusterGroup>
      </MapContainer>
      <div className="pointer-events-none absolute left-14 top-3 z-[400] rounded-md bg-surface/90 px-2.5 py-1 text-xs text-secondary shadow-sm backdrop-blur">
        {placed.length} of {cards.length} cards have a location
      </div>
    </div>
  );
}
