import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { demoSnapshot } from "../src/lib/academics-demo.ts";
import { buildPlan, outlineSchema, parseOutline, reviewPlan, selections, syllabusEstimate, validatePlan } from "../src/lib/academics-grading.ts";
import { reconcile } from "../scripts/academics/cache.mts";

const file = name => readFileSync(new URL("../skills/extract-syllabus-grades/references/" + name, import.meta.url), "utf8");
const snapshot = () => demoSnapshot(new Date(2026, 9, 5));
const example = () => JSON.parse(file("example.json"));
const course = () => snapshot().courses[0];
const map = { 1001: "labs", 1002: "shell", 1003: "labs", 1004: "indexer" };
const plan = (c, spec = example(), links = map) => buildPlan(c, spec, links);
const close = (n, v) => assert.ok(Math.abs(n - v) < 1e-8, n + " != " + v);

test("portable schema matches runtime, and the fictional outline has the expected course weights", () => {
  assert.deepEqual(JSON.parse(file("schema.json")), JSON.parse(JSON.stringify(z.toJSONSchema(outlineSchema))));
  const doc = parseOutline(file("example.json"));
  assert.equal(doc.error, "");
  const c = course(), p = plan(c, doc.outline);
  assert.deepEqual(validatePlan(c, p), p);
  const result = syllabusEstimate(c, p);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.rows.map(r => r.weight), [30, 28, 42]);
  assert.equal(result.weight, 58);
  close(result.value, (85 * 30 + 90 * 28) / 58);
  assert.deepEqual(result.rows[0].dropped, []);
  assert.equal(result.complete, false);
});

test("a blank never becomes a zero, and a drop waits for the complete category", () => {
  const c = course(), p = plan(c);
  const before = JSON.stringify(c);
  const scenarios = { 1001: 0, 1002: 0 };
  const result = syllabusEstimate(c, p, scenarios);
  assert.equal(result.value, 50.7);
  assert.equal(result.complete, true);
  assert.deepEqual(result.rows[0].dropped, ["1001"]);
  assert.equal(syllabusEstimate(c, p, { 1001: 20, 1002: 100 }).value, 97.2);
  assert.equal(syllabusEstimate(c, p, { 1001: 21 }).value, null);
  assert.equal(JSON.stringify(c), before);
});

test("flat course points, unequal denominators, excused work, excluded work and an explicit journal exclusion", () => {
  const c = course();
  const spec = example();
  spec.basis = "points";
  spec.total = 500;
  spec.components = [
    { id: "work", name: "All work", weight: 500, method: "points", evidence: "p. 3, 500 points" },
    { id: "practice", name: "Practice", weight: 0, method: "exclude", evidence: "p. 4, no credit" },
  ];
  c.assignments[0].state = "excused";
  const p = plan(c, spec, { 1002: "practice", 1003: "work", 1004: "work" });
  spec.rounding = null;
  const result = syllabusEstimate(c, p, { 1001: 0, 1002: 0 });
  close(result.value, 107 / 120 * 100);
  spec.components[0].method = "equal";
  close(syllabusEstimate(c, p).value, 87.5);
  c.assignments[1].excluded = true;
  assert.equal(validatePlan(c, p), null);
  const restored = plan(c, spec, { 1003: "work", 1004: "work" });
  assert.equal(syllabusEstimate(c, restored).value, 87.5);
});

test("only explicit final rounding and inclusive grade bands apply to a completed calculation", () => {
  const c = course(), p = plan(c);
  p.outline.cutoffs = { bands: [{ label: "A", min: 90 }, { label: "B", min: 80 }], evidence: "p. 4, thresholds" };
  const scenario = { 1001: 20, 1002: (89.95 - 55.2) / .42 };
  assert.equal(syllabusEstimate(c, p).letter, null);
  assert.equal(syllabusEstimate(c, p, scenario).letter, "A");
  p.outline.rounding.mode = "floor";
  assert.equal(syllabusEstimate(c, p, scenario).letter, "B");
  p.outline.rounding = null;
  close(syllabusEstimate(c, p, scenario).value, 89.95);
  assert.equal(syllabusEstimate(c, p, { 1001: 0, 1002: 0 }).letter, null);
  p.outline.cutoffs.bands.reverse();
  assert.equal(validatePlan(c, p), null);
});

test("unmapped, missing and duplicated Canvas rows cannot be lost or silently counted twice", () => {
  const c = course(), p = plan(c);
  p.links.pop();
  assert.equal(validatePlan(c, p), null);
  p.links.push(p.links[0]);
  assert.equal(validatePlan(c, p), null);
  const fewer = course();
  fewer.assignments = fewer.assignments.filter(a => a.id !== "1002");
  const q = plan(fewer);
  assert.equal(validatePlan(fewer, q), null);
  q.unlisted = ["shell"];
  assert.ok(validatePlan(fewer, q));
  assert.equal(syllabusEstimate(fewer, q).complete, false);
  assert.equal(validatePlan(course(), q), null);
});

test("reject ambiguous, inconsistent, unapproved or mismatched syllabi without changing posted scores", () => {
  for (const mutate of [
    p => p.courseId = "102", p => p.outline.course.year--, p => p.outline.course.code = "CMPUT 20",
    p => p.outline.course.term = "Winter", p => p.outline.course.evidence = null, p => p.outline.total = 101,
    p => p.outline.components[0].weight = 31, p => p.outline.components[0].weight = null,
    p => p.outline.components[0].dropLowest = 2, p => p.outline.components[0].method = "points",
    p => p.outline.components[0].pointsEach = 50, p => p.outline.components[1].children[0].weight = 41,
    p => p.outline.components[1].children[0].id = "labs", p => p.outline.components[1].children[0].evidence = null,
    p => p.outline.issues.push({ message: "Two schemes conflict", evidence: "p. 3 vs p. 5" }),
    p => p.outline.policies.push({ message: "Must pass final", evidence: "p. 4", impact: "unsupported" }),
    p => p.outline.components[0].count = null,
  ]) {
    const c = course(), p = plan(c);
    mutate(p);
    assert.equal(validatePlan(c, p), null, String(mutate));
    assert.equal(syllabusEstimate(c, p).value, null, String(mutate));
    assert.equal(c.reported, 88);
  }
  const c = course();
  c.gradeCaution = "The course hides grade totals.";
  assert.equal(validatePlan(c, plan(c)), null);
});

test("reconciliation keeps confirmed mappings through score changes but pauses when work changes", () => {
  const old = snapshot(), c = old.courses[0];
  c.grading = plan(c);
  const fresh = snapshot();
  fresh.courses[0].assignments[0].score = 20;
  const next = reconcile(old, fresh).courses[0];
  assert.equal(reviewPlan(next, next.grading).errors.length, 0);
  next.assignments[0].title = "Different task";
  assert.equal(validatePlan(next, next.grading), null);
  assert.equal(selections(next, next.grading)["1001"], undefined);
  const other = snapshot();
  other.courses[0].term = "Winter 2027";
  assert.equal(reconcile(old, other).courses[0].grading, undefined);
});

test("untrusted files reject escaped duplicate keys, unexpected fields, bad versions, oversized and deeply nested data", () => {
  const raw = file("example.json");
  for (const input of [
    "", "null", "[]", raw.replace('"version": 1', '"version": 2'),
    raw.replace('"version": 1', '"version": 0, "ver\\u0073ion": 1'),
    raw.replace('"version": 1', '"version": 1, "__proto__": {}'),
    raw.replace('"weight": 30', '"weight": "30%"'), raw.replace('"weight": 30', '"weight": 1e999'),
    "[".repeat(16) + raw + "]".repeat(16), " ".repeat(65537) + raw,
  ]) assert.equal(parseOutline(input).outline, null);
  assert.ok(parseOutline("\uFEFF" + raw).outline);
  assert.equal({}.polluted, undefined);
});
