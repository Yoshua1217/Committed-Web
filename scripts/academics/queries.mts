import { agenda, dayOffset, estimate, outstanding, statusOf, type Snapshot } from "../../src/lib/academics.ts";

export const help = [
  "list_courses", "get_grades COURSE", "list_assignments [COURSE]", "get_assignment COURSE ASSIGNMENT",
  "list_announcements [COURSE]", "list_files [COURSE]", "upcoming_deadlines [DAYS]", "search_material WORDS",
  "help", "exit",
];

// A closed set of local read operations. There is no SQL input, fetch, file
// path, model call or mutation. Consume the same projection the page receives.
export function query(snapshot: Snapshot | null, input: string, now = new Date()): unknown {
  if (input.length > 256) return "Query too long.";
  const [command, ...args] = input.trim().split(/\s+/);
  if (!command || command === "help") return help;
  if (!snapshot) return "Pair in Academics and load a snapshot first.";
  const [courseId, assignmentId] = args;
  const courses = snapshot.courses.filter(c => !courseId || c.id === courseId);
  const course = courses[0];
  switch (command) {
    case "list_courses":
      return snapshot.courses.map(({ id, code, title, term }) => ({ id, code, title, term }));
    case "get_grades": {
      if (!courseId || !course) return "Select a course ID from list_courses.";
      const { value, reason } = estimate(course);
      return {
        canvas: course.reported, estimate: value, caveat: reason ?? "Unofficial. Use Bear Tracks for final grades.",
        groups: course.groups, scores: course.assignments.map(({ id, groupId, title, points, score, state, excluded }) =>
          ({ id, groupId, title, points, score, state, excluded })),
      };
    }
    case "list_assignments":
      return courses.flatMap(c => c.assignments.map(a => ({
        course: c.id, id: a.id, title: a.title, due: a.due, status: statusOf(a, now.getTime(), c),
      })));
    case "get_assignment":
      return courseId && course?.assignments.find(a => a.id === assignmentId) || "Use get_assignment COURSE ASSIGNMENT.";
    case "list_announcements":
      return courses.flatMap(c => c.announcements.map(a => ({ course: c.id, ...a })))
        .sort((a, b) => Date.parse(b.posted) - Date.parse(a.posted));
    case "list_files":
      return courses.flatMap(c => c.materials.map(m => ({
        course: c.id, id: m.id, title: m.title, type: m.type, module: m.module, indexed: !!m.indexed,
      })));
    case "upcoming_deadlines": {
      const days = Number(args[0] ?? "7");
      if (!Number.isInteger(days) || days < 1 || days > 90) return "Choose 1 to 90 days.";
      const end = dayOffset(now, days).getTime();
      return agenda(snapshot.courses).filter(e => e.assignment && outstanding(e.assignment, e.course, now.getTime()) &&
        Date.parse(e.start) >= now.getTime() && Date.parse(e.start) < end)
        .map(e => ({ course: e.course.code, title: e.title, due: e.start }));
    }
    case "search_material": {
      const phrase = args.join(" ").toLowerCase();
      if (!phrase) return "Enter words to search for.";
      const results = [];
      for (const c of snapshot.courses) {
        const entries = c.materials.map(m => ({ title: m.title, text: m.module + " " + (m.indexed?.text ?? "") }));
        if (c.syllabus) entries.push({ title: "Syllabus", text: c.syllabus });
        for (const { title, text } of entries) {
          const full = title + " " + text;
          const at = full.toLowerCase().indexOf(phrase);
          if (at >= 0) results.push({ course: c.code, title, excerpt: full.slice(Math.max(0, at - 45), at + 110) });
          if (results.length === 30) return results;
        }
      }
      return results;
    }
    default:
      return "Unknown command. Use help.";
  }
}
