import { canMarkDone, type Course, type CourseIssue, type Snapshot } from "./academics.ts";

// Keep the original code, title and term for grade matching and PDF provenance.
// This projection is display-only, including when reading older snapshots.
const termPattern = /\b(?:Fall|Winter|Spring|Summer|Autumn)\s+(?:19|20|21)\d\d\b/i;
const subjectPattern = /^([A-Z]{2,8}(?:\s+[A-Z]{1,4})?)\s*[- ]?\s*(\d{2,4}[A-Z]?)(?=$|[\s:–—-])/i;
const sectionPattern = /^(?:LEC|LAB|SEM|TUT|LBR|CLN|PRA|FLD|IND|WKS|DIS|STU|PRJ|WRK)\b(?:\s+[A-Z]{0,3}\d{1,4}[A-Z]?|\s+[A-Z]{1,2}(?=\s*[-:–—]|$))?/i;
const divider = /^[\s:|–—-]+|[\s:|–—-]+$/g;

function decode(value: string) {
  const entities: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", ndash: "–", mdash: "—" };
  return value.replace(/&(amp|quot|apos|lt|gt|nbsp|ndash|mdash|#\d{1,7}|#x[a-f0-9]{1,6});/gi, (_, key: string) => {
    if (!key.startsWith("#")) return entities[key.toLowerCase()];
    const n = key[1].toLowerCase() === "x" ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return n <= 0x10ffff && n >= 32 && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
  }).replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ").replace(/\s+/g, " ").trim();
}

function readable(raw: string) {
  if (/[a-z]/.test(raw)) return raw;
  return raw.replace(/[A-Z][A-Z']+/g, (word, pos) => {
    if (/^(?:AI|II|IV|VI|IX|XI|UV|VR|AR|IT|GIS|DNA|RNA|III|VII|VIII|XII|CAD|CSS|HTML|SQL|STEM|UOFA|BSC|PHD)$/.test(word)) return word;
    if (pos && /^(?:TO|OF|AS|AT|IN|ON|OR|BY|AN|AND|THE|FOR|WITH|FROM|INTO|THROUGH|USING)$/.test(word)) return word.toLowerCase();
    return word[0] + word.slice(1).toLowerCase();
  });
}

export function courseName(c: Pick<Course, "code" | "title" | "term" | "id" | "nickname">) {
  const raw = decode(c.code);
  const name = decode(c.title);
  const parts = [raw, name].filter(x => x && x !== "Untitled course" && x !== "Course " + c.id);
  const match = parts.map(x => subjectPattern.exec(x)).find(Boolean);
  const term = decode(c.term) || parts.map(x => x.match(termPattern)?.[0]).find(Boolean) || "";
  const sections = new Set<string>();
  function strip(value: string) {
    let result = value;
    for (let i = 0; i < 4; i++) {
      const before = result;
      const initial = subjectPattern.exec(result);
      if (initial && match && initial[1].toUpperCase() === match[1].toUpperCase() &&
        initial[2].toUpperCase() === match[2].toUpperCase()) result = result.slice(initial[0].length).replace(divider, "");
      const section = match && result.match(sectionPattern)?.[0];
      if (section) {
        sections.add(section.toUpperCase());
        result = result.slice(section.length).replace(divider, "");
      }
      const leadingTerm = result.match(termPattern);
      if (leadingTerm?.index === 0) result = result.slice(leadingTerm[0].length).replace(divider, "");
      if (result === before) break;
    }
    const tail = result.match(/\s[-–—|]\s(.+)$/)?.[1];
    if (tail && tail === term) result = result.slice(0, -tail.length).replace(divider, "");
    return result;
  }
  const fromCode = strip(raw);
  const fromName = strip(name);
  const shortCode = !match && raw.length <= 21 && raw !== name && parts.includes(raw) ? raw : "";
  const code = match ? (match[1] + " " + match[2]).toUpperCase() : shortCode;
  const section = [...sections].join(" / ");
  const title = (name !== "Untitled course" && fromName) || (parts.includes(raw) && fromCode !== code && fromCode) || "";
  const heading = code || c.nickname || readable(title) || "Course " + c.id;
  const label = c.nickname || [heading, section].filter(Boolean).join(" · ");
  const full = [name, !name.includes(raw) && raw, !name.includes(term) && !raw.includes(term) && term].filter(Boolean).join(" · ");
  const subtitle = code ? c.nickname || readable(title) : c.nickname ? readable(title) : "";
  return {
    code: heading, label, section, term, full,
    title: subtitle.toLowerCase() === heading.toLowerCase() ? "" : subtitle,
    hasCode: !!code,
  };
}

export function issueDescription({ area, reason }: CourseIssue) {
  if (reason === "restricted") return "Canvas restricted these linked files. Check the original module or syllabus.";
  if (reason === "incomplete") return "Some items could not be identified or verified. Check the original in Canvas.";
  if (reason === "undated") return "Some posts had no reliable publication date and were skipped.";
  if (reason === "partial") return "Some modules did not return all their items.";
  if (reason === "failed") return "Canvas could not return this list. Try syncing again later.";
  const cause = reason === "forbidden" ? "Canvas denied access to this list." : "This tab may be disabled or unavailable.";
  return area === "Files" ? cause + " Shared module and syllabus links are checked separately." : cause;
}

export function issuesFor(course: Course): CourseIssue[] {
  return course.issues ?? course.unavailable.map(area => ({ area: area as CourseIssue["area"], reason: "unavailable" }));
}

export type CourseLayout = { id: string; nickname: string }[];
export const nicknameLimit = 32;
export function validNickname(name: unknown): name is string {
  return typeof name === "string" && name.length <= nicknameLimit && !/[\p{C}<>]|https?:|[:=]\/\/|^AC-/iu.test(name);
}

// Validate an exact permutation of this profile's snapshot. The browser
// cannot supply classes, assignments, scores, or a new Canvas identity.
export function organize(snapshot: Snapshot, input: unknown): Snapshot | null {
  if (!Array.isArray(input) || input.length !== snapshot.courses.length || input.length > 24) return null;
  const remaining = new Map(snapshot.courses.map(c => [c.id, c]));
  const courses: Course[] = [];
  for (const entry of input) {
    if (!entry || typeof entry !== "object" || !validNickname(entry.nickname)) return null;
    const course = remaining.get(entry.id);
    if (!course) return null;
    remaining.delete(course.id);
    const copy = { ...course };
    const nick = entry.nickname.trim();
    if (nick) copy.nickname = nick;
    else delete copy.nickname;
    courses.push(copy);
  }
  return { ...snapshot, courses, organized: true };
}

export function setLocalDone(snapshot: Snapshot, courseId: unknown, id: unknown, done: unknown): Snapshot | null {
  const course = snapshot.courses.find(c => c.id === courseId);
  const target = course?.assignments.find(a => a.id === id);
  if (!target || !canMarkDone(target) || typeof done !== "boolean") return null;
  const item = { ...target };
  if (done) item.doneHere = true;
  else delete item.doneHere;
  return {
    ...snapshot, courses: snapshot.courses.map(c => c !== course ? c : {
      ...c, assignments: c.assignments.map(a => a !== target ? a : item),
    }),
  };
}
