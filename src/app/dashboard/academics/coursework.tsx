import { useState } from "react";
import { TbArrowBackUp, TbChevronRight, TbInfoCircle } from "react-icons/tb";
import { courseName } from "@/lib/academics-courses";
import { estimate, outstanding, pastDue, statusOf, type Course, type Scenarios } from "@/lib/academics";
import { eligible, formatWeight, syllabusEstimate } from "@/lib/academics-grading";
import { GradingImport } from "./grading-import";
import { Changes } from "./overview";
import { CourseLabel, Empty, Section, percent, when, type View } from "./ui";
import s from "./academics.module.css";

const filters = ["All", "To do", "Past due", "Submitted", "Graded", "Done here", "Other"] as const;

export function Assignments({ view }: { view: View }) {
  const [filter, setFilter] = useState<(typeof filters)[number]>("All");
  const filtered = view.courses.flatMap(course => course.assignments.map(item => ({ course, item })))
    .filter(({ item, course }) => {
      switch (filter) {
        case "All": return true;
        case "To do": return outstanding(item, course, view.now);
        case "Submitted": return item.state === "submitted";
        case "Graded": return item.state === "graded";
        case "Past due": return pastDue(item, course, view.now);
        case "Done here": return !!item.doneHere;
        case "Other": return !item.doneHere && !["submitted", "graded"].includes(item.state) && !outstanding(item, course, view.now);
      }
    }).sort(({ item: a, course: ca }, { item: b, course: cb }) => {
      const first = outstanding(a, ca, view.now);
      if (first !== outstanding(b, cb, view.now)) return first ? -1 : 1;
      if (!a.due || !b.due) return a.due ? -1 : b.due ? 1 : a.title.localeCompare(b.title);
      return (Date.parse(a.due) - Date.parse(b.due)) * (first ? 1 : -1);
    });
  return <Section title={`Assignments (${filtered.length})`} action={<div className={s.choices}>
    {filters.map(name => <button key={name} aria-pressed={name === filter} onClick={() => setFilter(name)}>{name}</button>)}
  </div>}>
    <div className={s.panel}>
      {filtered.length ? filtered.map(({ course, item }) => <button className={s.row} key={course.id + "-" + item.id}
        onClick={() => view.open({ type: "assignment", course, item })}>
        <span className={s.grow}>
          <CourseLabel course={course} />
          <strong>{item.title}</strong>
          <span className={s.meta}>{item.due ? "Due " + when(item.due) : "No due date"}</span>
        </span>
        <span className={s.end}>
          <span className={pastDue(item, course, view.now) ? s.error : s.tag}>{statusOf(item, view.now, course)}</span>
          <span className={s.meta}>{item.score !== null ? item.score + " / " : ""}{item.points ?? "—"} pts</span>
        </span>
        <TbChevronRight size={16} className={s.rowArrow} />
      </button>) : <Empty title="No assignments in this view">Change the filter or choose another course.</Empty>}
    </div>
    <p className={s.footnote}>To do includes open online submissions. Other includes paper, external, excused and uncertain work. Open an item to mark it done here or undo. Canvas stays unchanged.</p>
  </Section>;
}

function GradePanel({ course, view }: { course: Course; view: View }) {
  const [fields, setFields] = useState<Record<string, string>>({});
  const [importing, setImporting] = useState(false);
  const baseline = estimate(course);
  const local = course.grading && syllabusEstimate(course, course.grading);
  const reason = local ? local.errors[0] : baseline.reason;
  const scores: Scenarios = {};
  let invalid = false;
  for (const a of course.assignments) {
    const input = fields[a.id]?.trim();
    if (!input) continue;
    const value = Number(input);
    if (!Number.isFinite(value) || value < 0 || value > (a.points ?? 0)) invalid = true;
    else scores[a.id] = value;
  }
  const changed = Object.keys(scores).length > 0 || invalid;
  const scenario = course.grading && changed && !invalid ? syllabusEstimate(course, course.grading, scores) : undefined;
  const projected = changed && !invalid ? local ? scenario?.value ?? null : estimate(course, scores).value : null;
  const include = new Set(local?.rows.filter(r => r.component.method !== "exclude").flatMap(r => r.items.map(a => a.id)));
  const incomplete = course.assignments.filter(a => eligible(a) && (!local || include.has(a.id)) && a.score === null).length;
  const groups = course.groups.map(g => ({ ...g, items: course.assignments.filter(a => a.groupId === g.id) }));
  const unknown = course.assignments.filter(a => !course.groups.some(g => g.id === a.groupId));
  if (unknown.length) groups.push({ id: "unknown", name: "Other assignments", items: unknown, weight: null, specialRules: false });

  return <section className={s.panel}>
    <div className={s.gradeHead}>
      <div className={s.spread}>
        <CourseLabel course={course} />
        <button className={s.secondary} disabled={view.busy} aria-label={(local ? "Review syllabus for " : "Import syllabus for ") + courseName(course).label}
          onClick={() => { view.model.dismiss(); setImporting(true); }}>{local ? "Review syllabus" : "Import syllabus"}</button>
      </div>
      <h2 title={courseName(course).full}>{courseName(course).title || courseName(course).term || "Grade breakdown"}</h2>
      {local && <p className={s.meta}>Local syllabus · {course.grading?.outline.course.term} {course.grading?.outline.course.year}</p>}
      <div className={s.scores}>
        <div><span>Canvas current</span><strong>{percent(course.reported)}</strong></div>
        {local ? <div><span>Syllabus estimate</span><strong>{local.value === null ? "—" : formatWeight(local.value)} {local.letter}</strong></div> :
          <div><span>Visible scores</span><strong>{percent(baseline.value)}</strong></div>}
        <div><span>Ungraded</span><strong>{incomplete}</strong></div>
        {!reason && <div aria-live="polite"><span>What-if</span><strong className={s.accent}>{local && projected !== null ? formatWeight(projected) : percent(projected)} {scenario?.letter}</strong></div>}
      </div>
      {local && !reason && <p className={s.meta}>
        Categories with scores cover {formatWeight((scenario ?? local).weight)} of the course. Drops wait for every score in their category.
        {!local.complete && " Final rounding and letter bands wait for complete scores."}
      </p>}
      {reason ? <p className={s.hint}><TbInfoCircle size={17} />Estimates paused. {reason} {local && "Review the syllabus and matches."}</p> :
        <div className={s.simulation}>
          <p className={s.meta}>Enter hypothetical points below. Blank fields use posted scores. Ungraded work is skipped until you enter a score.</p>
          <button className={s.link} onClick={() => setFields({})} disabled={!changed}><TbArrowBackUp size={15} />Reset</button>
        </div>}
      {invalid && <p role="alert" className={s.error}>Use a score between zero and the points available.</p>}
    </div>
    {local && !reason && (scenario ?? local).rows.map(({ component, path, weight, items, dropped, value, complete }) => <div key={component.id}>
      <h3 className={s.group}>
        <span>{path} · {component.method === "exclude" ? "Excluded" : formatWeight(weight)}
          {!!component.dropLowest && " · Drop lowest " + component.dropLowest + (complete ? "" : " pending")}
        </span>
        {value !== null && <span>{formatWeight(value)}</span>}
      </h3>
      {items.map(item => <div className={s.row} key={item.id}>
        <button className={s.gradeItem} onClick={() => view.open({ type: "assignment", course, item })}>
          <strong>{item.title}</strong>
          <span className={s.meta}>{dropped.includes(item.id) ? "Dropped in this estimate" : statusOf(item, view.now, course)}</span>
        </button>
        <span className={s.points}>{item.score ?? "—"} / {item.points ?? "—"}</span>
        {component.method !== "exclude" && <input className={s.scoreInput} type="number" inputMode="decimal" step="any"
          min={0} max={item.points ?? 0} placeholder="Try pts" aria-label={`What-if points for ${item.title} out of ${item.points}`}
          value={fields[item.id] ?? ""} onChange={event => setFields({ ...fields, [item.id]: event.target.value })} />}
      </div>)}
      {course.grading?.unlisted.includes(component.id) && <div className={s.row}>Waiting for unlisted work in Canvas.</div>}
    </div>)}
    {local && !reason && course.assignments.filter(item => !eligible(item)).map(item => <div key={item.id} className={s.row}>
      {item.title} · {item.excluded ? "Excluded by Canvas" : "Excused"}
    </div>)}
    {(!local || reason) && groups.filter(g => g.items.length).map(g => {
      const total = baseline.totals.get(g.id);
      return <div key={g.id}>
        <h3 className={s.group}>
          <span>{g.name}{course.weighted && g.weight !== null && " · " + percent(g.weight)}{g.specialRules && " · Custom rules"}</span>
          {!baseline.reason && total && <span>{Number(total.earned.toFixed(2))} / {Number(total.possible.toFixed(2))} pts</span>}
        </h3>
        {g.items.map(item => {
          const skip = item.excluded || item.state === "excused";
          return <div className={s.row} key={item.id}>
            <button className={s.gradeItem} onClick={() => view.open({ type: "assignment", course, item })}>
              <strong>{item.title}</strong>
              <span className={s.meta}>{item.excluded ? "Excluded from total" : statusOf(item, view.now, course)}</span>
            </button>
            <span className={s.points}>{item.score ?? "—"} / {item.points ?? "—"}</span>
          {!reason && !skip && <input className={s.scoreInput} type="number" inputMode="decimal" step="any"
              min={0} max={item.points ?? 0} placeholder="Try pts"
              aria-label={`What-if points for ${item.title} out of ${item.points}`}
              value={fields[item.id] ?? ""} onChange={event => setFields({ ...fields, [item.id]: event.target.value })} />}
          </div>;
        })}
      </div>;
    })}
    {!course.assignments.length && <Empty title="No assignment scores available" />}
    {importing && <GradingImport course={course} view={view} close={() => setImporting(false)} />}
  </section>;
}

export function Grades({ view }: { view: View }) {
  return <div className={s.blocks}>
    <div className={s.hint}>
      <TbInfoCircle size={17} /><p>Use Bear Tracks for official results. Estimates use graded points or normalize the weights of groups with scores. Canvas may apply other rules. What-if scores stay on this page.</p>
    </div>
    {view.courses.map(course => <GradePanel course={course} view={view} key={course.id + view.snapshot.syncedAt} />)}
    <Section title="Grade changes"><Changes view={view} /></Section>
  </div>;
}
