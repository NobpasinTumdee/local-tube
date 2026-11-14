import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { memo, useRef, useEffect, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Image as ImageIcon, Film, PlaySquare, Volume2, VolumeX, Plus, Play, Pause, Clock, Heart, ListPlus, Check, Tag, Hash, X, Lock } from 'lucide-react';
import { useStore, normalizeTag } from '../store/useStore';
import { useVaultStore } from '../store/useVaultStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { generateThumbnail, generateImageThumbnail, thumbnailQueue, isAbortError } from '../utils/generateThumbnail';
import { rememberThumbnail, touchThumbnail } from '../utils/thumbnailCache';
import { useInViewport } from '../hooks/useInViewport';
import SkeletonTile from './SkeletonTile';
import { formatDuration, formatRelative, formatResolution } from '../utils/format';
import { DND_MEDIA_ID } from '../utils/layoutGrid';
const HOVER_DELAY_MS = 500;
/** Must match the `scale-105` on the pop-out, so the viewport clamp accounts for it. */
const POP_SCALE = 1.05;
const POP_MARGIN = 12;
/**
 * Where the pop-out lands: a box of the media's natural aspect ratio that
 * just covers the card's (cropped) slot, centred on it. Covering rather than
 * fitting inside means the slot never peeks out from behind — a 9:16 clip in
 * a 16:9 slot grows downward and upward to its real shape instead of
 * shrinking to a sliver. Then it is scaled down and nudged as needed so the
 * whole thing, including the 5% scale-up, stays on screen.
 */
function popOutBox(slot, aspect) {
    const slotAspect = slot.width / slot.height;
    let width = aspect >= slotAspect ? slot.height * aspect : slot.width;
    let height = width / aspect;
    const maxW = (window.innerWidth - POP_MARGIN * 2) / POP_SCALE;
    const maxH = (window.innerHeight - POP_MARGIN * 2) / POP_SCALE;
    const k = Math.min(1, maxW / width, maxH / height);
    width *= k;
    height *= k;
    /* The scale grows the box by this much on each side. */
    const padX = (width * (POP_SCALE - 1)) / 2 + POP_MARGIN;
    const padY = (height * (POP_SCALE - 1)) / 2 + POP_MARGIN;
    const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
    return {
        left: clamp(slot.left + slot.width / 2 - width / 2, padX, window.innerWidth - width - padX),
        top: clamp(slot.top + slot.height / 2 - height / 2, padY, window.innerHeight - height - padY),
        width,
        height,
    };
}
/* Stable identity: returning a fresh [] from the selector would make the
   store think the value changed on every render. */
const EMPTY_PLAYLISTS = [];
/**
 * "Move to Private Vault" row in the card menu.
 *
 * Renders nothing while the vault is locked: offering it would either need
 * the decrypted membership (which we don't have) or would silently queue a
 * change against a list we can't read.
 */
function VaultMenuItem({ mediaId }) {
    const isUnlocked = useVaultStore((s) => s.isVaultUnlocked);
    const inVault = useVaultStore((s) => s.mediaIds.includes(mediaId));
    const addToVault = useVaultStore((s) => s.addToVault);
    const removeFromVault = useVaultStore((s) => s.removeFromVault);
    if (!isUnlocked)
        return null;
    return (_jsxs("button", { onClick: () => void (inVault ? removeFromVault(mediaId) : addToVault(mediaId)), className: "flex w-full items-center gap-2 border-t border-content/10 px-3 py-2 text-left text-sm text-content/80 transition hover:bg-content/10", children: [_jsx(Lock, { className: `h-3.5 w-3.5 shrink-0 ${inVault ? 'text-primary' : 'text-content/40'}` }), _jsx("span", { className: "min-w-0 flex-1 truncate", children: inVault ? 'Remove from Private Vault' : 'Move to Private Vault' }), inVault && _jsx(Check, { className: "h-3.5 w-3.5 shrink-0 text-primary", strokeWidth: 3 })] }));
}
function MediaCard({ video }) {
    const meta = useStore((s) => s.videoMeta[video.id]);
    const setVideoMeta = useStore((s) => s.setVideoMeta);
    const playVideo = useStore((s) => s.playVideo);
    const viewImage = useStore((s) => s.viewImage);
    const layoutMode = useStore((s) => s.layoutMode);
    const addToLayout = useStore((s) => s.addToLayout);
    const cardAspectRatio = useStore((s) => s.cardAspectRatio);
    /* favorites & virtual playlists */
    const isFav = useStore((s) => s.favorites.includes(video.id));
    /* Subscribed only while the menu is open. `virtualPlaylists` gets a new
       array identity on every playlist edit, and an unconditional subscription
       re-renders every card in the library each time one changes. */
    const [menuOpen, setMenuOpen] = useState(false);
    const playlists = useStore((s) => (menuOpen ? s.virtualPlaylists : EMPTY_PLAYLISTS));
    const toggleFavorite = useStore((s) => s.toggleFavorite);
    const togglePlaylistItem = useStore((s) => s.togglePlaylistItem);
    const createPlaylist = useStore((s) => s.createPlaylist);
    const addToPlaylist = useStore((s) => s.addToPlaylist);
    /* custom tags for this item */
    const tags = useStore((s) => s.mediaTags[video.id]);
    const addTag = useStore((s) => s.addTag);
    const removeTag = useStore((s) => s.removeTag);
    const [cardRef, inView] = useInViewport();
    const [failed, setFailed] = useState(false);
    /* local dimension capture for images (videos get theirs from extraction) */
    const [imgDims, setImgDims] = useState(null);
    /* playlist dropdown (rendered via portal so card/shelf overflow can't clip it) */
    const [menuPos, setMenuPos] = useState(null);
    const [newName, setNewName] = useState('');
    const plBtnRef = useRef(null);
    const menuRef = useRef(null);
    /* tag editor menu (also a portal) */
    const [tagMenuOpen, setTagMenuOpen] = useState(false);
    const [tagMenuPos, setTagMenuPos] = useState(null);
    const [tagInput, setTagInput] = useState('');
    const [tagSuggestions, setTagSuggestions] = useState([]);
    const tagBtnRef = useRef(null);
    const tagMenuRef = useRef(null);
    useEffect(() => {
        if (!menuOpen)
            return;
        const onDown = (e) => {
            if (menuRef.current?.contains(e.target) || plBtnRef.current?.contains(e.target))
                return;
            setMenuOpen(false);
        };
        const close = () => setMenuOpen(false);
        const onKey = (e) => { if (e.key === 'Escape')
            setMenuOpen(false); };
        window.addEventListener('mousedown', onDown);
        window.addEventListener('scroll', close, true);
        window.addEventListener('resize', close);
        window.addEventListener('keydown', onKey);
        return () => {
            window.removeEventListener('mousedown', onDown);
            window.removeEventListener('scroll', close, true);
            window.removeEventListener('resize', close);
            window.removeEventListener('keydown', onKey);
        };
    }, [menuOpen]);
    const openPlaylistMenu = (e) => {
        e.stopPropagation();
        setTagMenuOpen(false);
        const r = plBtnRef.current?.getBoundingClientRect();
        if (r)
            setMenuPos({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
        setMenuOpen((o) => !o);
    };
    const createAndAdd = () => {
        const name = newName.trim();
        if (!name)
            return;
        addToPlaylist(createPlaylist(name), video.id);
        setNewName('');
    };
    /* ── tag editor ── */
    useEffect(() => {
        if (!tagMenuOpen)
            return;
        const onDown = (e) => {
            if (tagMenuRef.current?.contains(e.target) || tagBtnRef.current?.contains(e.target))
                return;
            setTagMenuOpen(false);
        };
        const close = () => setTagMenuOpen(false);
        const onKey = (e) => { if (e.key === 'Escape')
            setTagMenuOpen(false); };
        window.addEventListener('mousedown', onDown);
        window.addEventListener('scroll', close, true);
        window.addEventListener('resize', close);
        window.addEventListener('keydown', onKey);
        return () => {
            window.removeEventListener('mousedown', onDown);
            window.removeEventListener('scroll', close, true);
            window.removeEventListener('resize', close);
            window.removeEventListener('keydown', onKey);
        };
    }, [tagMenuOpen]);
    const openTagMenu = (e) => {
        e.stopPropagation();
        setMenuOpen(false);
        const r = tagBtnRef.current?.getBoundingClientRect();
        if (r)
            setTagMenuPos({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
        /* snapshot all previously-used tags across the library (non-reactive) */
        const all = useStore.getState().mediaTags;
        const set = new Set();
        for (const arr of Object.values(all))
            for (const t of arr)
                set.add(t);
        (tags ?? []).forEach((t) => set.delete(t));
        setTagSuggestions([...set].sort((a, b) => a.localeCompare(b)));
        setTagMenuOpen((o) => !o);
    };
    const commitTag = (raw) => {
        addTag(video.id, raw);
        setTagInput('');
        const norm = normalizeTag(raw);
        if (norm)
            setTagSuggestions((s) => s.filter((t) => t !== norm));
    };
    const isImage = video.mediaType === 'image';
    /*
     * ── hover preview state ──
     * Two modes, chosen by the `enableHoverPreview` setting:
     *  - on:  the card pops out of its slot at the media's natural aspect ratio
     *         (videos play there; images show the full-resolution file).
     *  - off: the original behaviour — videos play inside the cropped slot,
     *         images do nothing.
     */
    const enableHoverPreview = useSettingsStore((s) => s.enableHoverPreview);
    const thumbBoxRef = useRef(null);
    /* True between mouseenter and mouseleave. The preview starts after awaits
       (the hover delay, then getFile), and without this a quick pass over a
       card would open a preview after the cursor had already gone. */
    const hoveringRef = useRef(false);
    /* `from` is the slot the card occupies, `to` where the pop-out lands. It
       mounts at `from` and transitions to `to`, so it grows out of the card. */
    const [pop, setPop] = useState(null);
    const [popOpen, setPopOpen] = useState(false);
    const naturalAspect = meta?.width && meta?.height
        ? meta.width / meta.height
        : imgDims
            ? imgDims.w / imgDims.h
            : undefined;
    const previewVideoRef = useRef(null);
    const hoverTimerRef = useRef();
    const previewUrlRef = useRef(null);
    const [previewUrl, setPreviewUrl] = useState(null);
    const [previewMuted, setPreviewMuted] = useState(true);
    /* pop-out control bar */
    const [previewPaused, setPreviewPaused] = useState(false);
    const [previewTime, setPreviewTime] = useState(0);
    const [previewDur, setPreviewDur] = useState(0);
    const previewStartedRef = useRef(false);
    /*
     * Thumbnail extraction, scoped to the time this card is near the viewport.
     *
     * The controller is the cancellation handle: scrolling past aborts the work
     * whether it is mid-decode or still queued behind the concurrency gate.
     * Without it a fast scroll through a thousand cards left a thousand
     * extractions to grind through, long after the user had moved on.
     */
    const abortRef = useRef(null);
    /*
     * A ref, not state, and deliberately so. As state it fed `load`'s dependency
     * list, so starting a load changed `load`'s identity, which re-ran the
     * effect below, whose cleanup aborted the extraction that had just started —
     * and the re-run then bailed out because the flag was set. Nothing ever
     * finished. Nothing here needs a render, so nothing here is state.
     */
    const requestedRef = useRef(false);
    const load = useCallback(async (signal) => {
        if (requestedRef.current)
            return;
        requestedRef.current = true;
        try {
            const file = await video.handle.getFile();
            if (signal.aborted)
                return;
            /* Pass 1 lands here: the blurred frame goes straight into the store, so
               the card swaps shimmer for content before the full encode finishes. */
            const onPreview = (lqipUrl) => {
                if (!signal.aborted)
                    setVideoMeta(video.id, { lqipUrl });
            };
            const result = isImage
                ? await thumbnailQueue.run(() => generateImageThumbnail(file, { signal, onPreview }), signal)
                : await thumbnailQueue.run(() => generateThumbnail(file, { signal, onPreview }), signal);
            if (signal.aborted) {
                /* Finished just as we were cancelled — nobody will ever show it. */
                URL.revokeObjectURL(result.url);
                return;
            }
            setVideoMeta(video.id, {
                thumbnailUrl: result.url,
                lqipUrl: result.lqipUrl,
                duration: result.duration,
                width: result.width,
                height: result.height,
            });
            rememberThumbnail(video.id, result.url);
        }
        catch (err) {
            /* A cancelled card is not a broken one: let it try again next time it
               scrolls back into view. */
            if (isAbortError(err))
                requestedRef.current = false;
            else
                setFailed(true);
        }
    }, [video, setVideoMeta, isImage]);
    const hasThumb = !!meta?.thumbnailUrl;
    useEffect(() => {
        if (!inView) {
            /* Scrolled past: drop the queued or in-flight extraction. */
            abortRef.current?.abort();
            abortRef.current = null;
            return;
        }
        if (hasThumb) {
            /* Already have one: mark it recently used so the LRU keeps it. */
            touchThumbnail(video.id);
            return;
        }
        const controller = new AbortController();
        abortRef.current = controller;
        void load(controller.signal);
        return () => controller.abort();
    }, [inView, hasThumb, load, video.id]);
    /* ── Release preview blob URL on unmount (memory-leak guard) ── */
    useEffect(() => {
        return () => {
            clearTimeout(hoverTimerRef.current);
            if (previewUrlRef.current) {
                URL.revokeObjectURL(previewUrlRef.current);
                previewUrlRef.current = null;
            }
        };
    }, []);
    const startPreview = useCallback(async () => {
        if (!hoveringRef.current)
            return;
        if (enableHoverPreview) {
            /* Pop out straight away with the thumbnail; the video / full image
               fades in on top once the file is open. */
            const r = thumbBoxRef.current?.getBoundingClientRect();
            if (r && r.width > 0 && r.height > 0) {
                const from = { left: r.left, top: r.top, width: r.width, height: r.height };
                setPop({ from, to: popOutBox(from, naturalAspect ?? r.width / r.height) });
            }
        }
        if (previewUrlRef.current)
            return;
        try {
            const file = await video.handle.getFile();
            if (!hoveringRef.current || previewUrlRef.current)
                return;
            const url = URL.createObjectURL(file);
            previewUrlRef.current = url;
            setPreviewUrl(url);
        }
        catch {
            /* silent — fallback to thumbnail */
        }
    }, [video, enableHoverPreview, naturalAspect]);
    const stopPreview = useCallback(() => {
        hoveringRef.current = false;
        clearTimeout(hoverTimerRef.current);
        const el = previewVideoRef.current;
        if (el) {
            try {
                el.pause();
            }
            catch { /* noop */ }
        }
        setPop(null);
        setPreviewPaused(false);
        setPreviewTime(0);
        setPreviewDur(0);
        previewStartedRef.current = false;
        setPreviewUrl(null);
        if (previewUrlRef.current) {
            URL.revokeObjectURL(previewUrlRef.current);
            previewUrlRef.current = null;
        }
    }, []);
    /*
     * While popped out: flip to the expanded box a frame after mounting (so the
     * transition has a starting point to animate from), and close on any scroll
     * or resize — the pop-out is fixed to the viewport at coordinates measured
     * from the card, and both of those move the card out from under it.
     */
    useEffect(() => {
        if (!pop) {
            setPopOpen(false);
            return;
        }
        let inner = 0;
        const outer = requestAnimationFrame(() => {
            inner = requestAnimationFrame(() => setPopOpen(true));
        });
        window.addEventListener('scroll', stopPreview, true);
        window.addEventListener('resize', stopPreview);
        return () => {
            cancelAnimationFrame(outer);
            cancelAnimationFrame(inner);
            window.removeEventListener('scroll', stopPreview, true);
            window.removeEventListener('resize', stopPreview);
        };
        /* Keyed on open/closed, not on `pop` itself: correcting the target box
           once real dimensions arrive must not restart the animation. */
    }, [!!pop, stopPreview]);
    /** Dimensions were unknown when the pop-out opened — re-aim it now that the media has loaded. */
    const correctPopAspect = (mw, mh) => {
        if (naturalAspect || !mw || !mh)
            return;
        setPop((p) => (p ? { from: p.from, to: popOutBox(p.from, mw / mh) } : p));
    };
    const onMouseEnter = () => {
        if (isImage && !enableHoverPreview)
            return; // images only preview as a pop-out
        hoveringRef.current = true;
        clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = setTimeout(startPreview, HOVER_DELAY_MS);
    };
    const onMouseLeave = () => stopPreview();
    const thumb = meta?.thumbnailUrl;
    const lqip = meta?.lqipUrl;
    const dur = meta?.duration;
    /* ── Uniform aspect ratio from display preference (media fills via object-cover) ── */
    const w = meta?.width ?? imgDims?.w;
    const h = meta?.height ?? imgDims?.h;
    const resolution = formatResolution(w, h);
    const aspectClass = cardAspectRatio === '9/16' ? 'aspect-[9/16]' : cardAspectRatio === '1/1' ? 'aspect-square' : 'aspect-video';
    /* In layout mode a click drops the item (video OR image) into a slot. */
    const layoutTarget = layoutMode;
    function handleClick() {
        stopPreview();
        if (layoutMode) {
            addToLayout(video.id);
            return;
        }
        if (isImage)
            viewImage(video.id);
        else
            playVideo(video.id);
    }
    /* The in-slot video only exists when the pop-out is not showing it. */
    const inlineVideo = !!previewUrl && !pop && !isImage;
    /* ── pop-out control bar ── */
    /* Until the file's own metadata loads, the extracted duration fills in. */
    const barDur = previewDur || dur || 0;
    const togglePreviewPlay = () => {
        const el = previewVideoRef.current;
        if (!el)
            return;
        if (el.paused)
            el.play().catch(() => { });
        else
            el.pause();
    };
    const seekPreview = (e) => {
        const el = previewVideoRef.current;
        if (!el || !Number.isFinite(el.duration) || el.duration <= 0)
            return;
        /* The rect is measured after the pop-out's scale, and so is clientX, so
           the ratio is right without knowing the scale. */
        const r = e.currentTarget.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
        el.currentTime = ratio * el.duration;
        setPreviewTime(el.currentTime);
    };
    /* Rendered in the card's corner normally, and in the pop-out's corner while
       that is covering the card. Never both, so the button refs stay unique. */
    const actionButtons = (_jsxs(_Fragment, { children: [inlineVideo && (_jsx("button", { onClick: (e) => { e.stopPropagation(); setPreviewMuted((m) => !m); }, className: "flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white/90 backdrop-blur-sm transition hover:bg-black/90", "aria-label": previewMuted ? 'Unmute preview' : 'Mute preview', children: previewMuted ? _jsx(VolumeX, { className: "h-4 w-4" }) : _jsx(Volume2, { className: "h-4 w-4" }) })), _jsx("button", { onClick: (e) => { e.stopPropagation(); toggleFavorite(video.id); }, className: `flex h-8 w-8 items-center justify-center rounded-full backdrop-blur-sm transition ${isFav ? 'bg-black/60 text-primary' : 'bg-black/50 text-white/90 hover:bg-black/80'}`, "aria-label": isFav ? 'Remove from favorites' : 'Add to favorites', title: isFav ? 'Unfavorite' : 'Favorite', children: _jsx(Heart, { className: `h-4 w-4 ${isFav ? 'fill-current' : ''}` }) }), _jsx("button", { ref: plBtnRef, onClick: openPlaylistMenu, className: `flex h-8 w-8 items-center justify-center rounded-full backdrop-blur-sm transition ${menuOpen ? 'bg-black/80 text-white' : 'bg-black/50 text-white/90 hover:bg-black/80'}`, "aria-label": "Add to playlist", title: "Add to playlist", children: _jsx(ListPlus, { className: "h-4 w-4" }) }), _jsx("button", { ref: tagBtnRef, onClick: openTagMenu, className: `flex h-8 w-8 items-center justify-center rounded-full backdrop-blur-sm transition ${tagMenuOpen ? 'bg-black/80 text-white' : 'bg-black/50 text-white/90 hover:bg-black/80'}`, "aria-label": "Edit tags", title: "Tags", children: _jsx(Tag, { className: "h-4 w-4" }) })] }));
    /*
     * Off-screen: the placeholder only. Everything expensive about a card —
     * the decoded <img>, the hover handlers, the drag wiring, the portals —
     * stays unmounted until it is within a screen of the viewport, and is torn
     * down again once it is a screen past. Scrolling a 5,000-file folder keeps
     * roughly a constant number of live images rather than one per file seen.
     *
     * `content-visibility` lets the browser skip layout and paint for the
     * placeholder too, and `contain-intrinsic-size` tells it what height to
     * assume so the scrollbar does not jump as tiles come and go.
     */
    if (!inView) {
        return (_jsx("div", { ref: cardRef, style: { contentVisibility: 'auto', containIntrinsicSize: '320px' }, children: lqip ? (
            /* Already seen once: keep the blur rather than regressing to a
               shimmer. A 16px JPEG costs well under a kilobyte decoded, so
               doing this for every off-screen card is still nothing. */
            _jsx("div", { className: `relative overflow-hidden rounded-2xl bg-content/[0.04] ring-1 ring-content/[0.06] ${aspectClass}`, children: _jsx("img", { src: lqip, alt: "", "aria-hidden": "true", className: "h-full w-full scale-110 object-cover opacity-70 blur-xl" }) })) : (_jsx(SkeletonTile, {})) }));
    }
    return (_jsxs("div", { ref: cardRef, className: "group cursor-pointer outline-none", onClick: handleClick, onMouseEnter: onMouseEnter, onMouseLeave: onMouseLeave, 
        /* Videos and images are both draggable onto a specific grid slot */
        draggable: layoutTarget, onDragStart: layoutTarget
            ? (e) => {
                stopPreview();
                e.dataTransfer.setData(DND_MEDIA_ID, video.id);
                e.dataTransfer.effectAllowed = 'copy';
            }
            : undefined, children: [_jsxs("div", { ref: thumbBoxRef, className: `relative overflow-hidden rounded-2xl bg-content/[0.04] shadow-lg shadow-black/20 ring-1 ring-content/[0.06] transition-all duration-300 ease-out will-change-transform group-hover:-translate-y-1 group-hover:scale-[1.03] group-hover:shadow-2xl group-hover:shadow-black/40 group-hover:ring-primary/30 ${aspectClass}`, children: [lqip && (_jsx("img", { src: lqip, alt: "", "aria-hidden": "true", className: `absolute inset-0 h-full w-full scale-110 object-cover blur-xl transition-opacity duration-500 ${thumb ? 'opacity-0' : 'opacity-70'}` })), thumb ? (_jsx("img", { src: thumb, alt: video.title, onLoad: (e) => {
                            if (isImage && !imgDims) {
                                const t = e.currentTarget;
                                if (t.naturalWidth)
                                    setImgDims({ w: t.naturalWidth, h: t.naturalHeight });
                            }
                        }, className: `relative h-full w-full object-cover opacity-100 transition-opacity duration-300 ${inlineVideo ? 'opacity-0' : ''}`, loading: "lazy" })) : failed ? (_jsx("div", { className: "flex h-full w-full items-center justify-center", children: _jsx(PlaySquare, { className: "h-10 w-10 text-content/10", strokeWidth: 1.5 }) })) : lqip ? null : (
                    /* Nothing to show yet. Once the blurred frame arrives it takes over,
                       so the shimmer only covers the gap before the first decode. */
                    _jsx("div", { className: "absolute inset-0", children: _jsx(SkeletonTile, { active: true, bare: true, fill: true }) })), inlineVideo && previewUrl && (_jsx("video", { ref: previewVideoRef, src: previewUrl, autoPlay: true, muted: previewMuted, loop: true, playsInline: true, className: "absolute inset-0 h-full w-full bg-black object-cover", onCanPlay: () => {
                            const el = previewVideoRef.current;
                            if (el)
                                el.play().catch(() => { });
                        } })), _jsxs("span", { className: "absolute left-2 top-2 z-10 flex items-center gap-1 rounded-md bg-black/55 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/90 backdrop-blur-sm", children: [isImage ? _jsx(ImageIcon, { className: "h-3 w-3" }) : _jsx(Film, { className: "h-3 w-3" }), isImage ? 'Photo' : 'Video'] }), !isImage && !previewUrl && (_jsx("div", { className: "pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-300 group-hover:opacity-100", children: _jsx("span", { className: "flex h-14 w-14 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-sm ring-1 ring-white/20", children: _jsx(Play, { className: "ml-0.5 h-6 w-6 fill-current" }) }) })), !pop && (_jsx("div", { className: `absolute right-2 top-2 z-30 flex items-center gap-1.5 transition-opacity ${isFav || menuOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`, children: actionButtons })), pop && createPortal(_jsxs("div", { className: `fixed z-50 cursor-pointer overflow-hidden rounded-xl bg-black shadow-2xl shadow-black/60 ring-2 ring-white/20 transition-all duration-200 ease-out ${popOpen ? 'pointer-events-auto scale-105 opacity-100' : 'pointer-events-none scale-100 opacity-0'}`, style: popOpen ? pop.to : pop.from, 
                        /* The box covers the card, so in layout mode it has to be the drag handle too. */
                        draggable: layoutTarget, onDragStart: layoutTarget
                            ? (e) => {
                                e.dataTransfer.setData(DND_MEDIA_ID, video.id);
                                e.dataTransfer.effectAllowed = 'copy';
                                /* Deferred: removing the element being dragged from inside
                                   its own dragstart cancels the drag. */
                                setTimeout(stopPreview, 0);
                            }
                            : undefined, children: [thumb && (_jsx("img", { src: thumb, alt: "", "aria-hidden": "true", draggable: false, className: "absolute inset-0 h-full w-full object-cover" })), previewUrl && (isImage ? (_jsx("img", { src: previewUrl, alt: video.title, draggable: false, onLoad: (e) => correctPopAspect(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight), className: "absolute inset-0 h-full w-full object-cover" })) : (_jsx("video", { ref: previewVideoRef, src: previewUrl, autoPlay: true, muted: previewMuted, loop: true, playsInline: true, className: "absolute inset-0 h-full w-full object-cover", onLoadedMetadata: (e) => {
                                    const el = e.currentTarget;
                                    correctPopAspect(el.videoWidth, el.videoHeight);
                                    if (Number.isFinite(el.duration))
                                        setPreviewDur(el.duration);
                                }, onCanPlay: (e) => {
                                    /* Only the first time: canplay fires again after every seek,
                                       and must not restart a preview the user has paused. */
                                    if (previewStartedRef.current)
                                        return;
                                    previewStartedRef.current = true;
                                    e.currentTarget.play().catch(() => { });
                                }, onTimeUpdate: (e) => setPreviewTime(e.currentTarget.currentTime), onPlay: () => setPreviewPaused(false), onPause: () => setPreviewPaused(true) }))), _jsx("div", { className: "absolute right-2 top-2 z-10 flex items-center gap-1.5", children: actionButtons }), _jsx("div", { className: "absolute inset-x-0 bottom-0 z-10 w-full cursor-default bg-gradient-to-t from-black/90 via-black/55 to-transparent px-2.5 pb-2 pt-8", 
                                /* Using a control is not "open this item". */
                                onClick: (e) => e.stopPropagation(), children: isImage ? (_jsxs("div", { className: "flex flex-wrap items-center gap-1.5", children: [resolution && _jsx(MetaChip, { children: resolution }), _jsx(MetaChip, { children: formatRelative(video.lastModified) })] })) : (_jsxs("div", { className: "flex items-center gap-1.5", children: [_jsx("button", { onClick: togglePreviewPlay, disabled: !previewUrl, className: "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white transition hover:bg-white/20 disabled:opacity-40", "aria-label": previewPaused ? 'Play preview' : 'Pause preview', children: previewPaused ? _jsx(Play, { className: "ml-0.5 h-4 w-4 fill-current" }) : _jsx(Pause, { className: "h-4 w-4 fill-current" }) }), _jsx("button", { onClick: () => setPreviewMuted((m) => !m), className: "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white transition hover:bg-white/20", "aria-label": previewMuted ? 'Unmute preview' : 'Mute preview', children: previewMuted ? _jsx(VolumeX, { className: "h-4 w-4" }) : _jsx(Volume2, { className: "h-4 w-4" }) }), _jsx("div", { role: "slider", "aria-label": "Seek preview", "aria-valuemin": 0, "aria-valuemax": Math.round(barDur), "aria-valuenow": Math.round(previewTime), className: "group/seek flex h-7 min-w-0 flex-1 cursor-pointer touch-none items-center", onPointerDown: (e) => {
                                                if (e.button !== 0)
                                                    return;
                                                e.currentTarget.setPointerCapture(e.pointerId);
                                                seekPreview(e);
                                            }, onPointerMove: (e) => {
                                                if (e.currentTarget.hasPointerCapture(e.pointerId))
                                                    seekPreview(e);
                                            }, children: _jsx("div", { className: "relative h-1 w-full overflow-hidden rounded-full bg-white/25 transition-[height] group-hover/seek:h-1.5", children: _jsx("div", { className: "absolute inset-y-0 left-0 rounded-full bg-primary", style: { width: `${barDur > 0 ? Math.min(100, (previewTime / barDur) * 100) : 0}%` } }) }) }), _jsxs("span", { className: "shrink-0 whitespace-nowrap text-[11px] font-semibold tabular-nums text-white/90", children: [formatDuration(previewTime), barDur > 0 && _jsxs("span", { className: "text-white/55", children: [" / ", formatDuration(barDur)] })] })] })) })] }), document.body), menuOpen && menuPos && createPortal(_jsxs("div", { ref: menuRef, className: "fixed z-[300] w-60 overflow-hidden rounded-xl border border-content/10 bg-surface/95 shadow-2xl shadow-black/50 backdrop-blur-xl", style: { top: menuPos.top, right: menuPos.right }, onClick: (e) => e.stopPropagation(), children: [_jsx("div", { className: "border-b border-content/10 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-content/50", children: "Add to playlist" }), _jsxs("div", { className: "max-h-56 overflow-y-auto py-1 scrollbar-thin", children: [playlists.length === 0 && (_jsx("p", { className: "px-3 py-2 text-xs text-content/40", children: "No playlists yet \u2014 create one below." })), playlists.map((p) => {
                                        const has = p.mediaIds.includes(video.id);
                                        return (_jsxs("button", { onClick: () => togglePlaylistItem(p.id, video.id), className: "flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-content/80 transition hover:bg-content/10", children: [_jsx("span", { className: `flex h-4 w-4 shrink-0 items-center justify-center rounded border ${has ? 'border-primary bg-primary text-white' : 'border-content/30'}`, children: has && _jsx(Check, { className: "h-3 w-3", strokeWidth: 3 }) }), _jsx("span", { className: "min-w-0 flex-1 truncate", children: p.title }), _jsx("span", { className: "text-[10px] tabular-nums text-content/30", children: p.mediaIds.length })] }, p.id));
                                    })] }), _jsx(VaultMenuItem, { mediaId: video.id }), _jsxs("div", { className: "flex items-center gap-1 border-t border-content/10 p-2", children: [_jsx("input", { value: newName, onChange: (e) => setNewName(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') {
                                            e.preventDefault();
                                            createAndAdd();
                                        } }, placeholder: "New playlist\u2026", className: "h-8 min-w-0 flex-1 rounded-lg border border-content/10 bg-content/5 px-2 text-sm text-content placeholder-content/40 outline-none focus:border-primary/50" }), _jsxs("button", { onClick: createAndAdd, disabled: !newName.trim(), className: "flex h-8 shrink-0 items-center gap-1 rounded-lg bg-primary px-2.5 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-40", children: [_jsx(Plus, { className: "h-3.5 w-3.5" }), " Add"] })] })] }), document.body), tagMenuOpen && tagMenuPos && createPortal(_jsxs("div", { ref: tagMenuRef, className: "fixed z-[300] w-64 overflow-hidden rounded-xl border border-content/10 bg-surface/95 shadow-2xl shadow-black/50 backdrop-blur-xl", style: { top: tagMenuPos.top, right: tagMenuPos.right }, onClick: (e) => e.stopPropagation(), children: [_jsx("div", { className: "border-b border-content/10 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-content/50", children: "Tags" }), tags && tags.length > 0 && (_jsx("div", { className: "flex flex-wrap gap-1.5 px-3 pt-2.5", children: tags.map((t) => (_jsxs("span", { className: "flex items-center gap-1 rounded-full bg-primary/15 py-0.5 pl-2 pr-1 text-xs font-medium text-primary", children: [t, _jsx("button", { onClick: () => removeTag(video.id, t), className: "flex h-4 w-4 items-center justify-center rounded-full hover:bg-primary/25", "aria-label": `Remove tag ${t}`, children: _jsx(X, { className: "h-3 w-3" }) })] }, t))) })), _jsxs("div", { className: "flex items-center gap-1 p-2", children: [_jsx("input", { value: tagInput, onChange: (e) => setTagInput(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') {
                                            e.preventDefault();
                                            commitTag(tagInput);
                                        } }, placeholder: "Add a tag\u2026", className: "h-8 min-w-0 flex-1 rounded-lg border border-content/10 bg-content/5 px-2 text-sm text-content placeholder-content/40 outline-none focus:border-primary/50" }), _jsxs("button", { onClick: () => commitTag(tagInput), disabled: !tagInput.trim(), className: "flex h-8 shrink-0 items-center gap-1 rounded-lg bg-primary px-2.5 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-40", children: [_jsx(Plus, { className: "h-3.5 w-3.5" }), " Add"] })] }), tagSuggestions.length > 0 && (_jsxs("div", { className: "border-t border-content/10 px-3 py-2", children: [_jsx("p", { className: "mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-content/40", children: "Previously used" }), _jsx("div", { className: "flex max-h-28 flex-wrap gap-1.5 overflow-y-auto scrollbar-thin", children: tagSuggestions.map((t) => (_jsxs("button", { onClick: () => commitTag(t), className: "flex items-center gap-1 rounded-full border border-content/10 bg-content/[0.03] px-2 py-0.5 text-xs font-medium text-content/60 transition hover:border-primary/40 hover:text-primary", children: [_jsx(Hash, { className: "h-2.5 w-2.5 opacity-70" }), t] }, t))) })] }))] }), document.body), tags && tags.length > 0 && (_jsxs("div", { className: "pointer-events-none absolute inset-x-2 bottom-2 z-10 flex flex-wrap gap-1 transition-opacity duration-200 group-hover:opacity-0", children: [tags.slice(0, 3).map((t) => (_jsxs("span", { className: "flex items-center gap-0.5 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-semibold text-white/90 backdrop-blur-sm", children: [_jsx(Hash, { className: "h-2.5 w-2.5 opacity-70" }), t] }, t))), tags.length > 3 && (_jsxs("span", { className: "rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-semibold text-white/80 backdrop-blur-sm", children: ["+", tags.length - 3] }))] })), _jsx("div", { className: "pointer-events-none absolute inset-x-0 bottom-0 translate-y-2 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-3 pb-2.5 pt-10 opacity-0 transition-all duration-300 ease-out group-hover:translate-y-0 group-hover:opacity-100", children: _jsxs("div", { className: "flex flex-wrap items-center gap-1.5", children: [!isImage && dur != null && dur > 0 && (_jsxs(MetaChip, { children: [_jsx(Clock, { className: "h-3 w-3" }), formatDuration(dur)] })), resolution && _jsx(MetaChip, { children: resolution }), _jsx(MetaChip, { children: formatRelative(video.lastModified) })] }) }), layoutTarget && (_jsx("div", { className: "pointer-events-none absolute inset-0 z-10 flex items-center justify-center opacity-0 transition group-hover:opacity-100", children: _jsxs("span", { className: "flex items-center gap-1 rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-white shadow-lg", children: [_jsx(Plus, { className: "h-3.5 w-3.5" }), " Add to layout"] }) }))] }), _jsxs("div", { className: "mt-3 flex gap-3", children: [_jsx("div", { className: `mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[12px] font-bold uppercase text-white shadow-sm ${isImage
                            ? 'bg-gradient-to-br from-emerald-500 to-teal-500'
                            : 'bg-gradient-to-br from-primary to-accent'}`, children: video.playlist.charAt(0) }), _jsxs("div", { className: "min-w-0 flex-1", children: [_jsx("h3", { className: "line-clamp-2 text-[15px] font-semibold leading-snug tracking-[-0.01em] text-content/95 transition-colors group-hover:text-content", children: video.title }), _jsx("p", { className: "mt-1 truncate text-[13px] font-medium text-content/45", children: video.playlist })] })] })] }));
}
/*
 * `video` entries come from the scan and keep their identity until the
 * workspace is re-scanned, so the default shallow compare is exactly right:
 * a card re-renders for its own store slices and for nothing else. Unrelated
 * global churn — another slot playing, a tag added elsewhere, the layout
 * template changing — no longer touches it.
 */
export default memo(MediaCard);
/* ─── Small pill used in the hover metadata rail ─── */
function MetaChip({ children }) {
    return (_jsx("span", { className: "flex items-center gap-1 rounded-md bg-white/15 px-1.5 py-0.5 text-[11px] font-semibold text-white backdrop-blur-sm", children: children }));
}
