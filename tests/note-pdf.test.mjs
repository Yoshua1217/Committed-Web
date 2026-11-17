import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import ts from "typescript";

function loader(task, timers = {}) {
  const source = fs.readFileSync(new URL("../src/lib/note-pdf.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} }, options = {}, worker = {};
  const require = name => {
    if (name === "pdfjs-dist/legacy/build/pdf.mjs") return {
      version: "test-version", GlobalWorkerOptions: worker,
      getDocument: value => { Object.assign(options, value); return task; },
    };
    if (name === "pdfjs-dist") throw new Error("The modern build hangs without Promise.try");
    return {};
  };
  new Function("module", "exports", "require", "document", "setTimeout", "clearTimeout", compiled)(
    mod, mod.exports, require,
    { querySelector: () => ({ src: "https://example.com/Committed-Web/_next/static/app.js" }) },
    timers.setTimeout ?? setTimeout, timers.clearTimeout ?? clearTimeout,
  );
  return { ...mod.exports, options, worker };
}

test("PDF loading uses matching compatibility assets under deployment subpaths", async () => {
  const pdf = { numPages: 2 };
  const { openPdf, options, worker } = loader({ promise: Promise.resolve(pdf) });
  assert.equal(await openPdf(new Blob(["%PDF-test"])), pdf);
  assert.equal(worker.workerSrc, "/Committed-Web/pdf.worker.test-version.min.mjs");
  assert.equal(options.cMapUrl, "/Committed-Web/pdf-cmaps/");
  assert.equal(options.standardFontDataUrl, "/Committed-Web/pdf-fonts/");
  assert.equal(options.wasmUrl, "/Committed-Web/pdf-wasm/");
  assert.ok(options.data instanceof Uint8Array);
});

test("unresponsive PDF workers time out and are destroyed without waiting for cleanup", async () => {
  let destroyed = false, cleared = false;
  const { openPdf } = loader({
    promise: new Promise(() => {}),
    destroy: () => { destroyed = true; return new Promise(() => {}); },
  }, {
    setTimeout: (callback, delay) => { assert.equal(delay, 30_000); queueMicrotask(callback); return 42; },
    clearTimeout: id => { assert.equal(id, 42); cleared = true; },
  });
  await assert.rejects(openPdf(new Blob(["%PDF-test"])), /took too long to open/);
  assert.ok(destroyed);
  assert.ok(cleared);
});

test("invalid PDFs reject with their original error and release the worker", async () => {
  const error = new Error("Invalid PDF structure");
  let destroyed = false;
  const { openPdf } = loader({ promise: Promise.reject(error), destroy: async () => { destroyed = true; } });
  await assert.rejects(openPdf(new Blob(["bad"])), e => e === error);
  assert.ok(destroyed);
});

test("real compatibility build opens and renders a PDF without Promise.try and Iterator APIs", () => {
  // Isolate globals so PDF.js polyfills cannot mask a regression in other tests.
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import { createCanvas } from '@napi-rs/canvas';
    Promise.try = undefined;
    globalThis.Iterator = undefined;
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync('tests/fixtures/ink-test.pdf')) });
    try {
      const pdf = await task.promise;
      assert.ok(pdf.numPages > 0);
      const page = await pdf.getPage(1);
      const viewport = page.getViewport({ scale: 0.5 });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
      assert.ok(canvas.toBuffer('image/png').length > 1000);
      assert.ok((await page.getTextContent()).items.length > 0);
    } finally { await task.destroy(); }
  `], { cwd: new URL("../", import.meta.url), encoding: "utf8", timeout: 20_000 });
  assert.equal(result.status, 0, `${result.error ?? ""}\n${result.stdout}\n${result.stderr}`);
});
