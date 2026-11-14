import { useEffect, useMemo, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, RotateCcw, PictureInPicture2 } from 'lucide-react';
import { useStore } from '../store/useStore';
import { useImagePiP } from '../hooks/useImagePiP';
import { formatSize, formatRelative } from '../utils/format';
import ZoomableImage, { MAX_ZOOM, MIN_ZOOM, type ZoomableImageHandle } from './ZoomableImage';

export default function ImageViewer() {
  const currentImageId = useStore((s) => s.currentImageId);
  const videos = useStore((s) => s.videos);
  const closeImage = useStore((s) => s.closeImage);
  const viewImage = useStore((s) => s.viewImage);

  const image = useMemo(
    () => videos.find((v) => v.id === currentImageId),
    [videos, currentImageId],
  );

  /* sibling images in same playlist for prev/next */
  const siblings = useMemo(
    () => videos.filter((v) => v.mediaType === 'image' && v.playlist === image?.playlist),
    [videos, image],
  );

  const currentIdx = useMemo(
    () => siblings.findIndex((v) => v.id === currentImageId),
    [siblings, currentImageId],
  );

  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  /* zoom / pan lives in ZoomableImage; this only mirrors the factor for the toolbar */
  const zoomRef = useRef<ZoomableImageHandle>(null);
  const [zoom, setZoom] = useState(1);

  /* floating always-on-top window */
  const pip = useImagePiP();
  const meta = useStore((s) => (currentImageId ? s.videoMeta[currentImageId] : undefined));

  /* load blob URL whenever image changes */
  useEffect(() => {
    if (!image) return;
    setLoading(true);
    let url: string | undefined;
    let cancelled = false;
    (async () => {
      try {
        const f = await image.handle.getFile();
        if (cancelled) return;
        url = URL.createObjectURL(f);
        setObjectUrl(url);
      } catch {
        /* falls through to the "Could not load image." state */
      }
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
      setObjectUrl(null);
      setZoom(1);
      if (url) URL.revokeObjectURL(url);
    };
  }, [image]);

  /* keyboard navigation */
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'Escape') { closeImage(); return; }
      if (e.key === 'ArrowRight' && siblings[currentIdx + 1]) viewImage(siblings[currentIdx + 1].id);
      if (e.key === 'ArrowLeft'  && siblings[currentIdx - 1]) viewImage(siblings[currentIdx - 1].id);
      if (e.ctrlKey || e.metaKey || e.altKey) return; // leave the browser's own Ctrl +/-/0 alone
      if (e.key === '+' || e.key === '=') zoomRef.current?.zoomIn();
      if (e.key === '-' || e.key === '_') zoomRef.current?.zoomOut();
      if (e.key === '0') zoomRef.current?.reset();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeImage, viewImage, siblings, currentIdx]);

  if (!image) return null;

  const hasPrev = currentIdx > 0;
  const hasNext = currentIdx < siblings.length - 1;
  const floating = pip.isPoppedOut(image.id);
  const aspect = meta?.width && meta?.height ? meta.width / meta.height : undefined;
  const toolBtn =
    'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-content/60 transition hover:bg-content/10 hover:text-content disabled:pointer-events-none disabled:opacity-30';

  return (
    <div className="fixed inset-0 z-[100] flex flex-col bg-base">
      {/* ── Top bar ── */}
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-content/5 bg-base/90 px-4 backdrop-blur">
        <button
          onClick={closeImage}
          className="flex h-9 w-9 items-center justify-center rounded-full text-content/60 transition hover:bg-content/10 hover:text-content"
          aria-label="Back"
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>

        <div className="flex-1 min-w-0">
          <p className="truncate text-sm font-medium text-content/90">{image.title}</p>
          <p className="text-xs text-content/40">
            {image.playlist} • {formatSize(image.size)} • {formatRelative(image.lastModified)}
          </p>
        </div>

        {/* ── Zoom controls (also: wheel, double-click, + / − / 0) ── */}
        <div className="flex shrink-0 items-center">
          <button
            onClick={() => zoomRef.current?.zoomOut()}
            disabled={!objectUrl || zoom <= MIN_ZOOM}
            className={toolBtn}
            aria-label="Zoom out"
            title="Zoom out (−)"
          >
            <ZoomOut className="h-[18px] w-[18px]" />
          </button>
          <span
            className="w-11 text-center text-xs font-medium tabular-nums text-content/60"
            aria-live="polite"
            title="Scroll to zoom, drag to pan, double-click to toggle"
          >
            {Math.round(zoom * 100)}%
          </span>
          <button
            onClick={() => zoomRef.current?.zoomIn()}
            disabled={!objectUrl || zoom >= MAX_ZOOM}
            className={toolBtn}
            aria-label="Zoom in"
            title="Zoom in (+)"
          >
            <ZoomIn className="h-[18px] w-[18px]" />
          </button>
          <button
            onClick={() => zoomRef.current?.reset()}
            disabled={!objectUrl || zoom <= MIN_ZOOM}
            className={toolBtn}
            aria-label="Reset zoom"
            title="Reset zoom (0)"
          >
            <RotateCcw className="h-[18px] w-[18px]" />
          </button>
        </div>

        {/* ── Pop out into the floating always-on-top window ──
            Hidden where Document PiP does not exist, rather than shown dead.
            popOut() is called with nothing awaited before it: opening the
            window consumes the click's user gesture. */}
        {pip.supported && (
          <button
            onClick={() => {
              if (floating) pip.remove(image.id);
              else void pip.popOut(image.id, aspect);
            }}
            aria-pressed={floating}
            title={
              floating
                ? 'Remove from the floating window'
                : pip.ids.length > 0
                  ? 'Add to the floating window, next to the others'
                  : 'Float this image above all other windows'
            }
            className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition ${
              floating
                ? 'bg-primary/15 text-primary hover:bg-primary/25'
                : 'bg-content/[0.06] text-content/80 hover:bg-content/10 hover:text-content'
            }`}
          >
            <PictureInPicture2 className="h-4 w-4" />
            <span className="hidden sm:inline">
              {floating ? 'Floating' : pip.ids.length > 0 ? 'Add to PiP' : 'Pop Out (PiP)'}
            </span>
          </button>
        )}

        {/* counter */}
        {siblings.length > 1 && (
          <span className="shrink-0 text-xs tabular-nums text-content/40">
            {currentIdx + 1} / {siblings.length}
          </span>
        )}
      </div>

      {/* ── Main image area ── */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
        {loading ? (
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-content/10 border-t-content/40" />
        ) : objectUrl ? (
          <ZoomableImage ref={zoomRef} src={objectUrl} alt={image.title} onScaleChange={setZoom} />
        ) : (
          <p className="text-content/30">Could not load image.</p>
        )}

        {/* Prev button */}
        {hasPrev && (
          <button
            onClick={() => viewImage(siblings[currentIdx - 1].id)}
            className="absolute left-3 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-content/80 backdrop-blur transition hover:bg-black/70 hover:text-content"
            aria-label="Previous image"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
        )}

        {/* Next button */}
        {hasNext && (
          <button
            onClick={() => viewImage(siblings[currentIdx + 1].id)}
            className="absolute right-3 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-content/80 backdrop-blur transition hover:bg-black/70 hover:text-content"
            aria-label="Next image"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}
