import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { canvasHttp, LocalError } from "../scripts/academics/http.mts";
import { canvasSource } from "../scripts/academics/reader.mts";
import { mockCanvas } from "../scripts/academics/mock.mts";

const secret = randomUUID();
const host = "https://canvas.ualberta.ca";
const now = new Date("2026-10-24T18:00:00Z");
const noWait = async () => {};
const failed = code => err => err instanceof LocalError && err.code === code && !String(err).includes(secret);
const response = (data, link) => Response.json(data, { headers: link ? { Link: link } : {} });

test("all mock sync requests are bounded authenticated GETs to the exact institution and project only allowlisted fields", async () => {
  const mock = mockCanvas(now);
  const requests = [];
  const source = canvasSource(secret, async (url, options) => {
    requests.push({ url, ...options });
    return mock(url, options);
  });
  const owner = await source.identify();
  const data = await source.sync(owner, now);
  assert.equal(data.courses.length, 3);
  assert.equal(data.courses[0].reported, 88);
  assert.equal(data.courses[0].assignments[0].rubric.length, 3);
  assert.equal(data.courses[0].materials[0].module, "Unit 4 · Memory");
  assert.equal(data.courses[0].announcements.length, 2);
  assert.equal(data.courses[0].events.length, 1);
  assert.equal(data.courses[2].groups[0].specialRules, true);
  assert.ok(requests.length >= 20);
  for (const r of requests) {
    assert.equal(r.method, "GET");
    assert.equal(r.body, undefined);
    assert.equal(r.credentials, "omit");
    assert.equal(r.redirect, "manual");
    assert.ok(r.signal instanceof AbortSignal);
    assert.equal(r.url.origin, host);
    assert.ok(r.url.pathname.startsWith("/api/v1/"));
    assert.ok(!r.url.href.includes(secret));
    assert.equal(r.headers.Authorization, "Bearer " + secret);
    assert.equal(r.headers.Accept, "application/json+canvas-string-ids");
  }
  assert.doesNotMatch(JSON.stringify(data), /Authorization|user_id|9901|external_url|access_token|verifier/);
  assert.ok(!JSON.stringify(data).includes(secret));
});

test("Link pagination preserves opaque cursor, includes and course context with no duplicate fetch", async () => {
  const visited = [];
  const http = canvasHttp(secret, async url => {
    visited.push(url.href);
    if (visited.length === 1) {
      const next = new URL(url);
      next.searchParams.set("page", "opaque,bookmark+/=");
      return response([{ id: 1 }], `<${url}>; rel="current", <${next}>; rel="next", <${next}>; rel="last"`);
    }
    return response([{ id: 2 }]);
  });
  const data = await http.list("courses/12/modules", { "include[]": ["items", "content_details"] });
  assert.deepEqual(data, [{ id: 1 }, { id: 2 }]);
  assert.equal(visited.length, 2);
  assert.equal(new URL(visited[1]).searchParams.get("page"), "opaque,bookmark+/=");
});

test("pagination rejects unrelated hosts, credentials, fragments, changed resource/filters, impersonation and secret echoes", async () => {
  for (const url of [
    "http://canvas.ualberta.ca/api/v1/courses", "https://canvas.ualberta.ca.invalid/api/v1/courses",
    "https://user@canvas.ualberta.ca/api/v1/courses", "https://canvas.ualberta.ca:9443/api/v1/courses",
    host + "/api/v1/courses#part", host + "/api/v1/courses/99/assignments",
    host + "/api/v1/courses?as_user_id=42", host + "/api/v1/courses?access_token=bad",
    host + "/api/v1/courses?enrollment_type=teacher", host + "/api/v1/courses?page=" + secret,
    "/api/v1/courses?page=2",
  ]) {
    let calls = 0;
    const http = canvasHttp(secret, async () => {
      calls++;
      return response([], `<${url}>; rel="next"`);
    });
    await assert.rejects(http.list("courses"), failed("unsafe"));
    assert.equal(calls, 1);
  }
});

test("paths and redirects fail closed even on the same host", async () => {
  let calls = 0;
  const http = canvasHttp(secret, async () => {
    calls++;
    return new Response(null, { status: 302, headers: { Location: host + "/login" } });
  });
  for (const path of ["courses?as_user_id=4", "users/12/profile", "courses/1/../2/files", "courses/1/submissions", "conversations"]) {
    await assert.rejects(http.list(path), failed("unsafe"));
  }
  await assert.rejects(http.list("courses", { access_token: "bad" }), failed("unsafe"));
  assert.equal(calls, 0);
  await assert.rejects(http.list("courses"), failed("unsafe"));
  assert.equal(calls, 1);
});

test("pagination stops repeated links and exceptionally long lists", async () => {
  let calls = 0;
  const cycle = canvasHttp(secret, async url => response([], `<${url}>; rel="next"`));
  await assert.rejects(cycle.list("courses"), failed("bounds"));
  const endless = canvasHttp(secret, async url => response([], `<${url.origin}${url.pathname}?page=${++calls}>; rel=next`));
  await assert.rejects(endless.list("courses"), failed("bounds"));
  assert.equal(calls, 40);
});

test("429 retry-after, transient failures and backoff are bounded without leaking errors", async () => {
  const waits = [];
  let calls = 0;
  const http = canvasHttp(secret, async () => {
    calls++;
    if (calls === 1) return new Response(null, { status: 429, headers: { "Retry-After": "2" } });
    if (calls === 2) return new Response(null, { status: 503 });
    return response([]);
  }, async ms => { waits.push(ms); });
  assert.deepEqual(await http.list("courses"), []);
  assert.deepEqual(waits, [2000, 1000]);
  const limited = canvasHttp(secret, async () => new Response(null, { status: 429, headers: { "Retry-After": "120" } }), noWait);
  await assert.rejects(limited.list("courses"), failed("limited"));
  let failures = 0;
  const broken = canvasHttp(secret, async () => { failures++; throw new Error(secret); }, noWait);
  await assert.rejects(broken.list("courses"), failed("offline"));
  assert.equal(failures, 3);
});

test("unexpected, oversized, reflected and non-JSON responses cannot be cached or logged", async () => {
  for (const [make, error] of [
    [() => new Response(secret, { status: 401 }), "auth"],
    [() => new Response("<html>login</html>"), "invalid"],
    [() => response({ unexpected: true }), "invalid"],
    [() => response([{ title: secret }]), "unsafe"],
    [() => response(Array(101).fill({})), "invalid"],
    [() => response([{ content: "A".repeat(4 * 1024 * 1024) }]), "bounds"],
  ]) {
    await assert.rejects(canvasHttp(secret, async () => make(), noWait).list("courses"), failed(error));
  }
});

function overridden(transform) {
  const mock = mockCanvas(now);
  const seen = [];
  const source = canvasSource(secret, async (url, options) => {
    const path = url.pathname.slice("/api/v1/".length);
    seen.push(path);
    const data = await (await mock(url, options)).json();
    const changed = transform(path, data);
    return changed instanceof Response ? changed : Response.json(changed ?? data);
  });
  return { source, seen };
}

test("active self enrollments gate every course query, with no teacher, other-account or inactive access", async () => {
  const { source, seen } = overridden((path, records) => {
    if (path === "users/self/enrollments") {
      records[1].user_id = "55";
      records[2].type = "TeacherEnrollment";
      records.push({ ...records[0], course_id: "999", enrollment_state: "completed" });
    }
    if (path === "courses") records.push({ ...records[0], id: "999" });
  });
  const data = await source.sync("9901", now);
  assert.deepEqual(data.courses.map(c => c.id), ["101"]);
  assert.ok(!seen.some(path => /^courses\/(102|103|999)\//.test(path)));
  await assert.rejects(source.sync("321", now), failed("auth"));
});

test("mismatched submission, assignment, announcement, module, file and event identities abort sync", async () => {
  for (const alter of [
    (p, r) => { if (p === "courses/101/assignments") r[0].submission.user_id = "6"; },
    (p, r) => { if (p === "courses/101/assignments") r[0].submission.assignment_id = "8"; },
    (p, r) => { if (p === "courses/101/assignments") r[0].course_id = "88"; },
    (p, r) => { if (p === "courses/101/files") r[0].course_id = "88"; },
    (p, r) => { if (p === "courses/101/modules") r[0].items[0].module_id = "12"; },
    (p, r) => { if (p === "announcements") r[0].context_code = "course_999"; },
    (p, r) => { if (p === "calendar_events") r[0].context_code = "course_999"; },
  ]) await assert.rejects(overridden(alter).source.sync("9901", now), failed("unsafe"));
});

test("student projection strips active HTML, links, unpublished, locked content, unposted totals and other private fields", async () => {
  const { source } = overridden((p, data) => {
    if (p === "courses") data[0].hide_final_grades = true;
    if (p === "courses/101/files") {
      data[0].url = "https://example.invalid?verifier=private";
      data[1].locked_for_user = true;
    }
    if (p === "courses/101/assignments") {
      data[2].submission.posted_at = null;
      data[2].submission.body = "private";
      data[0].description = '<style>.private{}</style><script>private</script><img src="https://private"><p>Visible text &amp; example</p>';
      data[1].published = false;
    }
    if (p === "announcements") data[0].message = 'Read <a href="https://private">this</a> https://private?verifier=private';
  });
  const c = (await source.sync("9901", now)).courses[0];
  assert.equal(c.reported, null);
  assert.ok(c.gradeCaution);
  assert.equal(c.assignments.find(a => a.id === "1003").score, null);
  assert.equal(c.assignments.length, 3);
  assert.match(c.assignments[0].description, /Visible text/);
  assert.doesNotMatch(JSON.stringify(c), /private|verifier|<script|<img|Lab setup/);
});

test("omitted module items use a newly built safe path, and denied optional tabs are labeled", async () => {
  const { source, seen } = overridden((p, data) => {
    if (p === "courses/101/modules") {
      delete data[0].items;
      data[0].items_url = "https://outside.invalid";
    }
    if (p === "courses/101/modules/1/items") return [{ id: 14, module_id: 1, type: "Page", title: "Large module" }];
    if (p === "courses/101/files") return new Response(null, { status: 403 });
  });
  const c = (await source.sync("9901", now)).courses[0];
  assert.ok(seen.includes("courses/101/modules/1/items"));
  assert.ok(c.materials.some(m => m.title === "Large module"));
  assert.deepEqual(c.unavailable, ["Files"]);
});
