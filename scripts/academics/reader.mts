import { parse } from "node-html-parser";
import { indexLimit, type Assignment, type Course, type Material, type Snapshot } from "../../src/lib/academics.ts";
import { extractText, pdfPages } from "./extract.mts";
import { canvasHttp, LocalError, row, type JsonRow } from "./http.mts";

type Http = ReturnType<typeof canvasHttp>;

function id(value: unknown) {
  if ((typeof value !== "string" && !Number.isSafeInteger(value)) || !/^[1-9]\d{0,19}$/.test(String(value))) {
    throw new LocalError("invalid");
  }
  return String(value);
}

function num(value: unknown) {
  if (typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value)) value = Number(value);
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function iso(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT/.test(value) || !Number.isFinite(Date.parse(value))) return null;
  return new Date(value).toISOString();
}

function text(value: unknown, limit = 300) {
  if (typeof value !== "string") return "";
  // Do not retain URLs (including file verifiers), machine control characters or bidi overrides.
  return value.replace(/https?:\/\/\S+/gi, "[link]").replace(/(?:access_token|verifier|signature)=[^\s&]+/gi, "[redacted]")
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, limit);
}

function plain(html: unknown, limit = 8000) {
  if (typeof html !== "string" || !html) return "";
  try {
    const root = parse(html.slice(0, 100000));
    for (const node of root.querySelectorAll("script,style,noscript,iframe,svg,object,template")) node.remove();
    return root.structuredText.split(/\n+/).map(line => text(line, limit)).filter(Boolean).join("\n").slice(0, limit);
  } catch {
    return "";
  }
}

function unique<T extends { id: string }>(items: T[]) {
  return Array.from(new Map(items.map(item => [item.id, item])).values());
}

function visible(record: JsonRow) {
  return record.published !== false && record.hidden_for_user !== true && record.locked_for_user !== true &&
    record.workflow_state !== "deleted" && record.workflow_state !== "unpublished";
}

function assignment(record: JsonRow, owner: string): Assignment {
  const sub = record.submission ? row(record.submission) : null;
  const key = id(record.id);
  if (sub && (id(sub.user_id) !== owner || id(sub.assignment_id) !== key)) throw new LocalError("unsafe");
  const submitted = iso(sub?.submitted_at);
  const excused = sub?.excused === true;
  // Only an explicitly posted score is eligible. No unposted grade fields.
  const score = !excused && iso(sub?.posted_at) && sub?.workflow_state === "graded" ? num(sub.score) : null;
  const state = excused ? "excused" : score !== null ? "graded" :
    sub?.missing === true ? "missing" :
    submitted || sub?.workflow_state === "submitted" || sub?.workflow_state === "pending_review" ? "submitted" :
    sub?.workflow_state === "unsubmitted" ? "open" : "unknown";
  const locked = record.locked_for_user === true;
  return {
    id: key, groupId: id(record.assignment_group_id), title: text(record.name) || "Untitled assignment",
    description: locked ? "" : plain(record.description), due: iso(record.due_at), points: num(record.points_possible),
    score, state, submitted, late: sub?.late === true,
    excluded: record.omit_from_final_grade === true || record.grading_type === "not_graded",
    gradingType: text(record.grading_type),
    rubric: !locked && Array.isArray(record.rubric) ? record.rubric.slice(0, 50).map(row).map(r => ({
      title: text(r.description), points: num(r.points),
    })) : [],
  };
}

function fileType(file: JsonRow) {
  const mime = text(file["content-type"]).toLowerCase();
  if (mime === "application/pdf") return "PDF";
  if (mime === "text/plain") return "Text";
  if (/spreadsheet|excel|csv/.test(mime)) return "Spreadsheet";
  if (/presentation|powerpoint/.test(mime)) return "Slides";
  if (/word|document/.test(mime)) return "Document";
  if (mime.startsWith("image/")) return "Image";
  if (mime.startsWith("video/")) return "Video";
  return "File";
}

async function materials(course: Course, list: Http["list"]) {
  const prefix = `courses/${course.id}/`;
  const files = new Map<string, Material>();
  for (const f of await list(prefix + "files")) {
    if (!visible(f) || f.hidden === true || f.locked === true) continue;
    if (f.course_id != null && id(f.course_id) !== course.id) throw new LocalError("unsafe");
    const key = id(f.id);
    files.set(key, {
      id: "file-" + key, fileId: key, title: text(f.display_name) || text(f.filename) || "Untitled file",
      ...(fileType(f) === "PDF" && text(f.filename) ? { filename: text(f.filename) } : {}),
      type: fileType(f), module: "", updated: iso(f.updated_at), size: num(f.size),
    });
  }
  const items: Material[] = [];
  const modules = await list(prefix + "modules", { "include[]": ["items", "content_details"] });
  for (const m of modules) {
    if (!visible(m) || m.state === "locked") continue;
    if (m.course_id != null && id(m.course_id) !== course.id) throw new LocalError("unsafe");
    const moduleId = id(m.id);
    let entries = Array.isArray(m.items) ? m.items.map(row) : [];
    // Canvas may omit items for large modules. Rebuild the safe course path,
    // never follow items_url or an item's external_url.
    if (!Array.isArray(m.items) || entries.length < (num(m.items_count) ?? 0)) {
      entries = await list(prefix + "modules/" + moduleId + "/items", { "include[]": "content_details" });
    }
    const moduleName = text(m.name) || "Untitled module";
    for (const item of entries) {
      if (!visible(item) || (item.content_details && !visible(row(item.content_details)))) continue;
      if (id(item.module_id) !== moduleId) throw new LocalError("unsafe");
      if (item.type === "File") {
        const file = files.get(id(item.content_id));
        if (file && !file.module) file.module = moduleName;
      } else if (["Page", "Assignment", "Quiz", "Discussion", "ExternalUrl", "ExternalTool"].includes(String(item.type))) {
        items.push({
          id: "item-" + id(item.id), title: text(item.title) || "Untitled item", module: moduleName,
          type: /^(ExternalUrl|ExternalTool)$/.test(String(item.type)) ? "Link" : text(item.type),
          fileId: null, size: null, updated: null,
        });
      }
    }
  }
  return unique([...files.values(), ...items]);
}

async function readCourse(http: Http, raw: JsonRow, enrollments: JsonRow[], owner: string, now: Date) {
  const courseId = id(raw.id);
  const prefix = `courses/${courseId}/`;
  const context = "course_" + courseId;
  const scores = new Set(enrollments.map(e => e.grades ? num(row(e.grades).current_score) : null));
  const periods = (Array.isArray(raw.grading_periods) && raw.grading_periods.length > 0) ||
    enrollments.some(e => e.has_grading_periods === true) ||
    (Array.isArray(raw.enrollments) && raw.enrollments.some(e => row(e).has_grading_periods === true));
  const hidden = raw.hide_final_grades === true;
  const unknownPolicy = raw.hide_final_grades !== false && ![...scores].some(score => score !== null);
  const course: Course = {
    id: courseId, code: text(raw.course_code) || "Course " + courseId, title: text(raw.name) || "Untitled course",
    term: raw.term ? text(row(raw.term).name) : "", syllabus: plain(raw.syllabus_body, 24000),
    weighted: typeof raw.apply_assignment_group_weights === "boolean" ? raw.apply_assignment_group_weights : null,
    reported: hidden || scores.size !== 1 ? null : [...scores][0],
    gradeCaution: hidden ? "The course hides grade totals." :
      unknownPolicy ? "Canvas has not confirmed that totals are visible." :
      scores.size > 1 ? "Canvas returned different totals for your sections." :
      periods ? "This course has multiple grading periods." : null,
    assignments: [], groups: [], materials: [], announcements: [], events: [], unavailable: [],
  };
  // Optional tabs may be disabled independently. Never convert a network,
  // authentication, pagination or ownership error into an empty successful sync.
  const list: Http["list"] = async (path, params) => {
    try {
      return await http.list(path, params);
    } catch (e) {
      if (!(e instanceof LocalError) || e.code !== "access") throw e;
      const name = path.endsWith("assignments") ? "Assignments" : path.endsWith("assignment_groups") ? "Groups" :
        path.endsWith("files") ? "Files" : path === "announcements" ? "Announcements" :
        path === "calendar_events" ? "Events" : "Modules";
      if (!course.unavailable.includes(name)) course.unavailable.push(name);
      return [];
    }
  };
  course.groups = unique((await list(prefix + "assignment_groups")).map(group => {
    if (group.course_id != null && id(group.course_id) !== courseId) throw new LocalError("unsafe");
    const rules = group.rules ? row(group.rules) : {};
    const specialRules = Object.values(rules).some(v => Array.isArray(v) ? v.length > 0 : Boolean(v) && v !== "0");
    return { id: id(group.id), name: text(group.name), weight: num(group.group_weight), specialRules };
  }));
  course.assignments = unique((await list(prefix + "assignments", { "include[]": "submission" }))
    .filter(a => a.published !== false && a.workflow_state !== "deleted")
    .map(a => {
      if (id(a.course_id) !== courseId) throw new LocalError("unsafe");
      return assignment(a, owner);
    }));
  course.materials = await materials(course, list);
  const date = (offset: number) => new Date(now.getTime() + offset * 86400000).toISOString().slice(0, 10);
  const announcements = await list("announcements", {
    "context_codes[]": context, active_only: "true", start_date: date(-28), end_date: date(1),
  });
  for (const a of announcements) {
    if (a.context_code !== context) throw new LocalError("unsafe");
    const posted = iso(a.posted_at);
    if (!posted || Date.parse(posted) > now.getTime() || !visible(a)) continue;
    course.announcements.push({
      id: id(a.id), title: text(a.title) || "Announcement", body: plain(a.message), posted, read: false,
    });
  }
  course.announcements = unique(course.announcements);
  const events = await list("calendar_events", {
    type: "event", "context_codes[]": context, start_date: date(-30), end_date: date(90),
  });
  for (const e of events) {
    if (e.context_code !== context && !(e.effective_context_code === context && /^course_section_\d+$/.test(String(e.context_code)))) {
      throw new LocalError("unsafe");
    }
    const start = iso(e.start_at);
    if (!start || e.hidden === true || !visible(e)) continue;
    const allDay = e.all_day === true && /^\d{4}-\d\d-\d\d$/.test(String(e.all_day_date)) ? String(e.all_day_date) : null;
    course.events.push({
      id: id(e.id), title: text(e.title) || "Course event", start, end: iso(e.end_at), allDay, location: text(e.location_name),
    });
  }
  course.events = unique(course.events);
  return course;
}

async function activeEnrollments(http: Http, owner: string) {
  if (id((await http.profile()).id) !== owner) throw new LocalError("auth");
  const enrolled = await http.list("users/self/enrollments", { "type[]": "StudentEnrollment", "state[]": "active" });
  const mine = new Map<string, JsonRow[]>();
  for (const e of enrolled) {
    if (id(e.user_id) !== owner || e.type !== "StudentEnrollment" || e.enrollment_state !== "active") continue;
    const key = id(e.course_id);
    mine.set(key, [...(mine.get(key) ?? []), e]);
  }
  return mine;
}

export function canvasSource(secret: string, request: typeof fetch = fetch) {
  async function fetchMaterial(owner: string, courseId: string, material: Material) {
    const limit = indexLimit(material);
    if (!limit || !material.fileId || !material.size || material.size > limit) throw new LocalError("file");
    const http = canvasHttp(secret, request);
    if (!(await activeEnrollments(http, owner)).has(courseId)) throw new LocalError("access");
    const f = await http.metadata(courseId, material.fileId);
    if (!visible(f) || f.hidden === true || f.locked === true || id(f.id) !== material.fileId ||
        (f.course_id != null && id(f.course_id) !== courseId)) throw new LocalError("access");
    const mime = material.type === "PDF" ? "application/pdf" : "text/plain";
    if (f["content-type"] !== mime || num(f.size) !== material.size || (material.filename && material.filename !== text(f.filename)) ||
        iso(f.updated_at) !== material.updated || (text(f.display_name) || text(f.filename)) !== material.title) {
      throw new LocalError("changed");
    }
    const bytes = await http.download(f.url, courseId, material.fileId, mime, material.size);
    return { bytes, mime };
  }
  return {
    identify: async () => id((await canvasHttp(secret, request).profile()).id),
    async pdf(owner: string, courseId: string, material: Material) {
      if (material.type !== "PDF") throw new LocalError("file");
      const { bytes } = await fetchMaterial(owner, courseId, material);
      return { bytes, pages: await pdfPages(bytes) };
    },
    async index(owner: string, courseId: string, material: Material) {
      const { bytes, mime } = await fetchMaterial(owner, courseId, material);
      const result = await extractText(bytes, mime);
      const content = text(result.text, 80000);
      if (!content || content.includes(secret)) throw new LocalError("extraction");
      return { text: content, truncated: result.truncated, at: new Date().toISOString() };
    },
    async sync(owner: string, now = new Date()): Promise<Snapshot> {
      const http = canvasHttp(secret, request);
      const mine = await activeEnrollments(http, owner);
      const listed = await http.list("courses", {
        enrollment_type: "student", enrollment_state: "active", "include[]": ["term", "syllabus_body", "total_scores"],
      });
      const courses: Course[] = [];
      const seen = new Set<string>();
      for (const c of listed) {
        const key = id(c.id);
        const enrollments = mine.get(key);
        if (!enrollments || seen.has(key) || (c.workflow_state && c.workflow_state !== "available")) continue;
        if (seen.size >= 24) throw new LocalError("bounds");
        seen.add(key);
        courses.push(await readCourse(http, c, enrollments, owner, now));
      }
      const snapshot = { syncedAt: now.toISOString(), courses, changes: [] };
      if (JSON.stringify(snapshot).includes(secret)) throw new LocalError("unsafe");
      return snapshot;
    },
  };
}
