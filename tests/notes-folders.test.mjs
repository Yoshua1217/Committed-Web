import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const compiled = ts.transpileModule(
  fs.readFileSync(new URL("../src/lib/notes-folders.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS } },
).outputText;
const mod = { exports: {} };
new Function("module", "exports", compiled)(mod, mod.exports);
const {
  partitionNotebooks,
  collectDescendantFolderIds,
  collectFolderNotes,
  pickFallbackNote,
  formatFolderDeleteSummary,
} = mod.exports;

const folder = (id, overrides = {}) => ({
  id,
  userId: "u1",
  name: id,
  kind: "notebook",
  parentId: null,
  notebookId: id,
  calendarId: null,
  archived: false,
  sortOrder: 0,
  createdAt: 0,
  updatedAt: 0,
  ...overrides,
});

const note = (id, folderId, notebookId = folderId) => ({
  id,
  userId: "u1",
  folderId,
  notebookId,
  title: id,
  content: "",
  sortOrder: 0,
  createdAt: 0,
  updatedAt: 0,
});

test("partitionNotebooks splits active and archived notebooks while ignoring subfolders", () => {
  const folders = [
    folder("nb-1"),
    folder("sub-1", { kind: "folder", parentId: "nb-1", notebookId: "nb-1" }),
    folder("nb-2", { archived: true }),
    folder("nb-3", { archived: undefined }),
    folder("nb-4", { archived: true }),
  ];

  const { activeNotebooks, archivedNotebooks } = partitionNotebooks(folders);
  assert.deepEqual(activeNotebooks.map((item) => item.id), ["nb-1", "nb-3"]);
  assert.deepEqual(archivedNotebooks.map((item) => item.id), ["nb-2", "nb-4"]);
});

test("collectDescendantFolderIds and collectFolderNotes gather nested subfolders and notes", () => {
  const folders = [
    folder("nb-1"),
    folder("sub-1", { kind: "folder", parentId: "nb-1", notebookId: "nb-1" }),
    folder("sub-1a", { kind: "folder", parentId: "sub-1", notebookId: "nb-1" }),
    folder("nb-2"),
    folder("sub-2", { kind: "folder", parentId: "nb-2", notebookId: "nb-2" }),
  ];
  const notes = [
    note("n1", "nb-1", "nb-1"),
    note("n2", "sub-1", "nb-1"),
    note("n3", "sub-1a", "nb-1"),
    note("n4", "nb-2", "nb-2"),
    note("n5", "sub-2", "nb-2"),
  ];

  assert.deepEqual([...collectDescendantFolderIds("nb-1", folders)].sort(), ["nb-1", "sub-1", "sub-1a"]);
  assert.deepEqual(collectFolderNotes("nb-1", folders, notes).map((item) => item.id), ["n1", "n2", "n3"]);

  assert.deepEqual([...collectDescendantFolderIds("sub-1", folders)].sort(), ["sub-1", "sub-1a"]);
  assert.deepEqual(collectFolderNotes("sub-1", folders, notes).map((item) => item.id), ["n2", "n3"]);
});

test("pickFallbackNote picks an active note and avoids jumping into archived notebooks", () => {
  const notes = [
    note("n-arch", "nb-arch", "nb-arch"),
    note("n-active-1", "nb-1", "nb-1"),
    note("n-active-2", "nb-1", "nb-1"),
  ];
  const archivedIds = new Set(["nb-arch"]);

  assert.equal(pickFallbackNote(notes, new Set(["n-active-1"]), archivedIds)?.id, "n-active-2");
  assert.equal(pickFallbackNote(notes, new Set(["n-active-1", "n-active-2"]), archivedIds), null);
});

test("formatFolderDeleteSummary describes empty, note-only, subfolder-only, and mixed deletes", () => {
  assert.equal(
    formatFolderDeleteSummary(0, 0),
    "will be permanently removed from your notes on every device.",
  );
  assert.equal(
    formatFolderDeleteSummary(0, 1),
    "and its 1 note will be permanently removed from your notes on every device.",
  );
  assert.equal(
    formatFolderDeleteSummary(2, 0),
    "and its 2 subfolders will be permanently removed from your notes on every device.",
  );
  assert.equal(
    formatFolderDeleteSummary(1, 3),
    "and its 3 notes and 1 subfolder will be permanently removed from your notes on every device.",
  );
});

test("notes page starts archived dropdown collapsed and exposes delete and archive actions", () => {
  const source = fs.readFileSync(new URL("../src/app/dashboard/notes/page.tsx", import.meta.url), "utf8");
  assert.match(source, /useState\(false\);.*archived|const \[archivedOpen, setArchivedOpen\] = useState\(false\)/);
  assert.match(source, /Delete note/);
  assert.match(source, /Delete notebook/);
  assert.match(source, /Archive notebook/);
  assert.match(source, /Unarchive notebook/);
  assert.match(source, /notes-archived-section/);
});
