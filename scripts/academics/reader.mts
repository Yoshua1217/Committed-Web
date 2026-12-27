import { parse } from "node-html-parser";
import { indexLimit, type Assignment, type Course, type CourseArea, type CourseIssue, type Material, type Snapshot } from "../../src/lib/academics.ts";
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
    for (const node of root.querySelectorAll('script,style,noscript,iframe,svg,object,template,[hidden],[aria-hidden="true"]')) node.remove();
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

function assignment(record: JsonRow, owner: string, now: Date): Assignment | null {
  const sub = record.submission ? row(record.submission) : null;
  const key = id(record.id);
  if (sub && (id(sub.user_id) !== owner || id(sub.assignment_id) !== key)) throw new LocalError("unsafe");
  if (sub?.assignment_visible === false || record.hidden_for_user === true) return null;
  const types = Array.isArray(record.submission_types) ? record.submission_types : [];
  const online = types.some(t => ["online_upload", "online_text_entry", "online_url", "online_quiz",
    "media_recording", "discussion_topic", "student_annotation", "online_submission"].includes(t));
  const method: Assignment["method"] = online ? "online" : types.includes("on_paper") ? "paper" :
    types.includes("external_tool") ? "external" : types.includes("none") || types.includes("not_graded") ? "none" : "unknown";
  const submitted = iso(sub?.submitted_at);
  const excused = sub?.excused === true;
  // A grade may be withheld or non-numeric. Its existence can settle a task,
  // but neither a hidden score nor another student's activity is projected.
  const score = !excused && iso(sub?.posted_at) && sub?.workflow_state === "graded" ? num(sub.score) : null;
  const submittedState = submitted || sub?.workflow_state === "submitted" || sub?.workflow_state === "pending_review";
  const state = excused ? "excused" : sub?.workflow_state === "graded" ? "graded" :
    submittedState ? "submitted" : iso(sub?.graded_at) ? "graded" :
    // Conflicting attempt/score metadata is not proof of an unfinished task.
    (num(sub?.attempt) ?? 0) > 0 || sub?.score != null || sub?.grade != null ? "unknown" :
    sub?.missing === true ? "missing" : sub?.workflow_state === "unsubmitted" ? "open" : "unknown";
  const locked = record.locked_for_user === true;
  const unlock = iso(record.unlock_at);
  const lock = iso(record.lock_at);
  const closed = !!(lock && Date.parse(lock) <= now.getTime()) || (locked && (!unlock || Date.parse(unlock) <= now.getTime()));
  return {
    id: key, groupId: id(record.assignment_group_id), title: text(record.name) || "Untitled assignment",
    description: locked ? "" : plain(record.description), due: iso(record.due_at), points: num(record.points_possible),
    score, state, submitted, method, closed, late: sub?.late === true,
    excluded: record.omit_from_final_grade === true || record.grading_type === "not_graded",
    gradingType: text(record.grading_type),
    rubric: !locked && Array.isArray(record.rubric) ? record.rubric.slice(0, 50).map(row).map(r => ({
      title: text(r.description), points: num(r.points),
    })) : [],
  };
}

function issue(course: Course, area: CourseArea, reason: CourseIssue["reason"]) {
  const issues = course.issues ??= [];
  const previous = issues.find(x => x.area === area && x.reason === reason);
  if (previous) previous.count = (previous.count ?? 1) + 1;
  else issues.push({ area, reason });
}

function dates(raw: JsonRow, enrollments: JsonRow[]) {
  const term = raw.term ? row(raw.term) : {};
  function boundary(key: "start_at" | "end_at") {
    // A student can have several sections. Use their union, falling back to
    // a course/term boundary for any open-ended section.
    const course = iso(raw[key]);
    const fallback = raw.restrict_enrollments_to_course_dates === false ? iso(term[key]) ?? course : course ?? iso(term[key]);
    const all = enrollments.map(e => iso(e[key]) ?? fallback);
    if (all.some(v => !v)) return null;
    return all.sort()[key === "start_at" ? 0 : all.length - 1] ?? null;
  }
  return { startsAt: boundary("start_at"), endsAt: boundary("end_at") };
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

function fileVisible(file: JsonRow) {
  return visible(file) && file.hidden !== true && file.locked !== true;
}

function projectFile(courseId: string, file: JsonRow, expected?: string): Material | null {
  if (file.course_id != null && id(file.course_id) !== courseId) throw new LocalError("unsafe");
  if (file.context_type != null && file.context_type !== "Course") throw new LocalError("unsafe");
  if (file.context_id != null && id(file.context_id) !== courseId) throw new LocalError("unsafe");
  const key = id(file.id);
  if (expected && key !== expected) throw new LocalError("unsafe");
  if (!fileVisible(file)) return null;
  const type = fileType(file);
  return {
    id: "file-" + key, fileId: key, title: text(file.display_name) || text(file.filename) || "Untitled file",
    ...(type === "PDF" && text(file.filename) ? { filename: text(file.filename) } : {}),
    type, module: "", updated: iso(file.updated_at), size: num(file.size),
  };
}

function syllabusFiles(body: unknown, courseId: string) {
  const results = new Map<string, string>();
  if (typeof body !== "string" || !body) return results;
  const origin = "https://canvas.ualberta.ca";
  try {
    const root = parse(body.slice(0, 100000));
    for (const node of root.querySelectorAll('script,style,noscript,iframe,svg,object,template,[hidden],[aria-hidden="true"]')) node.remove();
    for (const link of root.querySelectorAll("a[href]")) {
      if (results.size >= 80) break;
      const href = link.getAttribute("href");
      if (!href || href.length > 4096 || !/^(?:https:\/\/|\/(?!\/))/i.test(href) || !URL.canParse(href, origin)) continue;
      const url = new URL(href, origin);
      if (url.origin !== origin || url.username || url.password || url.hash) continue;
      // Extract an ID from a course-owned file path only. Never request or
      // store the actual href, verifier, text fragment or API endpoint.
      const found = url.pathname.match(/^\/(?:api\/v1\/)?courses\/(\d+)\/files\/([1-9]\d{0,19})(?:\/(?:download|preview))?\/?$/);
      if (!found || found[1] !== courseId) continue;
      results.set(found[2], text(link.text) || "Syllabus attachment");
    }
  } catch { /* A malformed syllabus never authorizes an extra request. */ }
  return results;
}

async function checkedLink(http: Http, courseId: string, link: Material, owner: string): Promise<Material> {
  if (!link.linkedId || link.availability !== "check" || !link.linkSource) throw new LocalError("invalid");
  const { linkedId, module, moduleItemId, linkSource } = link;
  try {
    const file = projectFile(courseId, await http.metadata(courseId, linkedId), linkedId);
    if (file) return { ...file, module, moduleItemId, linkSource };
  } catch (error) {
    if (!(error instanceof LocalError) || !await denied(http, error, owner)) throw error;
    if (error.status === 404) return { ...link, availability: "unavailable" };
  }
  return { ...link, availability: "restricted" };
}

type Extras = { remaining: number; reserve: number };
async function materials(course: Course, list: Http["list"], http: Http, syllabus: unknown, budget: Extras, owner: string) {
  const prefix = `courses/${course.id}/`;
  const files = new Map<string, Material>();
  const blocked = new Set<string>();
  for (const f of await list(prefix + "files")) {
    const file = projectFile(course.id, f);
    const key = id(f.id);
    if (!file) { blocked.add(key); files.delete(key); }
    else if (!blocked.has(key)) files.set(key, file);
  }

  function addLink(key: string, title: string, module: string, moduleItemId?: string) {
    if (blocked.has(key)) return;
    const existing = files.get(key);
    if (existing) {
      if (!existing.module) {
        existing.module = module;
        existing.moduleItemId = moduleItemId;
      }
      return;
    }
    files.set(key, {
      id: "file-" + key, fileId: null, linkedId: key, availability: "check", module, moduleItemId,
      title, type: "File link", linkSource: moduleItemId ? "Module" : "Syllabus", size: null, updated: null,
    });
  }

  const items: Material[] = [];
  const modules = await list(prefix + "modules", { "include[]": ["items", "content_details"] });
  for (const m of modules) {
    if (!visible(m) || m.state === "locked") continue;
    if (m.course_id != null && id(m.course_id) !== course.id) throw new LocalError("unsafe");
    const moduleId = id(m.id);
    let entries = Array.isArray(m.items) ? m.items.map(row) : [];
    // Never follow items_url, external_url or module API URLs from a response.
    if (!Array.isArray(m.items) || entries.length < (num(m.items_count) ?? 0)) {
      entries = await list(prefix + "modules/" + moduleId + "/items", { "include[]": "content_details" });
      if (entries.length < (num(m.items_count) ?? 0)) issue(course, "Modules", "partial");
    }
    const moduleName = text(m.name) || "Untitled module";
    for (const item of entries) {
      if (!visible(item) || (item.content_details && !visible(row(item.content_details)))) continue;
      if (id(item.module_id) !== moduleId || (item.course_id != null && id(item.course_id) !== course.id)) throw new LocalError("unsafe");
      const moduleItemId = id(item.id);
      if (item.type === "File" && item.content_id != null) {
        addLink(id(item.content_id), text(item.title) || "Module attachment", moduleName, moduleItemId);
      } else if (["Page", "Assignment", "Quiz", "Discussion", "ExternalUrl", "ExternalTool", "File"].includes(String(item.type))) {
        items.push({
          id: "item-" + moduleItemId, moduleItemId, title: text(item.title) || "Untitled item", module: moduleName,
          type: /^(ExternalUrl|ExternalTool|File)$/.test(String(item.type)) ? "Link" : text(item.type),
          fileId: null, size: null, updated: null,
        });
      }
    }
  }
  for (const [key, title] of syllabusFiles(syllabus, course.id)) addLink(key, title, "Syllabus");

  // Keep the full list even when there are hundreds of explicitly shared
  // module links. Resolve a bounded sample, then let the student choose.
  let checks = 0;
  const candidates = [...files.values()].filter(file => file.availability === "check");
  candidates.sort((a, b) => Number(/\.pdf$/i.test(b.title)) - Number(/\.pdf$/i.test(a.title)));
  for (const link of candidates) {
    if (checks >= 4 || budget.remaining <= 0 || !http.roomForExtra(budget.reserve)) break;
    const file = await checkedLink(http, course.id, link, owner);
    files.set(link.linkedId!, file);
    if (file.availability) issue(course, "Linked files", "restricted");
    checks++;
    budget.remaining--;
  }
  return unique([...files.values(), ...items]);
}

const noticeDays = 180;
async function announcements(course: Course, list: Http["list"], now: Date) {
  const context = "course_" + course.id;
  const oldest = now.getTime() - noticeDays * 86400000;
  const isoTime = (time: number) => new Date(time).toISOString().replace(/\.\d{3}Z$/, "Z");
  course.announcementDays = noticeDays;
  course.announcementSource = "feed";
  let posts = await list("announcements", {
    "context_codes[]": context, active_only: "true", start_date: isoTime(oldest), end_date: isoTime(now.getTime()),
  });
  // An explicitly empty authorized response can also be checked against
  // the course's announcement-only topic list. Never retry a denial through it.
  const topics = posts.length === 0 && !course.unavailable.includes("Announcements");
  if (topics) {
    course.announcementSource = "topics";
    posts = await list("courses/" + course.id + "/discussion_topics", {
      only_announcements: "true", exclude_context_module_locked_topics: "true",
    });
  }
  for (const a of posts) {
    if ((!topics || a.context_code != null) && a.context_code !== context) throw new LocalError("unsafe");
    if ((a.course_id != null && id(a.course_id) !== course.id) ||
        (a.context_id != null && id(a.context_id) !== course.id) ||
        (a.context_type != null && a.context_type !== "Course")) throw new LocalError("unsafe");
    if (a.is_announcement === false || a.workflow_state === "post_delayed" || a.published === false ||
        a.workflow_state === "unpublished" || a.workflow_state === "deleted") continue;
    const delayed = iso(a.delayed_post_at);
    const unlock = iso(a.unlock_at);
    if ((delayed && Date.parse(delayed) > now.getTime()) || (unlock && Date.parse(unlock) > now.getTime())) continue;
    if (!visible(a)) {
      issue(course, "Announcements", "incomplete");
      continue;
    }
    const posted = iso(a.posted_at) ?? delayed ?? (a.published === true || a.workflow_state === "active" ? iso(a.created_at) : null);
    if (!posted) {
      issue(course, "Announcements", "undated");
      continue;
    }
    if (Date.parse(posted) < oldest || Date.parse(posted) > now.getTime()) continue;
    course.announcements.push({
      id: id(a.id), title: text(a.title) || "Announcement", body: plain(a.message), posted, read: false,
    });
  }
  course.announcements = unique(course.announcements).sort((a, b) => Date.parse(b.posted) - Date.parse(a.posted));
}

async function denied(http: Http, error: unknown, owner: string) {
  if (!(error instanceof LocalError)) return false;
  if (error.code === "access") return true;
  // Some installations use 401 for a disabled resource. Distinguish it
  // from a revoked credential by verifying the same account again.
  if (error.code === "auth" && error.status === 401) {
    if (id((await http.profile()).id) !== owner) throw new LocalError("auth");
    return true;
  }
  return false;
}

async function readCourse(http: Http, raw: JsonRow, enrollments: JsonRow[], owner: string, now: Date, budget: Extras) {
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
    ...dates(raw, enrollments), issues: [], id: courseId, code: text(raw.course_code) || "Course " + courseId, title: text(raw.name) || "Untitled course",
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
      if (!(e instanceof LocalError)) throw e;
      const area: CourseArea = path.endsWith("assignments") ? "Assignments" : path.endsWith("assignment_groups") ? "Groups" :
        path.endsWith("files") ? "Files" : path === "announcements" || path.endsWith("discussion_topics") ? "Announcements" :
        path === "calendar_events" ? "Events" : "Modules";
      if (e.code === "auth" && !["Files", "Modules", "Announcements"].includes(area)) throw e;
      if (await denied(http, e, owner)) {
        issue(course, area, e.status === 404 ? "unavailable" : "forbidden");
      } else if (e.code === "invalid" && [400, 422].includes(e.status ?? 0)) {
        issue(course, area, "failed");
      } else {
        if (e.code === "offline" && area === "Announcements") throw new LocalError("announcementSync");
        if (e.code === "offline" && (area === "Files" || area === "Modules")) throw new LocalError("fileSync");
        throw e;
      }
      if (!course.unavailable.includes(area)) course.unavailable.push(area);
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
      return assignment(a, owner, now);
    }).filter((a): a is Assignment => a !== null));
  course.materials = await materials(course, list, http, raw.syllabus_body, budget, owner);
  await announcements(course, list, now);
  const date = (offset: number) => new Date(now.getTime() + offset * 86400000).toISOString().slice(0, 10);
  const events = await list("calendar_events", {
    type: "event", "context_codes[]": context, start_date: date(-30), end_date: date(90),
  });
  for (const e of events) {
    if (e.context_code !== context && !(e.effective_context_code === context && /^course_section_\d+$/.test(String(e.context_code)))) {
      throw new LocalError("unsafe");
    }
    // Canvas represents assignment events separately. The assignments
    // endpoint is authoritative for their due date and completion status.
    if (/^assignment_\d+$/.test(String(e.id)) || e.type === "assignment" || e.assignment_id != null || e.assignment != null) continue;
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
    if (id(f.id) !== material.fileId || (f.course_id != null && id(f.course_id) !== courseId) ||
        !projectFile(courseId, f, material.fileId)) throw new LocalError("access");
    const mime = material.type === "PDF" ? "application/pdf" : "text/plain";
    if (text(f["content-type"]).toLowerCase() !== mime || num(f.size) !== material.size || (material.filename && material.filename !== text(f.filename)) ||
        iso(f.updated_at) !== material.updated || (text(f.display_name) || text(f.filename)) !== material.title) {
      throw new LocalError("changed");
    }
    const bytes = await http.download(f.url, courseId, material.fileId, mime, material.size);
    return { bytes, mime };
  }
  return {
    identify: async () => id((await canvasHttp(secret, request).profile()).id),
    async resolveLink(owner: string, courseId: string, material: Material) {
      const http = canvasHttp(secret, request);
      if (!(await activeEnrollments(http, owner)).has(courseId)) throw new LocalError("access");
      return checkedLink(http, courseId, material, owner);
    },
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
      const budget = { remaining: 32, reserve: 0 };
      for (const c of listed) {
        const key = id(c.id);
        const enrollments = mine.get(key);
        if (!enrollments || seen.has(key) || (c.workflow_state && c.workflow_state !== "available")) continue;
        if (seen.size >= 24) throw new LocalError("bounds");
        seen.add(key);
        budget.reserve = (Math.min(mine.size, 24) - seen.size) * 8 + 6;
        courses.push(await readCourse(http, c, enrollments, owner, now, budget));
      }
      const snapshot = { syncedAt: now.toISOString(), courses, changes: [] };
      if (JSON.stringify(snapshot).includes(secret)) throw new LocalError("unsafe");
      return snapshot;
    },
  };
}
