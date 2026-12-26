"use client";

import { CanvasShape, CanvasConnections } from "./canvas-objects";
import { canvasPlainText, toggleCanvasCheck } from "@/lib/canvas-text";
import { PageDiagramGesture } from "@/lib/page-diagram";
import { DEFAULT_STYLE, connection, type CanvasStyle, type ShapeKind } from "@/lib/canvas-model";
import { useDocumentView } from "./ink-document-viewport";
import { useLayoutEffect, useEffect, useRef, useImperativeHandle, forwardRef, useState } from "react";
import { TbZoomIn, TbZoomOut } from "react-icons/tb";
import { Capacitor } from "@capacitor/core";
import { constrainInkView, fitInkView, inkRasterSize, inkRasterRegion, inkRegionCovers } from "@/lib/ink-viewport";
import { InkObject, Paper, Pen, Point, eraseObjects, enhancePoints, fountainPool, fountainWidths, smoothFountainWidth, spreadFountainPool, withinInkHold, lassoObjects, objectBounds, recognizeHeldShape, shapePoints, transformObjects, uid } from "@/lib/ink-model";
import { drawObject, drawObjects, drawPaper, drawSegment, loadInkImage } from "@/lib/ink-renderer";
import { snapPdfHighlight, type PdfTextLine } from "@/lib/pdf-highlight";
import { nativePenButtonHeld, penEraserHeld, penInContact } from "@/lib/ink-pointer";

export type InkTool = "select" | "connector" | "pen" | "eraser" | "whiteboard-eraser" | "lasso" | "pan" | "shape" | "cover" | "text";
export type InkCanvasApi = { fit: () => void; fitWidth: () => void; zoom: (factor: number) => void };
type Props = {
  objects: InkObject[]; paper: Paper; pen: Pen; tool: InkTool; shape: string;
  partialEraser: boolean; eraserSize: number; enhancer: boolean; touch: "pan" | "ignore" | "draw";
  selected: string[]; onSelect: (ids: string[]) => void; onChange: (objects: InkObject[]) => void;
  highlightBelow: boolean; holdShapes: boolean; study: boolean; background?: string;
  onText: (x: number, y: number) => void;
  onEditObject?: (id: string) => void; boardStyle?: CanvasStyle; onTool?: (tool: InkTool) => void;
  rectangularLasso?: boolean;
  focusMode?: boolean;
  continuous?: boolean;
  initialScale?: number;
  pdfLines?: PdfTextLine[];
  onDragBoard?: (dx: number) => void;
  onTurnBoard?: (direction: -1 | 0 | 1) => void;
  buttonEraser?: "eraser" | "whiteboard-eraser";
};

/** No React state, geometry scans, networking, or smoothing in the live ink path. */
const InkCanvas = forwardRef<InkCanvasApi, Props>(function InkCanvas(props, apiRef) {
  const documentView = useDocumentView();
  const documentViewRef = useRef(documentView); documentViewRef.current = documentView;
  const viewportRef = useRef<HTMLDivElement>(null), pageRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLCanvasElement>(null), settledRef = useRef<HTMLCanvasElement>(null), liveRef = useRef<HTMLCanvasElement>(null);
  const diagramLayer = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const latest = useRef(props); latest.current = props;
  const view = useRef({ x: 20, y: 20, scale: 1 });
  const repaint = useRef<(force?: boolean) => void>(() => {});
  const [zoomLabel, setZoomLabel] = useState(100);
  const [zoomOpen, setZoomOpen] = useState(false);
  const gestureActive = useRef(false);
  const refreshResolution = useRef<(immediate?: boolean) => void>(() => {});
  const fitMode = useRef<"auto" | "page" | "width" | "manual">("auto");
  const appliedInitialScale = useRef(false);
  const applyView = () => {
    const viewport = viewportRef.current;
    if (viewport && latest.current.continuous) {
      viewport.style.height = `${latest.current.paper.height * view.current.scale + 40}px`;
      view.current.y = 20;
      view.current.x = documentViewRef.current ? 20 : Math.min(20, (viewport.clientWidth - latest.current.paper.width * view.current.scale) / 2);
    } else if (viewport) view.current = constrainInkView(view.current, latest.current.paper, { width: viewport.clientWidth, height: viewport.clientHeight });
    if (pageRef.current) pageRef.current.style.transform = `translate(${view.current.x}px, ${view.current.y}px) scale(${view.current.scale})`;
    refreshResolution.current();
  };
  const refit = () => {
    const viewport = viewportRef.current; if (!viewport || !viewport.clientWidth || !viewport.clientHeight) return;
    if (documentViewRef.current) { view.current.scale = documentViewRef.current.scale; applyView(); setZoomLabel(Math.round(view.current.scale * 100)); return; }
    if (!appliedInitialScale.current && latest.current.initialScale) {
      appliedInitialScale.current = true;
      // A caller can opt into an intentionally close initial view (such as a
      // whiteboard). Keep it manual so subsequent layout measurements do not
      // immediately fit the full canvas back into view.
      fitMode.current = "manual";
      view.current = { x: 28, y: 28, scale: latest.current.initialScale };
      applyView(); setZoomLabel(Math.round(view.current.scale * 100)); return;
    }
    if (latest.current.continuous && fitMode.current !== "manual") {
      view.current = { x: 20, y: 20, scale: Math.max(.1, (viewport.clientWidth - 40) / latest.current.paper.width) };
      applyView(); setZoomLabel(Math.round(view.current.scale * 100)); return;
    }
    if (fitMode.current === "manual") { applyView(); return; }
    const mode = fitMode.current === "auto" ? (window.innerHeight > window.innerWidth ? "page" : "width") : fitMode.current;
    view.current = fitInkView(latest.current.paper, { width: viewport.clientWidth, height: viewport.clientHeight }, mode);
    applyView(); setZoomLabel(Math.round(view.current.scale * 100));
  };
  const fit = () => { if (documentViewRef.current) { documentViewRef.current.fit("page"); return; } fitMode.current = "page"; refit(); };
  const zoom = (factor: number) => {
    if (documentViewRef.current) { documentViewRef.current.zoom(factor); return; }
    fitMode.current = "manual";
    const box = viewportRef.current?.getBoundingClientRect(); if (!box) return;
    const old = view.current, scale = Math.max(.1, Math.min(6, old.scale * factor));
    view.current = { scale, x: box.width / 2 - (box.width / 2 - old.x) * scale / old.scale, y: box.height / 2 - (box.height / 2 - old.y) * scale / old.scale };
    applyView(); setZoomLabel(Math.round(scale * 100));
  };
  const fitWidth = () => { if (documentViewRef.current) { documentViewRef.current.fit("width"); return; } fitMode.current = "width"; refit(); };
  useLayoutEffect(() => { if (documentView) { view.current.scale = documentView.scale; applyView(); setZoomLabel(Math.round(documentView.scale * 100)); } }, [documentView?.scale]); // eslint-disable-line react-hooks/exhaustive-deps
  useImperativeHandle(apiRef, () => ({ fit, fitWidth, zoom }));

  useEffect(() => {
    const viewport = viewportRef.current, paper = paperRef.current, settled = settledRef.current, live = liveRef.current;
    if (!viewport || !paper || !settled || !live) return;
    let disposed = false;
    const isMounted = () => !disposed && viewportRef.current === viewport && viewport.isConnected;
    const pixels = inkRasterSize(props.paper, window.devicePixelRatio || 1);
    for (const canvas of [paper, settled, live]) {
      canvas.width = pixels.width; canvas.height = pixels.height;
      canvas.style.width = "100%"; canvas.style.height = "100%"; canvas.style.left = "0px"; canvas.style.top = "0px";
      // Desktop GPU overlays can render stacked desynchronized canvases as black.
      // Only native live ink needs that path; paper and saved ink use the compositor.
      canvas.getContext("2d", { alpha: canvas !== paper, desynchronized: canvas === live && Capacitor.isNativePlatform() })!.setTransform(pixels.width / props.paper.width, 0, 0, pixels.height / props.paper.height, 0, 0);
    }
    drawPaper(paper.getContext("2d")!, props.paper);
    const scroll = viewport.closest<HTMLElement>(".ink-pdf-scroll");
    let resolutionTimer: ReturnType<typeof setTimeout> | undefined, resolutionFrame: number | null = null;
    let region: ReturnType<typeof inkRasterRegion> = null;
    let regionScale = 0, regionDpr = 0;
    const resizeVisibleInk = () => {
      resolutionFrame = null;
      if (!isMounted() || gestureActive.current || !pageRef.current) return;
      // Prepaint adjacent sheets at the focused sheet's crop, so a drag never
      // exposes a stale raster from an earlier zoom level.
      const focused = latest.current.onTurnBoard && scroll?.querySelector<HTMLElement>("[data-side='0'] .ink-viewport");
      const bounds = (focused || viewport).getBoundingClientRect(), scrollBounds = scroll?.getBoundingClientRect();
      const clip = {
        left: Math.max(0, bounds.left, scrollBounds?.left ?? 0), top: Math.max(0, bounds.top, scrollBounds?.top ?? 0),
        right: Math.min(window.innerWidth, bounds.right, scrollBounds?.right ?? window.innerWidth), bottom: Math.min(window.innerHeight, bounds.bottom, scrollBounds?.bottom ?? window.innerHeight),
      };
      if (clip.right <= clip.left || clip.bottom <= clip.top) return;
      const pageBounds = ((focused && focused.querySelector<HTMLElement>(".ink-page")) || pageRef.current).getBoundingClientRect(), scale = view.current.scale, dpr = window.devicePixelRatio || 1;
      if (region && regionScale === scale && regionDpr === dpr && inkRegionCovers(region, latest.current.paper, scale, pageBounds, clip)) return;
      const next = inkRasterRegion(latest.current.paper, scale, dpr, pageBounds, clip);
      if (!next || (region && Object.keys(next).every(key => next[key as keyof typeof next] === region![key as keyof typeof next]))) return;
      region = next;
      regionScale = scale; regionDpr = dpr;
      for (const canvas of [paper, settled, live]) {
        // The page itself still scrolls at its full size; only the buffers
        // cover the visible portion. Never enlarge them to the zoomed page size.
        if (canvas.width !== next.pixelWidth) canvas.width = next.pixelWidth;
        if (canvas.height !== next.pixelHeight) canvas.height = next.pixelHeight;
        canvas.style.width = `${next.width}px`; canvas.style.height = `${next.height}px`;
        canvas.style.left = `${next.x}px`; canvas.style.top = `${next.y}px`;
        const rx = next.pixelWidth / next.width, ry = next.pixelHeight / next.height;
        const context = canvas.getContext("2d")!;
        context.setTransform(1, 0, 0, 1, 0, 0); context.clearRect(0, 0, canvas.width, canvas.height);
        context.setTransform(rx, 0, 0, ry, -next.x * rx, -next.y * ry);
      }
      drawPaper(paper.getContext("2d")!, latest.current.paper);
      repaint.current(true);
    };
    const scheduleRegion = () => { if (resolutionFrame === null) resolutionFrame = requestAnimationFrame(resizeVisibleInk); };
    refreshResolution.current = (immediate = false) => {
      clearTimeout(resolutionTimer);
      resolutionTimer = undefined;
      if (immediate) { if (resolutionFrame !== null) cancelAnimationFrame(resolutionFrame); resizeVisibleInk(); }
      else resolutionTimer = setTimeout(() => { resolutionTimer = undefined; scheduleRegion(); }, 120);
    };
    // Scroll crops run once per display frame. Zoom crops wait for navigation
    // to settle, and no canvas is resized while a pen is touching the page.
    const scrollRegion = () => { if (resolutionTimer === undefined) scheduleRegion(); };
    window.addEventListener("scroll", scrollRegion, { passive: true, capture: true });
    repaint.current(true); refit();
    let lastWidth = viewport.clientWidth, lastHeight = viewport.clientHeight;
    let portrait = window.innerHeight > window.innerWidth;
    const orientationResize = () => {
      if (!isMounted()) return;
      const nextPortrait = window.innerHeight > window.innerWidth;
      if (nextPortrait !== portrait) { portrait = nextPortrait; fitMode.current = "auto"; refit(); }
      refreshResolution.current();
    };
    window.addEventListener("resize", orientationResize);
    const observer = new ResizeObserver(() => {
      if (!isMounted()) return;
      orientationResize();
      const width = viewport.clientWidth, height = viewport.clientHeight;
      if (width > 0 && height > 0 && (Math.abs(width - lastWidth) > 1 || Math.abs(height - lastHeight) > 1)) { lastWidth = width; lastHeight = height; refit(); }
    });
    observer.observe(viewport);
    return () => { disposed = true; observer.disconnect(); window.removeEventListener("resize", orientationResize); window.removeEventListener("scroll", scrollRegion, true); clearTimeout(resolutionTimer); if (resolutionFrame !== null) cancelAnimationFrame(resolutionFrame); refreshResolution.current = () => {}; };
    // Resizing a page resets fit; object edits must never clear the live canvas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.paper.width, props.paper.height]);
  useEffect(() => { const ctx = paperRef.current?.getContext("2d"); if (ctx) drawPaper(ctx, props.paper); }, [props.paper]);

  useEffect(() => {
    const viewport = viewportRef.current!, live = liveRef.current!, settled = settledRef.current!;
    // Context attributes are established once by the sizing effect above.
    const liveCtx = live.getContext("2d")!, ctx = settled.getContext("2d")!;
    let diagram: PageDiagramGesture | null = null;
    let active: number | null = null, stroke: InkObject | null = null, polygon: Point[] = [], start: Point | null = null, previous: Point | null = null;
    let working = latest.current.objects, initial = working, moving = false, resizing = false, erasing = false, pointerIsPen = false, holdTimer: ReturnType<typeof setInterval> | undefined;
    // Native events can commit several gestures before React supplies new props.
    // Retain those commits so a tool switch cannot resurrect erased ink or drop
    // the preceding stroke. A new objects prop still accepts undo/remote edits.
    let sourceObjects = latest.current.objects, committedObjects = sourceObjects;
    const objectsNow = () => {
      if (latest.current.objects !== sourceObjects) { sourceObjects = latest.current.objects; committedObjects = sourceObjects; }
      return committedObjects;
    };
    const publish = (objects: InkObject[]) => {
      committedObjects = objects;
      latest.current.onChange(objects);
      sourceObjects = latest.current.objects;
    };
    let movingIds: string[] = [];
    let rotating = false;
    let gestureTool: InkTool = latest.current.tool;
    let lastPenEvent: PointerEvent | null = null;
    let lastPenInputTime = -Infinity, lastStrokeSampleTime = -Infinity;
    let lastStrokeSamples: PointerEvent[] = [];
    const pointerTool = (e: PointerEvent): InkTool => {
      const { tool, buttonEraser = "eraser" } = latest.current;
      if (e.pointerType !== "pen" || tool === buttonEraser) return tool;
      return penEraserHeld(e, nativePenButtonHeld()) ? buttonEraser : tool;
    };
    let rect = viewport.getBoundingClientRect(), lastPenTime = -Infinity, held = false, heldKind = "line";
    let holdAnchor: Point | null = null, holdSince = 0, holdAttempted = false;
    const touches = new Map<number, { x: number; y: number }>();
    const rawInput = "onpointerrawupdate" in window;
    const revealed = new Set<string>();
    let wasStudying = false;
    let painted: InkObject[] = [], paintedSelection = "", paintedBelow = true, paintedStudy = false, paintedWidth = 0;
    let navigation: { x: number; y: number; distance: number; view: typeof view.current } | null = null;
    const clear = () => liveCtx.clearRect(0, 0, latest.current.paper.width, latest.current.paper.height);
    const paint = (objects = objectsNow(), selection = latest.current.selected) => {
      if (latest.current.study && !wasStudying) revealed.clear();
      wasStudying = latest.current.study;
      const selectionKey = selection.join(",");
      const canAppend = paintedWidth === settled.width && !selectionKey && !paintedSelection && !latest.current.study && !paintedStudy && latest.current.highlightBelow === paintedBelow
        && objects.length >= painted.length && painted.every((o, i) => objects[i] === o)
        && !painted.some(o => o.kind === "cover" || o.kind === "image" || o.kind === "connector")
        && objects.slice(painted.length).every(o => o.kind !== "image" && o.kind !== "shape" && o.kind !== "connector" && !(latest.current.highlightBelow && o.style === "highlighter"));
      if (diagramLayer.current) diagramLayer.current.style.visibility = diagram || moving ? "hidden" : "";
      const visibleObjects = diagram || moving ? objects : objects.filter(o => o.kind !== "shape" && o.kind !== "connector");
      if (canAppend) drawObjects(ctx, objects.slice(painted.length), latest.current.highlightBelow);
      else { ctx.clearRect(0, 0, latest.current.paper.width, latest.current.paper.height); drawObjects(ctx, visibleObjects, latest.current.highlightBelow, latest.current.study, revealed); }
      painted = [...objects]; paintedSelection = selectionKey; paintedBelow = latest.current.highlightBelow; paintedStudy = latest.current.study; paintedWidth = settled.width;
      if (!latest.current.study) {
        const selectedEdge = selection.length === 1 ? objects.find(o => o.id === selection[0] && o.kind === "connector") : undefined;
        const edge = selectedEdge && connection(selectedEdge, objects);
        const b = edge ? { x:Math.min(edge.start.x,edge.end.x),y:Math.min(edge.start.y,edge.end.y),w:Math.abs(edge.start.x-edge.end.x),h:Math.abs(edge.start.y-edge.end.y) } : objectBounds(objects.filter(o => selection.includes(o.id)));
        if (b) { ctx.save(); ctx.strokeStyle = "#777"; ctx.lineWidth = 1.5 / view.current.scale; ctx.setLineDash([6 / view.current.scale, 4 / view.current.scale]); ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8); ctx.setLineDash([]); ctx.fillStyle = "#6366f1"; ctx.fillRect(b.x + b.w - 5, b.y + b.h - 5, 10, 10);
          if (latest.current.tool === "lasso" || (latest.current.tool === "pan" && objects.some(o => o.kind === "text" && selection.includes(o.id)))) {
            const radius = 8 / view.current.scale;
            ctx.beginPath(); ctx.arc(b.x + b.w, b.y, radius, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = "white"; ctx.beginPath(); ctx.arc(b.x + b.w, b.y, radius * .5, -.7, 3.8); ctx.stroke();
          }
          if (latest.current.tool === "select") {
            ctx.setLineDash([]); ctx.fillStyle = "white"; ctx.strokeStyle = "#555";
            const chosen = objects.find(o => selection.length === 1 && o.id === selection[0]);
            const handles = chosen?.kind === "connector" ? [connection(chosen, objects).start, connection(chosen, objects).end] : [ [0,0],[.5,0],[1,0],[1,.5],[1,1],[.5,1],[0,1],[0,.5] ].map(([x,y])=>({x:b.x+b.w*x,y:b.y+b.h*y}));
            if (chosen && !chosen.board?.locked) for (const p of handles) { const size=8/view.current.scale; ctx.fillRect(p.x-size/2,p.y-size/2,size,size); ctx.strokeRect(p.x-size/2,p.y-size/2,size,size); }
          }
          ctx.restore(); }
      }
    };
    repaint.current = (force = false) => { if (force) paintedWidth = 0; if (!gestureActive.current) paint(); };
    const position = (e: PointerEvent): Point => ({ x: Math.max(0, Math.min(latest.current.paper.width, (e.clientX - rect.left - view.current.x) / view.current.scale)), y: Math.max(0, Math.min(latest.current.paper.height, (e.clientY - rect.top - view.current.y) / view.current.scale)), p: e.pointerType === "pen" ? e.pressure || .5 : .5, t: e.timeStamp });
    // Process every swept segment, but redraw at most once per display frame.
    let eraseFrame: number | null = null;
    const eraseTo = (from: Point, to: Point) => {
      const board = gestureTool === "whiteboard-eraser";
      const options = latest.current;
      const next = eraseObjects(working, from, to, board ? 35 / view.current.scale : options.eraserSize / 2, board || options.partialEraser);
      if (next === working) return;
      working = next;
      if (eraseFrame === null) eraseFrame = requestAnimationFrame(() => {
        eraseFrame = null;
        if (erasing) paint(working);
      });
    };
    const flushErase = () => {
      if (eraseFrame === null) return;
      cancelAnimationFrame(eraseFrame);
      eraseFrame = null;
      paint(working);
    };
    let boardSwipe: { id: number; x: number; y: number; atLeft: boolean; atRight: boolean; dragging: boolean } | null = null;
    const navStart = () => { const [a, b] = [...touches.values()]; if (!a) { navigation = null; return; } navigation = { x: b ? (a.x + b.x) / 2 : a.x, y: b ? (a.y + b.y) / 2 : a.y, distance: b ? Math.hypot(a.x - b.x, a.y - b.y) : 0, view: { ...view.current } }; };
    const end = (e: PointerEvent, atPointer = true) => {
      if (e.pointerType === "pen") lastPenInputTime = Math.max(lastPenInputTime, e.timeStamp);
      if (atPointer && e.pointerType === "pen") lastPenEvent = null;
      if (touches.delete(e.pointerId)) {
        const swipe = boardSwipe;
        boardSwipe = null;
        if (swipe?.dragging) {
          const dx = swipe.x - e.clientX;
          const commit = swipe.id === e.pointerId && e.type === "pointerup" && !touches.size
            && Math.abs(dx) >= 96 && Math.abs(dx) > Math.abs(swipe.y - e.clientY) * 2
            && (dx > 0 ? swipe.atRight : swipe.atLeft);
          latest.current.onTurnBoard?.(commit ? (dx > 0 ? 1 : -1) : 0);
        }
        if (e.pointerType === "pen") { lastPenTime = performance.now(); pointerIsPen = false; }
        navStart(); setZoomLabel(Math.round(view.current.scale * 100)); return;
      }
      if (active !== e.pointerId) return;
      clearInterval(holdTimer);
      const p = atPointer ? position(e) : stroke?.points.at(-1) ?? previous ?? position(e), canceled = e.type === "pointercancel" || e.type === "lostpointercapture";
      const options = { ...latest.current, tool: gestureTool };
      if (diagram) {
        if (diagramLayer.current) diagramLayer.current.style.visibility = "";
        const next = canceled ? diagram.before : diagram.objects;
        const selection = canceled ? [] : diagram.selected;
        diagram = null; moving = false; active = null; gestureActive.current = false; start = null; paintedWidth = 0; clear();
        publish(next); options.onSelect(selection); paint(next, selection);
        if (!canceled && (gestureTool === "shape" || gestureTool === "connector")) options.onTool?.("select");
        if (!canceled && gestureTool === "shape" && ["text", "sticky", "note"].includes(options.shape) && selection[0]) options.onEditObject?.(selection[0]);
        refreshResolution.current();
        requestAnimationFrame(() => { if (viewportRef.current === viewport && viewport.isConnected) repaint.current(true); });
        return;
      }
      if (stroke) {
        if (!canceled && !held && options.tool !== "shape" && options.tool !== "cover") {
          const last = stroke.points.at(-1)!; if (Math.hypot(last.x - p.x, last.y - p.y) > .1) { if (stroke.style === "fountain") p.pool = smoothFountainWidth(stroke, last, p, options.enhancer ? options.pen.smoothing : 0) / stroke.width; stroke.points.push(p); }
        }
        if (options.tool === "cover" && start) { stroke = { ...stroke, kind: "cover", points: [], x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.max(24, Math.abs(p.x - start.x)), h: Math.max(24, Math.abs(p.y - start.y)), color: "#6366f1", opacity: 1 }; }
        // Live ink stays visible while only this stroke is enhanced. Append the
        // final stroke once, without repainting all earlier handwriting.
        const snapped = !canceled && options.tool === "pen" ? snapPdfHighlight(stroke, options.pdfLines ?? []) : stroke;
        const finalStroke = snapped !== stroke ? snapped : options.enhancer && options.tool === "pen" && !held ? { ...stroke, points: enhancePoints(stroke.points, options.pen.smoothing) } : stroke;
        working = [...objectsNow(), finalStroke]; paint(working, []); clear();
        active = null; gestureActive.current = false;
        publish(working); options.onSelect([]);
      } else if (polygon.length >= 3) {
        const result = lassoObjects(objectsNow(), polygon); publish(result.objects); options.onSelect(result.selected); paint(result.objects, result.selected);
      } else if (moving || erasing) {
        if (erasing) flushErase();
        if (working !== initial) publish(working);
      }
      active = null; stroke = null; polygon = []; moving = false; resizing = false; erasing = false; start = null; gestureActive.current = false; clear();
      refreshResolution.current();
      if (pointerIsPen) lastPenTime = performance.now(); pointerIsPen = false;
    };
    const trackHold = (point: Point) => {
      if (!holdAnchor || !withinInkHold(holdAnchor, point, view.current.scale, pointerIsPen)) {
        holdAnchor = point; holdSince = performance.now(); holdAttempted = false;
      }
    };
    const tickHold = () => {
      if (!stroke || held || active === null || latest.current.tool !== "pen" || !holdAnchor) return;
      const elapsed = performance.now() - holdSince;
      if (stroke.style === "fountain") {
        const point = holdAnchor, widths = fountainWidths(stroke);
        const pool = (widths.min + (widths.max - widths.min) * (fountainPool(elapsed) - 1) / 2) / stroke.width;
        if (pool > (point.pool ?? 1)) {
          spreadFountainPool(stroke.points, point, pool, stroke.width, latest.current.enhancer ? latest.current.pen.smoothing : 0);
          clear(); drawObject(liveCtx, { ...stroke, opacity: 1 });
        }
      }
      if (latest.current.holdShapes && !holdAttempted && elapsed >= 550) {
        holdAttempted = true;
        // Preserve the original gesture for text matching when the pen lifts.
        if (snapPdfHighlight(stroke, latest.current.pdfLines ?? []) !== stroke) return;
        const shape = recognizeHeldShape(stroke.points);
        if (!shape) return;
        held = true; heldKind = shape.kind; stroke.points = shape.points;
        clear(); drawObject(liveCtx, { ...stroke, opacity: 1 });
      }
    };
    const updateCursor = (e: PointerEvent, tool = pointerTool(e)) => {
      const cursor = cursorRef.current;
      if (!cursor || e.pointerType === "touch") return;
      const options = latest.current;

      const eraser = tool === "whiteboard-eraser" || tool === "eraser";
      if ((active !== null && !eraser) || (e.pointerType !== "pen" && !eraser)) { cursor.style.display = "none"; return; }
      const size = tool === "whiteboard-eraser" ? 70 : Math.max(3, (eraser ? options.eraserSize : options.pen.width) * view.current.scale);
      const bounds = active === e.pointerId ? rect : viewport.getBoundingClientRect();
      cursor.style.display = "block";
      cursor.style.width = `${size}px`; cursor.style.height = `${size}px`;
      cursor.style.transform = `translate(${e.clientX - bounds.left - size / 2}px, ${e.clientY - bounds.top - size / 2}px)`;
    };
    const down = (e: PointerEvent, objects = objectsNow()) => {
      if ((e.target as HTMLElement).closest(".ink-zoom-controls")) return;
      const inputTool = pointerTool(e);
      if (inputTool === "select") {
        const target = e.target as HTMLElement, check = target.closest<HTMLElement>("[data-canvas-check]"), parent = check?.closest("[data-object-id]");
        if (check && parent) {
          const object=objects.find(o=>o.id===parent.getAttribute("data-object-id"));
          if(object && !object.board?.locked) { const index=Array.from(parent.querySelectorAll("[data-canvas-check]")).indexOf(check), html=toggleCanvasCheck(object.board?.html ?? "",index); publish(objects.map(o=>o.id===object.id?{...o,text:canvasPlainText(html),board:{...o.board,html}}:o)); }
          e.preventDefault(); return;
        }
        if (target.closest(".page-diagram-layer a")) return;
      }
      if (e.pointerType === "pen") lastPenEvent = e;
      if (e.pointerType === "pen") lastPenInputTime = Math.max(lastPenInputTime, e.timeStamp);
      if (e.pointerType === "pen" && !penInContact(e)) { updateCursor(e, inputTool); return; }
      setZoomOpen(false);
      if (e.button !== 0 && e.pointerType !== "pen") return;
      const options = { ...latest.current, tool: inputTool }; rect = viewport.getBoundingClientRect();
      refreshResolution.current(true);
      viewport.closest<HTMLElement>(".ink-page-editor")?.focus({ preventScroll: true });
      if (e.pointerType === "touch" && (pointerIsPen || performance.now() - lastPenTime < 350 || e.width > 55 || e.height > 55)) return;
      if (e.pointerType === "touch" && options.touch === "draw" && active !== null && !pointerIsPen) {
        const last = stroke?.points.at(-1) ?? previous ?? start;
        if (last) touches.set(active, { x: rect.left + view.current.x + last.x * view.current.scale, y: rect.top + view.current.y + last.y * view.current.scale });
        clearInterval(holdTimer); active = null; stroke = null; polygon = []; moving = false; erasing = false; gestureActive.current = false; clear(); paint();
      }
      if (e.pointerType === "touch" && (options.tool === "pan" || options.touch !== "draw" || touches.size > 0)) {
        if (pointerIsPen || performance.now() - lastPenTime < 350 || e.width > 55 || e.height > 55) return;
        const scroll = options.onTurnBoard && touches.size === 0 && (options.touch !== "ignore" || options.tool === "pan")
          ? viewport.closest<HTMLElement>(".ink-pdf-scroll") : null;
        if (boardSwipe?.dragging) options.onTurnBoard?.(0);
        // Only a fresh gesture at a board boundary can turn the page.
        const atLeft = !!scroll && scroll.scrollLeft <= 1;
        const atRight = !!scroll && scroll.scrollLeft >= scroll.scrollWidth - scroll.clientWidth - 1;
        boardSwipe = atLeft || atRight ? { id: e.pointerId, x: e.clientX, y: e.clientY,
          atLeft, atRight, dragging: false } : null;
        if (options.tool !== "pan" && options.touch === "ignore" && touches.size === 0) { touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); viewport.setPointerCapture(e.pointerId); return; }
        e.preventDefault(); touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); viewport.setPointerCapture(e.pointerId); navStart(); return;
      }
      if (active !== null) return;
      const rawX = (e.clientX - rect.left - view.current.x) / view.current.scale, rawY = (e.clientY - rect.top - view.current.y) / view.current.scale;
      if (options.tool !== "pan" && (rawX < 0 || rawY < 0 || rawX > options.paper.width || rawY > options.paper.height)) return;
      e.preventDefault(); viewport.setPointerCapture(e.pointerId); active = e.pointerId; gestureActive.current = true; pointerIsPen = e.pointerType === "pen";
      gestureTool = options.tool;
      updateCursor(e, inputTool);
      if (pointerIsPen) { if (boardSwipe?.dragging) options.onTurnBoard?.(0); boardSwipe = null; touches.clear(); navigation = null; lastPenTime = performance.now(); }
      holdAnchor = null; held = false; rotating = false; start = position(e); previous = start; working = objects; initial = working;
      if (options.study) { const cover = [...working].reverse().find(o => o.kind === "cover" && start!.x >= (o.x ?? 0) && start!.x <= (o.x ?? 0) + (o.w ?? 0) && start!.y >= (o.y ?? 0) && start!.y <= (o.y ?? 0) + (o.h ?? 0)); if (cover) { if (revealed.has(cover.id)) revealed.delete(cover.id); else revealed.add(cover.id); paint(); } return; }
      if (["shape", "select", "connector"].includes(options.tool)) {
        if (diagramLayer.current) diagramLayer.current.style.visibility = "hidden";
        diagram = new PageDiagramGesture();
        diagram.begin(options.tool, start, objects, options.selected, view.current.scale, (options.shape === "line" ? "rounded" : options.shape) as ShapeKind, options.boardStyle ?? DEFAULT_STYLE, ctx, e.shiftKey);
        paint(diagram.objects, diagram.selected); options.onSelect(diagram.selected); return;
      }
      if (options.tool === "pan") {
        const selectedText = working.filter(o => o.kind === "text" && options.selected.includes(o.id));
        const bounds = objectBounds(selectedText);
        if (bounds && Math.hypot(start.x - bounds.x - bounds.w, start.y - bounds.y) < 16 / view.current.scale) {
          movingIds = selectedText.map(o => o.id); moving = true; rotating = true; resizing = false; return;
        }
        if (bounds && Math.hypot(start.x - bounds.x - bounds.w, start.y - bounds.y - bounds.h) < 22 / view.current.scale) {
          movingIds = selectedText.map(o => o.id); moving = true; resizing = true; return;
        }
        const hit = [...working].reverse().find(o => {
          if (o.kind !== "text") return false;
          const cx = (o.x ?? 0) + (o.w ?? 0) / 2, cy = (o.y ?? 0) + (o.h ?? 0) / 2;
          const angle = -(o.rotation ?? 0) * Math.PI / 180, dx = start!.x - cx, dy = start!.y - cy;
          return Math.abs(dx * Math.cos(angle) - dy * Math.sin(angle)) <= (o.w ?? 0) / 2
            && Math.abs(dx * Math.sin(angle) + dy * Math.cos(angle)) <= (o.h ?? 0) / 2;
        });
        if (hit) { movingIds = [hit.id]; moving = true; resizing = false; options.onSelect(movingIds); paint(working, movingIds); return; }
        options.onSelect([]); paint(working, []);
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); active = null; gestureActive.current = false; navStart(); return;
      }
      if (options.tool === "text") { options.onText(start.x, start.y); return; }
      if (options.tool === "eraser" || options.tool === "whiteboard-eraser") {
        erasing = true;
        // The board eraser is a separate, fixed 70-screen-pixel partial tool.
        // Zoom changes its document radius, never its apparent size or the saved regular eraser settings.
        eraseTo(start, start); return;
      }
      if (options.tool === "lasso") {
        movingIds = [...options.selected];
        const bounds = objectBounds(working.filter(o => options.selected.includes(o.id)));
        if (bounds && Math.hypot(start.x - bounds.x - bounds.w, start.y - bounds.y) < 16 / view.current.scale) { moving = true; rotating = true; resizing = false; return; }
        if (bounds && start.x >= bounds.x - 10 && start.x <= bounds.x + bounds.w + 10 && start.y >= bounds.y - 10 && start.y <= bounds.y + bounds.h + 10) { moving = true; resizing = Math.hypot(start.x - bounds.x - bounds.w, start.y - bounds.y - bounds.h) < 22 / view.current.scale; }
        else { polygon = [start]; options.onSelect([]); }
        return;
      }
      // Preset widths are document units. Only the viewport scales them.
      const pen = options.pen;
      const widths = fountainWidths(pen);
      if (pen.style === "fountain") start.pool = widths.min / pen.width;
      stroke = { id: uid(), kind: "stroke", points: [start], color: pen.color, width: pen.width, ...(pen.style === "fountain" ? { minWidth: widths.min, maxWidth: widths.max } : {}), opacity: pen.opacity, style: pen.style, pressure: pen.pressure, order: Date.now() };
      lastStrokeSampleTime = e.timeStamp;
      lastStrokeSamples = [e];
      trackHold(start); holdTimer = setInterval(tickHold, 40);
      live.style.opacity = String(stroke.opacity); drawObject(liveCtx, { ...stroke, opacity: 1 });
    };
    const move = (e: PointerEvent) => {
      // Consume both streams: rawupdate support does not guarantee delivery.
      // A later pointermove may repeat raw samples, or contain missing ones.
      if (e.pointerType === "pen") {
        if (e.timeStamp < lastPenInputTime) return;
        lastPenInputTime = e.timeStamp;
      }
      if (e.pointerType === "pen") {
        lastPenEvent = e;
        // A palm can land before the tip. Reject it during nearby pen hover too.
        lastPenTime = performance.now();
      }
      // Keep the eraser footprint visible through contact, including native raw
      // pen updates; regular pen cursors still disappear while writing.
      const inputTool = pointerTool(e);
      updateCursor(e, inputTool);
      // Chorded pen buttons change on move/rawupdate, including tip lift while
      // the barrel button remains held. Split gestures at the last sampled
      // point so changing tools never draws or erases a connecting segment.
      if (e.pointerType === "pen") {
        const interacting = active === e.pointerId || touches.has(e.pointerId);
        if (interacting && (!penInContact(e) || inputTool !== gestureTool)) {
          end(e, false);
          if (penInContact(e)) down(e, working);
          return;
        }
        // Contact after a hovering button press can arrive as a move with no
        // changed-button flag. The contact bit, not `button`, starts the stroke.
        if (!interacting && active === null && penInContact(e)) { down(e); return; }
      }
      if (touches.has(e.pointerId)) {
        const previousTouch = touches.get(e.pointerId)!;
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (!navigation || (latest.current.tool !== "pan" && latest.current.touch === "ignore" && touches.size < 2 && e.pointerType === "touch")) return;
        e.preventDefault();
        if (latest.current.continuous && touches.size === 1) {
          const scroll = viewport.closest<HTMLElement>(".ink-pdf-scroll");
          if (scroll) {
            const swipe = boardSwipe;
            if (swipe) {
              const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
              const outward = dx < 0 ? swipe.atRight : swipe.atLeft;
              if (!swipe.dragging && Math.max(Math.abs(dx), Math.abs(dy)) < 10) return;
              if (swipe.dragging || (outward && Math.abs(dx) > Math.abs(dy) * 2)) {
                swipe.dragging = true;
                latest.current.onDragBoard?.(outward ? dx : 0);
                return;
              }
              // Once panning, stay in pan mode until the finger lifts.
              boardSwipe = null;
              scroll.scrollLeft -= dx;
              scroll.scrollTop -= dy;
            } else {
              scroll.scrollLeft += previousTouch.x - e.clientX;
              scroll.scrollTop += previousTouch.y - e.clientY;
            }
          }
          return;
        }
        const [a, b] = [...touches.values()], x = b ? (a.x + b.x) / 2 : a.x, y = b ? (a.y + b.y) / 2 : a.y;
        const scale = b && navigation.distance ? Math.max(.1, Math.min(6, navigation.view.scale * Math.hypot(a.x - b.x, a.y - b.y) / navigation.distance)) : navigation.view.scale;
        if (documentViewRef.current && b && navigation.distance) {
          const scroll = viewport.closest<HTMLElement>(".ink-pdf-scroll");
          if (scroll) { scroll.scrollLeft += (previousTouch.x - e.clientX) / 2; scroll.scrollTop += (previousTouch.y - e.clientY) / 2; }
          const other = [...touches.entries()].find(([id]) => id !== e.pointerId)?.[1];
          const before = other ? Math.hypot(previousTouch.x - other.x, previousTouch.y - other.y) : 0;
          if (before) documentViewRef.current.zoom(Math.hypot(a.x - b.x, a.y - b.y) / before, x, y);
          return;
        }
        if (b && navigation.distance) fitMode.current = "manual";
        view.current = { scale, x: x - rect.left - (navigation.x - rect.left - navigation.view.x) * scale / navigation.view.scale, y: y - rect.top - (navigation.y - rect.top - navigation.view.y) * scale / navigation.view.scale }; applyView(); return;
      }
      if (active !== e.pointerId || !start) return;
      e.preventDefault(); const options = { ...latest.current, tool: gestureTool }, p = position(e);
      if (diagram) { working = diagram.move(p, view.current.scale, e.shiftKey, e.altKey); paint(working, diagram.selected); return; }
      if (erasing) {
        eraseTo(previous!, p); previous = p; return;
      }
      if (moving) {
        const picked = initial.filter(o => movingIds.includes(o.id) && !o.board?.locked), bounds = objectBounds(picked); if (!bounds) return;
        const cx = bounds.x + bounds.w / 2, cy = bounds.y + bounds.h / 2;
        const degrees = rotating ? (Math.atan2(p.y - cy, p.x - cx) - Math.atan2(start.y - cy, start.x - cx)) * 180 / Math.PI : 0;
        const transformed = transformObjects(picked, resizing || rotating ? 0 : p.x - start.x, resizing || rotating ? 0 : p.y - start.y, resizing ? Math.max(.1, Math.min(8, 1 + (p.x - start.x) / bounds.w)) : 1, degrees);
        const map = new Map(transformed.map(o => [o.id, o])); working = initial.map(o => map.get(o.id) ?? o); paint(working, movingIds); return;
      }
      if (polygon.length) { if (options.rectangularLasso) polygon = shapePoints("rectangle", start, p); else polygon.push(p); clear(); live.style.opacity = "1"; liveCtx.strokeStyle = "#6366f1"; liveCtx.lineWidth = 1.5 / view.current.scale; liveCtx.setLineDash([5, 4]); liveCtx.beginPath(); polygon.forEach((v, i) => i ? liveCtx.lineTo(v.x, v.y) : liveCtx.moveTo(v.x, v.y)); liveCtx.closePath(); liveCtx.stroke(); liveCtx.setLineDash([]); return; }
      if (!stroke) return;
      if (held && (heldKind !== "line" || (holdAnchor && withinInkHold(holdAnchor, p, view.current.scale, pointerIsPen)))) return;
      if (options.tool === "shape" || options.tool === "cover" || held) { stroke.points = shapePoints(options.tool === "shape" ? options.shape : options.tool === "cover" ? "rectangle" : "line", start, p); clear(); drawObject(liveCtx, { ...stroke, opacity: 1 }); return; }
      const samples = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
      for (const sample of samples.length ? samples : [e]) {
        if (pointerIsPen) {
          if (sample.timeStamp < lastStrokeSampleTime) continue;
          if (sample.timeStamp > lastStrokeSampleTime) { lastStrokeSampleTime = sample.timeStamp; lastStrokeSamples = []; }
          // Distinct hardware samples may share a millisecond timestamp.
          if (lastStrokeSamples.some(prior => prior.clientX === sample.clientX && prior.clientY === sample.clientY)) continue;
          lastStrokeSamples.push(sample);
        }
        const point = position(sample), last = stroke.points.at(-1)!;
        trackHold(point);
        if (Math.hypot(point.x - last.x, point.y - last.y) < .12) { if (holdAnchor === point) holdAnchor = last; continue; }
        if (stroke.style === "fountain") point.pool = smoothFountainWidth(stroke, last, point, options.enhancer ? options.pen.smoothing : 0) / stroke.width;
        stroke.points.push(point); drawSegment(liveCtx, stroke, last, point);
      }
      // Bound a single Firestore object without dropping a long continuous stroke.
      if (stroke.points.length >= 4000) { const part = stroke; publish([...objectsNow(), part]); drawObject(ctx, part); clear(); stroke = { ...part, id: uid(), points: [{ ...part.points.at(-1)! }], order: Date.now() }; holdAnchor = null; trackHold(stroke.points[0]); }

    };
    const wheel = (e: WheelEvent) => { if (documentViewRef.current) return; if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoom(Math.exp(-e.deltaY * .005)); } else if (!latest.current.continuous) { e.preventDefault(); view.current.x -= e.deltaX; view.current.y -= e.deltaY; applyView(); } };
    const rawMove = (event: Event) => { const pointer = event as PointerEvent; if (pointer.pointerType === "pen") move(pointer); };
    const nativeButtonChange = () => {
      if (!lastPenEvent) return;
      // Notifications are asynchronous and contain no position/contact sample.
      // Replaying the previous contact can erase during hover or create a dot
      // on release. Apply tool changes on the next actual pointer event.
      updateCursor(lastPenEvent);
    };
    const leave = () => { if (active === null) lastPenEvent = null; if (cursorRef.current) cursorRef.current.style.display = "none"; };
    window.addEventListener("committed-pen-button", nativeButtonChange);
    viewport.addEventListener("pointerleave", leave);
    if (rawInput) viewport.addEventListener("pointerrawupdate", rawMove);
    viewport.addEventListener("pointerdown", down); viewport.addEventListener("pointermove", move); viewport.addEventListener("pointerup", end); viewport.addEventListener("pointercancel", end); viewport.addEventListener("lostpointercapture", end); viewport.addEventListener("wheel", wheel, { passive: false });
    paint();
    return () => { if (eraseFrame !== null) cancelAnimationFrame(eraseFrame); clearInterval(holdTimer); window.removeEventListener("committed-pen-button", nativeButtonChange); viewport.removeEventListener("pointerleave", leave); viewport.removeEventListener("pointerrawupdate", rawMove); viewport.removeEventListener("pointerdown", down); viewport.removeEventListener("pointermove", move); viewport.removeEventListener("pointerup", end); viewport.removeEventListener("pointercancel", end); viewport.removeEventListener("lostpointercapture", end); viewport.removeEventListener("wheel", wheel); };
    // Native handlers read current values through latest; never rebind mid-stroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { repaint.current(); const images = props.objects.filter(o => o.url); if (!images.length) return; let disposed = false; Promise.all(images.map(o => loadInkImage(o.url!).catch(() => null))).then(() => { if (!disposed) repaint.current(); }); return () => { disposed = true; }; }, [props.objects, props.selected, props.highlightBelow, props.study]);

  // Browser panning applies to pens too; keep it disabled before contact and
  // route finger navigation through pointer handlers so palms cannot scroll ink.
  return <div className="ink-viewport" ref={viewportRef} style={{ touchAction: "none" }} aria-label={props.continuous ? "Writing page. Use a stylus to write and scroll to other pages." : "Writing page. Use a stylus to write and two fingers to pan and zoom."} onContextMenu={e => e.preventDefault()} onDoubleClick={e => {
      if(props.tool !== "select") return; const rect=pageRef.current?.getBoundingClientRect(); if(!rect) return;
      const x=(e.clientX-rect.left)/view.current.scale,y=(e.clientY-rect.top)/view.current.scale;
      const object=[...props.objects].reverse().find(o=>o.kind==="shape"&&!o.board?.locked&&x>=(o.x??0)&&y>=(o.y??0)&&x<=(o.x??0)+(o.w??0)&&y<=(o.y??0)+(o.h??0));
      if(object) props.onEditObject?.(object.id);
    }}>
    <div className="ink-page" ref={pageRef} style={{ width: props.paper.width, height: props.paper.height, backgroundColor: props.paper.color, colorScheme: "only light" }}>
      <canvas ref={paperRef} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {props.background && <img className="ink-pdf-background" src={props.background} alt="PDF page" draggable={false} />}
      <div ref={diagramLayer} className={`page-diagram-layer tool-${props.tool}`}>{props.objects.filter(o => o.kind === "shape").sort((a,b)=>a.order-b.order).map(o => <CanvasShape key={o.id} object={o} editing={false} />)}<CanvasConnections objects={props.objects} selected={[]} /></div>
      <canvas ref={settledRef} /><canvas ref={liveRef} className="ink-live" />
    </div>
    <div className="ink-hover-cursor" ref={cursorRef} />
    {props.focusMode ? <div className="ink-zoom-controls" onKeyDown={e => { e.stopPropagation(); if (e.key === "Escape") setZoomOpen(false); }}>
      {zoomOpen && <div className="ink-zoom-drawer" role="group" aria-label="Zoom controls">
        <button aria-label="Zoom in" title="Zoom in" onClick={() => zoom(1.25)}><TbZoomIn className="ink-tool-icon" aria-hidden="true" /></button>
        <button aria-label="Zoom out" title="Zoom out" onClick={() => zoom(.8)}><TbZoomOut className="ink-tool-icon" aria-hidden="true" /></button>
      </div>}
      <button className="ink-zoom-trigger" aria-label={`Zoom ${zoomLabel}%`} aria-expanded={zoomOpen} onClick={() => setZoomOpen(open => !open)}>{zoomLabel}%</button>
    </div> : <span className="ink-zoom-readout">{zoomLabel}%</span>}
  </div>;
});
export default InkCanvas;
