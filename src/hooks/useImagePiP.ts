import { useCallback } from 'react';
import { create } from 'zustand';
import { useDocumentPiP, usePiPStore } from './useDocumentPiP';

/* ─────────────────────────────────────────────────────────────
 *  IMAGE PiP — FLOATING, ALWAYS-ON-TOP IMAGE COMPARISON
 * ─────────────────────────────────────────────────────────────
 *  The goal is several images floating above everything else at once, to
 *  compare them side by side.
 *
 *  The obvious design — one Document PiP window per image — is not
 *  available: the browser allows exactly ONE Document PiP window per tab.
 *  A second requestWindow() does not open a second window, it closes the
 *  first. (The only way to get more windows is window.open(), and those are
 *  ordinary popups that drop behind whatever you click next, which defeats
 *  the point.)
 *
 *  So the registry here is of images, not windows: every popped-out image
 *  becomes a tile in the single always-on-top window, laid out side by
 *  side, each with its own zoom, pan and close button. Same outcome for the
 *  user — two or three images floating over their other work — within what
 *  the platform permits.
 *
 *  That one window is the same slot the grid / chat / watch-party popouts
 *  use (see useDocumentPiP), so popping out an image replaces whichever of
 *  those was out, and vice versa.
 * ───────────────────────────────────────────────────────────── */

/** Beyond this the tiles are too small to compare anything. */
export const MAX_PIP_IMAGES = 6;

interface ImagePiPStore {
  /** Media ids of the popped-out images, in the order they were added. */
  ids: string[];
  add: (id: string) => void;
  remove: (id: string) => void;
  clear: () => void;
}

export const useImagePiPStore = create<ImagePiPStore>()((set) => ({
  ids: [],
  add: (id) =>
    set((s) => {
      if (s.ids.includes(id)) return s;
      /* Full: the oldest makes room, rather than the button doing nothing. */
      return { ids: [...s.ids, id].slice(-MAX_PIP_IMAGES) };
    }),
  remove: (id) => set((s) => ({ ids: s.ids.filter((x) => x !== id) })),
  clear: () => set((s) => (s.ids.length ? { ids: [] } : s)),
}));

/*
 * The registry must never outlive the window it describes. Whenever the
 * popout stops showing images — the user closed it from its title bar, or
 * the grid / chat took the slot over — forget the tiles, so the next
 * pop-out starts empty instead of resurrecting a stale set.
 */
usePiPStore.subscribe((s) => {
  if (!s.pipWindow || s.content !== 'images') useImagePiPStore.getState().clear();
});

function closeImageWindow(): void {
  const { pipWindow, content, set } = usePiPStore.getState();
  if (content !== 'images') return;
  set(null);
  if (pipWindow && !pipWindow.closed) pipWindow.close();
}

/** Removes one tile; closing the last one closes the window with it. */
export function removeImageFromPiP(id: string): void {
  const store = useImagePiPStore.getState();
  store.remove(id);
  if (useImagePiPStore.getState().ids.length === 0) closeImageWindow();
}

/**
 * First window size for a lone image: its own shape, with the long side
 * around 520px. The user can resize freely afterwards; tiles reflow.
 */
function initialSize(aspect?: number): { width: number; height: number } {
  const LONG = 520;
  const SHORT_MIN = 280;
  if (!aspect || !Number.isFinite(aspect)) return { width: LONG, height: LONG };
  return aspect >= 1
    ? { width: LONG, height: Math.max(SHORT_MIN, Math.round(LONG / aspect)) }
    : { width: Math.max(SHORT_MIN, Math.round(LONG * aspect)), height: LONG };
}

export interface ImagePiPState {
  /** False where the browser has no Document PiP (anything but Chromium 116+). */
  supported: boolean;
  /** Media ids currently floating. */
  ids: string[];
  isPoppedOut: (id: string) => boolean;
  /**
   * Floats an image. Opens the always-on-top window if it is not already
   * showing images, otherwise adds a tile to it.
   *
   * Must be called directly from a click handler with nothing awaited
   * first: opening the window consumes the user gesture.
   */
  popOut: (id: string, aspect?: number) => Promise<void>;
  remove: (id: string) => void;
  closeAll: () => void;
}

export function useImagePiP(): ImagePiPState {
  const { supported, open } = useDocumentPiP();
  const ids = useImagePiPStore((s) => s.ids);

  const popOut = useCallback(
    async (id: string, aspect?: number) => {
      const { pipWindow, content } = usePiPStore.getState();
      const alreadyOpen = !!pipWindow && !pipWindow.closed && content === 'images';
      if (!alreadyOpen) {
        const w = await open('images', { ...initialSize(aspect), preferInitialWindowPlacement: true });
        if (!w) return; // unsupported, or the request was refused — open() recorded why
      }
      useImagePiPStore.getState().add(id);
    },
    [open],
  );

  const isPoppedOut = useCallback((id: string) => ids.includes(id), [ids]);

  return { supported, ids, isPoppedOut, popOut, remove: removeImageFromPiP, closeAll: closeImageWindow };
}
