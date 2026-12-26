import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import ts from "typescript";

function harness() {
  const source = fs.readFileSync(new URL("../src/lib/ink-service.ts", import.meta.url), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const events = [];
  const firestore = {
    collection: (_, path) => path,
    getDocs: async path => { events.push(["read", path]); return { docs: [] }; },
    getDocsFromCache: async path => { events.push(["cached read", path]); return { docs: [] }; },
    onSnapshot(path, options, emit) {
      events.push([options.source, path]);
      emit({ metadata: { hasPendingWrites: true, fromCache: options.source === "cache" }, docs: [], docChanges: () => [] });
      return () => events.push(["stop", path]);
    },
  };
  const mod = { exports: {} };
  new Function("module", "exports", "require", js)(mod, mod.exports, name => name === "firebase/firestore" ? firestore : {});
  return { ...mod.exports, events };
}

test("new whiteboards open from cache, then subscribe once to the saved parent", async () => {
  const { trackNewNote, listenInk, readInk, events } = harness();
  const firstSave = Promise.withResolvers();
  trackNewNote("new", firstSave.promise);
  const fresh = "notes/new/surfaces";
  const old = "notes/existing/surfaces";
  const callbacks = [];
  const close = listenInk(fresh, (items, dirty, cached) => callbacks.push(cached), assert.fail);
  await readInk(fresh);
  await readInk(old);
  assert.deepEqual(events, [["cache", fresh], ["cached read", fresh], ["read", old]]);
  assert.deepEqual(callbacks, [true]);
  firstSave.resolve();
  await firstSave.promise;
  await readInk(fresh);
  assert.deepEqual(events.slice(3), [["stop", fresh], ["default", fresh], ["read", fresh]]);
  assert.deepEqual(callbacks, [true, false]);
  close();
});

test("a closed or failed new note cannot start a remote listener after leaving", async () => {
  const { trackNewNote, listenInk, events } = harness();
  const firstSave = Promise.withResolvers();
  trackNewNote("new", firstSave.promise);
  const path = "notes/new/surfaces/whiteboard/pages";
  const close = listenInk(path, () => {}, assert.fail);
  close();
  firstSave.resolve();
  await firstSave.promise;
  const failed = Promise.withResolvers();
  trackNewNote("new", failed.promise);
  let error;
  const stop = listenInk(path, () => {}, e => { error = e; });
  const denied = new Error("synthetic write failure");
  failed.reject(denied);
  await assert.rejects(failed.promise);
  assert.equal(error, denied);
  stop();
  assert.deepEqual(events, [["cache", path], ["stop", path], ["cache", path], ["stop", path]]);
});
