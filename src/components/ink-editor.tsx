"use client";
import type { ReactNode, RefObject } from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { inkPageAtViewport, preserveInkReadingPosition, preserveInkScroll } from "@/lib/ink-scroll";
import { TbEraser, TbSettings, TbLayoutSidebarLeftExpand, TbBookmark, TbBookmarkFilled, TbTemplate, TbMaximize, TbMinimize, TbZoomIn, TbZoomOut, TbSearch, TbBriefcase2 } from "react-icons/tb";
import { createPortal } from "react-dom";
import type { PDFDocumentProxy } from "pdfjs-dist";
import InkDocumentViewport, { useDocumentView } from "./ink-document-viewport";
import InkCanvas, { InkCanvasApi, InkTool } from "./ink-canvas";
import { clearWhiteboard, Course, InkObject, InkPage, InkPreferences, InkTemplate, NoteSurface, Paper, Pen, newPage, objectBounds, transformObjects, uid } from "@/lib/ink-model";
import { deleteInkTemplate, listenInk, objectPath, pagePath, readInk, readNoteFile, saveInk, saveInkChanges, templatesPath } from "@/lib/ink-service";
import { drawObjects, drawPaper, loadInkImage, objectsPng, whiteboardPng } from "@/lib/ink-renderer";
import { downloadBlob, shareWhiteboard, openPdf, PdfTextLine, renderPdfPage } from "@/lib/note-pdf";
import { uploadNoteImage } from "@/lib/note-image-service";
import { InkHistory } from "@/lib/ink-history";
import { canRecognizeHandwriting, recognizeHandwriting } from "@/lib/handwriting-recognition";
import { saveTask } from "@/lib/tasks-service";
import { clearInkDraft, InkDraft, makeInkDraft, mergeInkDraft, readInkDraft, storeInkDraft } from "@/lib/notes-local-drafts";
import InkEraserOptions from "./ink-eraser-options";
import InkToolbar from "./ink-toolbar";
import { arrangeCanvas } from "@/lib/canvas-actions";
import CanvasTextEditor from "./canvas-text-editor";
import { canvasTextHeight } from "@/lib/canvas-text";
import CanvasSidebar from "./canvas-sidebar";
import { DEFAULT_STYLE, type CanvasStyle, cloneObjects, removeObjects } from "@/lib/canvas-model";
import "./infinite-canvas.css";
import PenToolbox from "./pen-toolbox";
import { PaperSettings, PenSettings } from "./ink-settings";

let inkClipboard: InkObject[] = [];

// Templates and the clipboard can carry whiteboard items into ordinary notes.
function forSurface(objects: InkObject[], kind: NoteSurface["kind"]) {
  if (kind === "whiteboard") return objects;
  return objects.map(object => {
    if (!object.eraseProtected) return object;
    const copy = { ...object };
    delete copy.eraseProtected;
    return copy;
  });
}

function WhiteboardMinimap({ sourceRef, paper, objects, highlightBelow }: { sourceRef: RefObject<HTMLDivElement | null>; paper: Paper; objects: InkObject[]; highlightBelow: boolean }) {
  const preview = useRef<HTMLCanvasElement>(null), indicator = useRef<HTMLDivElement>(null);
  const map = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const navigate = (clientX: number, clientY: number) => {
    const page = sourceRef.current?.querySelector<HTMLElement>(".ink-page"), scroll = sourceRef.current?.closest<HTMLElement>(".ink-pdf-scroll"), mini = map.current;
    if (!page || !scroll || !mini) return;
    const bounds = mini.getBoundingClientRect(), board = page.getBoundingClientRect(), viewport = scroll.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - bounds.left) / bounds.width - (drag.current?.x ?? 0)));
    const y = Math.max(0, Math.min(1, (clientY - bounds.top) / bounds.height - (drag.current?.y ?? 0)));
    scroll.scrollLeft += board.left + board.width * x - viewport.left - scroll.clientLeft - scroll.clientWidth / 2;
    scroll.scrollTop += board.top + board.height * y - viewport.top - scroll.clientTop - scroll.clientHeight / 2;
  };
  const documentView = useDocumentView();
  useEffect(() => {
    const canvas = preview.current, context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    let disposed = false;
    const render = () => {
      if (disposed) return;
      context.setTransform(canvas.width / paper.width, 0, 0, canvas.height / paper.height, 0, 0);
      drawPaper(context, paper);
      drawObjects(context, objects, highlightBelow);
    };
    render();
    const urls = [...new Set(objects.flatMap(object => object.kind === "image" && object.url ? [object.url] : []))];
    if (urls.length) void Promise.allSettled(urls.map(loadInkImage)).then(render);
    return () => { disposed = true; };
  }, [paper, objects, highlightBelow]);
  useLayoutEffect(() => {
    const source = sourceRef.current, page = source?.querySelector<HTMLElement>(".ink-page"), scroll = source?.closest<HTMLElement>(".ink-pdf-scroll");
    if (!page || !scroll) return;
    let frame: number | null = null;
    const update = () => {
      frame = null;
      const marker = indicator.current;
      if (!marker) return;
      const board = page.getBoundingClientRect(), viewport = scroll.getBoundingClientRect();
      if (!board.width || !board.height) return;
      const left = Math.max(0, Math.min(1, (viewport.left + scroll.clientLeft - board.left) / board.width));
      const top = Math.max(0, Math.min(1, (viewport.top + scroll.clientTop - board.top) / board.height));
      const right = Math.max(left, Math.min(1, (viewport.left + scroll.clientLeft + scroll.clientWidth - board.left) / board.width));
      const bottom = Math.max(top, Math.min(1, (viewport.top + scroll.clientTop + scroll.clientHeight - board.top) / board.height));
      Object.assign(marker.style, { left: `${left * 100}%`, top: `${top * 100}%`, width: `${(right - left) * 100}%`, height: `${(bottom - top) * 100}%` });
    };
    const schedule = () => { if (frame === null) frame = requestAnimationFrame(update); };
    const resize = new ResizeObserver(schedule);
    resize.observe(scroll); resize.observe(page);
    const transforms = new MutationObserver(schedule);
    transforms.observe(page, { attributes: true, attributeFilter: ["style"] });
    scroll.addEventListener("scroll", schedule, { passive: true });
    update();
    return () => { resize.disconnect(); transforms.disconnect(); scroll.removeEventListener("scroll", schedule); if (frame !== null) cancelAnimationFrame(frame); };
  }, [sourceRef, documentView?.scale]);
  return <aside className="whiteboard-minimap" aria-label="Whiteboard minimap">
    <div className="whiteboard-minimap-heading"><span>OVERVIEW</span><span className="whiteboard-minimap-key"><i />Your view</span></div>
    <div ref={map} className="whiteboard-minimap-board" style={{ aspectRatio: `${paper.width} / ${paper.height}` }} role="group" tabIndex={0} aria-label="Navigate whiteboard. Click to move, drag the viewport rectangle, or use arrow keys."
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        event.preventDefault(); event.stopPropagation();
        event.currentTarget.focus({ preventScroll: true });
        const bounds = event.currentTarget.getBoundingClientRect(), marker = indicator.current;
        const hit = marker && marker.contains(event.target as Node), rectangle = marker?.getBoundingClientRect();
        drag.current = { pointerId: event.pointerId, x: hit && rectangle ? (event.clientX - rectangle.left - rectangle.width / 2) / bounds.width : 0, y: hit && rectangle ? (event.clientY - rectangle.top - rectangle.height / 2) / bounds.height : 0 };
        event.currentTarget.setPointerCapture(event.pointerId);
        navigate(event.clientX, event.clientY);
      }}
      onPointerMove={event => { if (drag.current?.pointerId === event.pointerId) { event.preventDefault(); event.stopPropagation(); navigate(event.clientX, event.clientY); } }}
      onPointerUp={event => { if (drag.current?.pointerId === event.pointerId) { drag.current = null; event.currentTarget.releasePointerCapture(event.pointerId); } }}
      onPointerCancel={() => { drag.current = null; }} onLostPointerCapture={() => { drag.current = null; }}
      onKeyDown={event => {
        const scroll = sourceRef.current?.closest<HTMLElement>(".ink-pdf-scroll");
        if (!scroll || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
        event.preventDefault(); event.stopPropagation();
        if (event.key === "ArrowLeft") scroll.scrollLeft -= scroll.clientWidth / 4;
        if (event.key === "ArrowRight") scroll.scrollLeft += scroll.clientWidth / 4;
        if (event.key === "ArrowUp") scroll.scrollTop -= scroll.clientHeight / 4;
        if (event.key === "ArrowDown") scroll.scrollTop += scroll.clientHeight / 4;
      }}>
      <canvas ref={preview} width={360} height={Math.round(360 * paper.height / paper.width)} aria-label="Entire whiteboard preview" /><div ref={indicator} className="whiteboard-minimap-viewport" />
    </div>
  </aside>;
}
function lastTool(key: string): { penId?: string; tool?: InkTool; partial?: boolean; eraserSize?: number; shape?: string } { try { return JSON.parse(localStorage.getItem(key) ?? "{}"); } catch { return {}; } }
type Props = { syncStatusTarget?: HTMLDivElement | null; userId: string; noteId: string; surface: NoteSurface; preferences: InkPreferences; onPreferences: (p: InkPreferences) => void; courses: Course[]; defaultPaper: Paper; onSend: (markdown: string) => void };

function PageLoading() {
  return <div className="ink-page-loading" role="status" aria-label="Loading page">
    <svg viewBox="0 0 48 56" fill="none" aria-hidden="true"><path d="M10 3H30L40 13V49A4 4 0 0 1 36 53H10A4 4 0 0 1 6 49V7A4 4 0 0 1 10 3Z" stroke="currentColor" strokeWidth="1.5" opacity=".3" /><path d="M30 3V13H40" stroke="currentColor" strokeWidth="1.5" opacity=".3" /><g className="ink-loading-lines" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M15 24H31" /><path d="M15 32H31" /><path d="M15 40H25" /></g></svg>
    <span>Preparing your page</span><div className="ink-loading-track" aria-hidden="true"><i /></div>
  </div>;
}

function PageThumbnail({ noteId, surfaceId, page, pdf, width = 100 }: { noteId: string; surfaceId: string; page: InkPage; pdf: PDFDocumentProxy | null; width?: number }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState(false);
  useEffect(() => {
    let canceled = false, objectUrl = "";
    void (async () => {
      const objects = await readInk<InkObject>(objectPath(noteId, surfaceId, page.id));
      const png = await objectsPng(objects, page.paper, Boolean(pdf && page.pdfPage));
      const overlay = await createImageBitmap(png), canvas = document.createElement("canvas"); canvas.width = width; canvas.height = Math.round(width * page.paper.height / page.paper.width); const ctx = canvas.getContext("2d")!;
      if (pdf && page.pdfPage) { const result = await renderPdfPage(pdf, page.pdfPage, width, 1); const image = new Image(); image.src = result.url; try { await image.decode(); ctx.drawImage(image, 0, 0, canvas.width, canvas.height); } finally { URL.revokeObjectURL(result.url); } }
      ctx.drawImage(overlay, 0, 0, canvas.width, canvas.height); overlay.close();
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve));
      if (blob && !canceled) { objectUrl = URL.createObjectURL(blob); setUrl(objectUrl); }
    })().catch(() => { if (!canceled) setError(true); });
    return () => { canceled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [noteId, surfaceId, page, pdf, width]);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt={page.label || (width > 100 ? `PDF page ${page.pdfPage ?? ""}` : "Page thumbnail")} /> : width > 100 ? error ? <div className="ink-page-loading" role="alert">Unable to load this page. Reopen the PDF to retry.</div> : <PageLoading /> : <div className="ink-thumbnail-placeholder" style={{ background: page.paper.color }} />;
}

function ScrollingPdfPage({ noteId, surfaceId, page, pdf, number, preload = false, onAnnotate }: { noteId: string; surfaceId: string; page: InkPage; pdf: PDFDocumentProxy | null; number: number; preload?: boolean; onAnnotate: () => void }) {
  const documentView = useDocumentView();
  const root = useRef<HTMLElement>(null);
  const [nearby, setNearby] = useState(preload);
  if (preload && !nearby) setNearby(true);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setNearby(true); observer.disconnect(); } }, { rootMargin: "0px" });
    if (root.current) observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  return <section ref={root} data-pdf-page-id={page.id} className="ink-scrolling-page" style={{ width: page.paper.width * (documentView?.scale ?? 1) }} aria-label={`Page ${number}`}>
    <header><span>Page {number}{page.label ? ` · ${page.label}` : ""}</span><button onClick={onAnnotate}>Annotate page</button></header>
    <div className="ink-scrolling-page-image" style={{ aspectRatio: `${page.paper.width} / ${page.paper.height}` }}>
      {nearby && (pdf || !page.pdfPage) ? <PageThumbnail noteId={noteId} surfaceId={surfaceId} page={page} pdf={pdf} width={1600} /> : <PageLoading />}
    </div>
  </section>;
}

function StackedPage({ side, page, number, active, preload = false, onActivate, children }: { side?: number; page: InkPage; number: number; active: boolean; preload?: boolean; onActivate: () => void; children: ReactNode }) {
  const documentView = useDocumentView();
  const root = useRef<HTMLElement>(null);
  const [visited, setVisited] = useState(active || preload);
  if ((active || preload) && !visited) setVisited(true);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setVisited(true); observer.disconnect(); }
    }, { rootMargin: "0px" });
    if (root.current) observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  return <section ref={root} className="ink-stacked-page" data-side={side} style={{ width: page.paper.width * (documentView?.scale ?? 1) + 40 }} data-pdf-page-id={page.id} aria-label={`Page ${number}`} onPointerDownCapture={side === undefined ? onActivate : undefined} onFocusCapture={side === undefined ? onActivate : undefined}>
    <header>Page {number}{page.label ? ` · ${page.label}` : ""}</header>
    {side !== undefined && !active && <button className="board-preview" aria-label={`Open whiteboard ${number}`} onClick={onActivate} />}
    {visited || active ? children : <div style={{ aspectRatio: `${page.paper.width} / ${page.paper.height}` }}><PageLoading /></div>}
  </section>;
}

function useWritingTools(userId: string, noteId: string, surfaceId: string, defaultPen: string) {
  const toolKey = `ink-tool:${userId}:${noteId}:${surfaceId}`;
  const [remembered] = useState(() => lastTool(toolKey));
  const [penId, setPenId] = useState(remembered.penId ?? defaultPen);
  const [tool, setTool] = useState<InkTool>(remembered.tool ?? "pen");
  const [shape, setShape] = useState(remembered.shape ?? "rounded");
  const [partial, setPartial] = useState(remembered.partial ?? false);
  const [eraserSize, setEraserSize] = useState(remembered.eraserSize ?? 20);
  const [pensCollapsed, setPensCollapsed] = useState(false);
  const [rectangularLasso, setRectangularLasso] = useState(false);
  const [study, setStudy] = useState(false);
  const [whiteboardDockOpen, setWhiteboardDockOpen] = useState(false);
  useEffect(() => { try { localStorage.setItem(toolKey, JSON.stringify({ penId, tool, shape, partial, eraserSize })); } catch {} }, [toolKey, penId, tool, shape, partial, eraserSize]);
  return { whiteboardDockOpen, setWhiteboardDockOpen, penId, setPenId, tool, setTool, shape, setShape, partial, setPartial, eraserSize, setEraserSize, pensCollapsed, setPensCollapsed, rectangularLasso, setRectangularLasso, study, setStudy };
}

export default function InkEditor(props: Props) {
  const { noteId, surface, defaultPaper } = props;
  const [pages, setPages] = useState<InkPage[]>([]);
  const [pageId, setPageId] = useState(() => {
    if (typeof window === "undefined") return "";
    const linkedPage = new URLSearchParams(window.location.search).get("page");
    if (linkedPage !== null) return linkedPage;
    try {
      return localStorage.getItem(`ink-page:${props.userId}:${noteId}:${surface.id}`) ?? "";
    } catch {
      return "";
    }
  });
  const writingTools = useWritingTools(props.userId, noteId, surface.id, props.preferences.defaultPen);
  const [toolbarTarget, setToolbarTarget] = useState<HTMLDivElement | null>(null);
  const [toolboxOpen, setToolboxOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const editorRoot = useRef<HTMLDivElement>(null);
  const restoreToolScroll = useRef<(() => void) | null>(null);
  const captureToolScroll = (event: { target: EventTarget }) => {
    if (!(event.target instanceof Element) || !event.target.closest(".ink-shared-tools")) return;
    if (editorRoot.current) restoreToolScroll.current = preserveInkScroll(editorRoot.current);
  };
  useLayoutEffect(() => {
    restoreToolScroll.current?.();
    restoreToolScroll.current = null;
  }, [writingTools.tool, writingTools.penId, writingTools.shape, writingTools.pensCollapsed, writingTools.partial, writingTools.eraserSize, writingTools.rectangularLasso, props.preferences.compact]);
  const [annotatingPdf, setAnnotatingPdf] = useState(false);
  const continuousPdf = Boolean(surface.pdfPath) && !annotatingPdf;
  const restoreModeScroll = useRef<(() => void) | null>(null);
  const changeAnnotationMode = (annotating: boolean) => {
    if (annotating === annotatingPdf) return;
    if (editorRoot.current) restoreModeScroll.current = preserveInkReadingPosition(editorRoot.current);
    setAnnotatingPdf(annotating);
  };
  useLayoutEffect(() => {
    const restore = restoreModeScroll.current, root = editorRoot.current;
    restoreModeScroll.current = null;
    if (!restore || !root) return;
    restore();
    // Ink loads asynchronously and changes page heights. Keep the same point
    // visible until the user next interacts with the document.
    const observer = new ResizeObserver(restore);
    root.querySelectorAll("[data-pdf-page-id]").forEach(element => observer.observe(element));
    const stop = () => {
      observer.disconnect();
      root.removeEventListener("pointerdown", stop, true);
      root.removeEventListener("wheel", stop, true);
      root.removeEventListener("keydown", stop, true);
    };
    root.addEventListener("pointerdown", stop, true);
    root.addEventListener("wheel", stop, { capture: true, passive: true });
    root.addEventListener("keydown", stop, true);
    return stop;
  }, [continuousPdf]);
  const whiteboard = surface.kind === "whiteboard";
  const [boardHistories] = useState(() => new Map<string, InkHistory>());
  const trackScrollPage = (container: HTMLDivElement) => {
    if (whiteboard) return;
    const current = inkPageAtViewport(container);
    if (current?.dataset.pdfPageId) {
      setPageId(current.dataset.pdfPageId);
      try { localStorage.setItem(`ink-page:${props.userId}:${noteId}:${surface.id}`, current.dataset.pdfPageId); } catch {}
    }
  };

  useEffect(() => { const changed = () => setFullscreen(document.fullscreenElement === editorRoot.current); document.addEventListener("fullscreenchange", changed); return () => document.removeEventListener("fullscreenchange", changed); }, []);
  const toggleFull = async () => {
    if (document.fullscreenElement === editorRoot.current) {
      await document.exitFullscreen();
      setFullscreen(false);
    } else if (fullscreen) {
      setFullscreen(false);
    } else {
      // Keep the same focus container when switching between reading and editing.
      try { await editorRoot.current?.requestFullscreen(); setFullscreen(true); }
      catch { setFullscreen(true); }
    }
  };
  const [loaded, setLoaded] = useState(false), [navigator, setNavigator] = useState(false), [settingsOpen, setSettingsOpen] = useState(false);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null), [message, setMessage] = useState("");
  const [pdfError, setPdfError] = useState(""), [pdfAttempt, setPdfAttempt] = useState(0);
  const [filter, setFilter] = useState(""), [bookmarksOnly, setBookmarksOnly] = useState(false), [dragged, setDragged] = useState("");
  const [trash, setTrash] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false), [templates, setTemplates] = useState<InkTemplate[]>([]), [templateName, setTemplateName] = useState("");
  useEffect(() => { if (!templatesOpen) return; return listenInk<InkTemplate>(templatesPath(props.userId), setTemplates, e => setMessage(e.message)); }, [templatesOpen, props.userId]);
  useEffect(() => {
    return listenInk<InkPage>(pagePath(noteId, surface.id), values => { setPages(values.sort((a, b) => a.order - b.order)); setLoaded(true); }, e => setMessage(e.message));
  }, [noteId, surface.id]);
  useEffect(() => {
    if (!surface.pdfPath) return;
    let canceled = false, document: PDFDocumentProxy | undefined;
    const timer = setTimeout(() => { canceled = true; setPdfError("The PDF download took too long. Check your connection and retry."); }, 60_000);
    readNoteFile(surface.pdfPath).then(blob => canceled ? null : openPdf(blob)).then(value => { if (!value) return; clearTimeout(timer); document = value; if (!canceled) setPdf(value); else void value.loadingTask.destroy(); }).catch(e => { clearTimeout(timer); if (!canceled) setPdfError(`PDF unavailable: ${e instanceof Error ? e.message : String(e)}`); });
    return () => { canceled = true; clearTimeout(timer); if (document) void document.loadingTask.destroy(); };
  }, [surface.pdfPath, pdfAttempt]);
  const visible = pages.filter(p => !p.deleted).sort((a, b) => a.order - b.order), page = visible.find(p => p.id === pageId) ?? visible[0];
  const index = visible.indexOf(page);
  const drag = useRef(0);
  const strip = () => editorRoot.current?.querySelector<HTMLElement>(".whiteboard-strip");
  // At rest each board occupies its full width. Only a turn needs viewport-sized
  // slices, so normal pan and pinch never depend on scroll-event timing.
  const moveBoards = (dx: number, turn?: { step: number; swipe: boolean }) => {
    const track = strip();
    if (!track) return;
    const scroll = track.parentElement!;
    const oldLeft = scroll.scrollLeft;
    const maxLeft = Math.max(0, scroll.scrollWidth - scroll.clientWidth);
    const width = track.querySelector<HTMLElement>("[data-side='0']")!.offsetWidth;
    const distance = width - maxLeft;
    const step = turn?.step ?? 0;
    if (!turn) {
      const available = visible[index + (dx < 0 ? 1 : -1)];
      drag.current = available ? Math.max(-distance, Math.min(distance, dx)) : dx * .14;
    }
    if (turn?.swipe && step) scroll.scrollLeft = step > 0 ? maxLeft : 0;
    const left = scroll.scrollLeft;
    const remaining = drag.current + step * distance;
    const animate = turn && remaining && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const sheet of track.querySelectorAll<HTMLElement>("[data-side]")) {
      sheet.getAnimations().forEach(animation => animation.cancel());
      const side = Number(sheet.dataset.side);
      // Keep the outgoing slice fixed while the incoming slice lands at its
      // destination. Rebase both against the new scroll position before paint.
      const slice = step ? (side === -step ? oldLeft : left) : side > 0 ? maxLeft : side < 0 ? 0 : left;
      const base = side * distance + left - slice;
      const clipPath = `inset(0 ${maxLeft - slice}px 0 ${slice}px)`;
      if (!turn) {
        sheet.style.translate = base + remaining + "px";
        sheet.style.clipPath = clipPath;
      } else {
        sheet.style.translate = "";
        sheet.style.clipPath = "";
        if (animate) sheet.animate([
          { translate: base + remaining + "px", clipPath },
          { translate: base + "px", clipPath },
        ], { duration: step ? 245 : 160, easing: "cubic-bezier(.2,.72,.28,1)" });
      }
    }
    if (turn) drag.current = 0;
  };
  const dragBoard = (dx: number) => moveBoards(dx);
  const settleBoard = (step: number, swipe = false) => moveBoards(0, { step, swipe });
  const pendingTurn = useRef<{ step: number; swipe: boolean } | null>(null);
  useLayoutEffect(() => {
    if (!pendingTurn.current) return;
    settleBoard(pendingTurn.current.step, pendingTurn.current.swipe);
    pendingTurn.current = null;
  });
  const select = (id: string, swipe = false) => {
    if (whiteboard) {
      const target = visible.findIndex(item => item.id === id);
      pendingTurn.current = { step: target < 0 ? 1 : Math.sign(target - index), swipe };
    }
    setPageId(id);
    try { localStorage.setItem(`ink-page:${props.userId}:${noteId}:${surface.id}`, id); } catch {}
    if (whiteboard) return;
    requestAnimationFrame(() => {
      Array.from(editorRoot.current?.querySelectorAll<HTMLElement>("[data-pdf-page-id]") ?? []).find(element => element.dataset.pdfPageId === id)?.scrollIntoView({ block: "start" });
    });
  };
  const editingPages = whiteboard ? visible.slice(Math.max(0, index - 1), index + 2) : visible;
  const counterSwipe = useRef<{ id: number; x: number; y: number } | null>(null);
  const turnBoard = (direction: -1 | 0 | 1) => {
    if (!direction) { settleBoard(0); return; }
    const target = visible[visible.indexOf(page) + direction];
    if (target) select(target.id, true); else settleBoard(0);
  };
  const [historyTarget, setHistoryTarget] = useState<HTMLDivElement | null>(null);
  const [viewControlsTarget, setViewControlsTarget] = useState<HTMLDivElement | null>(null);
  const [pageConfirmation, setPageConfirmation] = useState<{ id: string; action: "duplicate" | "delete" } | null>(null);
  const confirmationPage = pages.find(p => p.id === pageConfirmation?.id && !p.deleted);
  const [pageMenuId, setPageMenuId] = useState<string | null>(null);
  const [pageName, setPageName] = useState("");
  const menuPage = pages.find(p => p.id === pageMenuId && !p.deleted);
  const savePage = (p: InkPage) => { setPages(current => current.map(v => v.id === p.id ? p : v)); void saveInk(pagePath(noteId, surface.id), p).catch(e => setMessage(e.message)); };
  const addPage = async () => { const nextIndex = visible.findIndex(p => p.id === page?.id) + 1; const nextOrder = visible[nextIndex]?.order; const newOrder = nextOrder !== undefined ? ((page?.order ?? 0) + nextOrder) / 2 : (page?.order ?? 0) + 1000; const value = newPage(page?.paper ?? defaultPaper, newOrder); setPages(current => [...current, value]); select(value.id); try { await saveInk(pagePath(noteId, surface.id), value); } catch (e) { setMessage(String(e)); } };
  const duplicatePage = async (page: InkPage) => { setMessage("Duplicating page…"); try { const value = { ...page, id: uid(), order: page.order + .01, label: page.label ? `${page.label} copy` : "" }; const objects = await readInk<InkObject>(objectPath(noteId, surface.id, page.id)); await saveInkChanges(objectPath(noteId, surface.id, value.id), [], objects); await saveInk(pagePath(noteId, surface.id), value); select(value.id); setMessage(""); } catch (e) { setMessage(String(e)); } };
  const applyTemplate = async (template: InkTemplate, builtIn = false) => { const value = { ...newPage(template.paper, (visible.at(-1)?.order ?? 0) + 1000), label: template.name }; const objects = builtIn ? [] : await readInk<InkObject>(`${templatesPath(props.userId)}/${template.id}/objects`); await saveInk(pagePath(noteId, surface.id), value); await saveInkChanges(objectPath(noteId, surface.id, value.id), [], forSurface(objects, surface.kind).map(o => ({ ...o, id: uid() }))); select(value.id); setTemplatesOpen(false); };
  const saveTemplate = async (createdAt: number) => { if (!page || !templateName.trim()) return; const template: InkTemplate = { id: uid(), name: templateName.trim(), paper: page.paper, createdAt }; const objects = await readInk<InkObject>(objectPath(noteId, surface.id, page.id)); if (objects.some(o => o.kind === "image")) throw new Error("Use a page without imported images for a reusable template. Ink, labels, and study covers are supported."); await saveInk(templatesPath(props.userId), template); await saveInkChanges(`${templatesPath(props.userId)}/${template.id}/objects`, [], objects); setTemplateName(""); setMessage("Template saved across your devices."); };
  const reorder = (target: InkPage) => { const order = [...visible]; const source = order.find(p => p.id === dragged); if (!source || source.id === target.id) return; order.splice(order.indexOf(source), 1); order.splice(order.findIndex(p => p.id === target.id), 0, source); order.forEach((p, i) => savePage({ ...p, order: i * 1000 })); setDragged(""); };
  return <div ref={editorRoot} onPointerDownCapture={captureToolScroll} onKeyDownCapture={captureToolScroll} className={`ink-editor ink-ui${fullscreen ? " ink-focus-mode" : ""}`}>
    <div className="ink-page-controls">
      {surface.pdfPath && <button onClick={() => changeAnnotationMode(!annotatingPdf)}>{continuousPdf ? "Annotate PDF" : "Read PDF"}</button>}
      {continuousPdf && <button onClick={() => void toggleFull()} title={fullscreen ? "Exit focus" : "Focus mode"} aria-label={fullscreen ? "Exit focus" : "Focus mode"}>{fullscreen ? <TbMinimize className="ink-tool-icon" aria-hidden="true" /> : <TbMaximize className="ink-tool-icon" aria-hidden="true" />}</button>}
      <button aria-pressed={navigator} onClick={() => setNavigator(!navigator)} title="Pages" aria-label="Toggle pages sidebar"><TbLayoutSidebarLeftExpand className="ink-tool-icon" aria-hidden="true" /></button>
      <button disabled={!page || visible.indexOf(page) === 0} onClick={() => select(visible[visible.indexOf(page!) - 1].id)} aria-label="Previous page">‹</button>
      {whiteboard ? <span className="whiteboard-counter" aria-live="polite" title="Swipe left or right to switch whiteboards"
        onPointerDown={event => {
          counterSwipe.current = null;
          if (!event.isPrimary || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          counterSwipe.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        }}
        onPointerMove={event => {
          const start = counterSwipe.current;
          if (start?.id === event.pointerId) dragBoard(event.clientX - start.x);
        }}
        onPointerCancel={() => { counterSwipe.current = null; settleBoard(0); }}
        onPointerUp={event => {
          const start = counterSwipe.current;
          counterSwipe.current = null;
          if (!start || start.id !== event.pointerId) return;
          const dx = start.x - event.clientX;
          if (Math.abs(dx) >= 32 && Math.abs(dx) > Math.abs(start.y - event.clientY)) turnBoard(dx > 0 ? 1 : -1); else settleBoard(0);
        }}>Board {page ? visible.indexOf(page) + 1 : 0} / {visible.length}</span>
        : <span>{page ? visible.indexOf(page) + 1 : 0} / {visible.length}</span>}
      <button disabled={!page || visible.indexOf(page) === visible.length - 1} onClick={() => select(visible[visible.indexOf(page!) + 1].id)} aria-label="Next page">›</button>
      <button className="ink-add-page" onClick={() => void addPage()} title={whiteboard ? "Add whiteboard to the right" : "Add page"} aria-label={whiteboard ? "Add whiteboard to the right" : "Add page"}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 5V19M5 12H19" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" /></svg></button>
      <button onClick={() => setTemplatesOpen(true)} title="Page templates" aria-label="Page templates"><TbTemplate className="ink-tool-icon" aria-hidden="true" /></button>
      <button disabled={!page} aria-pressed={page?.bookmark} onClick={() => page && savePage({ ...page, bookmark: !page.bookmark })} title={page?.bookmark ? "Remove bookmark" : "Bookmark page"} aria-label={page?.bookmark ? "Remove bookmark" : "Bookmark page"}>{page?.bookmark ? <TbBookmarkFilled className="ink-tool-icon" aria-hidden="true" /> : <TbBookmark className="ink-tool-icon" aria-hidden="true" />}</button>
      <div className="ink-top-view-controls" ref={setViewControlsTarget} />
      <button onClick={() => setToolboxOpen(true)} title="Your toolbox" aria-label="Your toolbox"><TbBriefcase2 className="ink-tool-icon" aria-hidden="true" /></button>
      <button disabled={!page} onClick={() => { changeAnnotationMode(true); setSettingsOpen(true); }} title="Settings" aria-label="Settings"><TbSettings className="ink-tool-icon" aria-hidden="true" /></button>
      <div className="ink-top-history" ref={setHistoryTarget} />

    </div>
    {!continuousPdf && <div className="ink-shared-tools" ref={setToolbarTarget} />}
    <div className="ink-editor-body">
      {navigator && <aside className="ink-page-navigator"><div className="ink-page-search"><TbSearch aria-hidden="true" /><input type="search" aria-label="Search pages" placeholder="Search pages" value={filter} onChange={e => setFilter(e.target.value)} /></div><button className="ink-bookmark-filter" aria-pressed={bookmarksOnly} title={bookmarksOnly ? "Show all pages" : "Show bookmarked pages"} onClick={() => setBookmarksOnly(value => !value)}>{bookmarksOnly ? <TbBookmarkFilled aria-hidden="true" /> : <TbBookmark aria-hidden="true" />}<span>Bookmarks</span></button>
        {visible.filter(p => (!bookmarksOnly || p.bookmark) && `${p.label} ${p.searchText ?? ""}`.toLowerCase().includes(filter.toLowerCase())).map(p => <div className={`ink-page-card ${p.id === page?.id ? "is-active" : ""}`} draggable onDragStart={() => setDragged(p.id)} onDragOver={e => e.preventDefault()} onDrop={() => reorder(p)} key={p.id}><button className="ink-page-thumbnail" aria-label={`Open page ${visible.indexOf(p) + 1}: ${p.label || "Untitled"}`} onClick={() => select(p.id)}><PageThumbnail noteId={noteId} surfaceId={surface.id} page={p} pdf={pdf} /></button><div className="ink-page-card-caption"><button className="ink-page-name" onClick={() => select(p.id)}>{p.bookmark ? "★ " : ""}{visible.indexOf(p) + 1} {p.label}</button><button className="ink-page-more" aria-label={`Options for page ${visible.indexOf(p) + 1}: ${p.label || "Untitled"}`} title="Page options" onClick={() => { setPageMenuId(p.id); setPageName(p.label); }}>⋯</button></div></div>)}
        <button onClick={() => setTrash(!trash)}>Recently deleted ({pages.filter(p => p.deleted).length})</button>{trash && pages.filter(p => p.deleted).map(p => <button key={p.id} onClick={() => savePage({ ...p, deleted: false })}>Restore {p.label || "page"}</button>)}
      </aside>}
      {pdfError ? <div className="ink-empty" role="alert"><div><h3>Unable to open PDF</h3><p>{pdfError}</p><button className="ink-primary" onClick={() => { setPdfError(""); setPdfAttempt(value => value + 1); }}>Retry PDF</button></div></div> : page && continuousPdf ? <InkDocumentViewport pages={visible} reading onScroll={trackScrollPage}>{visible.map((item, index) => <ScrollingPdfPage key={item.id} noteId={noteId} surfaceId={surface.id} page={item} pdf={pdf} number={index + 1} preload={index === visible.indexOf(page) || index === visible.indexOf(page) + 1} onAnnotate={() => { setPageId(item.id); changeAnnotationMode(true); }} />)}</InkDocumentViewport> : page ? <InkDocumentViewport key={whiteboard ? surface.id : "stack"} pages={whiteboard ? [page] : editingPages}
        boardKey={whiteboard ? `ink-board-view:${props.userId}:${noteId}:${surface.id}` : undefined}

        initialScale={whiteboard ? 1 : undefined} reading={false} onScroll={trackScrollPage}>{editingPages.map((item, index) => <StackedPage side={whiteboard ? visible.indexOf(item) - visible.indexOf(page) : undefined} key={item.id} page={item} number={whiteboard ? visible.indexOf(item) + 1 : index + 1} active={page.id === item.id} preload={whiteboard || index === visible.indexOf(page) + 1} onActivate={() => whiteboard ? select(item.id) : setPageId(item.id)}><InkPageEditor {...props} onDragBoard={whiteboard ? dragBoard : undefined} boardHistories={whiteboard ? boardHistories : undefined} onTurnBoard={whiteboard && visible.length > 1 ? turnBoard : undefined} writingTools={writingTools} active={page.id === item.id} toolbarTarget={toolbarTarget} historyTarget={page.id === item.id ? historyTarget : null} viewControlsTarget={page.id === item.id ? viewControlsTarget : null} syncStatusTarget={page.id === item.id ? props.syncStatusTarget : null} options={page.id === item.id && settingsOpen} setOptions={setSettingsOpen} fullscreen={fullscreen} toggleFull={toggleFull} pagesOpen={navigator} onTogglePages={() => setNavigator(value => !value)} page={item} pageNumber={whiteboard ? visible.indexOf(item) + 1 : index + 1} pdf={pdf} onPage={savePage} onMessage={setMessage} /></StackedPage>)}</InkDocumentViewport> : <div className="ink-empty"><h3>{loaded ? "A fresh page for your thoughts" : "Opening pages…"}</h3><button onClick={() => void addPage()}>Add handwritten page</button></div>}
    </div>
    {message && <div className="ink-status" role="status">{message}<button onClick={() => setMessage("")} aria-label="Dismiss">×</button></div>}
    {menuPage && !pageConfirmation && <div className="ink-modal-scrim" onClick={() => setPageMenuId(null)} onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); setPageMenuId(null); } }}><section className="ink-dialog" role="dialog" aria-modal="true" aria-label="Page options" onClick={e => e.stopPropagation()}><div className="ink-dialog-title"><h2>Page options</h2><button aria-label="Close page options" onClick={() => setPageMenuId(null)}>×</button></div><form onSubmit={e => { e.preventDefault(); savePage({ ...menuPage, label: pageName.trim() }); setPageMenuId(null); }}><label>Page name<input autoFocus value={pageName} onChange={e => setPageName(e.target.value)} placeholder="Untitled page" /></label><div className="ink-actions"><button type="submit">Save name</button><button type="button" onClick={() => setPageConfirmation({ id: menuPage.id, action: "duplicate" })}>Duplicate</button><button type="button" onClick={() => setPageConfirmation({ id: menuPage.id, action: "delete" })}>Delete page</button></div></form></section></div>}
    {pageConfirmation && <div className="ink-modal-scrim" onClick={() => setPageConfirmation(null)} onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); setPageConfirmation(null); } }}><section className="ink-dialog" role="alertdialog" aria-modal="true" aria-label={pageConfirmation.action === "delete" ? "Delete page?" : "Duplicate page?"} onClick={e => e.stopPropagation()}><h2>{pageConfirmation.action === "delete" ? "Delete page?" : "Duplicate page?"}</h2><p>{confirmationPage ? `${confirmationPage.label || "Untitled page"}` : "This page is no longer available."}</p><p>{pageConfirmation.action === "delete" ? "The page will move to Recently deleted, where you can restore it." : "Create a copy of this page and its contents."}</p><div className="ink-actions"><button autoFocus onClick={() => setPageConfirmation(null)}>Cancel</button><button disabled={!confirmationPage} onClick={() => { if (!confirmationPage) return; if (pageConfirmation.action === "delete") { savePage({ ...confirmationPage, deleted: true }); setMessage("Page moved to Recently deleted. Restore it from Pages."); } else { void duplicatePage(confirmationPage); } setPageConfirmation(null); setPageMenuId(null); }}>{pageConfirmation.action === "delete" ? "Delete page" : "Duplicate page"}</button></div></section></div>}
    {toolboxOpen && <PenToolbox preferences={props.preferences} onPreferences={props.onPreferences} onClose={() => setToolboxOpen(false)} />}
    {templatesOpen && <div className="ink-modal-scrim" onClick={() => setTemplatesOpen(false)}><section className="ink-dialog" role="dialog" aria-modal="true" aria-label="Page templates" onClick={e => e.stopPropagation()}><h2>Page templates</h2><div className="ink-actions">{([{ name: "Lecture / Cornell", kind: "cornell" }, { name: "Math / graph", kind: "graph" }, { name: "Lab / dots", kind: "dots" }] as const).map(t => <button key={t.kind} onClick={() => void applyTemplate({ id: t.kind, name: t.name, paper: { ...defaultPaper, kind: t.kind }, createdAt: 0 }, true).catch(e => setMessage(e.message))}>{t.name}</button>)}</div>{templates.map(t => <div className="ink-actions" key={t.id}><button onClick={() => void applyTemplate(t).catch(e => setMessage(e.message))}>{t.name}</button><button aria-label={`Delete template ${t.name}`} onClick={() => void deleteInkTemplate(props.userId, t.id).catch(e => setMessage(e.message))}>×</button></div>)}{page && !page.pdfPage && <><label>Save this page as a template<input placeholder="e.g. CHEM 101 lab report" value={templateName} onChange={e => setTemplateName(e.target.value)} /></label><button disabled={!templateName.trim()} onClick={() => void saveTemplate(Date.now()).catch(e => setMessage(e.message))}>Save template</button></>}<p>Templates create new pages with independent, editable ink.</p><button onClick={() => setTemplatesOpen(false)}>Done</button></section></div>}
  </div>;
}

function InkPageEditor(props: Props & { onDragBoard?: (dx: number) => void; boardHistories?: Map<string, InkHistory>; onTurnBoard?: (direction: -1 | 0 | 1) => void; active: boolean; toolbarTarget: HTMLDivElement | null; writingTools: ReturnType<typeof useWritingTools>; historyTarget: HTMLDivElement | null; viewControlsTarget: HTMLDivElement | null; options: boolean; setOptions: (open: boolean) => void; fullscreen: boolean; toggleFull: () => Promise<void>; pagesOpen: boolean; onTogglePages: () => void; page: InkPage; pageNumber: number; pdf: PDFDocumentProxy | null; onPage: (page: InkPage) => void; onMessage: (message: string) => void }) {
  const { noteId, userId, surface, page, preferences: prefs, onPreferences, onMessage } = props;
  const { penId, setPenId, tool, setTool, shape, setShape, partial, setPartial, eraserSize, setEraserSize, pensCollapsed, setPensCollapsed, rectangularLasso, setRectangularLasso, study, setStudy } = props.writingTools;
  const [objects, setObjects] = useState<InkObject[]>([]), [selected, setSelected] = useState<string[]>([]), [loaded, setLoaded] = useState(false);
  const [toolkitTop, setToolkitTop] = useState(220);
  const [editingObject, setEditingObject] = useState<string | null>(null);
  const [catalogue, setCatalogue] = useState(false), [boardStyle, setBoardStyle] = useState<CanvasStyle>(DEFAULT_STYLE);
  const previousTool = useRef(tool);
  useEffect(() => { if ((previousTool.current === "lasso" || previousTool.current === "select") && tool !== "lasso" && tool !== "select") setSelected([]); previousTool.current = tool; }, [tool]);
  const [editingPen, setEditingPen] = useState<Pen | null>(null);
  const { options, setOptions } = props;
  const isWhiteboard = surface.kind === "whiteboard";
  const [settingsTab, setSettingsTab] = useState<"writing" | "paper" | "view" | "board">(isWhiteboard ? "board" : "writing");
  const [exportStatus, setExportStatus] = useState("");
  const [background, setBackground] = useState("");
  const [pdfLines, setPdfLines] = useState<PdfTextLine[]>([]), [textMode, setTextMode] = useState(false), [pdfSelection, setPdfSelection] = useState<number[]>([]);
  const [status, setStatus] = useState("Opening ink…"), [historyVersion, setHistoryVersion] = useState(0), [textDialog, setTextDialog] = useState<{ id?: string; x: number; y: number; text: string } | null>(null);
  const [annotationsOpen, setAnnotationsOpen] = useState(false);
  const { whiteboardDockOpen, setWhiteboardDockOpen } = props.writingTools;
  const [confirmWhiteboardClear, setConfirmWhiteboardClear] = useState(false);

  const [conversion, setConversion] = useState<{ text: string; alternatives: string[]; ids: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const { fullscreen, toggleFull } = props;
  const [edits] = useState(() => props.boardHistories?.get(page.id) ?? new InkHistory());
  useEffect(() => { props.boardHistories?.set(page.id, edits); }, [props.boardHistories, page.id, edits]);
  const objectsRef = useRef(objects), canvasRef = useRef<InkCanvasApi>(null), imageInput = useRef<HTMLInputElement>(null), rootRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!catalogue) return;
    const editor = rootRef.current?.closest(".ink-editor"), body = editor?.querySelector(".ink-editor-body"); if (!body) return;
    const update = () => setToolkitTop(Math.max(12, body.getBoundingClientRect().top));
    update(); const observer = new ResizeObserver(update); observer.observe(editor!);
    window.addEventListener("resize", update); window.addEventListener("scroll", update, true);
    return () => { observer.disconnect(); window.removeEventListener("resize", update); window.removeEventListener("scroll", update, true); };
  }, [catalogue]);
  const restoreCommitScroll = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    restoreCommitScroll.current?.();
    restoreCommitScroll.current = null;
  }, [objects]);

  const path = objectPath(noteId, surface.id, page.id), pen = prefs.pens.find(p => p.id === penId) ?? prefs.pens.find(p => p.id === prefs.defaultPen) ?? prefs.pens[0];
  const draftRef = useRef<InkDraft | null>(null);
  const pendingWrites = useRef(0), retryDraft = useRef(false);
  const pageRef = useRef(page), onPageRef = useRef(props.onPage); pageRef.current = page; onPageRef.current = props.onPage;
  const draftRevision = useRef(Date.now());
  const fail = useCallback((e: Error) => { setStatus(`Save error: ${e.message}`); onMessage(e.message); }, [onMessage]);

  // The local recovery journal spans all unacknowledged edits. Send each
  // transition only once, and keep the journal until every batch succeeds.
  const syncEdit = useCallback(async (before: InkObject[], after: InkObject[]) => {
    const draft = draftRef.current;
    if (!draft) return;
    const replay = retryDraft.current && !pendingWrites.current;
    if (replay) retryDraft.current = false;
    pendingWrites.current++;
    try {
      await saveInkChanges(path, replay ? draft.before : before, replay ? draft.after : after);
    } catch (error) {
      retryDraft.current = true;
      fail(error as Error);
    } finally {
      pendingWrites.current--;
      if (!pendingWrites.current && !retryDraft.current && draftRef.current) {
        clearInkDraft(userId, path, draftRef.current.revision);
        draftRef.current = null;
        setStatus("Synced");
      }
    }
  }, [userId, path, fail]);

  useEffect(() => {
    const recovered = readInkDraft(userId, path); draftRef.current = recovered;
    if (recovered) {
      draftRevision.current = Math.max(draftRevision.current, recovered.revision);
      objectsRef.current = recovered.after;
      setObjects(recovered.after);
      setLoaded(true);
      setStatus("Syncing previous edits…");
      void syncEdit(recovered.before, recovered.after);
    }
    return listenInk<InkObject>(path, (values, pending, cached) => {
      const current = draftRef.current ? mergeInkDraft(values, draftRef.current) : values;
      const local = new Map(objectsRef.current.map(o => [o.id, o]));
      const sorted = current.map(o => { const prior = local.get(o.id); return prior && (prior === o || JSON.stringify(prior) === JSON.stringify(o)) ? prior : o; }).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
      if (sorted.length !== objectsRef.current.length || sorted.some((o, i) => o !== objectsRef.current[i])) {
        objectsRef.current = sorted;
        setObjects(sorted);
      }
      setLoaded(true);
      if (!draftRef.current) setStatus(pending ? "Syncing previous edits…" : cached ? "Available on device" : "Synced");
    }, fail);
  }, [userId, path, fail, syncEdit]);
  useEffect(() => { let canceled = false, url = ""; if (!props.pdf || !page.pdfPage) return; renderPdfPage(props.pdf, page.pdfPage, page.paper.width).then(result => { url = result.url; if (canceled) { URL.revokeObjectURL(url); return; } setBackground(url); setPdfLines(result.lines); const text = result.lines.map(l => l.text).join(" "); const searchText = [text, ...objectsRef.current.flatMap(o => o.text ? [o.text] : [])].join("\n").trim().slice(0, 60_000); if (text !== page.pdfText || searchText !== page.searchText) props.onPage({ ...page, pdfText: text.slice(0, 60_000), searchText }); }).catch(e => onMessage(e.message)); return () => { canceled = true; if (url) URL.revokeObjectURL(url); }; // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.pdf, page.pdfPage, page.paper.width]);
  const commit = useCallback((next: InkObject[], record = true) => {
    const before = objectsRef.current;
    if (before.length === next.length && before.every((o, i) => o === next[i])) return;
    // Restore before paint: saving a stroke updates history and toolbar content.
    // Take a fresh snapshot for each commit, never hold an old scroll position
    // through a later asynchronous sync or intentional finger navigation.
    if (rootRef.current) restoreCommitScroll.current = preserveInkScroll(rootRef.current);
    if (record) edits.record(before, next);
    const revision = ++draftRevision.current;
    const draft = makeInkDraft(before, next, draftRef.current, revision);
    draftRef.current = draft;
    const cached = storeInkDraft(userId, path, draft);
    objectsRef.current = next; setObjects(next); setHistoryVersion(v => v + 1); setStatus("Saved on device · syncing…");
    const currentPage = pageRef.current;
    if (!currentPage.pdfPage || currentPage.pdfText !== undefined) {
      const searchText = [currentPage.pdfText ?? "", ...next.flatMap(o => o.text ? [o.text] : [])].join("\n").trim().slice(0, 60_000);
      if (searchText !== (currentPage.searchText ?? "")) onPageRef.current({ ...currentPage, searchText });
    }
    if (!cached) onMessage("Device draft storage is full. Keep this page open until syncing completes.");
    void syncEdit(before, next);
  }, [path, userId, syncEdit, onMessage, edits]);
  const history = useCallback((back: boolean) => {
    const next = edits.step(objectsRef.current, back);
    if (!next) return;
    commit(next, false);
    const remaining = new Set(next.map(object => object.id));
    setSelected(current => tool === "lasso" ? current.filter(id => remaining.has(id)) : []);
  }, [commit, tool, edits]);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (!props.active || (!rootRef.current?.contains(document.activeElement) && !props.toolbarTarget?.contains(document.activeElement) && !props.historyTarget?.contains(document.activeElement)) || target.closest("input, textarea, select") || target.isContentEditable || e.isComposing) return;
      if (["Backspace", "Delete"].includes(e.key) && (tool === "lasso" || tool === "select") && selected.length > 0) {
        e.preventDefault(); e.stopPropagation();
        const ids = new Set(selected);
        commit(removeObjects(objectsRef.current, new Set(objectsRef.current.filter(o => ids.has(o.id) && !o.board?.locked).map(o => o.id))));
        setSelected([]);
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey) { const next = ({v:"select",c:"connector",p:"pen",h:"pan",r:"shape",e:"eraser",t:"text"} as const)[e.key.toLowerCase() as "v"]; if (next) { e.preventDefault(); setTool(next); } }
      if ((e.ctrlKey || e.metaKey) && ["z", "y"].includes(e.key.toLowerCase())) {
        e.preventDefault(); e.stopPropagation(); history(e.key.toLowerCase() === "z" && !e.shiftKey);
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [history, commit, tool, selected, props.active, props.toolbarTarget, props.historyTarget, setTool]);
  const protectedCount = isWhiteboard ? objects.reduce((count, o) => count + Number(!!o.eraseProtected), 0) : 0;
  const clearLabel = protectedCount ? "Erase unprotected items" : "Erase everything";
  const exportBoard = async (share: boolean) => {
    setBusy(true);
    setExportStatus("Preparing PNG…");
    try {
      const blob = await whiteboardPng(objectsRef.current, page.paper, prefs.highlightBelow);
      const name = "Whiteboard.png";
      if (share) await shareWhiteboard(blob, name);
      else await downloadBlob(blob, name);
      setExportStatus("");
    } catch (error) {
      const canceled = error instanceof Error && (error.name === "AbortError" || error.message === "Export canceled.");
      setExportStatus(canceled ? "" : error instanceof Error ? error.message : "Could not export this whiteboard.");
    } finally {
      setBusy(false);
    }
  };
  const picked = objects.filter(o => selected.includes(o.id));
  const convertSelection = async () => { setConversion({ text: picked.map(o => o.text ?? "").filter(Boolean).join(" "), alternatives: [], ids: selected }); if (!canRecognizeHandwriting()) return; setBusy(true); onMessage("Recognizing on your tablet. The language model downloads on first use…"); try { const candidates = await recognizeHandwriting(picked); setConversion({ text: candidates[0] ?? "", alternatives: candidates.slice(1, 5), ids: selected }); onMessage("Review the recognized text before using it."); } catch (e) { onMessage(String(e)); } finally { setBusy(false); } };
  const rememberText = () => { if (!conversion?.text.trim()) return; const text = conversion.text.trim(); commit(objectsRef.current.map(o => o.id === conversion.ids[0] ? { ...o, text } : o)); };
  const createTaskFromInk = async () => { if (!conversion?.text.trim()) return; const now = Date.now(); await saveTask({ id: uid(), userId, type: "todo", title: conversion.text.trim().slice(0, 200), description: `${conversion.text}\n\nSource: /dashboard/notes/?note=${noteId}&surface=${surface.id}&page=${page.id}`, priority: "medium", goalId: "", dueDate: null, startDateTime: null, dueDateTime: null, startAllDay: false, dueAllDay: false, notificationDateTime: null, completed: false, completedAt: null, archived: false, sortOrder: now, createdAt: now }); rememberText(); setConversion(null); onMessage("Task created with a link back to this page."); };
  const changeSelection = (map: (o: InkObject) => InkObject) => commit(objectsRef.current.map(o => selected.includes(o.id) ? map(o) : o));
  const transform = (scale: number, degrees: number) => { const moved = new Map(transformObjects(picked, 0, 0, scale, degrees).map(o => [o.id, o])); commit(objectsRef.current.map(o => moved.get(o.id) ?? o)); };
  const paste = () => { if (!inkClipboard.length) return; const copies = cloneObjects(inkClipboard, new Set(inkClipboard.map(o => o.id)), uid); commit([...objectsRef.current, ...forSurface(copies, surface.kind)]); setSelected(copies.map(o => o.id)); setTool("lasso"); };
  const sendImage = async () => { if (!picked.length) return; setBusy(true); try { const blob = await objectsPng(picked); const uploaded = await uploadNoteImage(userId, noteId, new File([blob], "Handwritten selection.png", { type: "image/png" })); props.onSend(`![Handwritten selection](${uploaded.downloadUrl})\n\n[Source: ${surface.name}, page ${page.label || props.pageNumber}](/dashboard/notes/?note=${noteId}&surface=${surface.id}&page=${page.id})`); } catch (e) { onMessage(String(e)); } finally { setBusy(false); } };
  const addImage = async (file: File) => { setBusy(true); try { const uploaded = await uploadNoteImage(userId, noteId, file); const bitmap = await createImageBitmap(file), width = Math.min(400, page.paper.width * .7), height = width * bitmap.height / bitmap.width; bitmap.close(); const object: InkObject = { id: uid(), kind: "image", points: [], color: "#000000", width: 1, opacity: 1, style: "pen", pressure: 0, order: Date.now(), x: 80, y: 80, w: width, h: height, url: uploaded.downloadUrl }; commit([...objectsRef.current, object]); setSelected([object.id]); setTool("lasso"); } catch (e) { onMessage(String(e)); } finally { setBusy(false); } };
  const highlightText = () => { const highlights: InkObject[] = pdfSelection.map(i => { const l = pdfLines[i]; return { id: uid(), kind: "stroke", points: [{ x: l.x, y: l.y + l.h * .55, p: .5, t: 0 }, { x: l.x + l.w, y: l.y + l.h * .55, p: .5, t: 1 }], width: l.h * 1.15, color: pen.style === "highlighter" ? pen.color : "#facc15", opacity: .3, style: "highlighter", pressure: 0, order: Date.now() }; }); commit([...objectsRef.current, ...highlights]); setPdfSelection([]); setTextMode(false); };
  const addText = () => { if (!textDialog?.text.trim()) return; const existing = objectsRef.current.find(o => o.id === textDialog.id); const o: InkObject = { id: uid(), kind: "text", points: [], x: textDialog.x, y: textDialog.y, width: 20, color: pen.color, opacity: 1, pressure: 0, style: "pen", order: Date.now(), ...existing, w: Math.min(page.paper.width - textDialog.x, Math.max(...textDialog.text.split("\n").map(s => s.length)) * (existing?.width ?? 20) * .65), h: textDialog.text.split("\n").length * (existing?.width ?? 20) * 1.4, text: textDialog.text, ...(existing?.board ? { w: existing.w, h: existing.h, board: { ...existing.board, html: undefined } } : {}) }; commit(existing ? objectsRef.current.map(v => v.id === existing.id ? o : v) : [...objectsRef.current, o]); setTextDialog(null); };

  const viewControls = <div className="ink-view-controls"><button onClick={() => canvasRef.current?.fitWidth()} title="Fit width" aria-label="Fit width"><svg className="ink-tool-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 3H3V8M16 3H21V8M21 16V21H16M8 21H3V16" /><path d="M5 12H19M8 9L5 12L8 15M16 9L19 12L16 15" /></svg></button><button onClick={() => canvasRef.current?.fit()} title="Fit page" aria-label="Fit page"><svg className="ink-tool-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 3H3V8M16 3H21V8M21 16V21H16M8 21H3V16" /><rect x="8" y="6" width="8" height="12" rx="1" /></svg></button><><button onClick={() => canvasRef.current?.zoom(.8)} aria-label="Zoom out" title="Zoom out"><TbZoomOut className="ink-tool-icon" aria-hidden="true" /></button><button onClick={() => canvasRef.current?.zoom(1.25)} aria-label="Zoom in" title="Zoom in"><TbZoomIn className="ink-tool-icon" aria-hidden="true" /></button></><button onClick={() => void toggleFull()} title={fullscreen ? "Exit focus" : "Focus mode"} aria-label={fullscreen ? "Exit focus" : "Focus mode"}>{fullscreen ? <TbMinimize className="ink-tool-icon" aria-hidden="true" /> : <TbMaximize className="ink-tool-icon" aria-hidden="true" />}</button>{props.syncStatusTarget ? createPortal(<span className="ink-save-status" title={status} role="status" data-history={historyVersion}>{status}</span>, props.syncStatusTarget) : <span className="ink-save-status" title={status} role="status" data-history={historyVersion}>{status}</span>}</div>;
  const controls = <>
    <div className={surface.kind === "whiteboard" ? "ink-tools-row has-whiteboard-actions" : "ink-tools-row"}>
      {props.historyTarget && createPortal(<><button disabled={!edits.undo.length} onClick={() => history(true)} title="Undo (Ctrl+Z)">↶</button><button disabled={!edits.redo.length} onClick={() => history(false)} title="Redo (Ctrl+Shift+Z)">↷</button></>, props.historyTarget)}
    <InkToolbar prefs={prefs} pen={pen} tool={tool} setTool={next => { setTool(next); if (next === "shape" || next === "select" || next === "connector") setCatalogue(true); }} setPenId={setPenId} onPreferences={onPreferences} setEditingPen={setEditingPen} pensCollapsed={pensCollapsed} setPensCollapsed={setPensCollapsed} busy={busy} onImage={() => imageInput.current?.click()} onSticky={() => { setShape("sticky"); setTool("shape"); setCatalogue(true); }} />
    {surface.kind === "whiteboard" && <div className={`whiteboard-action-dock${whiteboardDockOpen ? " is-open" : ""}`} onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setWhiteboardDockOpen(false); event.currentTarget.querySelector<HTMLButtonElement>(".whiteboard-dock-toggle")?.focus(); }
    }}>
      <button type="button" className="whiteboard-dock-toggle" onClick={() => setWhiteboardDockOpen(open => !open)} aria-label={whiteboardDockOpen ? "Close whiteboard actions" : "Open whiteboard actions"} aria-expanded={whiteboardDockOpen} aria-controls={`whiteboard-actions-${surface.id}-${page.id}`} title="Whiteboard actions">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="12" rx="3" /><path d="M9 20l3-4 3 4" /><path className="whiteboard-dock-mark" d="M8 10h8M12 6v8" /></svg>
      </button>
      <div id={`whiteboard-actions-${surface.id}-${page.id}`} className="whiteboard-dock-actions" hidden={!whiteboardDockOpen} role="group" aria-label="Whiteboard actions">
        <span className="whiteboard-dock-divider" aria-hidden="true" />
        <button type="button" className="whiteboard-clear-action" disabled={!loaded || objects.length === protectedCount || busy} onClick={() => setConfirmWhiteboardClear(true)} aria-label={clearLabel} title={clearLabel}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" /></svg>
        </button>
        <button type="button" className="whiteboard-eraser" disabled={!loaded} aria-pressed={tool === "whiteboard-eraser"} onClick={() => setTool("whiteboard-eraser")} aria-label="Use whiteboard eraser" title="Whiteboard eraser · 70 px · partial"><TbEraser aria-hidden="true" /></button>
      </div>
    </div>}
    </div>
    {options && <div className="ink-modal-scrim" onClick={() => setOptions(false)} onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); setOptions(false); } }}><section className="ink-dialog ink-workspace-settings" role="dialog" aria-modal="true" aria-label="Handwriting settings" onClick={e => e.stopPropagation()}><div className="ink-dialog-title"><h2>Settings</h2><button autoFocus aria-label="Close settings" onClick={() => setOptions(false)}>×</button></div><div className="ink-settings-tabs" role="tablist" aria-label="Settings sections">
      {isWhiteboard && <button role="tab" aria-selected={settingsTab === "board"} onClick={() => setSettingsTab("board")}>Whiteboard</button>}
      <button role="tab" aria-selected={settingsTab === "writing"} onClick={() => setSettingsTab("writing")}>Writing</button>{!page.pdfPage && <button role="tab" aria-selected={settingsTab === "paper"} onClick={() => setSettingsTab("paper")}>Paper</button>}<button role="tab" aria-selected={settingsTab === "view"} onClick={() => setSettingsTab("view")}>View</button></div>
      {isWhiteboard && settingsTab === "board" ? <div role="tabpanel" aria-label="Whiteboard">
        <strong>Export this page</strong>
        <p>Save or share the entire whiteboard with a white background.</p>
        <div className="ink-actions">
          <button disabled={!loaded || busy} onClick={() => void exportBoard(false)}>Download PNG</button>
          <button disabled={!loaded || busy} onClick={() => void exportBoard(true)}>Share PNG</button>
        </div>
        {exportStatus && <p role="status">{exportStatus}</p>}
        <strong>Erase protection</strong>
        <p>Use the lasso to protect items from both erasers and the trash button. You can still move or delete them with the lasso.</p>
        <div className="ink-actions">
          <button disabled={!protectedCount || busy} onClick={() => commit(objectsRef.current.map(o => o.eraseProtected ? { ...o, eraseProtected: false } : o))}>Remove all protection</button>
          <small aria-live="polite">{protectedCount} protected</small>
        </div>
      </div> : settingsTab === "writing" ? <div role="tabpanel" aria-label="Writing" className="ink-writing-settings"><div className="ink-settings-grid"><label className="ink-check"><input type="checkbox" checked={prefs.enhancer} onChange={e => onPreferences({ ...prefs, enhancer: e.target.checked })} /> Stroke enhancer</label><label className="ink-check"><input type="checkbox" checked={prefs.holdShapes} onChange={e => onPreferences({ ...prefs, holdShapes: e.target.checked })} /> Hold to straighten</label><label>Finger input<select value={prefs.touch} onChange={e => onPreferences({ ...prefs, touch: e.target.value as InkPreferences["touch"] })}><option value="pan">Pan</option><option value="ignore">Two fingers only</option><option value="draw">Draw with finger</option></select></label><label className="ink-check"><input type="checkbox" checked={prefs.highlightBelow} onChange={e => onPreferences({ ...prefs, highlightBelow: e.target.checked })} /> Highlights below ink</label><label className="ink-check"><input type="checkbox" checked={prefs.leftHanded} onChange={e => onPreferences({ ...prefs, leftHanded: e.target.checked })} /> Reverse toolbar</label><button onClick={() => { setOptions(false); setEditingPen(pen); }}>Edit active pen</button>{page.pdfPage && <label className="ink-check"><input type="checkbox" checked={textMode} onChange={e => { setTextMode(e.target.checked); if (!e.target.checked) setPdfSelection([]); }} /> Select PDF text</label>}</div></div> : settingsTab === "view" ? <div role="tabpanel" aria-label="View"><div className="ink-view-options" role="group" aria-label="Page view">{([{ id: "default", name: "Default", detail: "Write and edit your page normally." }, { id: "study", name: "Study covers", detail: "Hide covered answers and tap to reveal them." }, { id: "annotations", name: "Annotations", detail: "Browse text labels, comments, and highlights." }] as const).map(mode => <button key={mode.id} aria-pressed={mode.id === "study" ? study : mode.id === "annotations" ? annotationsOpen : !study && !annotationsOpen} onClick={() => { setStudy(mode.id === "study"); setAnnotationsOpen(mode.id === "annotations"); }}><strong>{mode.name}</strong><small>{mode.detail}</small></button>)}</div></div> : <div role="tabpanel" aria-label="Paper">{page.pdfPage ? <p>Paper settings are fixed for imported PDF pages.</p> : <><PaperSettings defaultPaper={prefs.paper} paper={page.paper} courses={props.courses} onChange={paper => props.onPage({ ...page, paper })} /><div className="ink-actions"><button onClick={() => onPreferences({ ...prefs, paper: page.paper })}>Use as global default</button></div></>}</div>}<div className="ink-actions"><button onClick={() => setOptions(false)}>Done</button><small>Changes apply immediately.</small></div></section></div>}
    {tool === "eraser" && <InkEraserOptions partial={partial} setPartial={setPartial} eraserSize={eraserSize} setEraserSize={setEraserSize} />}

    {tool === "lasso" && <div className="ink-context"><button aria-pressed={rectangularLasso} onClick={() => setRectangularLasso(!rectangularLasso)}>{rectangularLasso ? "Rectangle selection" : "Freehand selection"}</button><span>{selected.length ? `${selected.length} selected` : "Draw around any part of your ink"}</span><button disabled={!inkClipboard.length} onClick={paste}>Paste</button>{picked.length > 0 && <>
      {isWhiteboard && picked.some(o => !o.eraseProtected) && <button onClick={() => changeSelection(o => ({ ...o, eraseProtected: true }))}>Protect from erasing</button>}
      {isWhiteboard && picked.some(o => o.eraseProtected) && <button onClick={() => changeSelection(o => ({ ...o, eraseProtected: false }))}>Remove erase protection</button>}
      <button onClick={() => { inkClipboard = structuredClone(picked); }}>Copy</button><button onClick={() => { inkClipboard = structuredClone(picked); commit(removeObjects(objectsRef.current, new Set(picked.filter(o => !o.board?.locked).map(o => o.id)))); setSelected([]); }}>Cut</button><button onClick={() => { inkClipboard = structuredClone(picked); paste(); }}>Duplicate</button><button onClick={() => { commit(removeObjects(objectsRef.current, new Set(picked.filter(o => !o.board?.locked).map(o => o.id)))); setSelected([]); }}>Delete</button>{picked.some(o => o.kind === "cover") && <button onClick={() => { const coverIds = new Set(objectsRef.current.filter(o => o.kind === "cover" && selected.includes(o.id)).map(o => o.id)); commit(objectsRef.current.filter(o => !coverIds.has(o.id))); setSelected(current => current.filter(id => !coverIds.has(id))); }}>Remove covers</button>}<button onClick={() => { const group = uid(); changeSelection(o => ({ ...o, group })); }}>Group</button><button onClick={() => changeSelection(o => ({ ...o, group: "" }))}>Ungroup</button><button onClick={() => transform(.9, 0)}>Smaller</button><button onClick={() => transform(1.1, 0)}>Larger</button><input type="color" aria-label="Recolour selected ink" value={picked[0]?.color ?? "#20242c"} onChange={e => changeSelection(o => ({ ...o, color: e.target.value }))} /><button onClick={() => changeSelection(o => ({ ...o, width: pen.width }))}>Pen thickness</button><button disabled={busy} onClick={() => void convertSelection()}>Convert to text</button><button className="ink-primary" disabled={busy} onClick={() => void sendImage()}>{busy ? "Uploading…" : "Insert into typed notes"}</button><button onClick={() => { void objectsPng(picked).then(blob => downloadBlob(blob, "handwritten-selection.png")).catch(e => onMessage(e.message)); }}>PNG</button><button onClick={() => { const b = objectBounds(picked)!; commit([...objectsRef.current, { id: uid(), kind: "cover", points: [], color: "#6366f1", width: 1, opacity: 1, style: "pen", pressure: 0, order: Date.now(), ...b }]); }}>Cover for study</button></>}</div>}
    {props.viewControlsTarget ? createPortal(viewControls, props.viewControlsTarget) : viewControls}
    {page.pdfPage && textMode && <div className="ink-pdf-text"><p>Select text blocks from this page.</p><div className="ink-actions"><button onClick={() => { setTextMode(false); setPdfSelection([]); }}>Done</button><button disabled={!pdfSelection.length} onClick={highlightText}>Highlight</button><button disabled={!pdfSelection.length} onClick={() => props.onSend(pdfSelection.map(i => pdfLines[i].text).join(" ") + `\n\n[${surface.name}, page ${page.pdfPage}](/dashboard/notes/?note=${noteId}&surface=${surface.id}&page=${page.id})`)}>Send to typed notes</button><button disabled={!pdfSelection.length} onClick={() => void navigator.clipboard.writeText(pdfSelection.map(i => pdfLines[i].text).join(" ")).catch(e => onMessage(e.message))}>Copy</button></div>{pdfLines.length ? pdfLines.map((l, i) => <button key={i} aria-pressed={pdfSelection.includes(i)} onClick={() => setPdfSelection(current => current.includes(i) ? current.filter(v => v !== i) : [...current, i].sort((a, b) => a - b))}>{l.text || " "}</button>) : <p>This page has no selectable text. Use the highlighter on the page.</p>}</div>}
    {annotationsOpen && <div className="ink-pdf-text"><p>Labels, comments, and highlights on this page.</p>{objects.filter(o => o.text || o.style === "highlighter").map((o, i) => <div className="ink-actions" key={o.id}><button onClick={() => { setSelected([o.id]); setTool("lasso"); canvasRef.current?.fit(); }}>{o.text || `Highlight ${i + 1}`}</button>{o.kind === "text" && <button onClick={() => setTextDialog({ id: o.id, x: o.x ?? 0, y: o.y ?? 0, text: o.text ?? "" })}>Edit</button>}</div>)}</div>}
    {surface.kind === "whiteboard" && whiteboardDockOpen && loaded && <WhiteboardMinimap sourceRef={rootRef} paper={page.paper} objects={objects} highlightBelow={prefs.highlightBelow} />}
  </>;
  return <div ref={rootRef} tabIndex={0} className={`ink-page-editor${surface.kind === "whiteboard" ? " ink-whiteboard-editor" : ""}`} onPaste={e => { const file = Array.from(e.clipboardData.files).find(f => f.type.startsWith("image/")); if (file) { e.preventDefault(); void addImage(file); } }} onDragOver={e => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }} onDrop={e => { const file = Array.from(e.dataTransfer.files).find(f => f.type.startsWith("image/")); if (file) { e.preventDefault(); void addImage(file); } }}>
    {props.active && props.toolbarTarget && createPortal(controls, props.toolbarTarget)}
    {props.active && catalogue && <div className="canvas-toolkit-host" style={{ top: toolkitTop }}><CanvasSidebar style={picked[0]?.board ?? boardStyle} selected={picked} onClose={() => setCatalogue(false)} onCreate={(kind, patch) => { setShape(kind); setBoardStyle(v => ({ ...v, ...patch })); setSelected([]); setTool("shape"); }} onStyle={patch => { if (patch.fill && /^#[0-9a-f]{6}$/i.test(patch.fill) && !patch.textColor) { const hex = patch.fill.slice(1), luma = .2126 * parseInt(hex.slice(0, 2), 16) + .7152 * parseInt(hex.slice(2, 4), 16) + .0722 * parseInt(hex.slice(4, 6), 16); patch = { ...patch, textColor: luma < 135 ? "#ffffff" : "#203353" }; } setBoardStyle(v => ({ ...v, ...patch })); commit(objectsRef.current.map(o => selected.includes(o.id) && !o.board?.locked ? { ...o, board: { ...o.board, ...patch } } : o)); }} onAction={name => arrangeCanvas(name, objectsRef.current, selected, commit, setSelected)} onEdit={() => { const o = picked[0]; if (o?.kind === "shape" && !o.board?.locked) { setEditingObject(o.id); return; } if (o && !o.board?.locked) setTextDialog({ id: o.id, x: o.x ?? 0, y: o.y ?? 0, text: o.text ?? "" }); }} /></div>}
    {loaded ? <InkCanvas onDragBoard={props.onDragBoard} onTurnBoard={props.onTurnBoard} buttonEraser={surface.kind === "whiteboard" ? "whiteboard-eraser" : "eraser"} continuous focusMode={fullscreen} ref={canvasRef} objects={objects} paper={page.paper} pen={pen} tool={tool} shape={shape} boardStyle={boardStyle} onTool={setTool} onEditObject={setEditingObject} partialEraser={partial} eraserSize={eraserSize} enhancer={prefs.enhancer} touch={prefs.touch} selected={selected} onSelect={setSelected} onChange={commit} highlightBelow={prefs.highlightBelow} holdShapes={prefs.holdShapes} study={study} background={background} pdfLines={page.pdfPage ? pdfLines : undefined} onText={(x, y) => setTextDialog({ x, y, text: "" })} rectangularLasso={rectangularLasso} /> : <div className="ink-empty">Opening your ink…</div>}
    {confirmWhiteboardClear && <div className="ink-modal-scrim" onClick={() => setConfirmWhiteboardClear(false)}><section className="ink-dialog whiteboard-clear-dialog" role="alertdialog" aria-modal="true" aria-label="Erase whiteboard?" onClick={event => event.stopPropagation()}><h2>Erase this whiteboard?</h2><p>{protectedCount ? "Protected items will stay on the board. Everything else will be erased." : "This removes all writing, shapes, images, and labels from the board."} This action can be undone while the board remains open.</p><div className="ink-actions"><button autoFocus onClick={() => setConfirmWhiteboardClear(false)}>Cancel</button><button className="whiteboard-danger" onClick={() => { commit(clearWhiteboard(objectsRef.current)); setSelected([]); setConfirmWhiteboardClear(false); }}>{clearLabel}</button></div></section></div>}
    <input ref={imageInput} type="file" accept="image/*" hidden onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void addImage(file); }} />
    {editingPen && <PenSettings key={editingPen.id} pen={editingPen} onClose={() => setEditingPen(null)} onSave={p => onPreferences({ ...prefs, pens: prefs.pens.map(v => v.id === p.id ? p : v) })} onDefault={p => onPreferences({ ...prefs, defaultPen: p.id, pens: prefs.pens.map(v => v.id === p.id ? p : v) })} onDelete={() => { if (prefs.pens.length > 1) onPreferences({ ...prefs, pens: prefs.pens.filter(p => p.id !== editingPen.id), defaultPen: prefs.defaultPen === editingPen.id ? prefs.pens.find(p => p.id !== editingPen.id)!.id : prefs.defaultPen }); }} onDuplicate={p => onPreferences({ ...prefs, pens: [...prefs.pens, p] })} />}
    {conversion && <div className="ink-modal-scrim" onClick={(e) => { if (e.target === e.currentTarget) setConversion(null); }}><section className="ink-dialog" role="dialog" aria-modal="true" aria-label="Review handwriting text"><h2>Review handwriting</h2><p>{canRecognizeHandwriting() ? "Check the recognized text before inserting it. Your original ink stays editable." : "Automatic recognition runs in the Android tablet app. Add a transcription here to make this selection searchable."}</p><textarea autoFocus rows={6} aria-label="Recognized text" value={conversion.text} onChange={e => setConversion({ ...conversion, text: e.target.value })} />{conversion.alternatives.map((text, i) => <button key={i} onClick={() => setConversion({ ...conversion, text })}>{text}</button>)}<div className="ink-actions"><button className="ink-primary" disabled={busy || !conversion.text.trim()} onClick={() => { rememberText(); props.onSend(conversion.text); setConversion(null); }}>Send to typed notes</button><button disabled={!conversion.text.trim()} onClick={() => { rememberText(); setConversion(null); }}>Save searchable text</button><button disabled={!conversion.text.trim()} onClick={() => void createTaskFromInk().catch(e => onMessage(e.message))}>Create task</button><button onClick={() => setConversion(null)}>Cancel</button></div></section></div>}
    {editingObject && objects.find(o => o.id === editingObject) && <div className="ink-modal-scrim" onClick={(e) => { if (e.target === e.currentTarget) setEditingObject(null); }}><section className="ink-dialog canvas-page-text-dialog canvas-toolkit-host" role="dialog" aria-modal="true" aria-label="Edit shape text"><CanvasTextEditor object={objects.find(o => o.id === editingObject)!} camera={{ x:0, y:0, scale:1 }} objects={objects} onClose={() => setEditingObject(null)} onSave={(html, text) => commit(objectsRef.current.map(o => o.id === editingObject ? { ...o, text, h: Math.max(o.h ?? 60, canvasTextHeight(html, o.w ?? 220, o.board?.fontSize ?? 20, "18px")), board: { ...o.board, html } } : o))} /></section></div>}
    {textDialog && <div className="ink-modal-scrim" onClick={(e) => { if (e.target === e.currentTarget) setTextDialog(null); }}><section className="ink-dialog" role="dialog" aria-modal="true" aria-label="Add text to page"><h2>Add a label or comment</h2><textarea autoFocus rows={5} value={textDialog.text} onChange={e => setTextDialog({ ...textDialog, text: e.target.value })} /><div className="ink-actions"><button className="ink-primary" onClick={addText}>Insert text</button><button onClick={() => setTextDialog(null)}>Cancel</button></div></section></div>}
  </div>;
}
