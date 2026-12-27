import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { TbArrowUpRight, TbFilePlus, TbNotes, TbX } from "react-icons/tb";
import { courseName } from "@/lib/academics-courses";
import { canMarkDone, indexLimit, statusOf, syllabusExcerpts, type Assignment, type Course, type CourseEvent, type Material, type Snapshot } from "@/lib/academics";
import type { Academics } from "./use-academics";
import s from "./academics.module.css";

export const tabs = ["Overview", "Assignments", "Grades", "Materials", "Announcements", "Calendar"] as const;
export type Tab = (typeof tabs)[number];
export type Detail = { course: Course } & (
  | { type: "assignment"; item: Assignment }
  | { type: "event"; item: CourseEvent }
  | { type: "notice"; id: string }
  | { type: "material"; item: Material }
  | { type: "syllabus" }
);
export interface View {
  courses: Course[];
  snapshot: Snapshot;
  real: boolean;
  now: number;
  go: (tab: Tab, course?: string) => void;
  open: (detail: Detail) => void;
  mark: (course: string, id: string, read: boolean) => void;
  busy: boolean;
  model: Academics;
}

export function tint(course: Course) {
  return [s.amber, s.mint, s.blue, s.lilac, s.rose][Number(course.id.slice(-2)) % 5];
}

export function CourseLabel({ course }: { course: Course }) {
  const info = courseName(course);
  return <span className={s.courseLabel + " " + tint(course)} title={info.full}><i aria-hidden /><span>{info.label}</span></span>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className={s.empty}><strong>{title}</strong>{children}</div>;
}

export function Section({ title, action, children }: { title: ReactNode; action?: ReactNode; children: ReactNode }) {
  return <section className={s.section}>
    <div className={s.sectionHead}><h2>{title}</h2>{action}</div>
    {children}
  </section>;
}

export function Modal({ close, title, children, wide }: { close: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} aria-labelledby={id} className={s.modal + (wide ? " " + s.wide : "")} onCancel={close}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className={s.modalContent}>
      <div className={s.modalHead}>
        <h2 id={id}>{title}</h2>
        <button type="button" aria-label="Close dialog" className={s.iconButton} onClick={close}><TbX size={19} /></button>
      </div>
      {children}
    </div>
  </dialog>;
}

const date = new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric" });
const clock = new Intl.DateTimeFormat("en-CA", { hour: "numeric", minute: "2-digit" });
export function day(value: string) { return date.format(new Date(value)); }
export function time(value: string) { return clock.format(new Date(value)).replace(/\./g, "").replace(/\s+/g, " "); }
export function when(value: string) { return day(value) + " · " + time(value); }
export function percent(score: number | null) {
  return score === null ? "—" : Number(score.toFixed(1)) + "%";
}
export function fileSize(size: number | null) {
  if (size === null || size < 0) return "";
  return size >= 1_000_000 ? (size / 1_000_000).toFixed(1) + " MB" : Math.ceil(size / 1000) + " KB";
}

export function LocalPdf({ course, view }: { course: Course; view: View }) {
  const router = useRouter();
  const [choosing, choose] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  if (view.model.mode === "demo" || view.model.legacy) return null;
  const valid = file && file.type === "application/pdf" && /\.pdf$/i.test(file.name) && file.size > 0 && file.size <= 6 * 1024 * 1024;
  function cancel() { choose(false); setFile(null); }
  if (!choosing) return <button className={s.link} disabled={view.busy}
    aria-label={"Use downloaded PDF for " + courseName(course).label}
    onClick={() => { view.model.dismiss(); choose(true); }}><TbFilePlus size={16} />Use downloaded PDF</button>;
  return <Modal title="Open a downloaded PDF" close={cancel}>
    <CourseLabel course={course} />
    <p>Choose a PDF you have permission to use. This saves a private copy in Canvas PDFs on this computer.
      Choosing the same file again reopens your notes.</p>
    <p className={s.meta}>Up to 6 MiB and 200 pages. This copy is separate from Canvas and synced notebooks.
      {view.model.mode === "mock" && " Mock copies last only until the service stops. Use only a sample file."}</p>
    <input className={s.input} type="file" aria-label="Downloaded PDF" accept="application/pdf,.pdf"
      disabled={view.busy} onChange={event => { view.model.dismiss(); setFile(event.target.files?.[0] ?? null); }} />
    {file && !valid && <p role="alert" className={s.error}>Choose a PDF up to 6 MiB.</p>}
    {view.model.error && <p role="alert" className={s.error}>{view.model.error}</p>}
    <div className={s.actions}>
      <button className={s.primary} disabled={!valid || view.busy} onClick={async () => {
        if (file && await view.model.openPdf(course, file)) router.push("/dashboard/notes/canvas");
      }}>{view.busy ? "Checking PDF…" : "Save private copy and open"}</button>
      <button className={s.secondary} disabled={view.busy} onClick={cancel}>Cancel</button>
    </div>
  </Modal>;
}

export function OpenPdf({ course, item, view, compact }: { course: Course; item: Material; view: View; compact?: boolean }) {
  const router = useRouter();
  if (item.type !== "PDF") return null;
  if (!item.size || indexLimit(item) < item.size) {
    return compact ? null : <p className={s.meta}>Notes needs a dated PDF with a known size up to 6 MiB. Check the original in Canvas.</p>;
  }
  return <button className={compact ? s.secondary : s.primary} disabled={view.busy} onClick={async () => {
    if (await view.model.openPdf(course, item)) router.push("/dashboard/notes/canvas");
  }}><TbNotes size={17} />Open in Notes</button>;
}

export function DetailDialog({ detail, view, close }: { detail: Detail; view: View; close: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const { course } = detail;
  const base = "https://canvas.ualberta.ca/courses/" + encodeURIComponent(course.id);
  const link = (path: string) => view.real ? (
    <a href={base + path} rel="noopener noreferrer" target="_blank" className={s.secondary}>
      View in Canvas <TbArrowUpRight size={16} />
    </a>
  ) : null;
  let title: string;
  let content: ReactNode;
  if (detail.type === "assignment") {
    const a = view.snapshot.courses.find(c => c.id === course.id)?.assignments.find(item => item.id === detail.item.id);
    if (!a) return null;
    title = a.title;
    content = <>
      <dl className={s.facts}>
        <dt>Due</dt><dd>{a.due ? when(a.due) : "No due date"}</dd>
        <dt>Status</dt><dd>{statusOf(a, view.now, course)}</dd>
        {a.doneHere && <><dt>Canvas</dt><dd>{statusOf({ ...a, doneHere: undefined }, view.now, course)}</dd></>}
        {a.submitted && <><dt>Submitted</dt><dd>{when(a.submitted)}</dd></>}
        <dt>Score</dt><dd>{a.score ?? "—"} / {a.points ?? "—"}{a.excluded && " · Excluded from total"}</dd>
      </dl>
      {canMarkDone(a) && !view.model.legacy && <div className={s.stack}>
        <p className={s.meta}>A local checkmark keeps this item out of your to-do list and study plan.
          It stays on the calendar. Nothing is submitted or changed in Canvas.</p>
        <div className={s.actions}><button className={s.secondary} disabled={view.busy}
          onClick={() => void view.model.markDone(course.id, a.id, !a.doneHere)}>
          {a.doneHere ? "Undo done here" : "Mark done here"}
        </button></div>
      </div>}
      {a.description && <p className={s.sourceText}>{a.description}</p>}
      {a.rubric.length > 0 && <div><h3>Rubric</h3>
        {a.rubric.map((r, i) => <div key={i} className={s.line}><span>{r.title}</span><strong>{r.points ?? "—"} pts</strong></div>)}
      </div>}
      <div className={s.actions}>
        <button className={s.primary} onClick={() => view.go("Grades", course.id)}>Grade breakdown</button>
        {link("/assignments/" + encodeURIComponent(a.id))}
      </div>
    </>;
  } else if (detail.type === "notice") {
    const notice = view.snapshot.courses.find(c => c.id === course.id)?.announcements.find(a => a.id === detail.id);
    if (!notice) return null;
    title = notice.title;
    content = <>
      <p className={s.meta}>{when(notice.posted)}</p>
      <p className={s.sourceText}>{notice.body || "No message text available."}</p>
      <div className={s.actions}>
        <button className={s.secondary} disabled={view.busy} onClick={() => view.mark(course.id, notice.id, !notice.read)}>
          {notice.read ? "Mark unread here" : "Mark read here"}
        </button>
        {link("/discussion_topics/" + encodeURIComponent(notice.id))}
      </div>
    </>;
  } else if (detail.type === "event") {
    const e = detail.item;
    title = e.title;
    content = <>
      <p>{e.allDay ? day(e.allDay + "T12:00:00") + " · All day" : when(e.start) + (e.end ? " – " + time(e.end) : "")}</p>
      {e.location && <p>{e.location}</p>}
      {link("")}
    </>;
  } else if (detail.type === "syllabus") {
    title = "Syllabus";
    const excerpts = syllabusExcerpts(course.syllabus);
    content = <>
      {excerpts.length > 0 && <>
        <p className={s.meta}>Keyword matches from the syllabus. Check the original for complete wording and exceptions.</p>
        {excerpts.map(hit => <div key={hit.topic} className={s.policy}>
          <h3>{hit.topic}</h3>
          <p>{hit.before}<mark>{hit.phrase}</mark>{hit.after}</p>
        </div>)}
        <h3>Saved syllabus text</h3>
      </>}
      <p className={s.sourceText}>{course.syllabus}</p>
      {link("/assignments/syllabus")}
    </>;
  } else {
    const m = view.snapshot.courses.find(c => c.id === course.id)?.materials.find(m => m.id === detail.item.id);
    if (!m) return null;
    const { mode, run, pending } = view.model;
    const canIndex = (mode === "mock" || mode === "live") && !!m.size && indexLimit(m) >= m.size;
    title = m.title;
    content = <>
      <p>{[m.module, m.type, fileSize(m.size)].filter(Boolean).join(" · ")}</p>
      {m.updated && <p className={s.meta}>Updated {when(m.updated)}</p>}
      {m.availability && <div className={s.stack}>
        <p className={s.meta}>{m.availability === "restricted" ? "Canvas restricted this file. Check the shared link in Canvas." :
          m.availability === "unavailable" ? "This link is no longer available to the reader. Check the original in Canvas." :
          mode === "offline" ? "Pair with Canvas to check this shared link." :
          "This link came from a visible " + (m.linkSource === "Module" ? "module" : "syllabus") + ". Check access and file type before opening it."}</p>
        {m.availability === "check" && (mode === "live" || mode === "mock") && <button className={s.secondary}
          disabled={view.busy || view.model.legacy} onClick={() => void run("resolve", {
            courseId: course.id, id: m.id, syncedAt: view.snapshot.syncedAt,
          })}>{pending === "resolve" ? "Checking…" : "Check file access"}</button>}
      </div>}
      {m.type === "PDF" && <div className={s.stack}>
        <div className={s.actions}><OpenPdf view={view} course={course} item={m} /></div>
        <p className={s.meta}>{mode === "demo" ? "Practice on a sample PDF. Annotations stay in this tab until reload."
          : mode === "mock" ? "Practice on a sample PDF. Annotations last until the mock service stops."
          : mode === "offline" ? "Reopen a PDF you already saved on this computer."
          : "Opens a private copy on this computer. Reopening keeps your annotations. Nothing uploads to synced Notes or Canvas."}</p>
        {pending === "openPdf" && <p role="status">Checking the local copy and PDF…</p>}
      </div>}
      {m.indexed ? <>
        <div className={s.stack}>
          <strong>Searchable text {m.indexed.truncated && "· Partial"}</strong>
          <p className={s.extracted} tabIndex={0}>{m.indexed.text}</p>
          <p className={s.meta}>Indexed {when(m.indexed.at)} · Plain text may omit figures and equations.</p>
        </div>
        {mode !== "demo" && (confirm ? <div className={s.actions}>
          <button disabled={view.busy} className={s.danger} onClick={async () => {
            await run("forget", { courseId: course.id, id: m.id, confirm: "forget-local-text" });
            setConfirm(false);
          }}>Confirm removing local text</button>
          <button className={s.secondary} onClick={() => setConfirm(false)}>Cancel</button>
        </div> : <button className={s.link} onClick={() => setConfirm(true)}>Remove indexed text</button>)}
      </> : canIndex ? <>
        <p className={s.meta}>Download this {m.type} once to extract up to 40 pages or 80,000 characters here. Only the text stays in the local cache. Redirects and external hosts are blocked.</p>
        <button className={s.primary} disabled={view.busy} onClick={() => void run("index", { courseId: course.id, id: m.id })}>
          {pending === "index" ? "Indexing…" : "Index text locally"}
        </button>
      </> : !m.availability && m.type !== "PDF" && <p className={s.meta}>{view.real ? "This entry contains metadata only. Open the original in Canvas." : "This sample has no attached file."}</p>}
      {(m.type === "PDF" || m.linkedId) && <LocalPdf course={course} view={view} />}
      {link(m.moduleItemId ? "/modules/items/" + encodeURIComponent(m.moduleItemId) :
        m.fileId || m.linkedId ? "/files/" + encodeURIComponent((m.fileId ?? m.linkedId)!) : "/modules")}
    </>;
  }
  return <Modal title={title} close={close}>
    <CourseLabel course={course} />{content}
    {view.model.error && <p className={s.error} role="alert">{view.model.error}</p>}
  </Modal>;
}
