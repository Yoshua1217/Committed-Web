import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import ts from "typescript";

function load(name, deps = {}) {
  const result = { exports: {} };
  const { outputText } = ts.transpileModule(
    fs.readFileSync(
      new URL("../src/lib/" + name + ".ts", import.meta.url),
      "utf8"
    ),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }
  );
  new Function("require", "module", "exports", outputText)(
    (key) => deps[key],
    result,
    result.exports
  );
  return result.exports;
}
const metadata = load("bible-books");
const {
  daily,
  isActiveChallenge,
  emptyJournal,
  finish,
  paceFor,
  readingDays,
  readingLabel,
  streak,
  importDays,
  schedule,
  setChapterDone,
  undoReading,
  shift,
  totals,
  revise,
} = load("bible", { "./bible-books": metadata });
const start = "2026-12-01";
const plan = (book = 41, pace = 1) => ({
  id: "run-" + book,
  book,
  pace,
  start,
  end: finish(start, book, pace),
  cursor: 0,
  from: start,
});
const luke = plan();
const log = (date, ...chapters) => ({ book: 41, date, chapters });
const journal = (...entries) => ({
  ...emptyJournal,
  challenges: [luke],
  log: entries,
});
test("challenge names can be added, renamed and cleared without resetting progress", () => {
  const named = revise(emptyJournal, undefined, { ...luke, name: "  Advent  " }, start);
  const first = named.challenges[0];
  assert.equal(readingLabel(first, [1]), "Luke 1 · Advent");
  const j = { ...named, log: [log(start, 1)] };
  const renamed = revise(j, first, { ...first, name: "December" }, start);
  const second = renamed.challenges[0];
  assert.equal(readingLabel(second, [2]), "Luke 2 · December");
  const cleared = revise(renamed, second, { ...second, name: "  " }, start);
  const active = cleared.challenges[0];
  assert.equal(readingLabel(active, [2]), "Luke 2");
  assert.deepEqual(schedule(active, cleared, shift(start, 1)).due, [2]);
});
test("chapter and verse index covers the library", () => {
  assert.equal(metadata.books.length, 66);
  assert.equal(metadata.totalChapters, 1189);
  assert.equal(metadata.books[41].verses[1], 52);
  assert.equal(metadata.books[48].size, 6);
  assert.equal(metadata.books[63].verses[0], 15);
  assert.equal(metadata.books[65].verses[11], 18);
});
test("missed chapters wait, reading ahead brings the finish closer", () => {
  const j = journal(log(start, 1));
  assert.equal(schedule(luke, j, start).projected, "2026-12-24");
  const late = schedule(luke, j, "2026-12-03");
  assert.deepEqual(late.due, [2]);
  assert.equal(late.projected, "2026-12-25");
  j.log.push(log("2026-12-03", 2, 3, 4));
  const ahead = schedule(luke, j, "2026-12-03");
  assert.equal(ahead.projected, "2026-12-23");
  assert.equal(ahead.next, 5);
  assert.deepEqual(ahead.due, [2]);
  assert.deepEqual(schedule(luke, j, "2026-12-04").due, [5]);
});
test("out of order logs leave gaps and do not check today's habit", () => {
  const j = journal(log(start, 3));
  assert.equal(daily(j, start).progress, 0);
  assert.equal(schedule(luke, j, start).next, 1);
  j.log.push(log(start, 1, 2));
  assert.equal(schedule(luke, j, start).next, 4);
});
test("each overlapping challenge contributes one habit, with partial credit and carryover", () => {
  const j = journal(log(start, 1));
  j.challenges = [plan(41, 2), plan(48, 3)];
  assert.equal(daily(j, start).scheduled, 2);
  assert.equal(daily(j, start).progress, 0.5);
  assert.deepEqual(daily(j, start).runs[1].due, [1, 2, 3]);
  assert.deepEqual(daily(j, shift(start, 1)).runs[0].due, [2, 3]);
  assert.equal(daily(j, "2026-11-30").scheduled, 0);
});
test("a new attempt starts fresh, past and duplicate readings remain counted after removal", () => {
  const j = journal(log(start, ...Array.from({ length: 24 }, (_, i) => i + 1)));
  assert.equal(daily(j, shift(start, 1)).scheduled, 0);
  const fresh = revise(j, undefined, { ...luke, id: "second" }, start);
  assert.equal(daily(fresh, start).runs[1].next, 1);
  fresh.log.push(log(start, 1));
  const deleted = revise(fresh, fresh.challenges[1], null, shift(start, 1));
  assert.equal(totals(deleted)[41][1], 2);
  assert.equal(daily(deleted, start).completed, 2);
  assert.equal(daily(deleted, shift(start, 1)).scheduled, 0);
});
test("changing pace retains logged chapters and yesterday's goal", () => {
  const j = journal(log(start, 1));
  const edited = revise(j, luke, plan(41, 3), shift(start, 1));
  assert.deepEqual(daily(edited, start).runs[0].due, [1]);
  assert.deepEqual(daily(edited, shift(start, 1)).runs[0].due, [2, 3, 4]);
});
test("custom deadlines and future starts schedule every chapter exactly once", () => {
  for (let length = 1; length <= 40; length++) {
    const end = shift(start, length - 1);
    const run = schedule(
      { ...luke, end, pace: paceFor(start, end, 41) },
      emptyJournal,
      "2026-11-28"
    );
    assert.equal(run.projected, end);
    assert.deepEqual(
      [...run.calendar.values()].flat(),
      Array.from({ length: 24 }, (_, i) => i + 1)
    );
    assert.equal(run.due.length, 0);
    for (const items of run.calendar.values())
      assert.ok(items.length <= run.plan.pace);
  }
});
test("imports deduplicate dates, preserve streaks and do not invent chapters", () => {
  const j = importDays(
    emptyJournal,
    "old",
    [start, start, shift(start, 1)],
    true
  );
  const paused = importDays(j, "old", [start], false);
  assert.deepEqual(paused.linked, []);
  assert.equal(readingDays(paused).size, 2);
  assert.equal(streak(readingDays(paused), shift(start, 2)), 2);
  assert.equal(totals(paused).flat().some(Boolean), false);
});
test("unchecking and rechecking a chapter restores the same run and daily progress", () => {
  const p = plan(41, 2);
  const j = { ...journal(log(start, 1, 2, 3)), challenges: [p] };
  const undone = setChapterDone(j, p, start, 1, false);
  assert.equal(daily(undone, start).progress, 0.5);
  assert.deepEqual(daily(undone, start).runs[0].due, [1, 2]);
  assert.equal(schedule(p, undone, start).next, 1);
  assert.deepEqual(totals(undone)[41].slice(1, 4), [0, 1, 1]);
  const restored = setChapterDone(undone, p, start, 1, true);
  assert.equal(daily(restored, start).completed, 1);
  assert.equal(restored.log.length, 1);
  assert.deepEqual(totals(restored)[41].slice(1, 4), [1, 1, 1]);
});
test("undo on a finished reread leaves the previous run and other dates untouched", () => {
  const original = log(start, 1);
  const p = { ...plan(41, 24), cursor: 1 };
  const j = {
    ...journal(
      original,
      log(start, ...Array.from({ length: 24 }, (_, i) => i + 1))
    ),
    challenges: [p],
  };
  assert.equal(schedule(p, j, start).complete, true);
  const undone = setChapterDone(j, p, start, 1, false);
  assert.equal(schedule(p, undone, start).complete, false);
  assert.equal(totals(undone)[41][1], 1);
  assert.equal(undone.log[0], original);
  const one = setChapterDone(journal(log(start, 1)), luke, start, 1, false);
  assert.equal(readingDays(one).size, 0);
  assert.equal(daily(one, start).scheduled, 1);
  assert.equal(daily(one, start).progress, 0);
});

test("Bible undo targets one occurrence, keeping other reads and challenge cursors", () => {
  const day = shift(start, 1);
  const j = journal(log(start, 1), log(day, 1, 2));
  const p = { ...luke, cursor: 1 };
  const undone = undoReading(j, 1, 41, 1, day);
  assert.equal(totals(undone)[41][1], 1);
  assert.equal(schedule(p, undone, day).next, 1);
  assert.deepEqual(undone.log[1].chapters, [2]);
  assert.equal(undone.log.length, 2);
  assert.throws(() => undoReading(undone, 1, 41, 1, day));
  assert.equal(readingDays(undoReading(undone, 1, 41, 2, day)).has(day), false);
});

test("live habits show only active challenges while history retains final readings", () => {
  const tomorrow = shift(start, 1);
  const finished = plan(41, 24);
  const active = plan(48);
  const upcoming = { ...plan(42), start: tomorrow };
  const retired = { ...plan(43), until: start };
  const j = journal(log(start, ...Array.from({ length: 24 }, (_, i) => i + 1)));
  j.challenges = [finished, active, upcoming, retired];
  assert.deepEqual(
    j.challenges.filter((p) => isActiveChallenge(schedule(p, j, start), start)),
    [active]
  );
  const live = daily(j, start, start);
  assert.deepEqual(live.runs.map((r) => r.plan.id), [active.id]);
  assert.equal(live.scheduled, 1);
  assert.equal(live.progress, 0);
  assert.equal(daily(j, start, tomorrow).completed, 1);
  const reopened = setChapterDone(j, finished, start, 1, false);
  assert.equal(daily(reopened, start, start).scheduled, 2);
});
