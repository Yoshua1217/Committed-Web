import { useState } from "react";
import { termEnded } from "@/lib/academics";
import { courseName, issueDescription, issuesFor } from "@/lib/academics-courses";
import { TbBook2, TbChevronRight, TbFileDescription, TbFileSpreadsheet, TbFileTypePdf, TbMail, TbMailOpened, TbPresentation } from "react-icons/tb";
import { CourseLabel, Empty, LocalPdf, OpenPdf, Section, day, fileSize, when, type Detail, type View } from "./ui";
import s from "./academics.module.css";

function windowDays(view: View) {
  return Math.min(180, ...view.courses.map(c => c.announcementDays ?? (view.model.mode === "demo" ? 180 : 28)));
}

export function Notices({ view, limit, unread = false, days = windowDays(view) }: {
  view: View; limit?: number; unread?: boolean; days?: number;
}) {
  const since = Date.parse(view.snapshot.syncedAt) - days * 86400000;
  const gaps = view.courses.flatMap(course => issuesFor(course).filter(i => i.area === "Announcements"));
  const ended = view.courses.every(course => termEnded(course, view.now));
  const entries = view.courses.flatMap(course => course.announcements.map(item => ({ course, item })))
    .filter(({ item }) => (!unread || !item.read) && Date.parse(item.posted) >= since)
    .sort((a, b) => Date.parse(b.item.posted) - Date.parse(a.item.posted)).slice(0, limit);
  return <div className={s.panel}>{entries.length ? entries.map(({ item, course }) =>
    <div key={course.id + "-" + item.id} className={s.notice}>
      <button className={s.noticeBody} onClick={() => view.open({ type: "notice", course, id: item.id })}>
        <span className={s.spread}><CourseLabel course={course} /><span className={s.meta}>
          {!item.read && <i className={s.unread} role="img" aria-label="Unread" />}{limit ? day(item.posted) : when(item.posted)}
        </span></span>
        <strong>{item.title}</strong>
        <span className={s.preview}>{item.body || "Open announcement"}</span>
      </button>
      {!limit && <button className={s.iconButton} title={item.read ? "Mark unread here" : "Mark read here"}
        aria-label={(item.read ? "Mark unread here: " : "Mark read here: ") + item.title}
        disabled={view.busy} onClick={() => view.mark(course.id, item.id, !item.read)}>
        {item.read ? <TbMail size={18} /> : <TbMailOpened size={18} />}
      </button>}
    </div>) : <Empty title={gaps.length ? "Announcement access is limited" : unread ? "No unread posts" : "No posts in this range"}>
      {gaps.length ? (view.courses.length === 1 ? issueDescription(gaps[0]) : "Expand Canvas availability to check which courses returned posts.") :
        ended ? "The selected term has ended. No matching posts in the last " + days + " days." :
        "Checked the last " + days + " days through the last sync."}
    </Empty>}</div>;
}

export function Announcements({ view }: { view: View }) {
  const [unread, setUnread] = useState(false);
  const range = windowDays(view);
  const [days, setDays] = useState(0);
  const selected = Math.min(days || range, range);
  const partial = view.courses.filter(c => issuesFor(c).some(i => i.area === "Announcements"));
  return <Section title="Announcements" action={<div className={s.actions}>
    <select className={s.select} aria-label="Announcement history" value={selected}
      onChange={event => setDays(Number(event.target.value))}>
      {[7, 28, 90, 180].filter(n => n <= range).map(n => <option key={n} value={n}>Last {n} days</option>)}
    </select>
    <button className={s.secondary} aria-pressed={unread} onClick={() => setUnread(!unread)}>
      <TbMail size={16} />Unread only
    </button>
  </div>}>
    {!!partial.length && <p role="status" className={s.accessHint}>Some posts are unavailable in {partial.length} {partial.length === 1 ? "course" : "courses"}. Check the availability details above.</p>}
    <Notices view={view} unread={unread} days={selected} />
    <p className={s.footnote}>History through {day(view.snapshot.syncedAt)}. Read status stays here and never changes in Canvas.
      {range < 180 && " Sync with the updated reader for a longer history."}</p>
  </Section>;
}

const icons: Record<string, typeof TbBook2> = { PDF: TbFileTypePdf, Spreadsheet: TbFileSpreadsheet, Slides: TbPresentation, Page: TbBook2 };

export function Materials({ view }: { view: View }) {
  const [kind, setKind] = useState("");
  const kinds = Array.from(new Set(view.courses.flatMap(c => c.materials.map(m => m.type)))).sort();
  const available = view.courses.map(course => {
    const entries = course.materials.filter(m => !kind || m.type === kind);
    return { course, entries };
  }).filter(({ entries }) => entries.length || !kind);
  return <div className={s.blocks}>
    <div className={s.spread}>
      <h2>Course materials</h2>
      <select className={s.select} value={kind} aria-label="Material type" onChange={event => setKind(event.target.value)}>
        <option value="">All types</option>{kinds.map(type => <option key={type}>{type}</option>)}
      </select>
    </div>
    <p className={s.meta} role="status">{view.model.pending === "openPdf" ? "Opening your PDF in Notes…"
      : view.model.mode === "demo" ? "Try a sample PDF in Notes. Your annotations last until you reload this tab."
      : view.model.mode === "mock" ? "Try a sample PDF in Notes. Mock annotations last until the service stops."
      : "Open in Notes keeps a private copy and your annotations on this computer. Reopen the same version to continue."}</p>
    {available.length ? available.map(({ course, entries }) => {
      const modules = new Map<string, typeof entries>();
      for (const file of entries) {
        const name = file.module || "Other files";
        const files = modules.get(name) ?? [];
        files.push(file);
        modules.set(name, files);
      }
      return <Section key={course.id} title={<CourseLabel course={course} />} action={<div className={s.actions}>
        <LocalPdf course={course} view={view} />
        {course.syllabus &&
        <button className={s.link} onClick={() => view.open({ course, type: "syllabus" })}><TbBook2 size={16} />Syllabus</button>}
        {view.real && <a className={s.link} rel="noopener noreferrer" target="_blank" href={"https://canvas.ualberta.ca/courses/" + encodeURIComponent(course.id) + "/modules"}>Canvas modules</a>}
      </div>}>
        {course.unavailable.includes("Files") && !!entries.length && <p className={s.accessHint}>
          The full Files list is unavailable. Showing shared module and syllabus entries.
        </p>}
        {modules.size > 0 ? <div className={s.panel}>
          {[...modules].map(([name, files]) => <div key={name}>
            <h3 className={s.group}>{name}</h3>
            {files.map(item => {
              const Icon = icons[item.type] ?? TbFileDescription;
              return <div className={s.material} key={item.id}>
                <button className={s.row} onClick={() => view.open({ type: "material", course, item })}>
                  <Icon size={20} /><span className={s.grow}><strong>{item.title}</strong>
                    <span className={s.meta}>{[item.type, fileSize(item.size), item.indexed && "Text indexed", item.availability === "check" && "Check access",
                      item.availability === "restricted" && "Restricted", item.availability === "unavailable" && "Unavailable"].filter(Boolean).join(" · ")}</span></span>
                  {item.updated && <span className={s.meta}>{day(item.updated)}</span>}<TbChevronRight size={15} />
                </button>
                <OpenPdf compact view={view} course={course} item={item} />
              </div>;
            })}
          </div>)}
        </div> : <Empty title={course.unavailable.includes("Files") || course.unavailable.includes("Modules") ? "Materials access is limited" : "No shared files"}>
          {course.unavailable.includes("Files") ? "Canvas did not provide the full Files list. No accessible file links were found." :
            course.unavailable.includes("Modules") ? "Canvas did not provide the module list." : "Canvas returned no visible files or module items."}
          {course.syllabus && " The syllabus is available above."}
        </Empty>}
      </Section>;
    }) : <Empty title="No matching materials">Try another file type or course.</Empty>}
  </div>;
}

function excerpt(source: string, at: number) {
  const start = Math.max(0, at - 35);
  const end = at + 95;
  return (start ? "…" : "") + source.slice(start, end) + (source.length > end ? "…" : "");
}

export function Search({ query, view }: { query: string; view: View }) {
  const search = query.trim().toLocaleLowerCase();
  const found: { label: string; title: string; preview: string; detail: Detail }[] = [];
  const add = (label: string, title: string, fields: string[], detail: Detail) => {
    const info = courseName(detail.course);
    const text = [info.label, info.title, title, ...fields, info.full].join(" · ");
    const at = text.toLocaleLowerCase().indexOf(search);
    if (at >= 0) found.push({ label, title, preview: excerpt(text, at), detail });
  };
  for (const course of view.courses) {
    for (const item of course.assignments) add("Assignment", item.title, [item.description, ...item.rubric.map(r => r.title)], { course, type: "assignment", item });
    for (const item of course.materials) add(item.type, item.title, [item.module, item.indexed?.text ?? ""], { course, type: "material", item });
    if (course.syllabus) add("Syllabus", course.title, [course.syllabus], { course, type: "syllabus" });
    for (const item of course.announcements) add("Announcement", item.title, [item.body], { course, type: "notice", id: item.id });
    for (const item of course.events) add("Event", item.title, [item.location], { course, type: "event", item });
  }
  return <Section title={found.length + (found.length === 1 ? " result" : " results")} action={found.length > 100 && <span className={s.meta}>Showing first 100</span>}>
    <div className={s.panel}>{found.length ? found.slice(0, 100).map(({ detail, label, title, preview }, index) =>
      <button key={index} className={s.row} onClick={() => view.open(detail)}>
        <span className={s.grow}><CourseLabel course={detail.course} /><strong>{title}</strong><span className={s.preview}>{preview}</span></span>
        <span className={s.tag}>{label}</span><TbChevronRight size={15} />
      </button>) : <Empty title="No matches">Try a course code, assignment, module, syllabus phrase or announcement.</Empty>}</div>
  </Section>;
}
