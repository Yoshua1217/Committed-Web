import type { Habit, HabitCompletion, ScheduledCheckIn, Task } from "@/lib/types";

export interface Reminder {
  key: string;
  kind: "habit" | "task" | "checkin";
  title: string;
  time: string;
  days: number[];
  pauses: Habit["pausePeriods"];
  completedDates: string[];
  createdOn: string;
}

export function reminderDueAt(rule: Reminder, date: string): number | null {
  if (rule.kind === "checkin") return Number(rule.time);
  if (rule.kind === "task") return new Date(rule.time).getTime();
  const due = new Date(`${date}T${rule.time}`);
  if (date < rule.createdOn || !rule.days.includes(due.getDay() + 1) || rule.completedDates.includes(date)
    || rule.pauses?.some((pause) => date >= pause.startedOn && (!pause.endedOn || date <= pause.endedOn))) return null;
  return due.getTime();
}

const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
const clockTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** Send calendar rules, not a finite queue: Android schedules the next occurrence itself. */
export function buildReminderPlan(habits: Habit[], tasks: Task[], completions: HabitCompletion[], checkIns: ScheduledCheckIn[] = []): Reminder[] {
  const reminders: Reminder[] = [];
  for (const habit of habits) {
    if (habit.deletedOn || !habit.reminderTime || !clockTime.test(habit.reminderTime)) continue;
    const days = weekdays.flatMap((day, index) => habit[day] ? [index + 1] : []);
    if (!days.length) continue;
    reminders.push({
      key: `habit:${habit.id}`, kind: "habit", title: habit.name, time: habit.reminderTime,
      days, pauses: habit.pausePeriods ?? [], createdOn: habit.createdOn ?? "",
      completedDates: completions.filter((item) => item.habitId === habit.id && (item.completed
        || (habit.completionType === "counter" && habit.counterGoal > 0 && item.counterValue >= habit.counterGoal)
        || (habit.completionType === "timer" && habit.timerGoalSeconds > 0 && item.timerSeconds >= habit.timerGoalSeconds)))
        .map((item) => item.date).sort(),
    });
  }
  for (const task of tasks) {
    if (task.type !== "task" || task.deleted || task.completed || task.archived || !task.notificationDateTime) continue;
    const time = task.notificationDateTime;
    if (!/^\d{4}-\d{2}-\d{2}T/.test(time) || !clockTime.test(time.slice(11)) || !Number.isFinite(new Date(time).getTime())) continue;
    reminders.push({ key: `task:${task.id}`, kind: "task", title: task.title, time, days: [], pauses: [], completedDates: [], createdOn: "" });
  }
  for (const item of checkIns) {
    if (item.status !== "pending" || !Number.isSafeInteger(item.dueAt) || item.dueAt <= 0) continue;
    reminders.push({
      key: `checkin:${item.id}`, kind: "checkin", title: item.sourceNameSnapshot,
      time: String(item.dueAt), days: [], pauses: [], completedDates: [], createdOn: "",
    });
  }
  return reminders.sort((a, b) => a.key.localeCompare(b.key));
}
