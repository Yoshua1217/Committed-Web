import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { campusApi } from "./fixtures/academics-campus.mjs";
import { canvasHttp } from "../scripts/academics/http.mts";
import { canvasSource } from "../scripts/academics/reader.mts";
import { reconcile } from "../scripts/academics/cache.mts";
import { query } from "../scripts/academics/queries.mts";
import { agenda, estimate, outstanding, pastDue, statusOf, termEnded } from "../src/lib/academics.ts";
import { courseName, issuesFor, organize, setLocalDone } from "../src/lib/academics-courses.ts";

const now = new Date("2028-11-16T13:00:00Z");
const t = now.getTime();
const make = () => campusApi(now);
const sync = (api, request = api.request) => canvasSource(randomUUID(), request).sync(api.owner, now);
const response = (rows, link) => Response.json(rows, link ? { headers: { link } } : undefined);

test("catalog labels separate multi-word subjects, duplicate prefixes, labs, terms and entity-encoded titles", () => {
  const label = (code, title = code, term = "") => courseName({ id: "1", code, title, term });
  const [lecture, lab] = make().courses;
  const name = label(lecture.course_code, lecture.name);
  assert.equal(name.code, "ASTR 247");
  assert.equal(name.label, "ASTR 247 · LEC C9");
  assert.equal(name.title, "Dark Sky Survey Techniques");
  assert.equal(name.full, lecture.name);
  assert.equal(name.term, "Fall 2028");
  assert.equal(label(lab.name, lab.name + " - " + lab.name).section, "LAB D2");
  assert.equal(label(lab.name).title, "Ocean & Climate Modelling");
  assert.equal(label("EAR S 244 LAB D2 - Fall 2028 - " + lab.name).title, "Ocean & Climate Modelling");
  assert.equal(label("CIV E 226", "CIV E 226 LEC B2 - Winter 2030 - WATER &amp; AIR").title, "Water & Air");
  assert.equal(label("ASTR 247", "ASTR 247 LEC C9 - Fall 2028 - SKY MAPS").label, "ASTR 247 · LEC C9");
  assert.equal(label("Course 1", "Field orientation").code, "Field orientation");
  assert.equal(label("Course 1", "Untitled course").code, "Course 1");
  assert.equal(label("OTHER", "Annual review").title, "Annual review");
  assert.equal(label("X", "Forests &#38; rivers").title, "Forests & rivers");
  assert.equal(label("Trial workshop").title, "");
});

test("only genuine unfinished online work enters the planner, while other dates stay on the calendar", async () => {
  const api = make();
  const data = await sync(api);
  const course = data.courses[0];
  const item = id => course.assignments.find(a => a.id === String(id));
  assert.deepEqual(course.assignments.filter(a => outstanding(a, course, t)).map(a => a.id), ["11", "20"]);
  assert.deepEqual(course.assignments.filter(a => pastDue(a, course, t)).map(a => a.id), ["20"]);
  assert.equal(statusOf(item(12), t), "Submitted");
  assert.equal(statusOf(item(13), t), "On paper");
  assert.equal(statusOf(item(14), t), "External assessment");
  assert.equal(statusOf(item(15), t), "Graded · score unavailable");
  assert.equal(item(15).score, null);
  assert.equal(statusOf(item(16), t), "Status unavailable");
  assert.equal(item(17).score, 0);
  assert.equal(statusOf(item(17), t), "Graded");
  assert.equal(statusOf(item(18), t), "Excused");
  assert.equal(statusOf(item(19), t), "No submission");
  assert.equal(statusOf(item(20), t), "Missing");
  assert.equal(statusOf(item(21), t), "Submitted");
  assert.equal(statusOf(item(23), t), "Closed");
  assert.equal(statusOf(item(24), t), "Graded · score unavailable");
  assert.ok(estimate(course).reason);
  assert.equal(data.courses.length, 8);
  assert.ok(termEnded(data.courses[7], t));
  assert.ok(!pastDue(data.courses[7].assignments[0], data.courses[7], t));
  assert.ok(agenda([course]).some(e => e.assignment?.id === "12"));
  assert.ok(agenda([course]).some(e => e.assignment?.id === "19"));
  assert.equal(query(data, "upcoming_deadlines 7", now).length, 4);
  assert.ok(!outstanding({ ...item(11), method: undefined }, course, t));
});

test("active enrollment dates override term dates and an active second section stays visible", async () => {
  const api = make();
  api.enrollments[0].end_at = api.at(-5);
  let course = (await sync(api)).courses[0];
  assert.ok(termEnded(course, t));
  assert.ok(!course.assignments.some(a => pastDue(a, course, t)));
  api.enrollments.push({ ...api.enrollments[0], end_at: api.at(10) });
  course = (await sync(api)).courses[0];
  assert.ok(!termEnded(course, t));
  assert.ok(course.assignments.some(a => pastDue(a, course, t)));
  api.courses[3].term = null;
  course = (await sync(api)).courses[3];
  assert.equal(course.endsAt, null);
  assert.ok(!termEnded(course, t));
});

test("mixed assignment events do not resurrect submitted tasks, and unassigned items are excluded", async () => {
  const api = make();
  api.work[0].submission.assignment_visible = false;
  const data = await sync(api, async (url, init) => url.pathname.endsWith("/calendar_events") ?
    response([{ id: "assignment_12", title: "Duplicate", context_code: url.searchParams.get("context_codes[]"), start_at: api.at(1) }])
    : api.request(url, init));
  assert.equal(data.courses[0].events.length, 0);
  assert.ok(!data.courses[0].assignments.some(a => a.id === "11"));
});

test("marks survive refresh without changing scores, and revised deadlines and confirmed submissions replace them", async () => {
  const api = make();
  const data = await sync(api);
  const marked = setLocalDone(data, "701", "11", true);
  assert.equal(data.courses[0].assignments[0].doneHere, undefined);
  assert.equal(statusOf(marked.courses[0].assignments[0], t), "Done here");
  assert.equal(marked.courses[0].assignments[0].state, "open");
  assert.equal(marked.courses[0].assignments[0].score, null);
  assert.equal(query(marked, "upcoming_deadlines 7", now).length, 3);
  assert.deepEqual(setLocalDone(marked, "701", "11", false), data);
  for (const id of ["12", "17", "18", "1000"]) assert.equal(setLocalDone(data, "701", id, true), null);
  const retained = reconcile(marked, await sync(api));
  assert.equal(retained.courses[0].assignments[0].doneHere, true);
  const before = api.work[0].due_at;
  api.work[0].due_at = api.at(4);
  assert.equal(reconcile(retained, await sync(api)).courses[0].assignments[0].doneHere, undefined);
  api.work[0].due_at = before;
  api.work[0].submission.workflow_state = "submitted";
  assert.equal(reconcile(retained, await sync(api)).courses[0].assignments[0].doneHere, undefined);
});

test("only valid permutations and simple local nicknames can persist, and new courses append in Canvas order", async () => {
  const before = await sync(make());
  const rows = before.courses.map(c => ({ id: c.id, nickname: "" })).reverse();
  rows[0].nickname = "  My seminar  ";
  const next = organize(before, rows);
  assert.equal(next.courses[0].nickname, "My seminar");
  assert.equal(next.courses[0].code, before.courses[7].code);
  assert.equal(before.courses[0].id, "701");
  for (const invalid of [null, rows.slice(1), [...rows, rows[0]], [rows[1], ...rows.slice(1)],
    [{ id: "500", nickname: "" }, ...rows.slice(1)]]) assert.equal(organize(before, invalid), null);
  for (const nickname of ["AC-123", "https://outside.invalid", "Long".repeat(10), "title\u202E", "<tag>", null]) {
    assert.equal(organize(before, [{ id: rows[0].id, nickname }, ...rows.slice(1)]), null);
  }
  const incoming = await sync(make());
  incoming.courses.splice(2, 1);
  incoming.courses.unshift({ ...incoming.courses[0], id: "811" });
  const result = reconcile(next, incoming);
  assert.equal(result.courses[0].id, "708");
  assert.equal(result.courses[0].nickname, "My seminar");
  assert.equal(result.courses.at(-1).id, "811");
  assert.ok(result.courses.every(c => c.id !== "703"));
  assert.equal(organize(result, result.courses.map(c => ({ id: c.id, nickname: "" }))).courses[0].nickname, undefined);
});

test("denied Files index retains only authorized shared items with bounded checks and no silent PDF downloads", async () => {
  const api = make();
  const secret = randomUUID();
  const source = canvasSource(secret, api.request);
  const data = await source.sync(api.owner, now);
  const c = data.courses[0];
  assert.equal(issuesFor(c).find(i => i.area === "Files").reason, "forbidden");
  assert.equal(issuesFor(data.courses[7]).find(i => i.area === "Files").reason, "unavailable");
  assert.equal(c.materials.length, 6);
  assert.equal(api.calls.filter(p => p.match(/courses\/701\/files\/\d+$/)).length, 4);
  assert.equal(api.calls.some(p => p.endsWith("/download")), false);
  const [guide, denied, , redirect, fifth, syllabus] = c.materials;
  assert.equal(guide.fileId, "31");
  assert.equal(guide.moduleItemId, "60");
  assert.equal(guide.linkSource, "Module");
  assert.equal(denied.availability, "restricted");
  assert.equal(denied.fileId, null);
  assert.equal(fifth.availability, "check");
  assert.equal(syllabus.linkSource, "Syllabus");
  assert.equal(syllabus.availability, "check");
  assert.equal((await source.resolveLink(api.owner, c.id, syllabus)).type, "PDF");
  assert.equal((await source.pdf(api.owner, c.id, guide)).pages, 2);
  assert.match((await source.index(api.owner, c.id, guide)).text, /glossary/);
  await assert.rejects(source.resolveLink(api.owner, c.id, denied), { code: "invalid" });
  await assert.rejects(source.pdf(api.owner, c.id, redirect), { code: "file" });
  await assert.rejects(source.resolveLink("1", c.id, fifth), { code: "auth" });
  await assert.rejects(source.resolveLink(api.owner, "1", fifth), { code: "access" });
  assert.doesNotMatch(JSON.stringify(data), /wrap=1|https:|verifier|Authorization/);
  assert.equal(JSON.stringify(data).includes(secret), false);
});

test("empty Files index reads visible module IDs only, rejects mismatched metadata, and never visits foreign or hidden links", async () => {
  const api = make();
  api.courses[0].syllabus_body = [
    '<a href="https://outside.invalid/courses/701/files/443">Outside</a>',
    '<a href="https://canvas.ualberta.ca:8080/courses/701/files/444">Other port</a>',
    '<a href="/courses/902/files/445">Other course</a>',
    '<a href="/files/446">Ambiguous</a>',
    '<div hidden><a href="/courses/701/files/447">Hidden</a></div>',
    '<a href="/courses/701/files/31?verifier=private">Duplicate</a>',
  ].join("");
  const transform = async (url, init) => {
    if (url.pathname === "/api/v1/courses/701/files") return response([]);
    if (url.pathname.endsWith("701/modules")) {
      const modules = await (await api.request(url, init)).json();
      modules[0].items[1].content_details = { locked_for_user: true };
      modules[0].items[2].published = false;
      modules[0].items[3].hidden_for_user = true;
      modules[0].items[4].url = "https://outside.invalid/never";
      return response(modules);
    }
    return api.request(url, init);
  };
  const course = (await sync(api, transform)).courses[0];
  assert.equal(course.unavailable.includes("Files"), false);
  assert.deepEqual(course.materials.map(m => m.fileId), ["31", "35"]);
  assert.ok(!api.calls.some(p => /files\/(?:44\d|32|33|34)$/.test(p)));
  assert.doesNotMatch(JSON.stringify(course), /private|outside|verifier|Hidden/);
  for (const invalid of [{ course_id: "777" }, { id: "37" }, { context_type: "Group" }, { context_id: "702" }]) {
    await assert.rejects(sync(api, async (url, init) => url.pathname.endsWith("701/files/31") ?
      response({ ...await api.makeFile("31"), ...invalid }) : transform(url, init)), { code: "unsafe" });
  }
});

test("permission errors, token expiry and a course with no announcement posts have distinct outcomes", async () => {
  const api = make();
  const data = await sync(api);
  const [first, second, third, fourth] = data.courses;
  assert.equal(first.announcementDays, 180);
  assert.equal(first.announcements[0].posted, api.at(-39, 9));
  assert.equal(second.announcementSource, "topics");
  assert.equal(second.announcements.length, 1);
  assert.equal(third.announcements.length, 0);
  assert.equal(third.unavailable.includes("Announcements"), false);
  assert.equal(fourth.unavailable.includes("Announcements"), true);
  assert.equal(api.calls.includes("courses/704/discussion_topics"), false);
  const blocked = await sync(api, async (url, init) => url.pathname.endsWith("701/files") ?
    Response.json({}, { status: 401 }) : api.request(url, init));
  assert.equal(issuesFor(blocked.courses[0]).find(i => i.area === "Files").reason, "forbidden");
  let revoked = false;
  await assert.rejects(sync(api, async (url, init) => {
    if (url.pathname.endsWith("701/files")) revoked = true;
    if (revoked) return Response.json({}, { status: 401 });
    return api.request(url, init);
  }), { code: "auth" });
  for (const [status, reason] of [[404, "unavailable"], [422, "failed"]]) {
    const denied = await sync(api, async (url, init) => url.pathname.endsWith("announcements") ?
      Response.json({}, { status }) : api.request(url, init));
    assert.equal(issuesFor(denied.courses[0]).find(i => i.area === "Announcements").reason, reason);
  }
});

test("announcement history checks dates, owners, delayed publication, unread state, duplicate pages and missing timestamps", async () => {
  const api = make();
  const request = async (url, init) => {
    const context_code = url.searchParams.get("context_codes[]");
    if (url.pathname.endsWith("/announcements") && context_code === "course_701") {
      assert.equal(init.method, "GET");
      assert.equal(url.searchParams.get("active_only"), "true");
      assert.equal(Date.parse(url.searchParams.get("end_date")) - Date.parse(url.searchParams.get("start_date")), 180 * 86400000);
      const base = { id: 41, title: "Published", context_code, posted_at: api.at(-53), published: true };
      if (url.searchParams.get("page")) return response([
        base, { ...base, id: 42, posted_at: null, created_at: api.at(-2) },
        { ...base, id: 43, posted_at: null, delayed_post_at: api.at(-24) },
        { ...base, id: 44, delayed_post_at: api.at(1) }, { ...base, id: 45, posted_at: api.at(-184) },
        { ...base, id: 46, posted_at: null }, { ...base, id: 47, published: false },
        { ...base, id: 48, locked_for_user: true }, { ...base, id: 49, posted_at: api.at(5) },
      ]);
      const next = new URL(url);
      next.searchParams.set("page", "2");
      return response([base], "<" + next.href + ">; rel=next");
    }
    return api.request(url, init);
  };
  const c = (await sync(api, request)).courses[0];
  assert.deepEqual(c.announcements.map(a => a.id), ["42", "43", "41"]);
  assert.ok(issuesFor(c).some(i => i.reason === "undated"));
  assert.ok(issuesFor(c).some(i => i.reason === "incomplete"));
  await assert.rejects(sync(api, async (url, init) => url.pathname.endsWith("702/discussion_topics") ?
    response([{ id: 1, context_code: "course_701", posted_at: api.at(-3) }]) : api.request(url, init)), { code: "unsafe" });
});

test("announcement topic fallback cannot read discussions, follow changed filters or copy unpublished content", async () => {
  const api = make();
  const data = await sync(api, async (url, init) => {
    if (url.pathname.endsWith("702/discussion_topics")) {
      assert.equal(url.searchParams.get("only_announcements"), "true");
      assert.equal(url.searchParams.get("exclude_context_module_locked_topics"), "true");
      const base = { id: 63, title: "do not copy", posted_at: api.at(-2) };
      return response([{ ...base, is_announcement: false }, { ...base, workflow_state: "post_delayed" },
        { ...base, hidden_for_user: true }, { ...base, published: false }]);
    }
    return api.request(url, init);
  });
  assert.equal(JSON.stringify(data).includes("do not copy"), false);
  let calls = 0;
  const http = canvasHttp(randomUUID(), async url => {
    calls++;
    const changed = new URL(url);
    changed.searchParams.set("only_announcements", "false");
    return response([], "<" + changed.href + ">; rel=next");
  });
  for (const params of [{}, { only_announcements: "true" }, { only_announcements: "true", exclude_context_module_locked_topics: "true", type: "all" }]) {
    await assert.rejects(http.list("courses/701/discussion_topics", params), { code: "unsafe" });
  }
  assert.equal(calls, 0);
  await assert.rejects(http.list("courses/701/discussion_topics", {
    only_announcements: "true", exclude_context_module_locked_topics: "true",
  }), { code: "unsafe" });
  assert.equal(calls, 1);
});
