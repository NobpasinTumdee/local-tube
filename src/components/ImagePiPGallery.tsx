import { useEffect, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, RotateCcw, X } from 'lucide-react';
import { useStore } from '../store/useStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { useImagePiPStore, removeImageFromPiP } from '../hooks/useImagePiP';
import ZoomableImage, { MAX_ZOOM, MIN_ZOOM, type ZoomableImageHandle } from './ZoomableImage';

/* ─────────────────────────────────────────────────────────────
 *  IMAGE PiP GALLERY
 * ─────────────────────────────────────────────────────────────
 *  What PiPStage renders into the always-on-top window when its content is
 *  'images': one tile per popped-out image, side by side, each zoomable and
 *  pannable on its own so details can be lined up for comparison.
 *
 *  Up to three sit in a single row (the natural "compare" arrangement);
 *  more than that wrap onto a second row.
 * ───────────────────────────────────────────────────────────── */

export default function ImagePiPGallery() {
  const ids = useImagePiPStore((s) => s.ids);
  /*
   * The privacy screen is portalled into the main document only, so on its
   * own it would blank the app while these images kept floating on top of
   * every other window — the one place a panic key most needs to reach.
   * Covered rather than unmounted, so zoom and pan survive coming back.
   */
  const stealth = useSettingsStore((s) => s.isStealthActive);

  const cols = ids.length <= 3 ? Math.max(1, ids.length) : Math.ceil(ids.length / 2);

  return (
    <div className="relative min-h-0 flex-1 bg-black">
      <div
        className="grid h-full w-full gap-px bg-white/10"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: 'minmax(0, 1fr)' }}
      >
        {ids.map((id) => (
          <Tile key={id} id={id} />
        ))}
      </div>
      {stealth && <div className="absolute inset-0 z-50 bg-black" />}
    </div>
  );
}

function Tile({ id }: { id: string }) {
  const entry = useStore((s) => s.videos.find((v) => v.id === id));
  const zoomRef = useRef<ZoomableImageHandle>(null);
  const [scale, setScale] = useState(1);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  /*
   * Each tile owns its blob URL and revokes it when the tile goes away. The
   * URL is minted in the main window's realm, which the popout shares, so
   * it resolves there without any hand-off.
   */
  useEffect(() => {
    if (!entry) {
      /* The library was re-scanned and this file is no longer in it. */
      removeImageFromPiP(id);
      return;
    }
    let cancelled = false;
    let created: string | undefined;
    setFailed(false);
    entry.handle
      .getFile()
      .then((file) => {
        if (cancelled) return;
        created = URL.createObjectURL(file);
        setUrl(created);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      setUrl(null);
      if (created) URL.revokeObjectURL(created);
    };
  }, [entry, id]);

  if (!entry) return null;

  return (
    <div className="group/tile relative min-h-0 min-w-0 overflow-hidden bg-black">
      {url ? (
        <ZoomableImage ref={zoomRef} src={url} alt={entry.title} onScaleChange={setScale} />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-xs text-white/40">
          {failed ? 'Could not load image.' : (
            <span className="h-6 w-6 animate-spin rounded-full border-2 border-white/10 border-t-white/50" />
          )}
        </div>
      )}

      {/* Controls stay out of the way until the tile is hovered. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-1 bg-gradient-to-b from-black/80 to-transparent px-2 pb-6 pt-1.5 opacity-0 transition-opacity duration-150 group-hover/tile:opacity-100">
        <p className="min-w-0 flex-1 truncate text-[11px] font-medium text-white/85" title={entry.title}>
          {entry.title}
        </p>
        <span className="shrink-0 text-[10px] tabular-nums text-white/50">{Math.round(scale * 100)}%</span>
        <TileBtn label="Zoom out" disabled={scale <= MIN_ZOOM} onClick={() => zoomRef.current?.zoomOut()}>
          <ZoomOut className="h-3.5 w-3.5" />
        </TileBtn>
        <TileBtn label="Zoom in" disabled={scale >= MAX_ZOOM} onClick={() => zoomRef.current?.zoomIn()}>
          <ZoomIn className="h-3.5 w-3.5" />
        </TileBtn>
        <TileBtn label="Reset zoom" disabled={scale <= MIN_ZOOM} onClick={() => zoomRef.current?.reset()}>
          <RotateCcw className="h-3.5 w-3.5" />
        </TileBtn>
        <TileBtn label="Close this image" onClick={() => removeImageFromPiP(id)}>
          <X className="h-3.5 w-3.5" />
        </TileBtn>
      </div>
    </div>
  );
}

function TileBtn({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="pointer-events-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-black/55 text-white/85 transition hover:bg-black/85 hover:text-white disabled:opacity-35"
    >
      {children}
    </button>
  );
}
