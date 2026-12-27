import { useState } from "react";
import { TbArrowRight, TbCalendarWeek, TbChevronRight } from "react-icons/tb";
import { courseName } from "@/lib/academics-courses";
import { CourseCards } from "./courses";
import { agenda, canMarkDone, dayOffset, localDay, outstanding, pastDue, termEnded } from "@/lib/academics";
import { AgendaList, DateGrid } from "./calendar";
import { Empty, Section, day, type View } from "./ui";
import { Notices } from "./library";
import StudyPreview from "./study-preview";
import s from "./academics.module.css";

export function Changes({ view, limit }: { view: View; limit?: number }) {
  const changes = view.snapshot.changes.filter(item => view.courses.some(c => c.id === item.courseId)).slice(0, limit);
  return <div className={s.panel}>{changes.length ? changes.map((change, index) => {
    const course = view.courses.find(c => c.id === change.courseId)!;
    const item = course.assignments.find(a => a.id === change.assignmentId);
    if (!item) return null;
    return <button className={s.row} key={index} onClick={() => view.open({ type: "assignment", course, item })}>
      <span className={s.grow}><strong>{item.title}</strong><span className={s.meta}>{courseName(course).label} · {day(change.at)}</span></span>
      <span className={s.result}>{change.before !== null && <><span className={s.meta}>{change.before}</span><TbArrowRight size={14} /></>}
        {change.after}<span className={s.meta}>/ {item.points ?? "—"}</span>
      </span>
    </button>;
  }) : <Empty title="No changes yet">New and revised scores appear after your next sync.</Empty>}</div>;
}

export default function Overview({ view }: { view: View }) {
  const [selected, select] = useState("");
  const [dueOnly, setDueOnly] = useState(false);
  const [planning, setPlanning] = useState(false);
  const today = new Date(view.now);
  const dates = Array.from({ length: 7 }, (_, i) => dayOffset(today, i));
  const start = localDay(today);
  const end = localDay(dates[6]);
  const active = selected >= start && selected <= end ? selected : "";
  const entries = agenda(view.courses);
  const upcoming = entries.filter(e => e.day >= start && e.day <= end &&
    (e.assignment ? outstanding(e.assignment, e.course, view.now) && Date.parse(e.start) >= view.now :
      e.allDay || Date.parse(e.end ?? e.start) >= view.now));
  const overdue = entries.filter(e => e.assignment && pastDue(e.assignment, e.course, view.now));
  const otherDates = entries.filter(e => e.assignment && canMarkDone(e.assignment) && !e.assignment.doneHere &&
    !e.assignment.closed && !termEnded(e.course, view.now) && !outstanding(e.assignment, e.course, view.now) &&
    e.day >= start && e.day <= end && Date.parse(e.start) >= view.now && (!active || e.day === active));
  const week = dueOnly ? upcoming.filter(e => e.assignment) : upcoming;
  const shown = active ? week.filter(e => e.day === active) : week;

  return <div className={s.blocks}>
    <CourseCards view={view} upcoming={upcoming} />
    <div className={s.columns}>
      <div className={s.blocks}>
        <Section title={<><TbCalendarWeek size={19} />Next 7 days</>} action={<div className={s.planActions}>
          {(dueOnly || upcoming.some(e => !e.assignment)) && <button className={s.link} aria-pressed={dueOnly}
            onClick={() => setDueOnly(!dueOnly)}>Due only</button>}
          {upcoming.some(e => e.assignment) && <button className={s.link} onClick={() => setPlanning(true)}>Plan study time</button>}
          <button className={s.link} onClick={() => view.go("Calendar")}>Calendar <TbChevronRight size={14} /></button>
        </div>}>
          <div className={s.panel}>
            <DateGrid compact dates={dates} selected={active} select={select} today={start} entries={week} />
            {active && <div className={s.filterHead}><strong>{day(active + "T12:00:00")}</strong>
              <button className={s.link} onClick={() => select("")}>Show all 7 days</button></div>}
            {shown.length ? <AgendaList entries={shown} view={view} /> :
              <Empty title={dueOnly ? "No matching online deadlines" : active ? "No confirmed deadlines or events this day" : "No confirmed deadlines or events"}>
                {dueOnly ? "Turn off Due only to include course events." : active ? "Choose another day or show the whole week." : "Check the calendar for other dates."}
              </Empty>}
          </div>
        </Section>
        {otherDates.length > 0 && <Section title="Other course dates" action={
          <button className={s.link} onClick={() => view.go("Assignments")}>Assignments <TbChevronRight size={14} /></button>}>
          <p className={s.accessHint}>Canvas does not confirm an outstanding online submission for these dates. Check the details or mark them done here.</p>
          <div className={s.panel}><AgendaList entries={otherDates} view={view} /></div>
        </Section>}
        {overdue.length > 0 && <Section title={"Past due (" + overdue.length + ")"} action={
          <button className={s.link} onClick={() => view.go("Assignments")}>Assignments <TbChevronRight size={14} /></button>}>
          <div className={s.panel}><AgendaList entries={overdue.slice(-5).reverse()} view={view} /></div>
        </Section>}
      </div>
      <div className={s.blocks}>
        <Section title="Announcements" action={<button className={s.link} onClick={() => view.go("Announcements")}>
          View all <TbChevronRight size={14} /></button>}>
          <Notices view={view} limit={2} />
        </Section>
        <Section title="Grade changes" action={<button className={s.link} onClick={() => view.go("Grades")}>
          Grades <TbChevronRight size={14} /></button>}>
          <Changes view={view} limit={3} />
        </Section>
      </div>
    </div>
    {planning && <StudyPreview entries={upcoming} events={view.snapshot.courses.flatMap(c => c.events)}
      now={view.now} close={() => setPlanning(false)} />}
  </div>;
}
