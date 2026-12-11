import { useCallback, useEffect, useRef, useState } from 'react';

/* ─────────────────────────────────────────────────────────────
 *  HOVER FRAME — EXACT-TIME PREVIEW FOR THE SCRUBBER
 * ─────────────────────────────────────────────────────────────
 *  Shows the real frame at the hovered time, not the nearest of the dozen
 *  pre-extracted filmstrip frames (those stay as the instant placeholder).
 *
 *  The main <video> is never touched. A second, detached <video> — never in
 *  the DOM, muted, preload="metadata" — does the seeking, and each decoded
 *  frame is drawn straight into a small canvas in the tooltip. No JPEG
 *  encode, no data URL, nothing that grows per hover.
 *
 *  Throttling is latest-wins rather than time-based: at most ONE seek is in
 *  flight, and requests that arrive meanwhile overwrite a single pending
 *  slot. When the seek lands, only the newest pending time is sought next.
 *  A fast sweep across the bar therefore costs as many seeks as the decoder
 *  can actually finish, never a queue of stale ones — the throttle adapts
 *  to the file and the machine on its own.
 *
 *  Lifetime:
 *  - Nothing is created until the first hover; a video watched without
 *    touching the bar costs nothing.
 *  - The preview element is torn down (src removed, load() to free the
 *    decoder) when the source changes or the player unmounts.
 *  - It reuses the player's object URL rather than minting its own, so
 *    there is no second URL to leak. The player owns and revokes it; this
 *    hook lets go of it in the same commit.
 * ───────────────────────────────────────────────────────────── */

/** Closer than this to what is already on screen: not worth a seek. */
const SAME_FRAME_S = 0.05;
/** A seek that never reports back (corrupt region, decoder stall) must not wedge the preview. */
const SEEK_WATCHDOG_MS = 1500;

export interface HoverFrame {
  /** Show the frame at `time` (seconds). Cheap to call on every pointermove. */
  request: (time: number) => void;
  /** Hover ended: hide the frame until a fresh one lands for the next hover. */
  release: () => void;
  /** Ref callback for the tooltip's <canvas>. */
  attach: (canvas: HTMLCanvasElement | null) => void;
  /** Redraw the current frame — needed after the canvas is resized, which wipes it. */
  repaint: () => void;
  /** Time of the frame currently painted, or null while there is none for this hover. */
  frameTime: number | null;
  /** width / height of the source, known once its metadata has loaded. */
  aspect: number | null;
}

export function useHoverFrame(src: string | null): HoverFrame {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  /* All of the seek bookkeeping is refs: it is read from media-event
     listeners that outlive any single render, so state would go stale. */
  const busyRef = useRef(false);
  const pendingRef = useRef<number | null>(null);
  const shownRef = useRef<number | null>(null);
  const watchdogRef = useRef<ReturnType<typeof setTimeout>>();
  const srcRef = useRef(src);
  srcRef.current = src;

  const [frameTime, setFrameTime] = useState<number | null>(null);
  const [aspect, setAspect] = useState<number | null>(null);

  const paint = useCallback(() => {
    const v = videoRef.current;
    const c = canvasRef.current;
    if (!v || !c || v.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    const ctx = c.getContext('2d');
    if (!ctx || !v.videoWidth || !v.videoHeight) return;
    /* Contain-fit: the box is sized from the source's aspect, but clamped,
       so an extreme shape (a very tall clip) letterboxes instead of
       stretching. */
    const k = Math.min(c.width / v.videoWidth, c.height / v.videoHeight);
    const w = v.videoWidth * k;
    const h = v.videoHeight * k;
    /* Opaque, so the filmstrip placeholder underneath never shows through the bars. */
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(v, (c.width - w) / 2, (c.height - h) / 2, w, h);
  }, []);

  /** Starts the newest pending seek, if the element is free and ready. */
  const pump = useCallback(() => {
    const v = videoRef.current;
    if (!v || busyRef.current || pendingRef.current == null) return;
    if (v.readyState < HTMLMediaElement.HAVE_METADATA) return; // loadedmetadata will call back
    const t = Math.max(0, Math.min(v.duration || 0, pendingRef.current));
    pendingRef.current = null;

    if (shownRef.current != null && Math.abs(t - shownRef.current) < SAME_FRAME_S) {
      /* Already decoded — just make sure this hover can see it. */
      setFrameTime(shownRef.current);
      paint();
      return;
    }

    busyRef.current = true;
    clearTimeout(watchdogRef.current);
    watchdogRef.current = setTimeout(() => {
      busyRef.current = false;
      pump();
    }, SEEK_WATCHDOG_MS);
    v.currentTime = t;
  }, [paint]);

  /** Creates the detached preview element on first use. */
  const ensureVideo = useCallback((): HTMLVideoElement | null => {
    if (videoRef.current) return videoRef.current;
    const url = srcRef.current;
    if (!url) return null;

    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'metadata';

    v.addEventListener('loadedmetadata', () => {
      if (videoRef.current !== v) return;
      if (v.videoWidth && v.videoHeight) setAspect(v.videoWidth / v.videoHeight);
      pump();
    });
    v.addEventListener('seeked', () => {
      if (videoRef.current !== v) return;
      clearTimeout(watchdogRef.current);
      busyRef.current = false;
      shownRef.current = v.currentTime;
      paint();
      setFrameTime(v.currentTime);
      pump();
    });
    v.addEventListener('error', () => {
      if (videoRef.current !== v) return;
      /* Undecodable here: stay quiet and let the filmstrip carry the tooltip. */
      clearTimeout(watchdogRef.current);
      busyRef.current = false;
      pendingRef.current = null;
    });

    v.src = url;
    videoRef.current = v;
    return v;
  }, [paint, pump]);

  const request = useCallback(
    (time: number) => {
      if (!Number.isFinite(time)) return;
      if (!ensureVideo()) return;
      pendingRef.current = time;
      pump();
    },
    [ensureVideo, pump],
  );

  const release = useCallback(() => {
    pendingRef.current = null;
    setFrameTime(null);
  }, []);

  const attach = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      canvasRef.current = canvas;
      /* A tooltip that mounts after the frame landed still gets it. */
      if (canvas) paint();
    },
    [paint],
  );

  /* New source (or unmount): drop the element and everything about it. */
  useEffect(() => {
    return () => {
      clearTimeout(watchdogRef.current);
      const v = videoRef.current;
      videoRef.current = null;
      if (v) {
        v.removeAttribute('src');
        v.load(); // releases the decoder and the reference to the blob
      }
      const c = canvasRef.current;
      c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
      busyRef.current = false;
      pendingRef.current = null;
      shownRef.current = null;
      setFrameTime(null);
      setAspect(null);
    };
  }, [src]);

  return { request, release, attach, repaint: paint, frameTime, aspect };
}
