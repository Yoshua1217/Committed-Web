import { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { TbArrowBackUp, TbArrowForwardUp, TbArrowsMaximize, TbChevronLeft, TbChevronRight, TbEraser, TbHandStop, TbTextSize, TbZoomIn, TbZoomOut } from "react-icons/tb";
import InkCanvas, { type InkCanvasApi, type InkTool } from "@/components/ink-canvas";
import PenPreview from "@/components/pen-preview";
import { InkHistory } from "@/lib/ink-history";
import { DEFAULT_PAPER, STARTER_PENS, uid, type InkObject } from "@/lib/ink-model";
import { renderPdfPage } from "@/lib/note-pdf";
import type { InkRevision, NoteInfo } from "@/lib/academics-pdf";
import type { LocalNotebook } from "../../academics/local-notebook";
import s from "./canvas.module.css";

type EditorProps = { pdf: PDFDocumentProxy; book: LocalNotebook; note: NoteInfo; onDirty: (value: boolean) => void };
type PageProps = EditorProps & { page: number; turn: (page: number) => void; refresh: () => void };
type Rendered = Awaited<ReturnType<typeof renderPdfPage>>;

async function raster(pdf: PDFDocumentProxy, page: number) {
  const source = await pdf.getPage(page);
  const { width, height } = source.getViewport({ scale: 96 / 72 });
  // Pin annotation coordinates to page geometry across screens and zoom levels.
  const ratio = Math.min(1, 1400 / width, 3000 / height);
  const scale = Math.min(1.8, Math.sqrt(5_000_000 / (width * height)) / ratio);
  return renderPdfPage(pdf, page, width * ratio, scale);
}

function label(text: string, anchor: { x: number; y: number }, paper: Rendered, color: string): InkObject {
  const ctx = document.createElement("canvas").getContext("2d")!;
  const width = Math.min(18, paper.width / 12);
  ctx.font = width + "px system-ui";
  const max = Math.min(paper.width * .9, width * 20);
  const lines: string[] = [];
  let line = "";
  for (const char of text.trim()) {
    if (char === "\n" || ctx.measureText(line + char).width > max) {
      lines.push(line);
      line = "";
    }
    if (char !== "\n") line += char;
  }
  lines.push(line);
  const w = Math.max(...lines.map(l => ctx.measureText(l).width), width);
  const h = lines.length * width * 1.4;
  return {
    id: uid(), kind: "text", width, text: lines.join("\n"), points: [], style: "pen",
    x: Math.max(0, Math.min(anchor.x, paper.width - w)), y: Math.max(0, Math.min(anchor.y, paper.height - h)),
    w, h, color, opacity: 1, pressure: 0, order: Date.now(),
  };
}

function Annotate({ book, note, page, turn, onDirty, refresh, rendered, saved }:
  PageProps & { rendered: Rendered; saved: InkRevision }) {
  const canvas = useRef<InkCanvasApi>(null);
  const [history] = useState(() => new InkHistory());
  const [objects, setObjects] = useState<InkObject[]>(saved.objects);
  const [pen, setPen] = useState(STARTER_PENS[0]);
  const [tool, setTool] = useState<InkTool>("pen");
  const [anchor, setAnchor] = useState<{ x: number; y: number; existing?: InkObject }>();
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const revision = useRef(saved.revision);
  const pending = useRef<InkObject[] | null>(null);
  const writing = useRef(false);
  const dirty = saving || !!error;
  const paper = useMemo(() => ({
    ...DEFAULT_PAPER, kind: "blank" as const, color: "#ffffff", margin: false, width: rendered.width, height: rendered.height,
  }), [rendered]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    const stopLink = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest("a[href]") &&
          !window.confirm("Your annotations have not finished saving. Leave this page anyway?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", stopLink, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", stopLink, true);
    };
  }, [dirty]);

  // Keep at most one in-flight write and the latest complete page. A stale
  // revision always fails closed, even when another window changed the page.
  async function flush() {
    if (writing.current) return;
    writing.current = true;
    setSaving(true);
    onDirty(true);
    setError("");
    try {
      while (pending.current) {
        const next = pending.current;
        revision.current = await book.save(note.id, page, revision.current, next);
        if (pending.current === next) pending.current = null;
      }
      onDirty(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The page could not be saved locally.");
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }
  function change(next: InkObject[] | null, record = true) {
    if (!next) return;
    if (record) history.record(objects, next);
    setObjects(next);
    pending.current = next;
    void flush();
  }
  function openText(x: number, y: number) {
    // Pick the topmost label in document coordinates, even after zooming
    // or reopening the page. PDF text itself is never editable.
    const existing = objects.findLast(o => o.kind === "text" && o.x !== undefined && o.y !== undefined &&
      x >= o.x - 5 && x <= o.x + (o.w ?? o.width) + 5 && y >= o.y - 5 && y <= o.y + (o.h ?? o.width) + 5);
    setAnchor({ x: existing?.x ?? x, y: existing?.y ?? y, existing });
    if (field.current) field.current.value = existing?.text ?? "";
    dialog.current?.showModal();
    field.current?.focus();
  }

  return <>
    <div className={"ink-toolbar " + s.tools} role="group" aria-label="Annotation tools">
      {STARTER_PENS.map(p => <button key={p.id} className="ink-preset" aria-label={p.name} title={p.name}
        aria-pressed={tool === "pen" && pen.id === p.id} onClick={() => { setPen(p); setTool("pen"); }}>
        <PenPreview pen={p} />
      </button>)}
      <button title="Add or edit text" aria-label="Add or edit text" aria-pressed={tool === "text"} onClick={() => setTool("text")}><TbTextSize /></button>
      <button title="Erase pen or highlighter" aria-label="Erase pen or highlighter" aria-pressed={tool === "eraser"} onClick={() => setTool("eraser")}><TbEraser /></button>
      <button title="Pan" aria-label="Pan" aria-pressed={tool === "pan"} onClick={() => setTool("pan")}><TbHandStop /></button>
      <i />
      <button title="Undo" aria-label="Undo" disabled={!history.undo.length} onClick={() => change(history.step(objects, true), false)}><TbArrowBackUp /></button>
      <button title="Redo" aria-label="Redo" disabled={!history.redo.length} onClick={() => change(history.step(objects, false), false)}><TbArrowForwardUp /></button>
      <i />
      <button title="Zoom out" aria-label="Zoom out" onClick={() => canvas.current?.zoom(.8)}><TbZoomOut /></button>
      <button title="Fit page" aria-label="Fit page" onClick={() => canvas.current?.fit()}><TbArrowsMaximize /></button>
      <button title="Zoom in" aria-label="Zoom in" onClick={() => canvas.current?.zoom(1.25)}><TbZoomIn /></button>
    </div>
    {error && <div role="alert" className={s.error}>
      {error}
      <button onClick={() => void flush()}>Retry save</button>
      <button onClick={() => {
        if (window.confirm("Reopen the saved page and leave this unsaved edit behind?")) { onDirty(false); refresh(); }
      }}>Reopen saved page</button>
    </div>}
    <InkCanvas ref={canvas} objects={objects} paper={paper} pen={pen} tool={tool} shape="rectangle"
      partialEraser={false} eraserSize={18} enhancer touch="draw" selected={[]} onSelect={() => {}} onChange={change}
      highlightBelow holdShapes={false} study={false} background={rendered.url} pdfLines={rendered.lines}
      onText={openText} />
    <footer className={s.footer}>
      <span role="status">{saving ? "Saving locally…" : error ? "Not saved" : tool === "text" ? "Tap to write or edit"
        : book.mode === "demo" ? "In this tab" : book.mode === "mock" ? "Saved in mock" : "Saved locally"}</span>
      <span className={s.turn}>
        <button aria-label="Previous page" disabled={dirty || page === 1} onClick={() => turn(page - 1)}><TbChevronLeft size={18} /></button>
        <select aria-label="PDF page" disabled={dirty} value={page} onChange={e => turn(Number(e.target.value))}>
          {Array.from({ length: note.pages }, (_, i) => <option key={i} value={i + 1}>{i + 1} / {note.pages}</option>)}
        </select>
        <button aria-label="Next page" disabled={dirty || page === note.pages} onClick={() => turn(page + 1)}><TbChevronRight size={18} /></button>
      </span>
      <span className={s.count}>{objects.length} {objects.length === 1 ? "annotation" : "annotations"}</span>
    </footer>
    <dialog ref={dialog} className={s.dialog} aria-label="Text annotation" onClose={e => e.currentTarget.querySelector("form")?.reset()}>
      <form method="dialog" onSubmit={e => {
        const text = String(new FormData(e.currentTarget).get("label") || "").trim();
        if (!text || !anchor) { e.preventDefault(); return; }
        const prior = anchor.existing;
        const color = prior?.color ?? (pen.style === "highlighter" ? STARTER_PENS[0].color : pen.color);
        const item = label(text, anchor, rendered, color);
        change(prior ? objects.map(o => o.id === prior.id ? { ...item, id: prior.id, order: prior.order } : o) : [...objects, item]);
        setTool("pen");
      }}>
        <label>Text annotation<textarea ref={field} name="label" required maxLength={240} autoComplete="off" spellCheck={false} rows={3} /></label>
        <div className={s.row}>
          <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
          {anchor?.existing && <button type="button" onClick={() => {
            if (!window.confirm("Remove this text annotation? You can undo this on the current page.")) return;
            change(objects.filter(o => o.id !== anchor.existing?.id));
            setTool("pen");
            dialog.current?.close();
          }}>Remove text</button>}
          <button type="submit">{anchor?.existing ? "Save text" : "Add annotation"}</button>
        </div>
      </form>
    </dialog>
  </>;
}

function Page(props: PageProps) {
  const { book, note, page, pdf, refresh } = props;
  const [ready, setReady] = useState<{ rendered: Rendered; saved: InkRevision }>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let url: string | undefined;
    const timer = window.setTimeout(async () => {
      try {
        const saved = await book.page(note.id, page);
        if (!active) return;
        const rendered = await raster(pdf, page).catch(() => null);
        if (!rendered) throw new Error("This page could not be drawn. Try opening the original in Canvas.");
        if (!active) { URL.revokeObjectURL(rendered.url); return; }
        url = rendered.url;
        setReady({ rendered, saved });
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "The local page could not be opened.");
      }
    }, 0);
    return () => { active = false; window.clearTimeout(timer); if (url) URL.revokeObjectURL(url); };
  }, [book, note.id, page, pdf]);
  if (error) return <div className={s.error} role="alert">{error}<button onClick={refresh}>Retry</button></div>;
  if (!ready) return <div role="status" className={s.empty}>Preparing page {page}…</div>;
  return <Annotate {...props} {...ready} />;
}

export default function NotebookEditor(props: EditorProps) {
  const [page, turn] = useState(1);
  const [attempt, retry] = useState(0);
  return <Page key={page + "-" + attempt} {...props} page={page} turn={turn} refresh={() => retry(i => i + 1)} />;
}
