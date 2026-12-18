import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Heart, SkipForward, SkipBack, Volume2, VolumeX, X, GripVertical, Zap, Shuffle,
  Play, Pause, Maximize2, Minimize2,
} from 'lucide-react';
import { useStore } from '../store/useStore';
import {
  useShortsStore, useCurrentShort, useCanGoBack, shortsSlotKey, shortsSourceLabel,
} from '../store/useShortsStore';
import { formatDuration } from '../utils/format';
import { DND_SLOT } from '../utils/layoutGrid';

interface Props {
  /** Grid slot this feed occupies (SHORTS_PANEL_SLOT for the drawer). */
  slot: number;
  /** The `shorts://…` id stored in that slot — carries the source folders. */
  sentinel: string;
  /** Same registry MediaTile uses, so master play/pause/mute reach the feed. */
  onRegister?: (slot: number, el: HTMLVideoElement | null) => void;
  /**
   * `tile` lives in a grid cell and owns slot chrome (drag handle, remove).
   * `panel` lives in the right drawer, which owns its own header instead.
   */
  variant?: 'tile' | 'panel';
}

/* ─────────────────────────────────────────────────────────────
 *  SHORTS PLAYER
 * ─────────────────────────────────────────────────────────────
 *  One endless vertical feed, sized to live inside a single grid cell.
 *
 *  Memory is the thing to get right here, because unlike a normal tile this
 *  component churns files for as long as it is mounted: every advance creates
 *  a blob URL for the next file, and the effect's cleanup revokes the
 *  previous one. Nothing accumulates whether the video ended on its own, was
 *  skipped, or the whole slot was torn down — three feeds cycling for an hour
 *  hold three blob URLs, not three hundred.
 *
 *  Muted by default and per slot: several of these can be on screen at once,
 *  and four soundtracks at full volume is not a feature.
 * ───────────────────────────────────────────────────────────── */

export default function ShortsPlayer({ slot, sentinel, onRegister, variant = 'tile' }: Props) {
  const isPanel = variant === 'panel';
  const slotKey = useMemo(() => shortsSlotKey(slot, sentinel), [slot, sentinel]);

  const videos = useStore((s) => s.videos);
  const favorites = useStore((s) => s.favorites);
  const toggleFavorite = useStore((s) => s.toggleFavorite);
  const removeFromLayout = useStore((s) => s.removeFromLayout);
  const videoMeta = useStore((s) => s.videoMeta);

  const getNextShort = useShortsStore((s) => s.getNextShort);
  const getPrevShort = useShortsStore((s) => s.getPrevShort);
  const reshuffle = useShortsStore((s) => s.reshuffle);
  const releaseSlot = useShortsStore((s) => s.releaseSlot);
  const fit = useShortsStore((s) => s.fit);
  const setFit = useShortsStore((s) => s.setFit);
  const currentId = useCurrentShort(slotKey);
  const canGoBack = useCanGoBack(slotKey);

  const videoRef = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [muted, setMuted] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [liked, setLiked] = useState(false);
  /* Live playhead for the scrubber. Kept local: at ~4Hz per feed this would
     re-render every other slot if it lived in the store. */
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(0);
  const [scrubbing, setScrubbing] = useState(false);

  const item = useMemo(() => videos.find((v) => v.id === currentId) ?? null, [videos, currentId]);
  const isFavorite = !!currentId && favorites.includes(currentId);

  const next = useCallback(() => {
    const before = useShortsStore.getState().current[slotKey] ?? null;
    const id = getNextShort(slotKey);
    /* A one-video source deals the same id again. The store value does not
       change, so nothing re-renders — restart the element by hand or the
       feed sits on the last frame forever. */
    if (id && id === before) {
      const el = videoRef.current;
      if (el) {
        el.currentTime = 0;
        el.play().catch(() => {});
      }
    }
  }, [getNextShort, slotKey]);

  const prev = useCallback(() => {
    getPrevShort(slotKey);
  }, [getPrevShort, slotKey]);

  /* First video for this slot, and a fresh one whenever the library changes
     under it (folder unmounted, re-scan) leaves the slot empty. */
  useEffect(() => {
    if (!currentId) next();
  }, [currentId, next]);

  /* The current id no longer resolves (file removed, library re-scanned):
     move on instead of sitting on "No videos in this source". */
  useEffect(() => {
    if (currentId && !item) next();
  }, [currentId, item, next]);

  /* Forget this slot's queue when the tile goes away, so a later feed in the
     same cell starts from a new shuffle instead of the old leftovers. */
  useEffect(() => () => releaseSlot(slotKey), [releaseSlot, slotKey]);

  /* ── Blob lifecycle: exactly one live URL per feed ── */
  useEffect(() => {
    if (!item) {
      setSrc(null);
      return;
    }
    let url: string | undefined;
    let cancelled = false;
    (async () => {
      try {
        const file = await item.handle.getFile();
        url = URL.createObjectURL(file);
        if (!cancelled) setSrc(url);
      } catch {
        /* Unreadable file (moved, permission lost): don't stall the feed. */
        if (!cancelled) next();
      }
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url); // ← revoke on advance, skip and unmount
    };
  }, [item, next]);

  useEffect(() => {
    onRegister?.(slot, videoRef.current);
    return () => onRegister?.(slot, null);
  }, [slot, src, onRegister]);

  /* The heart pulses on the way in; reset it when the video changes. */
  useEffect(() => setLiked(false), [currentId]);

  /* New video, new timeline. */
  useEffect(() => { setTime(0); setLength(0); }, [currentId]);

  const onLike = () => {
    if (!currentId) return;
    toggleFavorite(currentId);
    setLiked(true);
  };

  const togglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    el.paused ? el.play().catch(() => {}) : el.pause();
  };

  const toggleMute = () => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setMuted(el.muted);
  };

  const seek = (to: number) => {
    const el = videoRef.current;
    if (!el || !Number.isFinite(el.duration)) return;
    el.currentTime = Math.max(0, Math.min(el.duration, to));
    setTime(el.currentTime);
  };

  /* The element's own duration once loaded; the library's cached value only
     until then, so the scrubber is not stuck at 0 on the first frame. */
  const duration = length || (currentId ? videoMeta[currentId]?.duration ?? 0 : 0);
  const progress = duration > 0 ? (time / duration) * 100 : 0;

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      /*
        Fills whatever it is given. `flex-1 min-h-0` covers the drawer (a
        column flex parent); `h-full w-full` covers the grid slot (a stretched
        grid item, whose height is definite). Either way this box is the size
        of the space available, never the size of the video.
      */
      className="group relative h-full min-h-0 w-full flex-1 overflow-hidden rounded-xl bg-black ring-1 ring-content/10"
    >
      {/*
        The stage pins to all four edges of that box. It used to be an
        `aspect-[9/16] max-h-full max-w-full` box with no definite size of its
        own, which left its dimensions to the <video>'s intrinsic size: a
        small or unusually shaped source produced a small stage floating in
        black, and the result changed from video to video.

        The fit mode is now purely object-fit on the <video>, inside a box that
        is always full size:
          cover   — fills edge to edge, cropping what overflows (default)
          contain — as large as fits with its native proportions, on black
      */}
      <div className="absolute inset-0 overflow-hidden">
        {src ? (
          <video
            ref={videoRef}
            src={src}
            autoPlay
            muted={muted}
            playsInline
            preload="auto"
            className={`block h-full w-full ${fit === 'cover' ? 'object-cover' : 'object-contain'}`}
            onClick={togglePlay}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onLoadedMetadata={() => setLength(videoRef.current?.duration ?? 0)}
            /* While dragging the range input the element keeps firing
               timeupdate at the old position and would fight the thumb. */
            onTimeUpdate={() => { if (!scrubbing) setTime(videoRef.current?.currentTime ?? 0); }}
            /* The feed itself: roll straight into the next random pick. */
            onEnded={next}
            /* A codec the browser cannot decode would otherwise freeze the
               feed on a black cell forever. */
            onError={next}
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-content/30">
            <Zap className="h-7 w-7 animate-pulse" />
            <span className="text-[11px] font-medium">
              {item ? 'Loading short…' : 'No videos in this source'}
            </span>
          </div>
        )}

        {/* ── Right rail: like / skip / sound ──
             z-20 keeps it above the paused-state Play overlay, which spans
             the whole frame: without it the overlay swallows every click on
             these controls exactly when the video is paused. */}
        <div className="absolute bottom-3 right-2 z-30 flex flex-col items-center gap-3">
          <RailBtn
            label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
            onClick={onLike}
            disabled={!currentId}
          >
            <Heart
              className={`h-5 w-5 transition-transform duration-200 ${
                isFavorite ? 'fill-primary text-primary' : 'text-white'
              } ${liked ? 'scale-125' : 'scale-100'}`}
            />
          </RailBtn>
          <RailBtn label="Previous short" onClick={prev} disabled={!canGoBack}>
            <SkipBack className="h-5 w-5 text-white" />
          </RailBtn>
          <RailBtn label="Next short" onClick={next}>
            <SkipForward className="h-5 w-5 text-white" />
          </RailBtn>
          <RailBtn
            label={fit === 'cover' ? 'Show original aspect ratio' : 'Fill vertical frame'}
            onClick={() => setFit(fit === 'cover' ? 'contain' : 'cover')}
          >
            {fit === 'cover'
              ? <Minimize2 className="h-5 w-5 text-white" />
              : <Maximize2 className="h-5 w-5 text-primary" />}
          </RailBtn>
          <RailBtn label={muted ? 'Unmute' : 'Mute'} onClick={toggleMute} disabled={!src}>
            {muted ? <VolumeX className="h-5 w-5 text-white" /> : <Volume2 className="h-5 w-5 text-primary" />}
          </RailBtn>
        </div>

        {/* ── Centre play affordance while paused ── */}
        {src && !playing && (
          <button
            onClick={togglePlay}
            aria-label="Play"
            className="absolute inset-0 flex items-center justify-center bg-black/20 transition hover:bg-black/30"
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-black/60 backdrop-blur-sm">
              <Play className="ml-0.5 h-6 w-6 text-white" />
            </span>
          </button>
        )}

        {/* ── Caption + timeline ──
             pointer-events-none on the layer, restored on the scrubber alone:
             the gradient spans the full width and would otherwise sit over
             the rail's lowest buttons (mute, aspect) and swallow their
             clicks. Text padding does not help — `pr-14` insets the glyphs,
             not the element's hit box. */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 to-transparent px-3 pb-2 pt-8">
          <p className="truncate pr-14 text-[12px] font-semibold text-white/95">
            {item?.title ?? '—'}
          </p>
          <p className="truncate pr-14 text-[10px] text-white/55">{item?.rootFolderName}</p>

          {/*
            A real <input type="range"> rather than a div: it gets keyboard
            seeking (arrows/Home/End) and pointer capture for free, which a
            click-to-seek bar would each have to reimplement.
          */}
          <div className="pointer-events-auto mt-1.5 flex items-center gap-2 pr-12">
            <input
              type="range"
              min={0}
              max={duration || 0}
              step={0.1}
              value={Math.min(time, duration || 0)}
              disabled={!src || !duration}
              onPointerDown={() => setScrubbing(true)}
              onPointerUp={() => setScrubbing(false)}
              onKeyDown={(e) => e.stopPropagation()}
              onChange={(e) => { setTime(+e.target.value); seek(+e.target.value); }}
              aria-label="Seek"
              className="shorts-range h-1 w-full cursor-pointer appearance-none rounded-full bg-white/25 disabled:cursor-default"
              style={{ backgroundImage: `linear-gradient(to right, rgb(var(--color-primary)) ${progress}%, transparent ${progress}%)` }}
            />
            <span className="shrink-0 text-[10px] tabular-nums text-white/70">
              {formatDuration(time)} / {formatDuration(duration || 0)}
            </span>
          </div>
        </div>
      </div>

      {/* ── Slot chrome: drag to swap, reshuffle, remove ──
           In the drawer the panel header owns source + close, so this shrinks
           to just the reshuffle affordance. */}
      <div
        className={`pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center gap-2 bg-gradient-to-b from-black/70 to-transparent px-2 py-1.5 transition-opacity ${
          hovered ? 'opacity-100' : 'opacity-0'
        }`}
      >
        {!isPanel && <span
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(DND_SLOT, String(slot));
            e.dataTransfer.effectAllowed = 'move';
          }}
          className="pointer-events-auto flex h-6 w-6 cursor-grab items-center justify-center rounded text-white/70 hover:bg-white/15 hover:text-white active:cursor-grabbing"
          title="Drag to swap slot"
        >
          <GripVertical className="h-4 w-4" />
        </span>}
        <span className="flex items-center gap-1 rounded bg-primary/25 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white">
          <Zap className="h-3 w-3" />
          Shorts
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-white/70">
          {shortsSourceLabel(sentinel)}
        </span>
        <button
          onClick={() => { reshuffle(slotKey); next(); }}
          className="pointer-events-auto flex h-6 w-6 items-center justify-center rounded-full bg-black/50 text-white/80 transition hover:bg-white/20"
          aria-label="Reshuffle this feed"
          title="Reshuffle"
        >
          <Shuffle className="h-3.5 w-3.5" />
        </button>
        {!isPanel && (
          <button
            onClick={() => removeFromLayout(slot)}
            className="pointer-events-auto flex h-6 w-6 items-center justify-center rounded-full bg-black/50 text-white/80 transition hover:bg-primary hover:text-white"
            aria-label="Remove feed from layout"
            title="Remove"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Pause hint for the master bar's benefit — keeps parity with MediaTile. */}
      {src && playing && hovered && (
        <button
          onClick={togglePlay}
          aria-label="Pause"
          className="absolute bottom-3 left-3 z-30 flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-white/90 transition hover:bg-black/75"
        >
          <Pause className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

function RailBtn({
  label, onClick, disabled, children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="flex h-9 w-9 items-center justify-center rounded-full bg-black/45 backdrop-blur-sm transition hover:bg-black/70 disabled:cursor-not-allowed disabled:opacity-30"
    >
      {children}
    </button>
  );
}
