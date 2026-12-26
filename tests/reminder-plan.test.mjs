import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import ts from "typescript";

const compiled = ts.transpileModule(fs.readFileSync(new URL("../src/lib/reminder-plan.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const testModule = { exports: {} };
new Function("module", "exports", compiled)(testModule, testModule.exports);
const { buildReminderPlan } = testModule.exports;
const habit = { id: "same-id", name: "Walk", reminderTime: "09:15", monday: true, friday: true, completionType: "checkbox", pausePeriods: [] };
const task = { id: "same-id", title: "Call", type: "task", notificationDateTime: "2026-09-07T14:30" };

test("habit rules preserve weekdays, pauses, and local times without a finite scheduling horizon", () => {
  const pauses = [{ startedOn: "2026-09-08", endedOn: null }];
  const [rule] = buildReminderPlan([{ ...habit, pausePeriods: pauses }], [], []);
  assert.deepEqual(rule.days, [2, 6]);
  assert.equal(rule.time, "09:15");
  assert.deepEqual(rule.pauses, pauses);
});

test("task and habit identities never collide and edits replace their existing rule", () => {
  const rules = buildReminderPlan([habit], [task], []);
  assert.deepEqual(rules.map((rule) => rule.key), ["habit:same-id", "task:same-id"]);
  const edited = buildReminderPlan([], [{ ...task, notificationDateTime: "2026-09-08T15:45" }], []);
  assert.equal(edited[0].key, rules[1].key);
  assert.equal(edited[0].time, "2026-09-08T15:45");
});

test("deleted habits and completed, archived, deleted, unscheduled, and todo tasks cancel", () => {
  assert.deepEqual(buildReminderPlan([{ ...habit, deletedOn: "2026-09-07" }], [], []), []);
  for (const patch of [{ completed: true }, { archived: true }, { deleted: true }, { notificationDateTime: null }, { type: "todo" }]) {
    assert.deepEqual(buildReminderPlan([], [{ ...task, ...patch }], []), []);
  }
  assert.equal(buildReminderPlan([], [{ ...task, completed: false }], []).length, 1);
});

test("habit completion suppresses only the completed date, including full counters and timers", () => {
  const completion = { habitId: habit.id, date: "2026-09-07", completed: true };
  assert.deepEqual(buildReminderPlan([habit], [], [completion])[0].completedDates, ["2026-09-07"]);
  assert.deepEqual(buildReminderPlan([habit], [], [{ ...completion, completed: false }])[0].completedDates, []);
  for (const [type, target, progress] of [["counter", "counterGoal", "counterValue"], ["timer", "timerGoalSeconds", "timerSeconds"]]) {
    assert.deepEqual(buildReminderPlan([{ ...habit, completionType: type, [target]: 10 }], [], [{ ...completion, completed: false, [progress]: 10 }])[0].completedDates, ["2026-09-07"]);
  }
});

test("bad time strings and disabled weekdays don't reach the native scheduler", () => {
  for (const time of ["", "25:00", "09:70", "9:00"]) assert.deepEqual(buildReminderPlan([{ ...habit, reminderTime: time }], [], []), []);
  assert.deepEqual(buildReminderPlan([{ ...habit, monday: false, friday: false }], [], []), []);
  assert.deepEqual(buildReminderPlan([], [{ ...task, notificationDateTime: "2026-09-07T25:00" }], []), []);
});

test("subscription errors preserve native reminder inputs instead of publishing empty lists", () => {
  const sourceErrors = [];
  const firestore = {
    collection: () => ({}), query: () => ({}), where: () => ({}),
    onSnapshot: (_query, _next, error) => { sourceErrors.push(error); return () => {}; },
  };
  const load = (file, mocks) => {
    const js = ts.transpileModule(fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const result = { exports: {} };
    new Function("require", "module", "exports", js)((name) => {
      if (name in mocks) return mocks[name];
      throw new Error(`Unexpected dependency: ${name}`);
    }, result, result.exports);
    return result.exports;
  };
  const mocks = { "firebase/firestore": firestore, "@/lib/firebase": { db: {} }, "@/lib/habit-history": {},
    "@/lib/projects-service": { subscribeToProjects: () => () => {} }, "@/lib/task-planning": {} };
  const habits = load("src/lib/habits-service.ts", mocks);
  const tasks = load("src/lib/tasks-service.ts", mocks);
  let published = 0;
  let failed = 0;
  const next = () => { published++; };
  const error = () => { failed++; };
  habits.subscribeToHabits("user", next, { onError: error, keepPreviousOnError: true });
  habits.subscribeToCompletionsForDate("user", "2026-09-07", next, error);
  tasks.subscribeToTasks("user", next, false, error);
  const originalError = console.error;
  try {
    console.error = () => {};
    for (const fail of sourceErrors) fail(new Error("Disconnected"));
  } finally { console.error = originalError; }
  assert.equal(failed, 3);
  assert.equal(published, 0);
});

test("pending check-ins use an absolute instant and disappear after an answer", () => {
  const item = { id: "habit_1", status: "pending", sourceNameSnapshot: "Walk", dueAt: Date.UTC(2027, 0, 1, 8) };
  const [rule] = buildReminderPlan([], [], [], [item]);
  assert.equal(rule.kind, "checkin");
  assert.equal(testModule.exports.reminderDueAt(rule, "2026-12-31"), item.dueAt);
  assert.equal(buildReminderPlan([], [], [], [{ ...item, dueAt: item.dueAt + 60000 }])[0].key, rule.key);
  for (const status of ["completed", "missed"]) {
    assert.deepEqual(buildReminderPlan([], [], [], [{ ...item, status }]), []);
  }
});

test("browser notifications respect local time, weekdays, pauses and completions", () => {
  const { reminderDueAt } = testModule.exports;
  const [walk, call] = buildReminderPlan([habit], [task], []);
  const date = "2026-09-07";
  assert.equal(reminderDueAt(walk, date), new Date(2026, 8, 7, 9, 15).getTime());
  assert.equal(reminderDueAt(call, date), new Date(2026, 8, 7, 14, 30).getTime());
  assert.equal(reminderDueAt(walk, "2026-09-08"), null);
  assert.equal(reminderDueAt({ ...walk, completedDates: [date] }, date), null);
  assert.equal(reminderDueAt({ ...walk, pauses: [{ startedOn: date, endedOn: null }] }, date), null);
});

test("asking tomorrow preserves today's habit and credits the confirmed date", async () => {
  const js = ts.transpileModule(fs.readFileSync(new URL("../src/lib/scheduled-checkins-service.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const service = {};
  const edits = [];
  const mocks = {
    "firebase/firestore": { doc: () => ({}), setDoc: async () => {}, updateDoc: async () => {} },
    "@/lib/firebase": { db: {} },
    "@/lib/habits-service": {
      getCompletionsForDate: async () => [{ id: "partial", habitId: "walk" }],
      editHabitCompletion: async (...args) => edits.push(args),
    },
  };
  const morning = new Date(2026, 11, 31, 6);
  class Clock extends Date { static now() { return morning.getTime(); } }
  new Function("require", "exports", "Date", js)((name) => mocks[name], service, Clock);
  const item = await service.scheduleHabitCheckIn({ userId: "user", id: "walk", name: "Walk" }, "08:00", true);
  assert.equal(item.scheduledForDate, "2026-12-31");
  assert.equal(item.dueAt, new Date(2027, 0, 1, 8).getTime());
  morning.setTime(item.dueAt);
  await service.resolveScheduledCheckIn(item, "completed");
  assert.deepEqual(edits, [["user", "walk", "2026-12-31", true, "partial"]]);
});
