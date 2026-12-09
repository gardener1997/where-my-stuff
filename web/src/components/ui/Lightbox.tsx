import { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { X, ChevronLeft, ChevronRight } from "lucide-react";

const MIN_SCALE = 1;
const FALLBACK_MAX_SCALE = 5;
/** Fraction of the viewport the image may occupy at 1x. */
const FIT_W_RATIO = 0.9;
const FIT_H_RATIO = 0.85;

interface LightboxImage {
  src: string;
  alt?: string;
}

interface LightboxProps {
  images: LightboxImage[];
  initialIndex?: number;
  onClose: () => void;
}

interface Point {
  x: number;
  y: number;
}

export function Lightbox({ images, initialIndex = 0, onClose }: LightboxProps) {
  const [index, setIndex] = useState(initialIndex);
  const [scale, setScale] = useState(MIN_SCALE);
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [viewport, setViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }));

  const overlayRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const dragStart = useRef<{ pointer: Point; offset: Point } | null>(null);

  // Size of the image at scale 1 (fit into the viewport). The <img> is sized
  // with real width/height instead of transform: scale, so the browser paints
  // it from its full-resolution bitmap — zooming into a schematic stays sharp.
  const fit = natural
    ? Math.min(
        1,
        (FIT_W_RATIO * viewport.w) / natural.w,
        (FIT_H_RATIO * viewport.h) / natural.h,
      )
    : 0;
  const baseW = natural ? natural.w * fit : 0;
  const baseH = natural ? natural.h * fit : 0;

  // Let the user zoom up to 1:1 native pixels (or 5x the fit, if smaller).
  const maxScale =
    fit > 0 ? Math.max(FALLBACK_MAX_SCALE, 1 / fit) : FALLBACK_MAX_SCALE;

  // Refs mirror the latest zoom state so the (non-passive) wheel listener and
  // pointer handlers can stay stable without being re-created each frame.
  const baseSizeRef = useRef({ w: 0, h: 0 });
  const maxScaleRef = useRef(maxScale);
  const scaleRef = useRef(scale);
  const offsetRef = useRef(offset);
  baseSizeRef.current = { w: baseW, h: baseH };
  maxScaleRef.current = maxScale;
  scaleRef.current = scale;
  offsetRef.current = offset;

  const resetView = useCallback(() => {
    setScale(MIN_SCALE);
    setOffset({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    const onResize = () =>
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const goNext = useCallback(() => {
    setIndex((i) => (i + 1) % images.length);
    setNatural(null);
    resetView();
  }, [images.length, resetView]);

  const goPrev = useCallback(() => {
    setIndex((i) => (i - 1 + images.length) % images.length);
    setNatural(null);
    resetView();
  }, [images.length, resetView]);

  // Keep the scaled image from being dragged off-screen. `s` is the target
  // scale, while baseSizeRef holds the untransformed fit size.
  const clampOffset = useCallback((next: Point, s: number): Point => {
    const base = baseSizeRef.current;
    // Fallback for images without an intrinsic size (e.g. some SVGs): their
    // layout box is transform-independent, so offsetWidth/Height is the base.
    const bw = base.w || imgRef.current?.offsetWidth || 0;
    const bh = base.h || imgRef.current?.offsetHeight || 0;
    const maxX = Math.max(0, (bw * s - window.innerWidth) / 2);
    const maxY = Math.max(0, (bh * s - window.innerHeight) / 2);
    return {
      x: Math.min(maxX, Math.max(-maxX, next.x)),
      y: Math.min(maxY, Math.max(-maxY, next.y)),
    };
  }, []);

  // Fit size changed (image loaded / window resized): keep the pan in bounds.
  useEffect(() => {
    const current = offsetRef.current;
    const clamped = clampOffset(current, scaleRef.current);
    if (clamped.x !== current.x || clamped.y !== current.y) {
      setOffset(clamped);
    }
  }, [viewport, natural, clampOffset]);

  useEffect(() => {
    const el = overlayRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = scaleRef.current;
      const o = offsetRef.current;

      // Normalize line/page based deltas (e.g. Firefox mouse wheel).
      const delta =
        e.deltaMode === 1
          ? e.deltaY * 16
          : e.deltaMode === 2
            ? e.deltaY * window.innerHeight
            : e.deltaY;

      const nextScale = Math.min(
        maxScaleRef.current,
        Math.max(MIN_SCALE, s * Math.exp(-delta * 0.0025)),
      );
      if (nextScale === s) return;

      // Zoom around the cursor: the point under it should stay put.
      const cx = e.clientX - window.innerWidth / 2;
      const cy = e.clientY - window.innerHeight / 2;
      const px = (cx - o.x) / s;
      const py = (cy - o.y) / s;

      setScale(nextScale);
      setOffset(
        nextScale === MIN_SCALE
          ? { x: 0, y: 0 }
          : clampOffset(
              { x: cx - px * nextScale, y: cy - py * nextScale },
              nextScale,
            ),
      );
    };

    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, [clampOffset]);

  // Cached images may not fire onLoad before the effect reads the element.
  useEffect(() => {
    const el = imgRef.current;
    if (el?.complete && el.naturalWidth > 0) {
      setNatural({ w: el.naturalWidth, h: el.naturalHeight });
    }
  }, [index]);

  const handlePointerDown = (e: React.PointerEvent<HTMLImageElement>) => {
    if (scale <= MIN_SCALE) return;
    e.preventDefault();
    dragStart.current = {
      pointer: { x: e.clientX, y: e.clientY },
      offset,
    };
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLImageElement>) => {
    const start = dragStart.current;
    if (!start) return;
    setOffset(
      clampOffset(
        {
          x: start.offset.x + (e.clientX - start.pointer.x),
          y: start.offset.y + (e.clientY - start.pointer.y),
        },
        scaleRef.current,
      ),
    );
  };

  const endDrag = (e: React.PointerEvent<HTMLImageElement>) => {
    if (!dragStart.current) return;
    dragStart.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLImageElement>) => {
    e.stopPropagation();
    if (scale > MIN_SCALE) {
      resetView();
      return;
    }
    // Zoom to 2x around the cursor.
    const nextScale = Math.min(2, maxScaleRef.current);
    const cx = e.clientX - window.innerWidth / 2;
    const cy = e.clientY - window.innerHeight / 2;
    setScale(nextScale);
    setOffset(clampOffset({ x: -cx, y: -cy }, nextScale));
  };

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") goNext();
      if (e.key === "ArrowLeft") goPrev();
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [onClose, goNext, goPrev]);

  if (images.length === 0) return null;
  const current = images[index];

  const imageStyle: React.CSSProperties = natural
    ? {
        width: baseW * scale,
        height: baseH * scale,
        // Tailwind preflight sets img { max-width: 100% } and flex items can
        // shrink; both would clamp the zoomed size back to the viewport, so
        // the image would pan without actually getting bigger.
        maxWidth: "none",
        maxHeight: "none",
        flex: "none",
        transform: `translate(${offset.x}px, ${offset.y}px)`,
      }
    : {
        // Before the image reports its intrinsic size (and for size-less SVGs),
        // fall back to transform scaling.
        maxWidth: `${FIT_W_RATIO * 100}vw`,
        maxHeight: `${FIT_H_RATIO * 100}vh`,
        flex: "none",
        transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
      };

  return createPortal(
    <div
      ref={overlayRef}
      className="fixed inset-0 z-50 overflow-hidden bg-black/90 flex items-center justify-center animate-fade-in"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      {/* Close */}
      <button
        onClick={onClose}
        className="absolute top-4 right-4 p-2.5 rounded-full bg-card/10 text-white hover:bg-card/20 transition-colors"
      >
        <X size={22} />
      </button>

      {/* Prev */}
      {images.length > 1 && (
        <button
          onClick={goPrev}
          className="absolute left-3 p-2.5 rounded-full bg-card/10 text-white hover:bg-card/20 transition-colors"
        >
          <ChevronLeft size={24} />
        </button>
      )}

      {/* Next */}
      {images.length > 1 && (
        <button
          onClick={goNext}
          className="absolute right-3 p-2.5 rounded-full bg-card/10 text-white hover:bg-card/20 transition-colors"
        >
          <ChevronRight size={24} />
        </button>
      )}

      {/* Image */}
      <img
        ref={imgRef}
        src={current.src}
        alt={current.alt || ""}
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onLoad={(e) => {
          const el = e.currentTarget;
          if (el.naturalWidth > 0 && el.naturalHeight > 0) {
            setNatural({ w: el.naturalWidth, h: el.naturalHeight });
          }
        }}
        className={`select-none object-contain rounded-tab ${
          scale > MIN_SCALE
            ? dragging
              ? "cursor-grabbing touch-none"
              : "cursor-grab touch-none"
            : "cursor-default"
        }`}
        style={imageStyle}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={handleDoubleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      />

      {/* Counter */}
      {images.length > 1 && (
        <div className="absolute bottom-5 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-full bg-card/10 text-white text-sm">
          {index + 1} / {images.length}
        </div>
      )}

      {/* Zoom level (click to reset) */}
      {scale > MIN_SCALE && (
        <button
          onClick={resetView}
          title="重置缩放"
          className="absolute bottom-5 right-5 px-3 py-1.5 rounded-full bg-card/10 text-white text-sm hover:bg-card/20 transition-colors"
        >
          {Math.round(scale * 100)}%
        </button>
      )}
    </div>,
    document.body,
  );
}
