import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, RotateCcw, PictureInPicture2 } from 'lucide-react';
import { useStore } from '../store/useStore';
import { useImagePiP } from '../hooks/useImagePiP';
import { formatSize, formatRelative } from '../utils/format';
import ZoomableImage, { MAX_ZOOM, MIN_ZOOM } from './ZoomableImage';
export default function ImageViewer() {
    const currentImageId = useStore((s) => s.currentImageId);
    const videos = useStore((s) => s.videos);
    const closeImage = useStore((s) => s.closeImage);
    const viewImage = useStore((s) => s.viewImage);
    const image = useMemo(() => videos.find((v) => v.id === currentImageId), [videos, currentImageId]);
    /* sibling images in same playlist for prev/next */
    const siblings = useMemo(() => videos.filter((v) => v.mediaType === 'image' && v.playlist === image?.playlist), [videos, image]);
    const currentIdx = useMemo(() => siblings.findIndex((v) => v.id === currentImageId), [siblings, currentImageId]);
    const [objectUrl, setObjectUrl] = useState(null);
    const [loading, setLoading] = useState(true);
    /* zoom / pan lives in ZoomableImage; this only mirrors the factor for the toolbar */
    const zoomRef = useRef(null);
    const [zoom, setZoom] = useState(1);
    /* floating always-on-top window */
    const pip = useImagePiP();
    const meta = useStore((s) => (currentImageId ? s.videoMeta[currentImageId] : undefined));
    /* load blob URL whenever image changes */
    useEffect(() => {
        if (!image)
            return;
        setLoading(true);
        let url;
        let cancelled = false;
        (async () => {
            try {
                const f = await image.handle.getFile();
                if (cancelled)
                    return;
                url = URL.createObjectURL(f);
                setObjectUrl(url);
            }
            catch {
                /* falls through to the "Could not load image." state */
            }
            if (!cancelled)
                setLoading(false);
        })();
        return () => {
            cancelled = true;
            setObjectUrl(null);
            setZoom(1);
            if (url)
                URL.revokeObjectURL(url);
        };
    }, [image]);
    /* keyboard navigation */
    useEffect(() => {
        function onKey(e) {
            if (e.target.tagName === 'INPUT')
                return;
            if (e.key === 'Escape') {
                closeImage();
                return;
            }
            if (e.key === 'ArrowRight' && siblings[currentIdx + 1])
                viewImage(siblings[currentIdx + 1].id);
            if (e.key === 'ArrowLeft' && siblings[currentIdx - 1])
                viewImage(siblings[currentIdx - 1].id);
            if (e.ctrlKey || e.metaKey || e.altKey)
                return; // leave the browser's own Ctrl +/-/0 alone
            if (e.key === '+' || e.key === '=')
                zoomRef.current?.zoomIn();
            if (e.key === '-' || e.key === '_')
                zoomRef.current?.zoomOut();
            if (e.key === '0')
                zoomRef.current?.reset();
        }
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [closeImage, viewImage, siblings, currentIdx]);
    if (!image)
        return null;
    const hasPrev = currentIdx > 0;
    const hasNext = currentIdx < siblings.length - 1;
    const floating = pip.isPoppedOut(image.id);
    const aspect = meta?.width && meta?.height ? meta.width / meta.height : undefined;
    const toolBtn = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-content/60 transition hover:bg-content/10 hover:text-content disabled:pointer-events-none disabled:opacity-30';
    return (_jsxs("div", { className: "fixed inset-0 z-[100] flex flex-col bg-base", children: [_jsxs("div", { className: "flex h-14 shrink-0 items-center gap-3 border-b border-content/5 bg-base/90 px-4 backdrop-blur", children: [_jsx("button", { onClick: closeImage, className: "flex h-9 w-9 items-center justify-center rounded-full text-content/60 transition hover:bg-content/10 hover:text-content", "aria-label": "Back", children: _jsx("svg", { xmlns: "http://www.w3.org/2000/svg", className: "h-5 w-5", fill: "none", viewBox: "0 0 24 24", stroke: "currentColor", strokeWidth: "2.5", strokeLinecap: "round", strokeLinejoin: "round", children: _jsx("polyline", { points: "15 18 9 12 15 6" }) }) }), _jsxs("div", { className: "flex-1 min-w-0", children: [_jsx("p", { className: "truncate text-sm font-medium text-content/90", children: image.title }), _jsxs("p", { className: "text-xs text-content/40", children: [image.playlist, " \u2022 ", formatSize(image.size), " \u2022 ", formatRelative(image.lastModified)] })] }), _jsxs("div", { className: "flex shrink-0 items-center", children: [_jsx("button", { onClick: () => zoomRef.current?.zoomOut(), disabled: !objectUrl || zoom <= MIN_ZOOM, className: toolBtn, "aria-label": "Zoom out", title: "Zoom out (\u2212)", children: _jsx(ZoomOut, { className: "h-[18px] w-[18px]" }) }), _jsxs("span", { className: "w-11 text-center text-xs font-medium tabular-nums text-content/60", "aria-live": "polite", title: "Scroll to zoom, drag to pan, double-click to toggle", children: [Math.round(zoom * 100), "%"] }), _jsx("button", { onClick: () => zoomRef.current?.zoomIn(), disabled: !objectUrl || zoom >= MAX_ZOOM, className: toolBtn, "aria-label": "Zoom in", title: "Zoom in (+)", children: _jsx(ZoomIn, { className: "h-[18px] w-[18px]" }) }), _jsx("button", { onClick: () => zoomRef.current?.reset(), disabled: !objectUrl || zoom <= MIN_ZOOM, className: toolBtn, "aria-label": "Reset zoom", title: "Reset zoom (0)", children: _jsx(RotateCcw, { className: "h-[18px] w-[18px]" }) })] }), pip.supported && (_jsxs("button", { onClick: () => {
                            if (floating)
                                pip.remove(image.id);
                            else
                                void pip.popOut(image.id, aspect);
                        }, "aria-pressed": floating, title: floating
                            ? 'Remove from the floating window'
                            : pip.ids.length > 0
                                ? 'Add to the floating window, next to the others'
                                : 'Float this image above all other windows', className: `flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition ${floating
                            ? 'bg-primary/15 text-primary hover:bg-primary/25'
                            : 'bg-content/[0.06] text-content/80 hover:bg-content/10 hover:text-content'}`, children: [_jsx(PictureInPicture2, { className: "h-4 w-4" }), _jsx("span", { className: "hidden sm:inline", children: floating ? 'Floating' : pip.ids.length > 0 ? 'Add to PiP' : 'Pop Out (PiP)' })] })), siblings.length > 1 && (_jsxs("span", { className: "shrink-0 text-xs tabular-nums text-content/40", children: [currentIdx + 1, " / ", siblings.length] }))] }), _jsxs("div", { className: "relative flex min-h-0 flex-1 items-center justify-center overflow-hidden", children: [loading ? (_jsx("div", { className: "h-10 w-10 animate-spin rounded-full border-2 border-content/10 border-t-content/40" })) : objectUrl ? (_jsx(ZoomableImage, { ref: zoomRef, src: objectUrl, alt: image.title, onScaleChange: setZoom })) : (_jsx("p", { className: "text-content/30", children: "Could not load image." })), hasPrev && (_jsx("button", { onClick: () => viewImage(siblings[currentIdx - 1].id), className: "absolute left-3 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-content/80 backdrop-blur transition hover:bg-black/70 hover:text-content", "aria-label": "Previous image", children: _jsx("svg", { xmlns: "http://www.w3.org/2000/svg", className: "h-6 w-6", fill: "none", viewBox: "0 0 24 24", stroke: "currentColor", strokeWidth: "2.5", strokeLinecap: "round", strokeLinejoin: "round", children: _jsx("polyline", { points: "15 18 9 12 15 6" }) }) })), hasNext && (_jsx("button", { onClick: () => viewImage(siblings[currentIdx + 1].id), className: "absolute right-3 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-content/80 backdrop-blur transition hover:bg-black/70 hover:text-content", "aria-label": "Next image", children: _jsx("svg", { xmlns: "http://www.w3.org/2000/svg", className: "h-6 w-6", fill: "none", viewBox: "0 0 24 24", stroke: "currentColor", strokeWidth: "2.5", strokeLinecap: "round", strokeLinejoin: "round", children: _jsx("polyline", { points: "9 18 15 12 9 6" }) }) }))] })] }));
}
