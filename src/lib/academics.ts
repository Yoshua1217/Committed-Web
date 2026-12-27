import type { GradingPlan } from "./academics-grading.ts";

// Only this projection crosses the local bridge. No Canvas HTML, signed URLs,
// owner IDs, submission bodies, authentication data or other students' records.
export interface Assignment {
  id: string;
  groupId: string;
  title: string;
  description: string;
  due: string | null;
  points: number | null;
  score: number | null;
  submitted: string | null;
  state: "graded" | "submitted" | "missing" | "open" | "excused" | "unknown";
  /** Missing on old snapshots. Never infer a task from a hidden grade. */
  method?: "online" | "paper" | "external" | "none" | "unknown";
  closed?: boolean;
  doneHere?: true;
  late: boolean;
  excluded: boolean;
  gradingType: string;
  rubric: { title: string; points: number | null }[];
}

export interface Group {
  id: string;
  name: string;
  weight: number | null;
  specialRules: boolean;
}

export interface Material {
  id: string;
  title: string;
  filename?: string;
  type: string;
  module: string;
  fileId: string | null;
  size: number | null;
  updated: string | null;
  moduleItemId?: string;
  linkSource?: "Module" | "Syllabus";
  /** IDs come only from visible, same-course links, never a browser input. */
  linkedId?: string;
  availability?: "check" | "restricted" | "unavailable";
  indexed?: { text: string; at: string; truncated: boolean };
}

export function indexLimit(material: Material) {
  if (!material.fileId || !material.updated || !material.size || material.size <= 0) return 0;
  if (material.type === "PDF" && /\.pdf$/i.test(material.filename ?? material.title)) return 6 * 1024 * 1024;
  if (material.type === "Text" && /\.txt$/i.test(material.title)) return 256 * 1024;
  return 0;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  posted: string;
  read: boolean;
}

export interface CourseEvent {
  id: string;
  title: string;
  start: string;
  end: string | null;
  allDay: string | null;
  location: string;
}

export type CourseArea = "Assignments" | "Groups" | "Files" | "Modules" | "Linked files" | "Announcements" | "Events";
export interface CourseIssue {
  area: CourseArea;
  reason: "forbidden" | "unavailable" | "partial" | "restricted" | "undated" | "incomplete" | "failed";
  count?: number;
}

export interface Course {
  nickname?: string;
  startsAt?: string | null;
  endsAt?: string | null;
  issues?: CourseIssue[];
  announcementDays?: number;
  announcementSource?: "feed" | "topics";
  grading?: GradingPlan;
  id: string;
  code: string;
  title: string;
  term: string;
  syllabus: string;
  weighted: boolean | null;
  reported: number | null;
  gradeCaution: string | null;
  groups: Group[];
  assignments: Assignment[];
  materials: Material[];
  announcements: Announcement[];
  events: CourseEvent[];
  unavailable: string[];
}

export interface GradeChange {
  courseId: string;
  assignmentId: string;
  at: string;
  before: number | null;
  after: number;
}

export interface Snapshot {
  syncedAt: string;
  courses: Course[];
  changes: GradeChange[];
  organized?: true;
}

export type LocalMode = "mock" | "live" | "offline";
export const bridgePort = 47831;
export const browserTestPort = 47832;
export const staleAfter = 12 * 60 * 60 * 1000;
export const retention = 30 * 24 * 60 * 60 * 1000;

// Show exact excerpts for orientation only. A keyword is never interpreted as
// a course rule, grade weight, promised extension or calendar date.
export function syllabusExcerpts(body: string) {
  const topics: [string, RegExp][] = [
    ["Office hours", /\b(?:office hours?|drop-in hours?|consultation hours?)\b/i],
    ["Assessment", /\b(?:assessment|weighting|grading|graded|dropped|worth \d+)\b/i],
    ["Deadlines", /\b(?:late submissions?|late work|extensions?|deadlines?|due dates?|due)\b/i],
    ["Exams", /\b(?:midterms?|final exams?|final examinations?|exam schedule)\b/i],
  ];
  return topics.flatMap(([topic, pattern]) => {
    const match = pattern.exec(body);
    if (!match) return [];
    const end = match.index + match[0].length;
    const left = body.slice(0, match.index).split(/(?<=[.!?])\s+|\n/).pop() ?? "";
    const right = body.slice(end).split(/(?<=[.!?])\s+|\n/, 1)[0];
    return [{
      topic, phrase: match[0],
      before: left.length > 85 ? "…" + left.slice(-85) : left,
      after: right.length > 150 ? right.slice(0, 150) + "…" : right,
    }];
  });
}

export function gradeReason(course: Course): string | null {
  if (course.gradeCaution) return course.gradeCaution;
  if (course.unavailable.includes("Assignments")) return "Assignments are unavailable.";
  if (course.weighted === null) return "Canvas did not specify how assignments are weighted.";
  if (course.groups.some(g => g.specialRules)) return "Group rules such as dropped scores need Canvas.";
  if (course.unavailable.includes("Groups")) return "Assignment group rules are unavailable.";
  if (course.weighted) {
    if (!course.groups.length || course.groups.some(g => g.weight === null || g.weight < 0) ||
      Math.abs(course.groups.reduce((sum, g) => sum + (g.weight ?? 0), 0) - 100) > 0.01) {
      return "Group weights are missing or do not add up to 100%.";
    }
  }
  const groups = new Set(course.groups.map(g => g.id));
  for (const a of course.assignments) {
    if (a.excluded || a.state === "excused") continue;
    if (!groups.has(a.groupId)) return "An assignment has no known group.";
    if (a.points === null || a.points <= 0) return "Zero or missing point values may indicate extra credit.";
    if (!["points", "percent"].includes(a.gradingType)) return "This course uses a non-numeric grading scale.";
    if (a.state === "unknown" || (a.state === "graded" && a.score === null)) return "Some submission or grade details are unavailable.";
  }
  return null;
}

export type Scenarios = Record<string, number>;
export function estimate(course: Course, scores: Scenarios = {}) {
  // Canvas normalizes active weights when not all groups have graded work.
  // For points-based classes the denominator is all counted points, not a
  // mean of assignment percentages. Blank scores stay blank, zero counts.
  const totals = new Map<string, { earned: number; possible: number }>();
  let reason = gradeReason(course);
  for (const a of course.assignments) {
    if (a.excluded || a.state === "excused" || !a.points) continue;
    const score = scores[a.id] ?? a.score;
    if (score === null) continue;
    if (!Number.isFinite(score) || score < 0 || score > a.points) {
      reason = "A score is outside the stated point range.";
      continue;
    }
    const group = totals.get(a.groupId) ?? { earned: 0, possible: 0 };
    group.earned += score;
    group.possible += a.points;
    totals.set(a.groupId, group);
  }
  let numerator = 0;
  let denominator = 0;
  for (const g of course.groups) {
    const group = totals.get(g.id);
    if (!group) continue;
    const weight = course.weighted ? g.weight ?? 0 : group.possible;
    numerator += weight * (group.earned / group.possible);
    denominator += weight;
  }
  const value = denominator > 0 ? 100 * numerator / denominator : null;
  if (!reason && course.reported !== null) {
    const calculated = Object.keys(scores).length ? estimate(course).value : value;
    if (calculated === null || Math.abs(calculated - course.reported) > 0.1) {
      reason = "The visible scores do not reproduce the Canvas total.";
    }
  }
  return { value: reason ? null : value, reason, totals };
}

export function termEnded(course: Course | undefined, now: number) {
  return !!course?.endsAt && Date.parse(course.endsAt) <= now;
}

export function canMarkDone(item: Assignment) {
  return item.score === null && !item.submitted && ["open", "unknown", "missing"].includes(item.state);
}

export function outstanding(item: Assignment, course?: Course, now = Date.now()) {
  if (item.doneHere || item.closed || !canMarkDone(item) || termEnded(course, now)) return false;
  // Without a submission method, pre-upgrade data cannot distinguish an
  // exam on paper from a genuine online deadline. Keep it on the calendar.
  return item.method === "online" && (item.state === "open" || item.state === "missing");
}

export function pastDue(item: Assignment, course: Course | undefined, now: number) {
  return outstanding(item, course, now) && !!item.due && Date.parse(item.due) < now;
}

export function statusOf(item: Assignment, now: number, course?: Course): string {
  if (item.state === "excused") return "Excused";
  if (item.state === "graded" || item.score !== null) {
    if (item.score === null) return "Graded · score unavailable";
    return item.late ? "Graded late" : "Graded";
  }
  if (item.state === "submitted" || item.submitted) return item.late ? "Submitted late" : "Submitted";
  if (item.doneHere) return "Done here";
  if (item.method === "paper") return "On paper";
  if (item.method === "external") return "External assessment";
  if (item.method === "none") return "No submission";
  if (item.state === "missing") return "Missing";
  if (item.state === "unknown" || item.method !== "online") return "Status unavailable";
  if (item.closed) return "Closed";
  if (termEnded(course, now)) return "Term ended";
  return pastDue(item, course, now) ? "Past due" : "Not submitted";
}

export function localDay(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function dayOffset(date: Date, offset: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
}

export type AgendaEntry = {
  course: Course;
  title: string;
  id: string;
  start: string;
  end: string | null;
  day: string;
  allDay: boolean;
  location: string;
  assignment?: Assignment;
};

export function agenda(courses: Course[]): AgendaEntry[] {
  const rows: AgendaEntry[] = [];
  for (const course of courses) {
    for (const a of course.assignments) {
      if (!a.due || a.state === "excused") continue;
      rows.push({
        course, id: "due-" + a.id, title: a.title, assignment: a,
        day: localDay(new Date(a.due)), start: a.due, end: null, location: "", allDay: false,
      });
    }
    for (const e of course.events) {
      rows.push({
        course, id: "event-" + e.id, title: e.title, day: e.allDay ?? localDay(new Date(e.start)),
        start: e.start, end: e.end, allDay: !!e.allDay, location: e.location,
      });
    }
  }
  return rows.sort((a, b) => a.day.localeCompare(b.day) ||
    Number(b.allDay) - Number(a.allDay) || Date.parse(a.start) - Date.parse(b.start));
}

// RFC 5545 TEXT escaping and line folding. Fold by UTF-8 octets, never inside
// a character, and keep each continuation's leading space in its byte budget.
function fold(line: string) {
  const encoder = new TextEncoder();
  let bytes = 0;
  let output = "";
  for (const char of line) {
    const n = encoder.encode(char).length;
    if (bytes + n > 75) {
      output += "\r\n ";
      bytes = 1;
    }
    output += char;
    bytes += n;
  }
  return output;
}

function escapeText(s: string) {
  return s.replace(/[\\;,]/g, "\\$&").replace(/\r\n?|\n/g, "\\n");
}

export function calendarFile(rows: AgendaEntry[], generated: Date) {
  const utc = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Committed//Academics//EN", "CALSCALE:GREGORIAN"];
  for (const e of rows) {
    lines.push("BEGIN:VEVENT", `UID:${e.course.id}-${e.id}@committed.local`, "DTSTAMP:" + utc(generated));
    if (e.allDay) {
      lines.push("DTSTART;VALUE=DATE:" + e.day.replaceAll("-", ""));
    } else {
      lines.push("DTSTART:" + utc(new Date(e.start)));
      if (e.end && Date.parse(e.end) > Date.parse(e.start)) lines.push("DTEND:" + utc(new Date(e.end)));
    }
    lines.push("SUMMARY:" + escapeText(`${e.course.code} · ${e.assignment ? "Due: " : ""}${e.title}`));
    if (e.location) lines.push("LOCATION:" + escapeText(e.location));
    lines.push("END:VEVENT");
  }
  return [...lines, "END:VCALENDAR", ""].map(fold).join("\r\n");
}

export interface StudyRequest {
  key: string;
  due: string;
  minutes: number;
}

export interface StudyBlock {
  key: string;
  start: number;
  end: number;
}

// Split each daily window around timed events across the cached courses.
// A 15-minute slot is either available in full or unavailable, even if two
// events overlap. All-day notices and events with no duration are advisory.
export function planStudy(
  requests: StudyRequest[], now: Date, startTime: string, dailyMinutes: number,
  events: CourseEvent[] = [],
) {
  if (!Number.isFinite(now.getTime()) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime) ||
      !Number.isInteger(dailyMinutes) || dailyMinutes < 15 || dailyMinutes > 240 || dailyMinutes % 15) return null;
  const [hh, mm] = startTime.split(":").map(Number);
  if (hh * 60 + mm + dailyMinutes > 1440) return null;
  const interval = 15 * 60_000;
  const busy = events.flatMap(event => {
    if (event.allDay || !event.end) return [];
    const start = Date.parse(event.start);
    const end = Date.parse(event.end);
    return end > start ? [{ start, end }] : [];
  });
  const windows: { next: number; end: number }[] = [];
  let blockedMinutes = 0;
  for (let day = 0; day < 7; day++) {
    const date = dayOffset(now, day);
    const start = date.setHours(hh, mm);
    const end = Math.min(date.setHours(hh, mm + dailyMinutes), start + dailyMinutes * 60_000);
    for (let next = start; next + interval <= end; next += interval) {
      if (next < now.getTime()) continue;
      if (busy.some(event => event.start < next + interval && event.end > next)) {
        blockedMinutes += 15;
        continue;
      }
      const previous = windows.at(-1);
      if (previous && previous.end === next) previous.end += interval;
      else windows.push({ next, end: next + interval });
    }
  }
  const blocks: StudyBlock[] = [];
  const conflicts: StudyRequest[] = [];
  for (const item of [...requests].sort((a, b) => Date.parse(a.due) - Date.parse(b.due))) {
    let minutes = item.minutes;
    const due = Date.parse(item.due);
    if (!Number.isFinite(due) || !Number.isInteger(minutes) || minutes < 0 || minutes > 1440 || minutes % 15) return null;
    for (const slot of windows) {
      if (!minutes) break;
      const free = Math.floor((Math.min(slot.end, due) - slot.next) / interval) * 15;
      if (free <= 0) continue;
      const length = Math.min(free, minutes);
      const end = slot.next + length * 60_000;
      blocks.push({ key: item.key, start: slot.next, end });
      slot.next = end;
      minutes -= length;
    }
    if (minutes) conflicts.push({ ...item, minutes });
  }
  return { blocks, conflicts, blockedMinutes };
}
