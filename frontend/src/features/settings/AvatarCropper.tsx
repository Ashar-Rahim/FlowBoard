/**
 * Square avatar crop: drag (or use the arrow keys) to position, slider to zoom. Produces a
 * 512×512 JPEG, so big phone photos upload small and every avatar has the same shape.
 */
import { Minus, Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const VIEW = 256; // on-screen crop size, px
const OUT = 512; // output size, px

interface Props {
  file: File;
  saving: boolean;
  onCancel: () => void;
  onCrop: (blob: Blob) => void;
}

export function AvatarCropper({ file, saving, onCancel, onCrop }: Props) {
  const [url] = useState(() => URL.createObjectURL(file));
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  // Smallest scale at which the image covers the square; zoom multiplies it.
  const base = img ? Math.max(VIEW / img.naturalWidth, VIEW / img.naturalHeight) : 1;
  const scale = base * zoom;
  const w = (img?.naturalWidth ?? VIEW) * scale;
  const h = (img?.naturalHeight ?? VIEW) * scale;

  const clamp = useCallback((p: { x: number; y: number }, width = w, height = h) => ({ x: Math.min(0, Math.max(VIEW - width, p.x)), y: Math.min(0, Math.max(VIEW - height, p.y)) }), [w, h]);

  useEffect(() => {
    const image = new Image();
    image.onload = () => {
      setImg(image);
      const s = Math.max(VIEW / image.naturalWidth, VIEW / image.naturalHeight);
      setPos({ x: (VIEW - image.naturalWidth * s) / 2, y: (VIEW - image.naturalHeight * s) / 2 });
    };
    image.onerror = () => setError('That file couldn’t be read as an image.');
    image.src = url;
  }, [url]);

  const setZoomAround = (next: number) => {
    if (!img) return;
    const z = Math.min(3, Math.max(1, next));
    const nextScale = base * z;
    // Keep the point under the centre of the square where it is.
    const cx = (VIEW / 2 - pos.x) / scale;
    const cy = (VIEW / 2 - pos.y) / scale;
    setZoom(z);
    setPos(clamp({ x: VIEW / 2 - cx * nextScale, y: VIEW / 2 - cy * nextScale }, img.naturalWidth * nextScale, img.naturalHeight * nextScale));
  };

  const onPointerDown = (e: PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y };
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (d) setPos(clamp({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y }));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 20 : 5;
    const moves: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    const m = moves[e.key];
    if (m) {
      e.preventDefault();
      setPos((p) => clamp({ x: p.x + m[0], y: p.y + m[1] }));
    } else if (e.key === '+' || e.key === '=') setZoomAround(zoom + 0.1);
    else if (e.key === '-') setZoomAround(zoom - 0.1);
  };

  const crop = () => {
    if (!img) return;
    const canvas = document.createElement('canvas');
    canvas.width = OUT;
    canvas.height = OUT;
    const ctx = canvas.getContext('2d');
    if (!ctx) return onCrop(file); // no canvas (very old browser): upload as is, the server resizes
    const k = OUT / VIEW;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, OUT, OUT);
    ctx.drawImage(img, pos.x * k, pos.y * k, w * k, h * k);
    canvas.toBlob((blob) => onCrop(blob ?? file), 'image/jpeg', 0.9);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onCancel()}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Crop your photo</DialogTitle>
          <DialogDescription>Drag to position it, and zoom to fit. Arrow keys work too.</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col items-center gap-4">
          {error ? (
            <p role="alert" className="text-sm text-danger-text">
              {error}
            </p>
          ) : (
            <div
              role="img"
              aria-label="Photo crop area. Use the arrow keys to move the photo, plus and minus to zoom."
              tabIndex={0}
              onKeyDown={onKeyDown}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={() => (drag.current = null)}
              onPointerCancel={() => (drag.current = null)}
              className="relative cursor-grab touch-none select-none overflow-hidden rounded-lg bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
              style={{ width: VIEW, height: VIEW }}
            >
              {img && <img src={url} alt="" draggable={false} className="absolute max-w-none" style={{ left: pos.x, top: pos.y, width: w, height: h }} />}
              {/* The circle the avatar will show; corners are dimmed. */}
              <div className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_9999px_rgb(0_0_0/0.45)] ring-2 ring-white/80" aria-hidden />
            </div>
          )}
          <div className="flex w-full items-center gap-2">
            <Button variant="ghost" size="icon-sm" aria-label="Zoom out" onClick={() => setZoomAround(zoom - 0.2)} disabled={!img || zoom <= 1}>
              <Minus />
            </Button>
            <input
              type="range"
              min={1}
              max={3}
              step={0.01}
              value={zoom}
              onChange={(e) => setZoomAround(Number(e.target.value))}
              aria-label="Zoom"
              disabled={!img}
              className="flex-1 accent-brand-600"
            />
            <Button variant="ghost" size="icon-sm" aria-label="Zoom in" onClick={() => setZoomAround(zoom + 0.2)} disabled={!img || zoom >= 3}>
              <Plus />
            </Button>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={crop} loading={saving} disabled={!img}>
            Save photo
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
