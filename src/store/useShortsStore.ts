import { useMemo } from 'react';
import { create } from 'zustand';
import { useStore } from './useStore';
import { getVaultHiddenIds } from '../hooks/useVaultGuard';
import { buildDeck, deal } from '../utils/shortsDeck';

/* ─────────────────────────────────────────────────────────────
 *  LOCAL SHORTS
 * ─────────────────────────────────────────────────────────────
 *  A Shorts feed is not a view — it is a *kind of grid slot*, so that a
 *  short can play next to a normal video, or next to three other shorts.
 *
 *  The grid's `activeMedia` array holds media ids, and every consumer treats
 *  an id as "look this up in `videos`". Rather than widen that array to a
 *  union type (which would touch drag-drop, swap, persistence and the P2P
 *  payload), a feed slot stores a sentinel id:
 *
 *      shorts://                 → random from the whole workspace
 *      shorts://Movies%2FClips   → random from that folder subtree
 *
 *  It cannot collide with a real id: real ids are mount-prefixed paths like
 *  "Movies/clip.mp4" and never contain "://". Anything that resolves ids
 *  against the library simply finds nothing, which is why MediaViewer checks
 *  `isShortsSlot()` *before* falling through to <MediaTile>.
 *
 *  Each slot owns its own queue, keyed by slot index + sentinel, so two
 *  feeds from the same folder cycle independently instead of playing in
 *  lockstep.
 *
 *  A queue is a shuffled DECK (see utils/shortsDeck): every eligible video
 *  plays once per cycle before any repeats, the next cycle is reshuffled,
 *  and the most recent plays are kept off the front of the new deck. None
 *  of it is persisted — this store has no `persist` middleware on purpose,
 *  so viewing order never reaches disk and every app start shuffles anew.
 * ───────────────────────────────────────────────────────────── */

export const SHORTS_PREFIX = 'shorts://';
const FOLDER_SEP = '|';

/** Builds the sentinel id for a feed slot. No folders = whole workspace. */
export function shortsSlotId(folders: readonly string[] = []): string {
  return SHORTS_PREFIX + folders.map(encodeURIComponent).join(FOLDER_SEP);
}

export function isShortsSlot(id: string | null | undefined): id is string {
  return typeof id === 'string' && id.startsWith(SHORTS_PREFIX);
}

/** The folder paths a sentinel draws from ([] = the whole workspace). */
export function shortsFolders(sentinel: string): string[] {
  const raw = sentinel.slice(SHORTS_PREFIX.length);
  return raw ? raw.split(FOLDER_SEP).map(decodeURIComponent) : [];
}

/** Short human label for the slot's source, e.g. "All folders" or "Clips". */
export function shortsSourceLabel(sentinel: string): string {
  const folders = shortsFolders(sentinel);
  if (folders.length === 0) return 'All folders';
  if (folders.length === 1) return folders[0].split('/').pop() || folders[0];
  return `${folders.length} folders`;
}

/**
 * Queue key for one live slot.
 *
 * Slot index is part of it on purpose: three feed slots over the same folder
 * must each get their own shuffle, otherwise they would advance together and
 * show the same video three times.
 */
export const shortsSlotKey = (slot: number, sentinel: string) => `${slot}@${sentinel}`;

const sentinelOfKey = (key: string) => key.slice(key.indexOf('@') + 1);

/* ── candidate pool ── */

/** True when `path` is inside one of the source folder subtrees. */
function inSources(parentPath: string, folders: readonly string[]): boolean {
  if (folders.length === 0) return true;
  return folders.some((f) => f === '' || parentPath === f || parentPath.startsWith(`${f}/`));
}

/**
 * Every video a feed over `sourceFolders` may play right now: all videos in
 * the workspace (or in those folder subtrees, nested folders included),
 * minus anything the locked vault hides.
 *
 * Read fresh on every pick, not only when a deck is dealt, so a file that is
 * vaulted, deleted or re-scanned away mid-deck is skipped at once.
 *
 * Deliberately unweighted. This used to put "looks like a Short" videos
 * (portrait, or ≤ 90 s) at the front of every deck. But that is only known
 * for files whose thumbnail has been generated — the ones the user has
 * already scrolled past in the library — so each new deck opened with the
 * same small, familiar set, and the rest of the library rarely surfaced.
 * That was the "stuck in a pattern" feeling.
 */
export function eligibleShorts(sourceFolders: readonly string[] = []): string[] {
  const { videos } = useStore.getState();
  /* A locked vault must not leak into a random feed — that is exactly the
     surface it exists to stay out of. */
  const hidden = getVaultHiddenIds();
  const pool: string[] = [];
  for (const v of videos) {
    if (v.mediaType === 'video' && !hidden.has(v.id) && inSources(v.parentPath, sourceFolders)) pool.push(v.id);
  }
  return pool;
}

/** A freshly shuffled deck over the source (kept for existing callers). */
export function generateShortsQueue(sourceFolders: readonly string[] = []): string[] {
  return buildDeck(eligibleShorts(sourceFolders), [], 0);
}

/* ── store ── */

/** How the video fills its frame. Cover = the Shorts look, contain = as shot. */
export type ShortsFit = 'cover' | 'contain';

/** Slot index reserved for the right-hand drawer (never a real grid cell). */
export const SHORTS_PANEL_SLOT = -1;

/** How many past videos a slot remembers for the Previous button. */
const HISTORY_LIMIT = 30;

interface ShortsState {
  /** slotKey → what that slot is playing right now. */
  current: Record<string, string | null>;
  /** slotKey → ids still to play. Refilled (reshuffled) when it runs dry. */
  queues: Record<string, string[]>;
  /** slotKey → already-played ids, oldest first. Drives Previous. */
  history: Record<string, string[]>;

  /* ── right-hand drawer ── */
  isShortsPanelOpen: boolean;
  /** Drawer width in px, kept here so a remount does not lose the drag. */
  panelWidth: number;
  /** Folder subtrees the drawer draws from. Empty = the whole workspace. */
  panelFolders: string[];
  /** Shared by every feed, so the choice survives moving between videos. */
  fit: ShortsFit;

  toggleShortsPanel: () => void;
  setShortsPanelOpen: (open: boolean) => void;
  setPanelWidth: (px: number) => void;
  setPanelFolders: (folders: string[]) => void;
  setFit: (fit: ShortsFit) => void;

  /**
   * Advances one slot to a new random video and returns it (null when the
   * source has nothing playable). Each slot pulls independently.
   */
  getNextShort: (slotKey: string) => string | null;
  /** Steps back to the previously played video, or null at the start. */
  getPrevShort: (slotKey: string) => string | null;
  /** Throws away a slot's queue so the next pull reshuffles the source. */
  reshuffle: (slotKey: string) => void;
  /** Drops a slot's state when its tile unmounts. */
  releaseSlot: (slotKey: string) => void;
}

export const PANEL_MIN_WIDTH = 260;
export const PANEL_MAX_WIDTH = 720;
const PANEL_DEFAULT_WIDTH = 360;

export const useShortsStore = create<ShortsState>()((set, get) => ({
  current: {},
  queues: {},
  history: {},

  isShortsPanelOpen: false,
  panelWidth: PANEL_DEFAULT_WIDTH,
  panelFolders: [],
  fit: 'cover',

  toggleShortsPanel: () => set((s) => ({ isShortsPanelOpen: !s.isShortsPanelOpen })),
  setShortsPanelOpen: (open) => set({ isShortsPanelOpen: open }),
  setPanelWidth: (px) =>
    set({ panelWidth: Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, Math.round(px))) }),
  setPanelFolders: (folders) => set({ panelFolders: [...new Set(folders)] }),
  setFit: (fit) => set({ fit }),

  getNextShort: (slotKey) => {
    const pool = eligibleShorts(shortsFolders(sentinelOfKey(slotKey)));
    const playing = get().current[slotKey] ?? null;
    const past = get().history[slotKey] ?? [];
    /* What this slot showed most recently, newest last — kept off the front
       of the next deck so a cycle boundary cannot bounce it straight back. */
    const recent = playing ? [...past, playing] : past;

    const { next, deck: remaining } = deal(get().queues[slotKey] ?? [], pool, playing, recent, HISTORY_LIMIT);
    if (next == null) {
      set((s) => ({ current: { ...s.current, [slotKey]: null }, queues: { ...s.queues, [slotKey]: [] } }));
      return null;
    }
    /* Only one video in the source: it replays, which beats a dead feed. */
    if (next === playing) {
      set((s) => ({ queues: { ...s.queues, [slotKey]: remaining } }));
      return next;
    }

    set((s) => {
      /* Bounded: an endless feed left running would otherwise grow this
         array for as long as the app is open. */
      const past = playing ? [...(s.history[slotKey] ?? []), playing].slice(-HISTORY_LIMIT) : s.history[slotKey] ?? [];
      return {
        current: { ...s.current, [slotKey]: next },
        queues: { ...s.queues, [slotKey]: remaining },
        history: { ...s.history, [slotKey]: past },
      };
    });
    return next;
  },

  getPrevShort: (slotKey) => {
    /* Skip back over anything that has since been vaulted or removed —
       Previous must not be a way around the vault. */
    const eligible = new Set(eligibleShorts(shortsFolders(sentinelOfKey(slotKey))));
    const past = (get().history[slotKey] ?? []).filter((id) => eligible.has(id));
    if (past.length === 0) {
      set((s) => ({ history: { ...s.history, [slotKey]: [] } }));
      return null;
    }

    const prev = past[past.length - 1];
    const playing = get().current[slotKey] ?? null;

    set((s) => ({
      current: { ...s.current, [slotKey]: prev },
      history: { ...s.history, [slotKey]: past.slice(0, -1) },
      /* The video we are stepping away from goes back to the FRONT of the
         queue, so going back then forward returns to it instead of jumping
         to an unrelated random pick. */
      queues: { ...s.queues, [slotKey]: playing ? [playing, ...(s.queues[slotKey] ?? [])] : s.queues[slotKey] ?? [] },
    }));
    return prev;
  },

  reshuffle: (slotKey) => set((s) => ({ queues: { ...s.queues, [slotKey]: [] } })),

  releaseSlot: (slotKey) =>
    set((s) => {
      const current = { ...s.current };
      const queues = { ...s.queues };
      const history = { ...s.history };
      delete current[slotKey];
      delete queues[slotKey];
      delete history[slotKey];
      return { current, queues, history };
    }),
}));

/** Reactive read of what a slot is playing. */
export function useCurrentShort(slotKey: string): string | null {
  return useShortsStore((s) => s.current[slotKey] ?? null);
}

/** True when this slot has somewhere to go back to. */
export function useCanGoBack(slotKey: string): boolean {
  return useShortsStore((s) => (s.history[slotKey] ?? []).length > 0);
}

/**
 * Horizontal space the open drawer occupies, for surfaces that must not slide
 * under it. The drawer is position:fixed (it has to sit beside the equally
 * fixed full-screen player), so nothing reserves this space automatically.
 */
export function useShortsPanelInset(): number {
  const open = useShortsStore((s) => s.isShortsPanelOpen);
  const width = useShortsStore((s) => s.panelWidth);
  return open ? width : 0;
}

/** The sentinel the right-hand drawer is currently feeding from. */
export function usePanelSentinel(): string {
  const folders = useShortsStore((s) => s.panelFolders);
  return useMemo(() => shortsSlotId(folders), [folders]);
}

/**
 * Adds a Shorts feed to the multi-media grid (the slot picker's route).
 * The drawer is separate: it plays alongside whatever the grid is doing.
 */
export function addShortsToGrid(folders: readonly string[] = [], slot?: number): void {
  useStore.getState().addToLayout(shortsSlotId(folders), slot);
}

