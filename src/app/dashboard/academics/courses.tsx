import { useRef, useState, type PointerEvent } from "react";
import { TbArrowDown, TbArrowUp, TbChevronDown, TbFolderOff, TbGripVertical, TbInfoCircle, TbAdjustmentsHorizontal } from "react-icons/tb";
import { termEnded, type AgendaEntry, type Course } from "@/lib/academics";
import { courseName, issueDescription, issuesFor, nicknameLimit, validNickname, type CourseLayout } from "@/lib/academics-courses";
import { Modal, Section, percent, tint, type View } from "./ui";
import s from "./academics.module.css";
import c from "./courses.module.css";

function layout(courses: Course[]): CourseLayout {
  return courses.map(course => ({ id: course.id, nickname: course.nickname ?? "" }));
}

function move<T>(rows: T[], from: number, to: number) {
  if (from < 0 || to < 0 || to >= rows.length || from === to) return rows;
  const next = rows.slice();
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

function AccessList({ course }: { course: Course }) {
  return <div className={c.accessList}>
    {issuesFor(course).map(i => <p key={i.area + i.reason}>
      <b>{i.area}{i.count && " (" + i.count + ")"}</b> {issueDescription(i)}
    </p>)}
  </div>;
}

export function Availability({ view }: { view: View }) {
  const affected = view.courses.filter(course => issuesFor(course).length > 0);
  if (!affected.length) return null;
  const areas = new Set(affected.flatMap(course => issuesFor(course).map(i => i.area)));
  if (areas.has("Files")) areas.delete("Linked files");
  const what = areas.size === 1 ? [...areas][0] : "Canvas access";
  return <details className={c.availability}>
    <summary><TbInfoCircle size={16} />
      <span>{what} limited in {affected.length} {affected.length === 1 ? "course" : "courses"}</span>
      <span className={c.explain}>Details</span><TbChevronDown size={15} />
    </summary>
    <div className={c.issueGrid}>{affected.map(course => <div key={course.id}>
      <strong>{courseName(course).label}</strong>
      <AccessList course={course} />
    </div>)}</div>
  </details>;
}

const fullDate = (date: string) => new Date(date).toLocaleDateString("en-CA", { dateStyle: "medium" });

function CourseInfo({ view, course, close }: { view: View; course: Course; close: () => void }) {
  const info = courseName(course);
  const access = issuesFor(course);
  return <Modal close={close} title={info.label}>
    <div className={s.stack}>
      <p>{info.full}</p>
      <dl className={s.facts}>
        {info.section && <><dt>Section</dt><dd>{info.section}</dd></>}
        <dt>Term</dt><dd>{info.term || "Not supplied"}</dd>
        {course.startsAt && <><dt>Starts</dt><dd>{fullDate(course.startsAt)}</dd></>}
        {course.endsAt && <><dt>Ends</dt><dd>{fullDate(course.endsAt)}</dd></>}
        <dt>File access</dt><dd>{course.materials.filter(m => m.fileId).length} verified · {course.materials.filter(m => m.availability === "check").length} to check</dd>
        <dt>Announcements</dt><dd>{course.unavailable.includes("Announcements") ? "Unavailable" :
          course.announcements.length + " in " + (course.announcementDays ?? (view.model.mode === "demo" ? 180 : 28)) + " days"}
          {course.announcementSource === "topics" && " · Course topics"}</dd>
        <dt>Assignments</dt><dd>{course.unavailable.includes("Assignments") ? "Unavailable" :
          course.assignments.length + " listed · " + course.assignments.filter(a => a.state === "unknown").length + " uncertain"}</dd>
        <dt>Canvas course</dt><dd>{course.id}</dd>
      </dl>
    </div>
    {!!access.length && <div className={s.stack}><h3>Canvas availability</h3><AccessList course={course} /></div>}
    <div className={s.actions}>
      <button className={s.primary} onClick={() => { close(); view.go("Grades", course.id); }}>Grades</button>
      <button className={s.secondary} onClick={() => { close(); view.go("Materials", course.id); }}>Materials</button>
      {view.real && <a href={"https://canvas.ualberta.ca/courses/" + encodeURIComponent(course.id)}
        className={s.secondary} rel="noopener noreferrer" target="_blank">View in Canvas</a>}
    </div>
  </Modal>;
}

function Organize({ view, close }: { view: View; close: () => void }) {
  const [rows, setRows] = useState(() => layout(view.snapshot.courses));
  const [announcement, announce] = useState("");
  const tapped = useRef(false);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const byId = new Map(view.snapshot.courses.map(course => [course.id, course]));
  const invalid = rows.some(r => !validNickname(r.nickname));
  function reposition(from: number, to: number) {
    const next = move(rows, from, to);
    if (next === rows) return;
    setRows(next);
    announce(courseName(byId.get(rows[from].id)!).label + " moved to position " + (to + 1) + " of " + rows.length);
  }
  function moveControl(from: number, to: number) {
    return {
      onPointerDown() { tapped.current = false; },
      onPointerUp(event: PointerEvent<HTMLButtonElement>) {
        // Chromium can suppress the compatibility click immediately after
        // a touch drag. A genuine tap ends inside the control without a
        // pointercancel. Keep keyboard and mouse on native click semantics.
        if (!event.isPrimary || event.pointerType !== "touch" || event.currentTarget.disabled) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) return;
        tapped.current = true;
        reposition(from, to);
      },
      onClick(event: React.MouseEvent<HTMLButtonElement>) {
        if (event.detail === 0 || !tapped.current) reposition(from, to);
        tapped.current = false;
      },
    };
  }
  function position(event: PointerEvent<HTMLButtonElement>) {
    const over = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-position]");
    if (!over) return -1;
    return Number(over.dataset.position);
  }
  return <Modal wide title="Organize courses" close={close}>
    <p className={s.meta}>Drag the handles or use the arrows. Leave a nickname blank to keep the original title.
      {" "}{view.model.mode === "demo" ? "Sample changes last until reload." : "Saved only in this profile’s local cache."}</p>
    <ol className={c.sortList} aria-label="Course order">
      {rows.map(({ id, nickname }, index) => {
        const course = byId.get(id)!;
        const info = courseName({ ...course, nickname: undefined });
        return <li key={id} className={c.sortRow + " " + tint(course)} data-position={index}
          data-drag={drag?.from === index ? "source" : drag?.to === index ? "target" : undefined}>
          <button type="button" className={c.grip} aria-label={"Reorder " + info.label} title="Drag or use arrow keys"
            aria-keyshortcuts="ArrowUp ArrowDown" onKeyDown={event => {
              if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
              event.preventDefault();
              reposition(index, index + (event.key === "ArrowUp" ? -1 : 1));
            }}
            onPointerDown={event => {
              if (event.button !== 0 || !event.isPrimary || view.busy) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              setDrag({ from: index, to: index });
            }}
            onPointerMove={event => {
              if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
              const to = position(event);
              if (to >= 0 && to !== drag.to) setDrag({ ...drag, to });
              const list = event.currentTarget.closest("ol")!;
              const box = list.getBoundingClientRect();
              if (event.clientY < box.top + 32) list.scrollTop -= 12;
              if (event.clientY > box.bottom - 32) list.scrollTop += 12;
            }}
            onPointerUp={event => {
              if (drag && event.currentTarget.hasPointerCapture(event.pointerId)) reposition(drag.from, position(event));
              setDrag(null);
            }}
            onLostPointerCapture={() => setDrag(null)}
            onPointerCancel={() => setDrag(null)}><TbGripVertical size={20} /></button>
          <div className={c.identity} title={info.full}>
            <strong>{info.label}</strong>
            <span className={s.meta}>{[info.title, info.term].filter(Boolean).join(" · ")}</span>
          </div>
          <input aria-label={"Nickname for " + info.label} className={s.input} placeholder="Nickname" value={nickname}
            maxLength={nicknameLimit} spellCheck={false} autoComplete="off" aria-invalid={!validNickname(nickname)}
            disabled={view.busy} onChange={e => setRows(rows.map(r => r.id !== id ? r : { ...r, nickname: e.target.value }))} />
          <div className={c.move}>
            <button type="button" aria-label={"Move " + info.label + " up"} disabled={index === 0 || view.busy}
              {...moveControl(index, index - 1)}><TbArrowUp size={17} /></button>
            <button type="button" aria-label={"Move " + info.label + " down"} disabled={index === rows.length - 1 || view.busy}
              {...moveControl(index, index + 1)}><TbArrowDown size={17} /></button>
          </div>
        </li>;
      })}
    </ol>
    <div className={c.sortFooter}>
      <span className={s.meta} role="status">{announcement || rows.length + " courses"}</span>
      <div className={s.actions}>
        <button className={s.secondary} disabled={view.busy} onClick={close}>Cancel</button>
        <button className={s.primary} disabled={invalid || view.busy} onClick={async () => {
          if (await view.model.saveCourses(rows)) close();
        }}>Save changes</button>
      </div>
    </div>
    {invalid && <p role="alert" className={s.error}>Use a short plain-text nickname without links or control characters.</p>}
    {view.model.error && <p role="alert" className={s.error}>{view.model.error}</p>}
  </Modal>;
}

export function CourseCards({ view, upcoming }: { view: View; upcoming: AgendaEntry[] }) {
  const [collapsed, collapse] = useState(false);
  const [editing, edit] = useState(false);
  const [details, showDetails] = useState<Course | null>(null);
  const [target, highlight] = useState("");
  const dragged = useRef("");
  const terms = new Set(view.courses.map(course => courseName(course).term).filter(Boolean));
  const canDrag = !view.busy && !view.model.legacy && view.courses.length > 1;
  function reset() { dragged.current = ""; highlight(""); }
  function drop(id: string) {
    if (!dragged.current || !canDrag) return;
    const all = layout(view.snapshot.courses);
    const visible = new Set(view.courses.map(course => course.id));
    const subset = all.filter(course => visible.has(course.id));
    const from = subset.findIndex(course => course.id === dragged.current);
    const to = subset.findIndex(course => course.id === id);
    const moved = move(subset, from, to);
    reset();
    if (moved === subset) return;
    // Moving a card while filtered leaves other terms in their own slots.
    let index = 0;
    void view.model.saveCourses(all.map(course => visible.has(course.id) ? moved[index++] : course));
  }
  return <Section title={<button className={c.collapse} aria-expanded={!collapsed} onClick={() => collapse(!collapsed)}>
    My courses <TbChevronDown size={16} />
  </button>} action={<div className={c.tools}>
    <span className={s.meta}>{terms.size === 1 ? [...terms][0] : view.courses.length + " courses"}</span>
    <button className={s.link} onClick={() => { view.model.dismiss(); edit(true); }}
      disabled={view.busy || view.model.legacy}><TbAdjustmentsHorizontal size={16} />Organize</button>
  </div>}>
    {!collapsed && <div className={c.cards} data-single={view.courses.length === 1 || undefined}>
      {view.courses.map(course => {
        const info = courseName(course);
        const due = upcoming.filter(e => e.course.id === course.id && e.assignment).length;
        const ended = termEnded(course, view.now);
        const issues = issuesFor(course);
        const summary = [...new Set(issues.map(i => i.area))].join(", ");
        const dueText = course.unavailable.includes("Assignments") ? "Limited" : ended ? "Term ended" :
          due ? due + " due" : course.assignments.some(a => !a.method) ? "Sync needed" : "None due";
        const heading = info.code;
        return <article key={course.id} className={c.card + " " + tint(course)} data-course={course.id}
          data-target={target === course.id || undefined} draggable={canDrag}
          onDragStart={e => {
            if (!canDrag) return e.preventDefault();
            dragged.current = course.id;
            e.dataTransfer.effectAllowed = "move";
            // Do not put the course name or ID on the operating system clipboard.
            e.dataTransfer.setData("text/plain", "Committed course");
          }}
          onDragOver={e => {
            if (!canDrag || !dragged.current) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            if (target !== course.id) highlight(course.id);
          }}
          onDragEnd={reset} onDrop={e => { if (dragged.current) { e.preventDefault(); drop(course.id); } }}>
          <button className={c.cardBody} title={info.full} onClick={() => view.go("Grades", course.id)}
            aria-label={"View grades for " + info.label}>
            <span className={c.cardHead}><i aria-hidden />
              <b>{info.hasCode ? heading : info.term || "Course"}</b>
              {info.section && <span className={c.sectionTag}>{info.section}</span>}
            </span>
            <strong className={c.title}>{info.hasCode ? info.title || info.term || "View grades" : course.nickname || heading}</strong>
            <span className={c.foot}>
              <span className={c.grade}>{course.reported === null ? "No total" : <><b>{percent(course.reported)}</b> <span>current</span></>}</span>
              <span className={due && !ended ? c.due : c.clear} title="Outstanding work in the next seven days">{dueText}</span>
            </span>
          </button>
          <button type="button" className={c.info} data-limited={issues.length > 0 || undefined}
            aria-label={"Course details for " + info.label + (summary ? " · Limited " + summary : "")}
            title={summary ? "Limited access · " + summary : "Course details"} onClick={() => showDetails(course)}>
            {issues.some(i => ["Files", "Modules", "Linked files"].includes(i.area)) ? <TbFolderOff size={15} /> : <TbInfoCircle size={16} />}
          </button>
        </article>;
      })}
    </div>}
    {editing && <Organize view={view} close={() => edit(false)} />}
    {details && <CourseInfo view={view} course={details} close={() => showDetails(null)} />}
  </Section>;
}
