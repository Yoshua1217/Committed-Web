import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const compiled = ts.transpileModule(
  fs.readFileSync(new URL("../src/lib/note-pdf-export.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS } },
).outputText;
const mod = { exports: {} };
new Function("module", "exports", compiled)(mod, mod.exports);
const {
  isPdfExportableSurface,
  pdfExportFilename,
  parsePageRange,
  selectPagesForPdfExport,
} = mod.exports;

test("isPdfExportableSurface detects active PDF, handwriting, and whiteboard surfaces", () => {
  assert.equal(isPdfExportableSurface({ id: "p", kind: "pdf", name: "Slides.pdf", order: 0 }), true);
  assert.equal(isPdfExportableSurface({ id: "i", kind: "ink", name: "Handwriting", order: 0 }), true);
  assert.equal(isPdfExportableSurface({ id: "w", kind: "whiteboard", name: "Whiteboard", order: 0 }), true);
  assert.equal(isPdfExportableSurface({ id: "t", kind: "typed", name: "Notes", order: 0 }), false);
  assert.equal(isPdfExportableSurface({ id: "c", kind: "canvas", name: "Canvas", order: 0 }), false);
  assert.equal(isPdfExportableSurface({ id: "d", kind: "pdf", name: "Old.pdf", order: 0, deleted: true }), false);
  assert.equal(isPdfExportableSurface(null), false);
});

test("pdfExportFilename produces clean, readable filenames for PDF and ink surfaces", () => {
  assert.equal(pdfExportFilename("Ignored", { kind: "pdf", name: "Lecture 4.pdf" }), "Lecture 4-annotated.pdf");
  assert.equal(pdfExportFilename("Organic Chem: Ch 3", { kind: "ink", name: "Handwriting" }), "Organic Chem- Ch 3.pdf");
  assert.equal(pdfExportFilename("Untitled note", { kind: "whiteboard", name: "Whiteboard" }), "Untitled note.pdf");
  assert.equal(pdfExportFilename("Note", { kind: "ink", name: "Lab/Notes?" }), "Lab-Notes-.pdf");
});

test("parsePageRange parses single pages, ranges, deduplicates, and reports clear errors", () => {
  assert.deepEqual(parsePageRange("1-3, 5, 2-4", 6), { pageNumbers: [1, 2, 3, 4, 5], error: null });
  assert.deepEqual(parsePageRange("7", 6).error, "Choose pages between 1 and 6.");
  assert.deepEqual(parsePageRange("4-2", 6).error, "Choose pages between 1 and 6.");
  assert.deepEqual(parsePageRange("abc", 6).error, "Use page numbers like 1-4, 7.");
  assert.deepEqual(parsePageRange("   ", 6).error, "Enter page numbers like 1-4, 7.");
});

test("selectPagesForPdfExport selects all, current, bookmarked, and custom ranges cleanly", () => {
  const pages = [
    { id: "p1", order: 0, bookmark: false },
    { id: "p2", order: 1, bookmark: true },
    { id: "p3", order: 2, bookmark: false },
    { id: "p4", order: 3, bookmark: true },
  ];

  assert.deepEqual(selectPagesForPdfExport(pages, "all").pages.map((p) => p.id), ["p1", "p2", "p3", "p4"]);
  assert.deepEqual(selectPagesForPdfExport(pages, "current", { currentPageId: "p3" }).pages.map((p) => p.id), ["p3"]);
  assert.deepEqual(selectPagesForPdfExport(pages, "bookmarks").pages.map((p) => p.id), ["p2", "p4"]);
  assert.deepEqual(selectPagesForPdfExport(pages, "custom", { customRange: "1, 3-4" }).pages.map((p) => p.id), ["p1", "p3", "p4"]);
  assert.equal(selectPagesForPdfExport([pages[0]], "bookmarks").error, "No bookmarked pages yet.");
});

test("PDF export lives in the Notes page menu and not in Handwriting page settings", () => {
  const notesSource = fs.readFileSync(new URL("../src/app/dashboard/notes/page.tsx", import.meta.url), "utf8");
  const inkEditorSource = fs.readFileSync(new URL("../src/components/ink-editor.tsx", import.meta.url), "utf8");
  assert.match(notesSource, /Download PDF/);
  assert.match(notesSource, /Export specific pages/);
  assert.doesNotMatch(inkEditorSource, /ink-settings-export/);
  assert.doesNotMatch(inkEditorSource, /Export PDF/);
});
