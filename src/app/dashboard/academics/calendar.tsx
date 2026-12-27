import { useMemo, useState } from "react";
import { TbChevronLeft, TbChevronRight, TbDownload } from "react-icons/tb";
import { courseName } from "@/lib/academics-courses";
import { agenda, calendarFile, dayOffset, localDay, outstanding, statusOf, type AgendaEntry } from "@/lib/academics";
import { CourseLabel, Empty, Section, day, time, tint, type View } from "./ui";
import s from "./academics.module.css";

const weekday = new Intl.DateTimeFormat("en-CA", { weekday: "short" });
const full = new Intl.DateTimeFormat("en-CA", { dateStyle: "full" });
const month = new Intl.DateTimeFormat("en-CA", { month: "long", year: "numeric" });
const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;

export function DateGrid({ dates, entries, selected, select, today, compact = false }: {
  dates: Date[]; entries: AgendaEntry[]; selected: string;
  select: (value: string) => void; today: string; compact?: boolean;
}) {
  const groups = new Map<string, AgendaEntry[]>();
  for (const item of entries) {
    const items = groups.get(item.day) ?? [];
    items.push(item);
    groups.set(item.day, items);
  }
  return <div className={compact ? s.week : s.month}>
    {!compact && ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(name => <span key={name}>{name}</span>)}
    {dates.map((date, i) => {
      const key = localDay(date);
      const items = groups.get(key) ?? [];
      return <button key={key} onClick={() => select(selected === key ? "" : key)}
        style={!compact && i === 0 ? { gridColumnStart: (date.getDay() + 6) % 7 + 1 } : undefined}
        aria-pressed={selected === key} aria-current={key === today ? "date" : undefined}
        aria-label={full.format(date) + ", " + items.length + (items.length === 1 ? " item" : " items")}>
        {compact && <span>{weekday.format(date)}</span>}
        <strong>{date.getDate()}</strong>
        <span className={s.dots} aria-hidden>
          {items.slice(0, 3).map(e => <i key={e.course.id + e.id} className={tint(e.course)} />)}
          {items.length > 3 && <small>+</small>}
        </span>
      </button>;
    })}
  </div>;
}

export function AgendaList({ entries, view }: { entries: AgendaEntry[]; view: View }) {
  const today = new Date(view.now);
  const tomorrow = localDay(dayOffset(today, 1));
  const current = localDay(today);
  return <>{entries.map(e => {
    const status = !e.assignment ? "Event" : outstanding(e.assignment, e.course, view.now) && Date.parse(e.start) >= view.now ?
      "Due" : statusOf(e.assignment, view.now, e.course);
    const date = e.day === current ? "Today" : e.day === tomorrow ? "Tomorrow" : day(e.day + "T12:00:00");
    return <button className={s.row + " " + s.agendaRow + " " + tint(e.course)} key={e.course.id + e.id} onClick={() => {
      if (e.assignment) view.open({ type: "assignment", item: e.assignment, course: e.course });
      else {
        const item = e.course.events.find(item => "event-" + item.id === e.id);
        if (item) view.open({ type: "event", item, course: e.course });
      }
    }}>
      <span className={s.dateCell}><strong>{date}</strong><span className={s.meta}>{e.allDay ? "All day" : time(e.start)}</span></span>
      <span className={s.spine} aria-hidden />
      <span className={s.grow}>
        <strong>{e.title}</strong>
        <span className={s.meta}>{courseName(e.course).label}{e.location && " · " + e.location}
          <span className={s.compactStatus}> · {status}</span>
        </span>
      </span>
      <span className={s.tag}>{status}</span><TbChevronRight className={s.rowArrow} size={15} />
    </button>;
  })}</>;
}

function download(entries: AgendaEntry[]) {
  const blob = new Blob([calendarFile(entries, new Date())], { type: "text/calendar;charset=utf-8" });
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = "committed-academics-" + entries[0].day + ".ics";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(href), 30000);
}

export default function Calendar({ view }: { view: View }) {
  const today = new Date(view.now);
  const [first, setFirst] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [selected, setSelected] = useState("");
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const dates = Array.from({ length: days }, (_, i) => dayOffset(first, i));
  const entries = useMemo(() => agenda(view.courses), [view.courses]);
  const inMonth = entries.filter(e => e.day.startsWith(localDay(first).slice(0, 7)));
  const shown = selected ? inMonth.filter(e => e.day === selected) : inMonth;
  const move = (offset: number) => {
    setFirst(offset === 0 ? new Date(today.getFullYear(), today.getMonth(), 1) :
      new Date(first.getFullYear(), first.getMonth() + offset, 1));
    setSelected("");
  };
  return <div className={s.columns}>
    <Section title={month.format(first)} action={<div className={s.actions}>
      <button className={s.iconButton} aria-label="Previous month" onClick={() => move(-1)}><TbChevronLeft /></button>
      <button className={s.link} onClick={() => move(0)}>Today</button>
      <button className={s.iconButton} aria-label="Next month" onClick={() => move(1)}><TbChevronRight /></button>
    </div>}>
      <div className={s.panel}>
        <DateGrid dates={dates} entries={inMonth} selected={selected} select={setSelected} today={localDay(today)} />
        <div className={s.legend}>{view.courses.map(course => <CourseLabel key={course.id} course={course} />)}</div>
      </div>
      <p className={s.footnote}>Times in {zone}. The sync includes scheduled assignment dates and course events from 30 days before to 90 days after the sync.</p>
    </Section>
    <Section title={selected ? day(selected + "T12:00:00") : "This month"} action={selected &&
      <button className={s.link} onClick={() => setSelected("")}>Full month</button>}>
      <div className={s.panel}>
        {shown.length ? <AgendaList entries={shown} view={view} /> : <Empty title="No dates here">Select another day or month.</Empty>}
      </div>
      <div className={s.export}>
        <button className={s.secondary} disabled={!shown.length} onClick={() => download(shown)}>
          <TbDownload size={16} />Export {shown.length} to .ics
        </button>
        <p className={s.meta}>Saves these titles, times and locations as a local file. Nothing is added to your calendar.</p>
      </div>
    </Section>
  </div>;
}
