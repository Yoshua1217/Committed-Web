import assert from "node:assert/strict";
import { test } from "node:test";
import { agenda, calendarFile, dayOffset, estimate, localDay, planStudy, statusOf, syllabusExcerpts } from "../src/lib/academics.ts";
import { demoSnapshot } from "../src/lib/academics-demo.ts";

const now = new Date(2026, 11, 29, 10);
const demo = () => demoSnapshot(now).courses;

test("study blocks follow deadline order, stay inside the chosen window and report time that will not fit", () => {
  const start = new Date(2026, 11, 31, 18, 3);
  const requests = [
    { key: "later", due: new Date(2027, 0, 1, 20).toISOString(), minutes: 90 },
    { key: "first", due: new Date(2026, 11, 31, 18, 52).toISOString(), minutes: 60 },
  ];
  const plan = planStudy(requests, start, "18:00", 60);
  assert.deepEqual(plan.blocks.map(b => [b.key, (b.end - b.start) / 60000]), [["first", 30], ["later", 15], ["later", 60]]);
  assert.deepEqual(plan.conflicts.map(r => [r.key, r.minutes]), [["first", 30], ["later", 15]]);
  assert.equal(new Date(plan.blocks[0].start).getMinutes(), 15);
  assert.equal(requests[0].minutes, 90);
  assert.ok(plan.blocks.every((block, index) => block.start >= start.getTime() &&
    (!index || block.start >= plan.blocks[index - 1].end) &&
    block.end <= Date.parse(requests.find(r => r.key === block.key).due)));
});

test("study preview splits around overlapping timed events without counting the same slot twice", () => {
  const at = (h, m) => new Date(2026, 11, 29, h, m).toISOString();
  const events = [
    { start: at(17, 30), end: at(18, 0) },
    { start: at(18, 16), end: at(18, 34) },
    { start: at(18, 25), end: at(18, 45) },
    { start: at(18, 45), end: null },
    { start: at(0, 0), end: at(23, 59), allDay: "2026-12-29" },
  ];
  const plan = planStudy([{ key: "lab", due: at(19, 0), minutes: 60 }], now, "18:00", 60, events);
  assert.equal(plan.blockedMinutes, 30);
  assert.deepEqual(plan.blocks.map(b => [new Date(b.start).toISOString(), new Date(b.end).toISOString()]), [
    [at(18, 0), at(18, 15)], [at(18, 45), at(19, 0)],
  ]);
  assert.equal(plan.conflicts[0].minutes, 30);
});

test("study preview rejects invalid estimates and never uses days beyond this week", () => {
  const item = { key: "x", due: dayOffset(now, 10).toISOString(), minutes: 480 };
  assert.equal(planStudy([item], now, "23:45", 30), null);
  assert.equal(planStudy([item], now, "", 15), null);
  assert.equal(planStudy([{ ...item, minutes: -5 }], now, "10:00", 15), null);
  assert.equal(planStudy([{ ...item, minutes: 16 }], now, "10:00", 15), null);
  assert.equal(planStudy([item], now, "18:00", 60).conflicts[0].minutes, 60);
});

test("syllabus excerpts preserve exact wording, including exceptions and negative statements", () => {
  const body = "No extensions are available except by arrangement.\nOffice hours change in January. Other text.";
  const excerpts = syllabusExcerpts(body);
  assert.deepEqual(excerpts.map(hit => hit.before + hit.phrase + hit.after), [
    "Office hours change in January.", "No extensions are available except by arrangement.",
  ]);
  assert.deepEqual(syllabusExcerpts("Read article five before class."), []);
});
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} vs ${expected}`);

test("weighted projections use points inside each group and never change posted scores", () => {
  const [course] = demo();
  const before = JSON.stringify(course);
  close(estimate(course).value, 88);
  close(estimate(course, { 1001: 20 }).value, 91);
  close(estimate(course, { 1001: 0, 1002: 80 }).value, 68);
  close(estimate(course, { 1003: 0 }).value, 54);
  assert.equal(JSON.stringify(course), before);
});

test("active weights normalize when a group is empty, while an entirely ungraded course stays blank", () => {
  const [c] = demo();
  c.reported = null;
  c.assignments[3].score = null;
  c.assignments[3].state = "submitted";
  close(estimate(c).value, 85);
  c.assignments[2].score = null;
  c.assignments[2].state = "submitted";
  assert.equal(estimate(c).value, null);
  assert.equal(estimate(c, { 1001: 0 }).value, 0);
  close(estimate(c, { 1001: 10, 1002: 80 }).value, 68);
});

test("unweighted grade is a points ratio, respecting excused, omitted and ungraded work", () => {
  const [, c] = demo();
  close(estimate(c).value, 92);
  close(estimate(c, { 1006: 3 }).value, 100 * 49 / 60);
  c.assignments[1].state = "excused";
  c.assignments[0].excluded = true;
  close(estimate(c, { 1006: 3, 1005: 10 }).value, 92);
});

test("unreliable grading schemes disable estimates even for a hypothetical score", () => {
  const ambiguous = [
    c => { c.gradeCaution = "Hidden"; },
    c => { c.gradeCaution = "Multiple grading periods"; },
    c => { c.weighted = null; },
    c => { c.groups[0].weight = null; },
    c => { c.groups[0].weight = 80; },
    c => { c.groups[0].specialRules = true; },
    c => { c.assignments[0].points = 0; },
    c => { c.assignments[0].points = null; },
    c => { c.assignments[0].groupId = "12345"; },
    c => { c.assignments[0].gradingType = "pass_fail"; },
    c => { c.assignments[0].state = "unknown"; },
    c => { c.reported = 70; },
    c => { c.unavailable.push("Groups"); },
    c => { c.assignments[3].score = 115; },
  ];
  for (const modify of ambiguous) {
    const [c] = demo();
    modify(c);
    for (const change of [{}, { 1001: 10 }]) {
      const result = estimate(c, change);
      assert.ok(result.reason);
      assert.equal(result.value, null);
    }
  }
  for (const score of [-1, 21, Infinity, NaN]) assert.equal(estimate(demo()[0], { 1001: score }).value, null);
});

test("missing, late, excused and absent submission data remain distinct", () => {
  const item = demo()[0].assignments[0];
  const time = now.getTime();
  assert.equal(statusOf(item, time), "Not submitted");
  assert.equal(statusOf(item, Date.parse(item.due) + 1), "Past due");
  assert.equal(statusOf({ ...item, state: "unknown" }, time), "Status unavailable");
  assert.equal(statusOf({ ...item, state: "missing" }, time), "Missing");
  assert.equal(statusOf({ ...item, state: "submitted", late: true }, time), "Submitted late");
  assert.equal(statusOf({ ...item, state: "excused" }, time), "Excused");
});

test("agenda rolls into a new year and excludes undated or excused assignments", () => {
  const courses = demo();
  courses[0].assignments[0].state = "excused";
  const entries = agenda(courses);
  assert.equal(localDay(dayOffset(now, 3)), "2027-01-01");
  assert.ok(entries.some(row => row.day === "2027-01-01"));
  assert.ok(!entries.some(row => ["due-1001", "due-1011"].includes(row.id)));
  assert.ok(entries.some(row => row.location === "Computing lab 2"));
  assert.deepEqual(entries.map(r => r.day), entries.map(r => r.day).sort());
});

test("iCalendar exports UTC times and floating all-day dates, escapes untrusted text and folds by octet", () => {
  const [c] = demo();
  c.events.push({
    id: "91", title: "Exam, hall; B\\C\r\nBEGIN:VALARM " + "📘".repeat(60),
    location: "Room, 5", allDay: "2027-01-02", start: "2027-01-02T00:00:00Z", end: null,
  });
  const output = calendarFile(agenda([c]), now);
  const unfolded = output.replace(/\r\n /g, "");
  assert.ok(output.startsWith("BEGIN:VCALENDAR\r\n"));
  assert.ok(output.endsWith("END:VCALENDAR\r\n"));
  assert.ok(output.includes("DTSTART;VALUE=DATE:20270102"));
  assert.ok(output.includes("DTEND:"));
  assert.ok(output.includes("LOCATION:Room\\, 5"));
  assert.ok(unfolded.includes("Exam\\, hall\\; B\\\\C\\nBEGIN:VALARM " + "📘".repeat(60)));
  assert.ok(!output.includes("\r\nBEGIN:VALARM"));
  assert.ok(output.split("\r\n").every(line => Buffer.byteLength(line) <= 75));
  assert.ok(!output.includes("submitted") && !output.includes("weighted"));
});
