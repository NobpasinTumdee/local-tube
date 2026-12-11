import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useLayoutEffect, useRef, useState } from 'react';
import { formatDuration } from '../utils/format';
import { frameAt } from '../utils/frameExtractor';
import { useHoverFrame } from '../hooks/useHoverFrame';
/* ─────────────────────────────────────────────────────────────
 *  SCRUBBER — TIMELINE WITH HOVER PREVIEW AND DRAG-TO-SCRUB
 * ─────────────────────────────────────────────────────────────
 *  Hover: a tooltip above the cursor with the timestamp and the frame at
 *  that exact time. The frame comes from a separate preview element (see
 *  useHoverFrame); the cached filmstrip fills in instantly while it seeks.
 *
 *  Drag: press anywhere on the bar and drag. Pointer capture keeps the drag
 *  alive when the cursor leaves the bar — or the window — until release.
 *  The bar, thumb and time follow the pointer every frame from local state;
 *  the real video is only sought every SEEK_THROTTLE_MS so the decoder is
 *  not asked for sixty seeks a second, and once more, exactly, on release.
 *  A quick click is simply a drag of zero length: same path, one seek.
 *
 *  Positions come from getBoundingClientRect(), not offsetX: offsetX is
 *  relative to whichever child is under the pointer (fill, thumb), so it
 *  silently changes frame of reference mid-drag.
 * ───────────────────────────────────────────────────────────── */
/** Real seeks while dragging, at most this often. */
const SEEK_THROTTLE_MS = 100;
/** Preview frame box: fixed height, width follows the video's shape. */
const FRAME_H = 108;
const FRAME_MIN_W = 64;
const FRAME_MAX_W = 192;
/** Arrow-key step. */
const KEY_STEP_S = 5;
export default function Scrubber({ current, duration, src, frames, extracting, onSeek, onScrubStart, onScrubEnd, onScrubChange, }) {
    const barRef = useRef(null);
    const [barWidth, setBarWidth] = useState(0);
    const [hoverRatio, setHoverRatio] = useState(null);
    /* Non-null exactly while dragging. Mirrored in a ref so pointerup reads
       the final value even if React has not re-rendered since the last move. */
    const [scrubTime, setScrubTime] = useState(null);
    const scrubTimeRef = useRef(null);
    const lastSeekAtRef = useRef(0);
    const lastSeekedRef = useRef(null);
    const hoverFrame = useHoverFrame(src);
    const isScrubbing = scrubTime != null;
    /** 0..1 along the bar; also refreshes the cached bar width. */
    const ratioAt = (clientX) => {
        const bar = barRef.current;
        if (!bar)
            return 0;
        const rect = bar.getBoundingClientRect();
        if (rect.width !== barWidth)
            setBarWidth(rect.width);
        if (rect.width === 0)
            return 0;
        return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    };
    const isOverBar = (clientX, clientY) => {
        const r = barRef.current?.getBoundingClientRect();
        return !!r && clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
    };
    const seek = (t) => {
        lastSeekAtRef.current = performance.now();
        lastSeekedRef.current = t;
        onSeek(t);
    };
    const scrubTo = (t) => {
        scrubTimeRef.current = t;
        setScrubTime(t);
        onScrubChange?.(t);
        if (performance.now() - lastSeekAtRef.current >= SEEK_THROTTLE_MS)
            seek(t);
    };
    const endScrub = (clientX, clientY) => {
        const t = scrubTimeRef.current;
        if (t == null)
            return; // already ended (pointerup, then lostpointercapture)
        scrubTimeRef.current = null;
        /* The exact final position — skipped only if the last throttled seek
           already landed on it (a click without movement). */
        if (lastSeekedRef.current !== t)
            seek(t);
        setScrubTime(null);
        onScrubChange?.(null);
        onScrubEnd?.();
        /* Released away from the bar: the hover is over too. */
        if (clientX == null || clientY == null || !isOverBar(clientX, clientY)) {
            setHoverRatio(null);
            hoverFrame.release();
        }
    };
    const onPointerDown = (e) => {
        if (e.button !== 0 || duration <= 0)
            return;
        e.preventDefault(); // no text selection, no focus-scroll mid-drag
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.focus({ preventScroll: true });
        const r = ratioAt(e.clientX);
        const t = r * duration;
        onScrubStart?.();
        setHoverRatio(r);
        scrubTimeRef.current = t;
        setScrubTime(t);
        onScrubChange?.(t);
        seek(t); // immediate response for a plain click
        hoverFrame.request(t);
    };
    const onPointerMove = (e) => {
        if (duration <= 0)
            return;
        const dragging = scrubTimeRef.current != null;
        /* A finger that isn't pressing has no hover. */
        if (!dragging && e.pointerType === 'touch')
            return;
        const r = ratioAt(e.clientX);
        const t = r * duration;
        setHoverRatio(r);
        if (dragging)
            scrubTo(t);
        hoverFrame.request(t);
    };
    /* ── what to draw ── */
    const shownTime = scrubTime ?? current;
    const progress = duration > 0 ? Math.min(100, (shownTime / duration) * 100) : 0;
    const previewTime = scrubTime ?? (hoverRatio != null ? hoverRatio * duration : null);
    const showTooltip = previewTime != null && duration > 0;
    /* Filmstrip frame as the instant placeholder; the exact frame on top once it lands. */
    const stripFrame = previewTime != null ? frameAt(frames, previewTime) : null;
    const hasExact = hoverFrame.frameTime != null;
    const hasPicture = hasExact || !!stripFrame || !!extracting;
    const aspect = hoverFrame.aspect ?? 16 / 9;
    const frameW = Math.round(Math.max(FRAME_MIN_W, Math.min(FRAME_MAX_W, FRAME_H * aspect)));
    const frameH = Math.round(Math.min(FRAME_H, frameW / aspect));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const canvasW = Math.round(frameW * dpr);
    const canvasH = Math.round(frameH * dpr);
    /* Setting a canvas's width/height clears it; put the frame back before paint. */
    const { repaint } = hoverFrame;
    useLayoutEffect(() => {
        repaint();
    }, [canvasW, canvasH, repaint]);
    /* Tooltip centre follows the cursor, clamped so it never hangs past either
       end of the bar (and therefore never past the player's edges). */
    const tipW = hasPicture ? frameW : 64;
    const half = tipW / 2;
    const rawLeft = previewTime != null && duration > 0 ? (previewTime / duration) * barWidth : 0;
    const tipLeft = barWidth > tipW ? Math.max(half, Math.min(barWidth - half, rawLeft)) : barWidth / 2;
    return (_jsxs("div", { ref: barRef, className: "group/bar relative flex h-5 cursor-pointer touch-none select-none items-center outline-none", onPointerDown: onPointerDown, onPointerMove: onPointerMove, onPointerUp: (e) => endScrub(e.clientX, e.clientY), onPointerCancel: () => endScrub(), 
        /* Capture can be lost without a pointerup (alt-tab, element removed). */
        onLostPointerCapture: (e) => endScrub(e.clientX, e.clientY), onPointerLeave: () => {
            if (scrubTimeRef.current != null)
                return; // captured drag: the hover lives on
            setHoverRatio(null);
            hoverFrame.release();
        }, role: "slider", "aria-label": "Seek", "aria-valuemin": 0, "aria-valuemax": Math.round(duration) || 0, "aria-valuenow": Math.round(shownTime) || 0, "aria-valuetext": `${formatDuration(shownTime)} of ${formatDuration(duration)}`, tabIndex: 0, onKeyDown: (e) => {
            let to = null;
            if (e.key === 'ArrowLeft')
                to = current - KEY_STEP_S;
            else if (e.key === 'ArrowRight')
                to = current + KEY_STEP_S;
            else if (e.key === 'Home')
                to = 0;
            else if (e.key === 'End')
                to = duration;
            if (to == null)
                return;
            /* The player also seeks on window-level arrow keys; without this a
               focused bar would jump twice as far. */
            e.preventDefault();
            e.stopPropagation();
            onSeek(Math.max(0, Math.min(duration, to)));
        }, children: [_jsxs("div", { className: `relative w-full rounded-full bg-content/20 transition-[height] duration-150 ${isScrubbing ? 'h-[5px]' : 'h-[3px] group-hover/bar:h-[5px]'}`, children: [hoverRatio != null && !isScrubbing && (_jsx("div", { className: "absolute inset-y-0 left-0 rounded-full bg-content/30", style: { width: `${hoverRatio * 100}%` } })), _jsx("div", { className: "absolute inset-y-0 left-0 rounded-full bg-primary", style: { width: `${progress}%` } })] }), _jsx("div", { className: `pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary shadow transition-[opacity,transform] duration-150 ${isScrubbing ? 'scale-125 opacity-100' : 'opacity-0 group-hover/bar:opacity-100'}`, style: { left: `${progress}%` } }), showTooltip && (_jsxs("div", { className: "pointer-events-none absolute bottom-7 z-10 -translate-x-1/2", style: { left: `${tipLeft}px`, width: `${tipW}px` }, children: [hasPicture && (_jsxs("div", { className: "relative mb-1 overflow-hidden rounded-lg border border-white/15 bg-black shadow-2xl shadow-black/60", style: { width: frameW, height: frameH }, children: [stripFrame ? (_jsx("img", { src: stripFrame.dataUrl, alt: "", draggable: false, className: "absolute inset-0 h-full w-full object-cover" })) : (!hasExact && (_jsx("div", { className: "absolute inset-0 flex items-center justify-center bg-content/[0.06]", children: _jsx("span", { className: "h-4 w-4 animate-spin rounded-full border-2 border-content/20 border-t-content/60" }) }))), _jsx("canvas", { ref: hoverFrame.attach, width: canvasW, height: canvasH, className: `absolute inset-0 h-full w-full ${hasExact ? 'opacity-100' : 'opacity-0'}` })] })), _jsx("p", { className: "text-center text-[11px] font-semibold tabular-nums text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]", children: formatDuration(previewTime ?? 0) })] }))] }));
}
