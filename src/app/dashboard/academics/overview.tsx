import { useState } from "react";
import { TbArrowRight, TbArrowUpRight, TbCalendarWeek, TbChevronRight } from "react-icons/tb";
import { agenda, dayOffset, localDay, outstanding } from "@/lib/academics";
import { AgendaList, DateGrid } from "./calendar";
import { Empty, Section, day, percent, tint, type View } from "./ui";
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
      <span className={s.grow}><strong>{item.title}</strong><span className={s.meta}>{course.code} · {day(change.at)}</span></span>
      <span className={s.result}>{change.before !== null && <><span className={s.meta}>{change.before}</span><TbArrowRight size={14} /></>}
        {change.after}<span className={s.meta}>/ {item.points ?? "—"}</span>
      </span>
    </button>;
  }) : <Empty title="No changes yet">New and revised scores appear after your next sync.</Empty>}</div>;
}

export default function Overview({ view }: { view: View }) {
  const [selected, select] = useState("");
  const [planning, setPlanning] = useState(false);
  const today = new Date(view.now);
  const dates = Array.from({ length: 7 }, (_, i) => dayOffset(today, i));
  const start = localDay(today);
  const end = localDay(dates[6]);
  const active = selected >= start && selected <= end ? selected : "";
  const entries = agenda(view.courses);
  const upcoming = entries.filter(e => e.day >= start && e.day <= end &&
    (e.assignment ? outstanding(e.assignment) && Date.parse(e.start) >= view.now :
      e.allDay || Date.parse(e.end ?? e.start) >= view.now));
  const overdue = entries.filter(e => e.assignment && outstanding(e.assignment) && Date.parse(e.start) < view.now);
  const shown = active ? upcoming.filter(e => e.day === active) : upcoming;
  const terms = new Set(view.courses.map(c => c.term).filter(Boolean));

  return <div className={s.blocks}>
    <Section title="My courses" action={<span className={s.meta}>{terms.size === 1 ? [...terms][0] : view.courses.length + " courses"}</span>}>
      <div className={s.cards}>{view.courses.map(course => {
        const due = upcoming.filter(e => e.course.id === course.id && e.assignment).length;
        return <button key={course.id} className={s.course + " " + tint(course)} onClick={() => view.go("Grades", course.id)}
          aria-label={"View grades for " + course.code}>
          <span className={s.courseHead}><span>{course.code}</span><TbArrowUpRight size={17} /></span>
          <strong>{course.title}</strong>
          <span className={s.courseFoot}>
            <span>{course.reported === null ? "No total" : <><b>{percent(course.reported)}</b> current</>}</span>
            <span>{due ? due + " due in next 7 days" : "Next 7 days clear"}</span>
          </span>
        </button>;
      })}</div>
    </Section>
    <div className={s.columns}>
      <div className={s.blocks}>
        <Section title={<><TbCalendarWeek size={19} />Next 7 days</>} action={<div className={s.planActions}>
          {upcoming.some(e => e.assignment) && <button className={s.link} onClick={() => setPlanning(true)}>Plan study time</button>}
          <button className={s.link} onClick={() => view.go("Calendar")}>Calendar <TbChevronRight size={14} /></button>
        </div>}>
          <div className={s.panel}>
            <DateGrid compact dates={dates} selected={active} select={select} today={start} entries={upcoming} />
            {active && <div className={s.filterHead}><strong>{day(active + "T12:00:00")}</strong>
              <button className={s.link} onClick={() => select("")}>Show all 7 days</button></div>}
            {shown.length ? <AgendaList entries={shown} view={view} /> :
              <Empty title={active ? "Nothing scheduled for this day" : "No upcoming deadlines or events"}>
                {active ? "Choose another day or show the whole week." : "Check the calendar for later dates."}
              </Empty>}
          </div>
        </Section>
        {overdue.length > 0 && <Section title="Past due" action={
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
