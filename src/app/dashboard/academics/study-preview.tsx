import { courseName } from "@/lib/academics-courses";
import { useState } from "react";
import { planStudy, type AgendaEntry, type CourseEvent } from "@/lib/academics";
import { Modal, day, time, when } from "./ui";
import s from "./academics.module.css";

export default function StudyPreview({ entries, events, now, close }: {
  entries: AgendaEntry[]; events: CourseEvent[]; now: number; close: () => void;
}) {
  const [start, setStart] = useState("18:00");
  const [capacity, setCapacity] = useState("60");
  const [minutes, setMinutes] = useState<Record<string, string>>({});
  const tasks = new Map(entries.filter(e => e.assignment).map(e => [e.course.id + "/" + e.id, e]));
  const requests = [...tasks].map(([key, item]) => ({ key, due: item.start, minutes: Number(minutes[key] ?? "") }));
  const plan = planStudy(requests, new Date(now), start, Number(capacity), events);

  return <Modal title="Plan study time" close={close}>
    <p className={s.meta}>Plan seven days, earliest deadline first. Timed events in this copy of Canvas are reserved across all courses. Check all-day notices and your personal calendar yourself. Closing clears this preview without creating events.</p>
    <div className={s.planInputs}>
      <label>Start each day<input type="time" className={s.input} value={start} onChange={event => setStart(event.target.value)} /></label>
      <label>Minutes per day<input className={s.input} type="number" inputMode="numeric" min={15} max={240} step={15} value={capacity}
        onChange={event => setCapacity(event.target.value)} /></label>
    </div>
    <div>
      <h3>Estimated minutes</h3>
      {[...tasks].map(([key, task]) => <label className={s.line} key={key}>
        <span className={s.grow}><strong>{task.title}</strong><span className={s.meta}>{courseName(task.course).label} · Due {when(task.start)}</span></span>
        <input className={s.scoreInput} type="number" inputMode="numeric" step={15} min={0} max={1440} placeholder="0"
          aria-label={"Study minutes for " + task.title} value={minutes[key] ?? ""}
          onChange={event => setMinutes({ ...minutes, [key]: event.target.value })} />
      </label>)}
    </div>
    <div aria-live="polite">
      {!!plan?.blockedMinutes && <p className={s.meta}>Reserved {plan.blockedMinutes} minutes this week for Canvas events.</p>}
      {!plan ? <p className={s.error}>Use 15-minute increments, up to 24 hours per assignment. Choose a daily window of 15 to 240 minutes ending by midnight.</p> :
        !plan.blocks.length && !plan.conflicts.length ? <p className={s.meta}>Enter an estimate in 15-minute increments to see suggested times.</p> : <>
          {plan.conflicts.map(item => <p key={item.key} className={s.banner}>{tasks.get(item.key)?.title} needs {item.minutes} more minutes before its deadline.</p>)}
          {plan.blocks.length > 0 && <h3>Suggested sessions</h3>}
          {plan.blocks.map(block => {
            const from = new Date(block.start).toISOString();
            const to = new Date(block.end).toISOString();
            return <div className={s.line} key={block.start}>
              <span className={s.grow}><strong>{tasks.get(block.key)?.title}</strong>
                <span className={s.meta}>{day(from)} · {time(from)} – {time(to)}</span>
              </span><strong>{(block.end - block.start) / 60000} min</strong>
            </div>;
          })}
        </>}
    </div>
  </Modal>;
}
