import { useCallback, useEffect, useRef, useState } from 'react';

export const ZOOM_MIN = 100;
export const ZOOM_MAX = 400;
export const ZOOM_STEP = 50;

/**
 * Zoom for a scrolling box holding a picture or a PDF: a percentage of the box's width (100 = fits), buttons or a double tap
 * (`onDoubleClick`), two-finger pinch on a phone, and the point under the fingers stays put. One finger (or the wheel) moves
 * around a zoomed page. Lifted from the receipt viewer (2026-11-24) so Team Files zooms the same way.
 */
export function useZoom() {
  const [zoom, setZoom] = useState(ZOOM_MIN);
  const box = useRef<HTMLDivElement>(null);
  const zoomRef = useRef(zoom);
  useEffect(() => { zoomRef.current = zoom; }, [zoom]);

  /** Zooms keeping the point under `at` (or the middle) where it was. */
  const zoomTo = useCallback((next: number, at?: { x: number; y: number }) => {
    const el = box.current;
    const to = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(next)));
    if (!el || to === zoomRef.current) { zoomRef.current = to; setZoom(to); return; }
    const rect = el.getBoundingClientRect();
    const px = at ? at.x - rect.left : rect.width / 2;
    const py = at ? at.y - rect.top : rect.height / 2;
    const ratio = to / zoomRef.current;
    zoomRef.current = to;
    const left = (el.scrollLeft + px) * ratio - px;
    const top = (el.scrollTop + py) * ratio - py;
    setZoom(to);
    requestAnimationFrame(() => { el.scrollLeft = left; el.scrollTop = top; });
  }, []);

  // Pinch: a non-passive listener, so the page itself doesn't zoom instead.
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    let start: { dist: number; zoom: number } | null = null;
    const dist = (t: TouchList) => Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY);
    const mid = (t: TouchList) => ({ x: (t[0]!.clientX + t[1]!.clientX) / 2, y: (t[0]!.clientY + t[1]!.clientY) / 2 });
    const onStart = (e: TouchEvent) => { if (e.touches.length === 2) start = { dist: dist(e.touches), zoom: zoomRef.current }; };
    const onMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !start) return;
      e.preventDefault();
      zoomTo(start.zoom * (dist(e.touches) / start.dist), mid(e.touches));
    };
    const onEnd = (e: TouchEvent) => { if (e.touches.length < 2) start = null; };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [zoomTo]);

  /** A double tap or double click: back to fit, or in to 250 % on the spot tapped. */
  const onDoubleClick = useCallback((e: { clientX: number; clientY: number }) => {
    zoomTo(zoomRef.current > ZOOM_MIN ? ZOOM_MIN : 250, { x: e.clientX, y: e.clientY });
  }, [zoomTo]);

  return { zoom, zoomTo, box, onDoubleClick };
}
