"use client";

import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { InkPage } from "@/lib/ink-model";

type DocumentView = { scale: number; zoom: (factor: number, x?: number, y?: number) => void; fit: (mode: "width" | "page") => void };
const DocumentViewContext = createContext<DocumentView | null>(null);
export const useDocumentView = () => useContext(DocumentViewContext);

/** One scroll surface and scale for every page, including pages mounted lazily. */
export default function InkDocumentViewport({ pages, reading, onScroll, children, initialScale, boardKey }: { boardKey?: string; pages: InkPage[]; reading: boolean; onScroll: (element: HTMLDivElement) => void; children: ReactNode; initialScale?: number }) {
  const root = useRef<HTMLDivElement>(null);
  const [saved] = useState(() => {
    if (!boardKey) return null;
    try {
      const v = JSON.parse(localStorage.getItem(boardKey) ?? "null");
      if (v && Number.isFinite(v.scale) && v.scale >= .1 && v.scale <= 6 && Number.isFinite(v.left) && Number.isFinite(v.top)) {
        return { scale: Number(v.scale), left: Number(v.left), top: Number(v.top) };
      }
    } catch { /* Storage can be unavailable. */ }
    return null;
  });
  const [scale, setScale] = useState(saved?.scale ?? initialScale ?? 1);
  const currentScale = useRef(scale);
  const zoomFrame = useRef<number | null>(null);
  const pendingZoom = useRef<{ scale: number; x?: number; y?: number } | null>(null);
  const scrollFrame = useRef<number | null>(null);
  const onScrollRef = useRef(onScroll);
  useLayoutEffect(() => { onScrollRef.current = onScroll; });
  const trackScroll = () => {
    if (scrollFrame.current !== null) return;
    scrollFrame.current = requestAnimationFrame(() => { scrollFrame.current = null; if (root.current) onScrollRef.current(root.current); });
  };
  const mode = useRef<"width" | "page" | "manual">(initialScale === undefined ? "width" : "manual");
  const initialCentered = useRef(false);
  const committedScale = useRef(scale);
  useLayoutEffect(() => { committedScale.current = scale; }, [scale]);
  useLayoutEffect(() => {
    const element = root.current;
    if (!boardKey || !element) return;
    const remember = () => {
      if (!initialCentered.current || !element.clientWidth) return;
      try {
        localStorage.setItem(boardKey, JSON.stringify({ scale: committedScale.current, left: element.scrollLeft, top: element.scrollTop }));
      } catch { /* Storage can be unavailable. */ }
    };
    window.addEventListener("pagehide", remember);
    document.addEventListener("visibilitychange", remember);
    return () => {
      remember();
      window.removeEventListener("pagehide", remember);
      document.removeEventListener("visibilitychange", remember);
    };
  }, [boardKey]);
  const anchor = useRef<{ x: number; y: number; left: number; top: number; ratio: number; page?: HTMLElement; pageX?: number; pageY?: number } | null>(null);
  const width = Math.max(1, ...pages.map(page => page.paper.width));
  const height = Math.max(1, ...pages.map(page => page.paper.height));
  useLayoutEffect(() => {
    const element = root.current;
    if (!element || initialScale === undefined || initialCentered.current) return;
    if (boardKey && !saved && element.clientWidth && element.clientHeight) {
      const fitScale = Math.max(.1, Math.min(1, (element.clientWidth - 96) / width, (element.clientHeight - 148) / height));
      if (scale !== fitScale) {
        currentScale.current = fitScale;
        setScale(fitScale);
        return;
      }
    }
    // Ink mounts after its object subscription resolves. Center once the real
    // transformed paper is available, then leave subsequent navigation alone.
    const center = () => {
      const page = element.querySelector<HTMLElement>(boardKey ? "[data-side='0'] .ink-page" : ".ink-page");
      if (!page || initialCentered.current) return;
      const board = page.getBoundingClientRect(), viewport = element.getBoundingClientRect();
      if (!board.width || !element.clientWidth || !element.clientHeight) return;
      if (saved) {
        element.scrollLeft = saved.left;
        element.scrollTop = saved.top;
      } else {
        element.scrollLeft += board.left + board.width / 2 - viewport.left - element.clientLeft - element.clientWidth / 2;
        element.scrollTop += board.top + board.height / 2 - viewport.top - element.clientTop - element.clientHeight / 2;
      }
      initialCentered.current = true;
    };
    const check = () => {
      center();
      if (initialCentered.current) { mutations.disconnect(); resize.disconnect(); }
    };
    const mutations = new MutationObserver(check), resize = new ResizeObserver(check);
    mutations.observe(element, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
    resize.observe(element);
    check();
    return () => { mutations.disconnect(); resize.disconnect(); };
  }, [initialScale, boardKey, saved, scale, width, height]);
  const commitScale = (next: number, x?: number, y?: number) => {
    const element = root.current;
    if (!element) return;
    next = Math.max(.1, Math.min(6, next));
    const box = element.getBoundingClientRect();
    const ax = x === undefined ? element.clientWidth / 2 : x - box.left;
    const ay = y === undefined ? element.clientHeight / 2 : y - box.top;
    anchor.current = { x: ax, y: ay, left: element.scrollLeft, top: element.scrollTop, ratio: next / scale };
    const page = Array.from(element.querySelectorAll<HTMLElement>(boardKey ? "[data-side='0']" : "[data-pdf-page-id]")).find(item => item.getBoundingClientRect().bottom > box.top + ay);
    if (page) {
      const bounds = page.getBoundingClientRect();
      Object.assign(anchor.current, { page, pageX: (box.left + ax - bounds.left) / bounds.width, pageY: (box.top + ay - bounds.top) / bounds.height });
    }
    setScale(next);
  };
  const applyScale = (next: number, x?: number, y?: number) => {
    next = Math.max(.1, Math.min(6, next));
    currentScale.current = next;
    pendingZoom.current = { scale: next, x, y };
    if (zoomFrame.current !== null) return;
    // Input can arrive much faster than the display. Read layout and update the
    // page stack once per frame, retaining every wheel/pinch scale increment.
    zoomFrame.current = requestAnimationFrame(() => {
      zoomFrame.current = null;
      const pending = pendingZoom.current;
      pendingZoom.current = null;
      if (pending) commitScale(pending.scale, pending.x, pending.y);
    });
  };
  useLayoutEffect(() => () => {
    if (zoomFrame.current !== null) cancelAnimationFrame(zoomFrame.current);
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = null;
    zoomFrame.current = null;
    pendingZoom.current = null;
  }, []);
  const fit = (value: "width" | "page") => {
    mode.current = value;
    const element = root.current;
    if (element) applyScale(Math.min((element.clientWidth - 72) / width, value === "page" ? (element.clientHeight - 100) / height : Infinity));
  };
  const zoom = (factor: number, x?: number, y?: number) => { mode.current = "manual"; applyScale(currentScale.current * factor, x, y); };
  const latest = useRef({ zoom, fit });
  useLayoutEffect(() => { latest.current = { zoom, fit }; });
  useLayoutEffect(() => {
    const element = root.current, point = anchor.current;
    if (element && point) {
      if (point.page?.isConnected) {
        const box = element.getBoundingClientRect(), bounds = point.page.getBoundingClientRect();
        element.scrollLeft += bounds.left + bounds.width * point.pageX! - box.left - point.x;
        element.scrollTop += bounds.top + bounds.height * point.pageY! - box.top - point.y;
      } else {
        element.scrollLeft = (point.left + point.x) * point.ratio - point.x;
        element.scrollTop = (point.top + point.y) * point.ratio - point.y;
      }
      anchor.current = null;
    }
  }, [scale]);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const observer = new ResizeObserver(() => { if (mode.current !== "manual") latest.current.fit(mode.current); });
    observer.observe(element);
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) { event.preventDefault(); latest.current.zoom(Math.exp(-event.deltaY * .005), event.clientX, event.clientY); }
      else if (event.shiftKey && !event.deltaX) { event.preventDefault(); element.scrollLeft += event.deltaY; }
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => { observer.disconnect(); element.removeEventListener("wheel", wheel); };
  }, [width, height]);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  return <DocumentViewContext.Provider value={{ scale, zoom, fit }}><div className="ink-document-viewer" style={boardKey ? { overflow: "clip" } : undefined}>
    {reading && <div className="ink-view-controls"><button onClick={() => zoom(.8)} aria-label="Zoom out">−</button><span>{Math.round(scale * 100)}%</span><button onClick={() => zoom(1.25)} aria-label="Zoom in">+</button><button onClick={() => fit("width")}>Fit width</button><button onClick={() => fit("page")}>Fit page</button></div>}
    <div ref={root} className="ink-pdf-scroll" tabIndex={0} aria-label={reading ? "PDF pages" : "Editing pages"} onScroll={trackScroll}
      onPointerDown={event => {
        if (!reading || (event.target as HTMLElement).closest("button") || (event.pointerType === "mouse" && event.button !== 0)) return;
        event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      }}
      onPointerMove={event => {
        const previous = pointers.current.get(event.pointerId), element = root.current;
        if (!previous || !element) return;
        const before = [...pointers.current.values()];
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        const after = [...pointers.current.values()];
        if (before.length === 2) {
          const distance = Math.hypot(before[0].x - before[1].x, before[0].y - before[1].y);
          if (distance) zoom(Math.hypot(after[0].x - after[1].x, after[0].y - after[1].y) / distance, (after[0].x + after[1].x) / 2, (after[0].y + after[1].y) / 2);
        }
        element.scrollLeft += (previous.x - event.clientX) / before.length;
        element.scrollTop += (previous.y - event.clientY) / before.length;
      }}
      onPointerUp={event => pointers.current.delete(event.pointerId)} onPointerCancel={event => pointers.current.delete(event.pointerId)} onLostPointerCapture={event => pointers.current.delete(event.pointerId)}>
      <div className={boardKey ? "ink-document-pages whiteboard-strip" : "ink-document-pages"} style={{ width: width * scale + 40 }}>{children}</div>
    </div>
  </div></DocumentViewContext.Provider>;
}
