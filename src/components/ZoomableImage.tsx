import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';

/* ─────────────────────────────────────────────────────────────
 *  ZOOMABLE IMAGE
 * ─────────────────────────────────────────────────────────────
 *  Free zoom (1x–5x) and drag-to-pan for a single image. Shared by the
 *  full-screen viewer and by each tile in the floating PiP window, so both
 *  behave identically.
 *
 *  Because it also runs inside a Document PiP window, nothing here touches
 *  the global `window` or `document`: those belong to the opener, and the
 *  popout has its own viewport and its own event targets. Every measurement
 *  comes off the elements themselves.
 * ───────────────────────────────────────────────────────────── */

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 5;
/** One click of a zoom button. */
const BUTTON_STEP = 1.4;
/** Where a double-click zooms to from 1x. */
const DOUBLE_CLICK_ZOOM = 2.5;

interface View {
  scale: number;
  x: number;
  y: number;
}

const HOME: View = { scale: 1, x: 0, y: 0 };

export interface ZoomableImageHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  reset: () => void;
}

interface Props {
  src: string;
  alt: string;
  /** Fires with the new zoom factor (1–5) whenever it changes. */
  onScaleChange?: (scale: number) => void;
  className?: string;
}

const ZoomableImage = forwardRef<ZoomableImageHandle, Props>(function ZoomableImage(
  { src, alt, onScaleChange, className = '' },
  ref,
) {
  const boxRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  const [view, setView] = useState<View>(HOME);
  /* Mirror of `view` for event handlers, which would otherwise close over a
     stale value between a burst of wheel events and the next render. */
  const viewRef = useRef(view);
  /* Button zooms and resets glide; wheel and drag must track the hand 1:1. */
  const [smooth, setSmooth] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; x: number; y: number } | null>(null);

  /**
   * Keeps the image from being dragged off into the void: along each axis it
   * may move only as far as it overflows the box. An axis that still fits
   * (a tall image zoomed a little has no horizontal overflow) stays centred.
   */
  const clamp = useCallback((v: View): View => {
    const box = boxRef.current;
    const img = imgRef.current;
    if (!box || !img || !img.naturalWidth) return v;
    const fit = Math.min(box.clientWidth / img.naturalWidth, box.clientHeight / img.naturalHeight);
    const maxX = Math.max(0, (img.naturalWidth * fit * v.scale - box.clientWidth) / 2);
    const maxY = Math.max(0, (img.naturalHeight * fit * v.scale - box.clientHeight) / 2);
    return {
      scale: v.scale,
      x: Math.min(maxX, Math.max(-maxX, v.x)),
      y: Math.min(maxY, Math.max(-maxY, v.y)),
    };
  }, []);

  /* Held in a ref so an inline callback from the parent does not change
     `apply`'s identity — the reset-on-new-image effect depends on it, and
     would otherwise snap the view home on every parent render. */
  const onScaleChangeRef = useRef(onScaleChange);
  onScaleChangeRef.current = onScaleChange;

  const apply = useCallback(
    (next: View, glide: boolean) => {
      const v = clamp(next);
      const scaleChanged = v.scale !== viewRef.current.scale;
      viewRef.current = v;
      setSmooth(glide);
      setView(v);
      if (scaleChanged) onScaleChangeRef.current?.(v.scale);
    },
    [clamp],
  );

  /**
   * Zooms to `target`, keeping the point under (px, py) — measured from the
   * centre of the box — fixed on screen. With no point given it zooms about
   * the centre of what is currently visible.
   */
  const zoomTo = useCallback(
    (target: number, px = 0, py = 0, glide = false) => {
      const cur = viewRef.current;
      const scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, target));
      if (scale === cur.scale) return;
      const k = scale / cur.scale;
      apply({ scale, x: px - (px - cur.x) * k, y: py - (py - cur.y) * k }, glide);
    },
    [apply],
  );

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => zoomTo(viewRef.current.scale * BUTTON_STEP, 0, 0, true),
      zoomOut: () => zoomTo(viewRef.current.scale / BUTTON_STEP, 0, 0, true),
      reset: () => apply(HOME, true),
    }),
    [zoomTo, apply],
  );

  /* A different image starts from scratch. */
  useEffect(() => {
    apply(HOME, false);
  }, [src, apply]);

  /** Pointer position relative to the centre of the box. */
  const fromCentre = (clientX: number, clientY: number) => {
    const r = boxRef.current!.getBoundingClientRect();
    return { px: clientX - r.left - r.width / 2, py: clientY - r.top - r.height / 2 };
  };

  /*
   * Wheel zoom. Attached natively because React registers wheel listeners as
   * passive, and a passive listener cannot preventDefault — the page (or the
   * popout) would scroll underneath the zoom.
   */
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      /* Lines → pixels for mice that report in line mode. */
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const { px, py } = fromCentre(e.clientX, e.clientY);
      zoomTo(viewRef.current.scale * Math.exp(-delta * 0.0015), px, py);
    };
    box.addEventListener('wheel', onWheel, { passive: false });
    return () => box.removeEventListener('wheel', onWheel);
  }, [zoomTo]);

  const zoomed = view.scale > 1;

  return (
    <div
      ref={boxRef}
      className={`relative h-full w-full touch-none select-none overflow-hidden ${
        zoomed ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : ''
      } ${className}`}
      onPointerDown={(e) => {
        if (e.button !== 0 || viewRef.current.scale <= 1) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          x: viewRef.current.x,
          y: viewRef.current.y,
        };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        const d = dragRef.current;
        if (!d || d.pointerId !== e.pointerId) return;
        apply(
          { scale: viewRef.current.scale, x: d.x + e.clientX - d.startX, y: d.y + e.clientY - d.startY },
          false,
        );
      }}
      onPointerUp={(e) => {
        if (dragRef.current?.pointerId !== e.pointerId) return;
        dragRef.current = null;
        setDragging(false);
      }}
      onPointerCancel={() => {
        dragRef.current = null;
        setDragging(false);
      }}
      onDoubleClick={(e) => {
        if (viewRef.current.scale > 1) {
          apply(HOME, true);
        } else {
          const { px, py } = fromCentre(e.clientX, e.clientY);
          zoomTo(DOUBLE_CLICK_ZOOM, px, py, true);
        }
      }}
    >
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        draggable={false}
        /* The clamp needs natural dimensions, which only exist once loaded. */
        onLoad={() => apply(viewRef.current, false)}
        className={`h-full w-full object-contain ${smooth ? 'transition-transform duration-150 ease-out' : ''}`}
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
      />
    </div>
  );
});

export default ZoomableImage;
