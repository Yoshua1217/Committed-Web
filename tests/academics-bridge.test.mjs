import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request as httpRequest } from "node:http";
import { test } from "node:test";
import { retention } from "../src/lib/academics.ts";
import { demoSnapshot } from "../src/lib/academics-demo.ts";
import { buildPlan } from "../src/lib/academics-grading.ts";
import { clearCache, loadCache, reconcile, saveCache } from "../scripts/academics/cache.mts";
import { mockCanvas } from "../scripts/academics/mock.mts";
import { canvasSource } from "../scripts/academics/reader.mts";
import { startBridge } from "../scripts/academics/server.mts";
import { privateNotebook } from "../scripts/academics/notebook.mts";
import { checkLocalApp } from "../scripts/academics/launcher.mts";
import { safePdfName } from "../src/lib/academics-pdf.ts";
import { sqliteStore, windowsProtect } from "../scripts/academics/sqlite.mjs";

const profile = "a".repeat(64);
const other = "b".repeat(64);
const owner = "9901";
const origin = "http://localhost:3000";
const sample = () => demoSnapshot(new Date());

async function service(t, mode = "mock", db = sqliteStore(true), source = canvasSource(randomUUID(), mockCanvas())) {
  const { code, server, inspect } = await startBridge(mode, db, source, 0);
  const address = server.address();
  assert.equal(address.address, "127.0.0.1");
  t.after(() => {
    if (server.listening) server.close();
  });
  const base = "http://127.0.0.1:" + address.port;
  async function send(path, token = code, data = path === "/pair" ? { mode } : {}, headers = {}, method = "POST") {
    const response = await fetch(base + path, {
      method, headers: {
        Origin: origin, Authorization: "Bearer " + token,
        "X-Academics-Profile": profile, "Content-Type": "application/json", ...headers,
      },
      body: method === "POST" ? JSON.stringify(data) : undefined,
    });
    const payload = response.status === 204 ? null : await response.json();
    return { status: response.status, payload, headers: response.headers };
  }
  return { send, code, server, base, inspect };
}

test("SQLite snapshot account and owner isolation, retention, explicit clearing and atomic failure", () => {
  const db = sqliteStore(true);
  try {
    const snapshot = sample();
    saveCache(db, profile, owner, snapshot);
    assert.equal(loadCache(db, other, owner), null);
    assert.throws(() => loadCache(db, profile, "500"), { code: "mismatch" });
    assert.deepEqual(loadCache(db, profile, owner).snapshot, snapshot);
    assert.equal(loadCache(db, profile, null, Date.parse(snapshot.syncedAt) + retention), null);
    assert.throws(() => saveCache(db, profile, owner, { ...snapshot, oversized: "x".repeat(13_000_000) }), { code: "cache" });
    assert.deepEqual(loadCache(db, profile, owner).snapshot, snapshot);
    db.save(other, db.load(profile));
    assert.throws(() => loadCache(db, other, owner), { code: "cache" });
    clearCache(db, other);
    assert.ok(loadCache(db, profile, owner));
    clearCache(db, profile);
    assert.equal(loadCache(db, profile, null), null);
  } finally { db.close(); }
});

test("course layout and completion controls are local, scoped, validated and restored offline", async t => {
  let calls = 0;
  const fake = mockCanvas();
  const db = sqliteStore(true);
  const { send } = await service(t, "mock", db, canvasSource(randomUUID(), async (url, init) => {
    calls++;
    return fake(url, init);
  }));
  const { session, version } = (await send("/pair")).payload;
  assert.equal(version, 2);
  const { snapshot } = (await send("/sync", session)).payload;
  const before = calls;
  const courses = snapshot.courses.map(c => ({ id: c.id, nickname: c.id === "101" ? "Code studio" : "" })).reverse();
  const cmd = { courses, syncedAt: snapshot.syncedAt };
  const mark = { syncedAt: snapshot.syncedAt, courseId: "101", id: "1001", done: true };
  for (const [path, input] of [["/organize", cmd], ["/done", mark]]) {
    assert.equal((await send(path, session, input, { "X-Academics-Profile": other })).status, 401);
    assert.equal((await send(path, session, { ...input, syncedAt: "stale" })).status, 400);
  }
  assert.equal((await send("/organize", session, { ...cmd, courses: courses.slice(1) })).status, 400);
  assert.equal((await send("/done", session, { ...mark, courseId: "102" })).status, 400);
  assert.equal((await send("/done", session, { ...mark, done: "yes" })).status, 400);
  assert.equal((await send("/organize", session, cmd)).status, 200);
  assert.equal((await send("/done", session, mark)).status, 200);
  assert.equal(calls, before);
  const synced = (await send("/sync", session)).payload.snapshot;
  assert.deepEqual(synced.courses.map(c => c.id), ["103", "102", "101"]);
  const c = synced.courses[2];
  assert.equal(c.nickname, "Code studio");
  assert.equal(c.assignments[0].doneHere, true);
  assert.equal(c.assignments[0].score, null);
  assert.equal(loadCache(db, other, owner), null);
  const reopened = sqliteStore(true);
  reopened.save(profile, db.load(profile));
  const offline = await service(t, "offline", reopened, null);
  const paired = (await offline.send("/pair")).payload;
  assert.deepEqual(paired.snapshot, synced);
  const undo = await offline.send("/done", paired.session, { ...mark, syncedAt: synced.syncedAt, done: false });
  assert.equal(undo.status, 200);
  assert.equal(undo.payload.snapshot.courses[2].assignments[0].doneHere, undefined);
});

test("one-file checks only resolve a known pending link for this snapshot under the same profile", async t => {
  const { campusApi } = await import("./fixtures/academics-campus.mjs");
  const api = campusApi();
  const { send } = await service(t, "mock", sqliteStore(true), canvasSource(randomUUID(), api.request));
  const { session } = (await send("/pair")).payload;
  const { snapshot } = (await send("/sync", session)).payload;
  const check = { courseId: "701", id: "file-35", syncedAt: snapshot.syncedAt };
  const before = api.calls.length;
  assert.equal((await send("/resolve", session, check, { "X-Academics-Profile": other })).status, 401);
  for (const input of [{ id: "file-32" }, { id: "file-31" }, { id: "file-999" }, { courseId: "708" }, { syncedAt: "stale" }]) {
    assert.equal((await send("/resolve", session, { ...check, ...input })).status, 400);
  }
  assert.equal(api.calls.length, before);
  const next = await send("/resolve", session, { ...check, linkedId: "999", url: "https://outside.invalid" });
  assert.equal(next.status, 200);
  assert.equal(next.payload.snapshot.courses[0].materials.find(f => f.id === check.id).fileId, "35");
  assert.deepEqual(api.calls.slice(before), ["users/self/profile", "users/self/enrollments", "courses/701/files/35"]);
  assert.equal((await send("/resolve", session, check)).status, 400);
});

test("downloaded PDFs require an explicit selection, valid bytes, known profile and course; duplicates preserve ink offline", async t => {
  const { samplePdf } = await import("../src/lib/academics-sample-pdf.ts");
  const db = sqliteStore(true);
  const snapshot = sample();
  saveCache(db, profile, owner, snapshot);
  const { send } = await service(t, "offline", db, null);
  const { session } = (await send("/pair")).payload;
  const bytes = Buffer.from(await samplePdf("Fictional reading.pdf"));
  const input = {
    courseId: "101", filename: "Local?reading.pdf", type: "application/pdf", pdf: bytes.toString("base64"),
    confirm: "save-private-pdf", syncedAt: snapshot.syncedAt,
  };
  assert.equal((await send("/notes/import", session, input, { "X-Academics-Profile": other })).status, 401);
  for (const override of [{ courseId: "777" }, { filename: "../escape.pdf" }, { filename: "script.js" },
    { confirm: "" }, { syncedAt: "stale" }, { type: "application/octet-stream" }, { pdf: input.pdf + "!" },
    { pdf: Buffer.from("%PDF-1.4\nmalformed").toString("base64") }, { pdf: "JVBERi0" + "A".repeat(8 * 1024 * 1024) }]) {
    assert.equal((await send("/notes/import", session, { ...input, ...override })).status, 400);
  }
  assert.equal((await send("/notes/list", session)).payload.notes.length, 0);
  const imported = (await send("/notes/import", session, input)).payload.note;
  assert.equal(imported.localCopy, true);
  assert.equal(imported.filename, "Local_reading.pdf");
  assert.equal(imported.pages, 2);
  assert.match(imported.fileId, /^local-/);
  assert.equal("digest" in imported, false);
  const key = { noteId: imported.id, page: 1 };
  const ink = [{ id: randomUUID(), kind: "text", points: [], color: "#123456", width: 18, opacity: 1,
    pressure: 1, style: "pen", order: 1, text: "Synthetic", x: 22, y: 42 }];
  assert.equal((await send("/notes/save", session, { ...key, revision: 0, objects: ink })).status, 200);
  const duplicate = (await send("/notes/import", session, { ...input, filename: "Another name.pdf" })).payload.note;
  assert.deepEqual(duplicate, imported);
  assert.deepEqual((await send("/notes/page", session, key)).payload.objects, ink);
  assert.equal((await send("/notes/import", session, { ...input, courseId: "102" })).status, 200);
  assert.equal((await send("/notes/list", session)).payload.notes.length, 2);
  assert.deepEqual((await send("/snapshot", session)).payload.snapshot, snapshot);
  assert.equal(db.readPrivate(other, imported.id), null);
});

test("Windows DPAPI protects and recovers synthetic academic data", { skip: process.platform !== "win32" }, () => {
  const bytes = Buffer.from(JSON.stringify(sample()));
  const encrypted = windowsProtect(bytes, true);
  assert.equal(encrypted.includes("CMPUT"), false);
  assert.deepEqual(windowsProtect(encrypted, false), bytes);
});

test("on-disk SQLite survives restart and retains no readable academic content", { skip: process.platform !== "win32" }, () => {
  const original = process.env.LOCALAPPDATA;
  const temporary = mkdtempSync(join(tmpdir(), "committed-academics-test-"));
  const directory = join(temporary, "Committed", "Academics");
  const database = join(directory, "canvas-v1.sqlite");
  let db;
  try {
    process.env.LOCALAPPDATA = temporary;
    const data = sample();
    db = sqliteStore(false);
    saveCache(db, profile, owner, data);
    assert.equal(db.writePrivate(profile, [
      { slot: "contents", revision: 0, data: [{ filename: "Fictional-Lecture.pdf" }] },
      { slot: "sample/1", revision: 0, data: [{ text: "PRIVATE-SYNTHETIC-ANNOTATION" }] },
    ]), "saved");
    db.close();
    db = undefined;
    const bytes = readFileSync(database);
    assert.ok(bytes.includes("SQLite format 3"));
    for (const field of ["CMPUT 201", "Valgrind", "syncedAt", "reported", "Lab 4", "Fictional-Lecture", "PRIVATE-SYNTHETIC"]) assert.ok(!bytes.includes(field));
    db = sqliteStore(false);
    assert.deepEqual(db.readPrivate(profile, "sample/1"), { revision: 1, data: [{ text: "PRIVATE-SYNTHETIC-ANNOTATION" }] });
    assert.equal(db.readPrivate(other, "sample/1"), null);
    assert.deepEqual(loadCache(db, profile, owner).snapshot, data);
    clearCache(db, profile);
    assert.equal(loadCache(db, profile, null), null);
  } finally {
    process.env.LOCALAPPDATA = original;
    db?.close();
    // Only the single synthetic database created by this test and its empty directories.
    unlinkSync(database);
    rmdirSync(directory);
    rmdirSync(join(temporary, "Committed"));
    rmdirSync(temporary);
  }
});

test("reconciliation retains local reads, resets revised posts and removes inaccessible grade history", () => {
  const before = sample();
  const next = structuredClone(before);
  before.courses[0].announcements[0].read = true;
  next.courses[0].announcements[1].body = "Revised message";
  next.courses[0].assignments[0].score = 19;
  next.courses[0].assignments[2].score = 18;
  next.courses.splice(1, 1);
  const updated = reconcile(before, next);
  assert.equal(updated.courses[0].announcements[0].read, true);
  assert.equal(updated.courses[0].announcements[1].read, false);
  assert.deepEqual(updated.changes.slice(0, 2).map(item => [item.before, item.after]), [[null, 19], [17, 18]]);
  assert.ok(updated.changes.every(item => item.courseId === "101"));
  const hidden = structuredClone(updated);
  hidden.courses[0].assignments[2].score = null;
  assert.ok(reconcile(updated, hidden).changes.every(c => c.assignmentId !== "1003"));
});

test("bridge verifies Host, exact Origin, method, route, content type and account before any Canvas call", async t => {
  let calls = 0;
  const { send, base } = await service(t, "mock", sqliteStore(true), {
    identify: async () => { calls++; return owner; },
  });
  for (const Origin of ["null", "", "https://localhost:3000", "http://localhost:3000.invalid", "https://outside.invalid", "https://yoshua1217.github.io"]) {
    const res = await send("/pair", undefined, {}, { Origin });
    assert.equal(res.status, 403);
    assert.equal(res.headers.get("access-control-allow-origin"), null);
  }
  const invalidHost = httpRequest(base + "/pair", { method: "POST", headers: { Host: "localhost", Origin: origin } });
  invalidHost.end();
  const [response] = await once(invalidHost, "response");
  assert.equal(response.statusCode, 403);
  response.resume();
  assert.equal((await send("/pair?test=1")).status, 403);
  assert.equal((await send("/pair", undefined, {}, { "X-Academics-Profile": "raw-uid" })).status, 403);
  assert.equal((await send("/pair", undefined, {}, {}, "GET")).status, 405);
  assert.equal((await send("/pair", undefined, {}, { "Content-Type": "text/plain" })).status, 400);
  assert.equal((await send("/pair", "wrong")).status, 401);
  assert.deepEqual((await send("/pair", undefined, { mode: "offline" })).payload, { error: "mode" });
  const preflight = await send("/pair", undefined, {}, { "Access-Control-Request-Method": "POST" }, "OPTIONS");
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
  assert.equal(calls, 0);
});

test("a one-use capability binds the session to account and origin and never exposes credentials", async t => {
  const secret = randomUUID();
  const db = sqliteStore(true);
  const { send, code } = await service(t, "mock", db, canvasSource(secret, mockCanvas()));
  const result = await send("/pair");
  assert.equal(result.status, 200);
  assert.equal(result.payload.snapshot, null);
  assert.match(result.headers.get("cache-control"), /no-store/);
  const session = result.payload.session;
  assert.notEqual(session, code);
  assert.equal((await send("/pair")).status, 401);
  assert.equal((await send("/snapshot", code)).status, 401);
  assert.equal((await send("/snapshot", session, {}, { Origin: "http://127.0.0.1:3000" })).status, 401);
  assert.equal((await send("/snapshot", session, {}, { "X-Academics-Profile": other })).status, 401);
  const sync = await send("/sync", session);
  assert.equal(sync.status, 200);
  assert.equal(sync.payload.snapshot.courses.length, 3);
  for (const text of [JSON.stringify(sync.payload), db.load(profile)]) {
    for (const sensitive of [secret, code, session]) assert.equal(text.includes(sensitive), false);
  }
  assert.equal((await send("/read", session, { courseId: "102", id: "21", read: true })).status, 400);
  assert.equal((await send("/read", session, { courseId: "101", id: "21", read: true })).status, 200);
  assert.equal(loadCache(db, profile, owner).snapshot.courses[0].announcements[0].read, true);
  assert.equal((await send("/index", session, { courseId: "102", id: "file-52" })).status, 400);
  const indexed = await send("/index", session, { courseId: "101", id: "file-52" });
  assert.match(indexed.payload.snapshot.courses[0].materials[1].indexed.text, /Valgrind/);
  assert.equal((await send("/forget", session, { courseId: "101", id: "file-52" })).status, 400);
  const forgotten = await send("/forget", session, { courseId: "101", id: "file-52", confirm: "forget-local-text" });
  assert.equal(forgotten.payload.snapshot.courses[0].materials[1].indexed, undefined);
  assert.equal((await send("/clear", session)).status, 400);
  assert.ok(db.load(profile));
  await send("/clear", session, { confirm: "clear-local-cache" });
  assert.equal(db.load(profile), null);
});

test("grading changes require a valid local course, snapshot, permission and explicit confirmation", async t => {
  const db = sqliteStore(true);
  const { send } = await service(t, "mock", db);
  const { session } = (await send("/pair")).payload;
  const { snapshot } = (await send("/sync", session)).payload;
  const c = snapshot.courses[0];
  const outline = JSON.parse(readFileSync(new URL("../skills/extract-syllabus-grades/references/example.json", import.meta.url), "utf8"));
  const [term, year] = c.term.split(" ");
  Object.assign(outline.course, { term, year: Number(year) });
  const plan = buildPlan(c, outline, { 1001: "labs", 1002: "shell", 1003: "labs", 1004: "indexer" });
  const input = { courseId: c.id, plan, syncedAt: snapshot.syncedAt, confirm: "apply-local-grading" };
  const before = db.load(profile);
  for (const patch of [{ courseId: "102" }, { syncedAt: "" }, { confirm: "" }, { plan: null }, { plan: { ...plan, links: [] } }]) {
    assert.equal((await send("/grading", session, { ...input, ...patch })).status, 400);
    assert.equal(db.load(profile), before);
  }
  assert.equal((await send("/grading", session, input, { "X-Academics-Profile": other })).status, 401);
  assert.equal((await send("/grading", session, input)).status, 200);
  const next = (await send("/sync", session)).payload.snapshot;
  assert.deepEqual(next.courses[0].grading, plan);
  assert.equal(next.courses[1].grading, undefined);
  assert.deepEqual(next.courses[0].assignments, c.assignments);
  const restored = await send("/grading", session, { ...input, syncedAt: next.syncedAt, plan: null, confirm: "restore-canvas" });
  assert.equal(restored.status, 200);
  assert.equal(restored.payload.snapshot.courses[0].grading, undefined);
});

test("a failed refresh cannot clobber a complete snapshot or expose raw errors", async t => {
  let fail = false;
  const secret = randomUUID();
  const mock = mockCanvas();
  const source = canvasSource(secret, async (url, init) => {
    if (fail && url.pathname.endsWith("/assignments")) return new Response(secret, { status: 401 });
    return mock(url, init);
  });
  const { send } = await service(t, "mock", sqliteStore(true), source);
  const { session } = (await send("/pair")).payload;
  const { snapshot } = (await send("/sync", session)).payload;
  fail = true;
  assert.deepEqual((await send("/sync", session)).payload, { error: "auth" });
  assert.deepEqual((await send("/snapshot", session)).payload.snapshot, snapshot);
});

test("offline mode can read only the paired cache, has no Canvas source and rejects sync", async t => {
  const db = sqliteStore(true);
  const expected = sample();
  saveCache(db, profile, owner, expected);
  const { send, inspect } = await service(t, "offline", db, null);
  assert.match(inspect("list_courses"), /Pair in Academics/);
  const { snapshot, session, mode } = (await send("/pair")).payload;
  assert.equal(mode, "offline");
  assert.deepEqual(snapshot, expected);
  assert.equal(inspect("list_courses").length, 3);
  assert.equal(inspect("get_grades 101").canvas, 88);
  assert.equal(inspect("list_assignments 102").length, 4);
  assert.equal(inspect("get_assignment 101 1001").rubric.length, 3);
  assert.equal(typeof inspect("get_assignment 102 1001"), "string");
  assert.equal(inspect("list_files 101").length, 3);
  assert.equal(inspect("list_announcements 101").length, 2);
  assert.equal(inspect("upcoming_deadlines 7").length, 4);
  assert.equal(inspect("search_material Valgrind").length, 1);
  assert.match(inspect("delete_courses"), /Unknown command/);
  assert.deepEqual((await send("/snapshot", session)).payload.snapshot, expected);
  assert.deepEqual((await send("/sync", session)).payload, { error: "offline" });
});

test("concurrent operations and idle sessions are rejected", async t => {
  const started = Promise.withResolvers();
  const complete = Promise.withResolvers();
  const { send } = await service(t, "mock", sqliteStore(true), {
    identify: async () => owner,
    async sync() { started.resolve(); await complete.promise; return sample(); },
  });
  const { session } = (await send("/pair")).payload;
  const sync = send("/sync", session);
  await started.promise;
  assert.equal((await send("/sync", session)).status, 409);
  assert.equal((await send("/clear", session, { confirm: "clear-local-cache" })).status, 409);
  complete.resolve();
  assert.equal((await sync).status, 200);
  const future = Date.now() + 31 * 60_000;
  t.mock.method(Date, "now", () => future);
  assert.equal((await send("/snapshot", session)).status, 401);
});

test("academics browser code stays independent of Canvas credentials, cloud writes and AI", () => {
  const files = ["page.tsx", "use-academics.ts", "connection.tsx", "ui.tsx", "coursework.tsx", "calendar.tsx", "library.tsx", "overview.tsx", "study-preview.tsx",
    "grading-import.tsx", "local-notebook.ts", "../notes/canvas/page.tsx", "../notes/canvas/editor.tsx"];
  for (const file of files) {
    const text = readFileSync(new URL("../src/app/dashboard/academics/" + file, import.meta.url), "utf8");
    assert.doesNotMatch(text, /localStorage|sessionStorage|access_token|dangerouslySetInnerHTML|NEXT_PUBLIC_|firebase\/|scripts\/academics|@\/lib\/[^\s"]+-service/);
  }
});

test("launcher recognizes only the local app and never follows a redirect or forwards credentials", async () => {
  const html = "<title>Committed</title> /_next/static/ dashboard/academics";
  const probe = async (url, init) => {
    assert.equal(url, "http://127.0.0.1:3000/dashboard/academics");
    assert.equal(init.redirect, "manual");
    assert.equal(init.credentials, "omit");
    assert.equal(init.headers, undefined);
    assert.equal(init.method ?? "GET", "GET");
    return new Response(html, { headers: { "Content-Type": "text/html" } });
  };
  assert.equal(await checkLocalApp(probe), "ready");
  assert.equal(await checkLocalApp(async () => Response.redirect("https://example.invalid")), "other");
  assert.equal(await checkLocalApp(async () => new Response(html)), "other");
  assert.equal(await checkLocalApp(async () => new Response("different app", { headers: { "Content-Type": "text/html" } })), "other");
  assert.equal(await checkLocalApp(async () => { throw new Error("offline", { cause: { code: "ECONNREFUSED" } }); }), "closed");
});

test("only the verified student and course can open PDFs, and reopening never replaces saved notes", async t => {
  const secret = randomUUID();
  const mock = mockCanvas();
  let downloads = 0;
  const source = canvasSource(secret, async (url, options) => {
    assert.equal(options.method, "GET");
    if (url.pathname.endsWith("/download")) {
      downloads++;
      assert.equal(new Headers(options.headers).get("authorization"), null);
    }
    return mock(url, options);
  });
  const db = sqliteStore(true);
  const { send } = await service(t, "mock", db, source);
  const { session } = (await send("/pair")).payload;
  const { snapshot } = (await send("/sync", session)).payload;
  const file = snapshot.courses[0].materials[0];
  const input = { courseId: "101", id: file.id, updated: file.updated };
  const open = data => send("/notes/open", session, data);
  assert.equal((await open({ ...input, courseId: "102" })).payload.error, "access");
  assert.equal((await open({ ...input, id: "file-52" })).payload.error, "file");
  assert.equal((await open({ ...input, updated: "" })).payload.error, "changed");
  assert.equal((await send("/notes/open", session, input, { "X-Academics-Profile": other })).status, 401);
  assert.equal(downloads, 0);
  const { note } = (await open(input)).payload;
  assert.equal(note.filename, "Pointers and arrays.pdf");
  assert.equal(note.pages, 2);
  assert.equal(note.term, snapshot.courses[0].term);
  assert.equal(note.fileId, "51");
  assert.equal(note.module, file.module);
  assert.equal(note.updated, file.updated);
  assert.equal((await open(input)).payload.note.id, note.id);
  assert.equal(downloads, 1);
  const key = { noteId: note.id, page: 1 };
  assert.equal((await send("/notes/file", session, { noteId: randomUUID() })).payload.error, "access");
  assert.equal((await send("/notes/file", session, key, { "X-Academics-Profile": other })).status, 401);
  assert.equal((await send("/notes/page", session, { ...key, page: 3 })).payload.error, "invalid");
  const pdf = await send("/notes/file", session, key);
  assert.match(pdf.headers.get("cache-control"), /no-store/);
  assert.equal(Buffer.from(pdf.payload.pdf, "base64").length, note.size);
  assert.equal(Buffer.from(pdf.payload.pdf, "base64").subarray(0, 5).toString(), "%PDF-");
  const object = { id: randomUUID(), kind: "stroke", points: [{ x: 30, y: 45, p: .5, t: 10 }],
    color: "#2155aa", width: 2, opacity: 1, pressure: .2, style: "pen", order: 1 };
  const save = (items, revision = 0) => send("/notes/save", session, { ...key, revision, objects: items });
  assert.deepEqual((await save([object])).payload, { revision: 1 });
  assert.equal((await save([])).payload.error, "conflict");
  for (const invalid of [{ kind: "image" }, { url: "https://outside.invalid/" }, { points: [] }, { color: "red" }]) {
    assert.equal((await save([{ ...object, ...invalid }], 1)).payload.error, "annotation");
  }
  const saved = { revision: 1, objects: [object] };
  assert.deepEqual((await send("/notes/page", session, key)).payload, saved);
  assert.deepEqual((await send("/notes/page", session, { ...key, page: 2 })).payload.objects, []);
  const ctx = { account: profile, owner, snapshot, source: null, beforeDownload: () => assert.fail("offline fetch") };
  const offline = privateNotebook(db);
  assert.equal((await offline("/notes/open", input, ctx)).note.id, note.id);
  assert.equal((await offline("/notes/file", key, ctx)).pdf, pdf.payload.pdf);
  assert.deepEqual(await offline("/notes/page", key, ctx), saved);
  assert.deepEqual(await offline("/notes/list", {}, { ...ctx, owner: "999" }), { notes: [] });
  await assert.rejects(offline("/notes/file", key, { ...ctx, owner: "999" }), { code: "access" });
  await assert.rejects(offline("/notes/page", key, { ...ctx, account: other }), { code: "access" });
  await assert.rejects(offline("/notes/open", input, { ...ctx, snapshot: null }), { code: "access" });
  const second = snapshot.courses[1].materials.find(f => f.type === "PDF");
  await assert.rejects(offline("/notes/open", { courseId: "102", id: second.id, updated: second.updated }, ctx), { code: "uncached" });
  assert.equal((await send("/clear", session, { confirm: "clear-local-cache" })).status, 200);
  assert.deepEqual((await send("/notes/list", session)).payload.notes, [note]);
  assert.deepEqual(await privateNotebook(db)("/notes/page", key, { ...ctx, owner: "", snapshot: null }), saved);
  assert.equal((await send("/notes/open", session, input)).payload.error, "access");
  assert.equal(downloads, 1);
  for (const value of [secret, session]) assert.ok(!JSON.stringify(db.readPrivate(profile, "contents")).includes(value));
});

test("PDF names are display-safe, and a stale transaction rolls back the entire new version", () => {
  assert.equal(safePdfName("../CON.pdf"), "_CON.pdf");
  assert.equal(safePdfName("a/Unit 2 — Original.PDF"), "Unit 2 — Original.PDF");
  assert.equal(safePdfName("c:\\other\\a:b?\u202e.pdf"), "a_b__.pdf");
  assert.ok(safePdfName("z".repeat(300)).length <= 160);
  const db = sqliteStore(true);
  try {
    assert.equal(db.writePrivate(profile, [{ slot: "doc", revision: 0, data: "first" }]), "saved");
    assert.equal(db.writePrivate(profile, [
      { slot: "contents", revision: 0, data: ["new"] },
      { slot: "doc", revision: 0, data: "replacement" },
    ]), "conflict");
    assert.equal(db.readPrivate(profile, "contents"), null);
    assert.equal(db.readPrivate(profile, "doc").data, "first");
  } finally { db.close(); }
});
