import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import ts from "typescript";

// Exercise the component's loading and insertion behavior with browser/service boundaries stubbed.
function fixture(initialPages = [], doc = {}, reduce = false) {
  const slots = [], observers = [], effects = [];
  let cursor = 0;
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = index === 0 && Array.isArray(initial) ? initialPages : typeof initial === "function" ? initial() : initial;
      return [slots[index], value => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
    },
    useRef(initial) { const index = cursor++; return slots[index] ??= { current: initial }; },
    useEffect(callback, deps) {
      const index = cursor++;
      if (!slots[index] || deps.some((value, i) => value !== slots[index][i])) { slots[index] = deps; effects.push(callback); }
    },
    useCallback(callback) { return callback; },
  };
  const layout = [];
  react.useLayoutEffect = (callback, deps) => {
    if (deps) return react.useEffect(callback, deps);
    cursor++;
    layout.push(callback);
  };
  const source = fs.readFileSync(new URL("../src/components/ink-editor.tsx", import.meta.url), "utf8") + "\nexport { StackedPage, ScrollingPdfPage, forSurface };";
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const mod = { exports: {} };
  const jsx = (type, props, key) => ({ type, props, key });
  const dependencies = {
    react,
    "./ink-document-viewport": { default: "DocumentViewport", useDocumentView: () => ({ scale: 2 }) },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "@/lib/ink-model": { newPage: (paper, order) => ({ id: "inserted", paper, order }), uid: () => "new" },
    "@/lib/ink-service": { saveInk: async () => {}, pagePath: () => "pages" },
  };
  class Observer {
    constructor(callback, options) { this.callback = callback; this.options = options; observers.push(this); }
    observe() {}
    disconnect() { this.disconnected = true; }
  }
  const browser = { location: { search: "" }, matchMedia: () => ({ matches: reduce }) };
  new Function("document", "window", "module", "exports", "require", "IntersectionObserver", "requestAnimationFrame", "localStorage", compiled)(doc, browser, mod, mod.exports, id => dependencies[id] ?? {}, Observer, () => 1, { getItem: () => null, setItem() {} });
  return {
    components: mod.exports, observers,
    render(Component, props, runEffects = false) {
      cursor = 0;
      const tree = Component(props);
      layout.splice(0).forEach(effect => effect());
      if (runEffects) effects.splice(0).forEach(effect => effect());
      return tree;
    },
  };
}
function find(tree, predicate) {
  if (!tree || typeof tree !== "object") return;
  if (predicate(tree)) return tree;
  for (const child of [tree.props?.children].flat(Infinity)) { const result = find(child, predicate); if (result) return result; }
}
const paper = { width: 816, height: 1056, color: "#fff" };

test("reader preloads nearby pages and retains them after scrolling away and back", () => {
  const f = fixture(), Component = f.components.ScrollingPdfPage;
  const props = { page: { id: "p", paper, pdfPage: 1 }, pdf: {}, number: 1 };
  f.render(Component, props, true);
  assert.equal(f.observers[0].options.rootMargin, "0px");
  f.observers[0].callback([{ isIntersecting: true }]);
  const loaded = f.render(Component, props);
  const image = loaded.props.children[1].props.children;
  assert.equal(image.props.width, 1600);
  f.observers[0].callback([{ isIntersecting: false }]);
  assert.equal(f.render(Component, props).props.children[1].props.children.type, image.type);
  assert.equal(f.observers[0].disconnected, true);
});

test("editable pages keep their canvas mounted after leaving the preload region", () => {
  const f = fixture(), Component = f.components.StackedPage;
  const editor = { type: "editor" }, props = { page: { id: "p", paper }, number: 1, active: false, children: editor };
  f.render(Component, props, true);
  f.observers[0].callback([{ isIntersecting: true }]);
  assert.equal(f.render(Component, props).props.children.at(-1), editor);
  f.observers[0].callback([{ isIntersecting: false }]);
  assert.equal(f.render(Component, props).props.children.at(-1), editor);
});

test("adding a page inserts it between its neighbors immediately and retains the full editable stack", async () => {
  const f = fixture([{ id: "first", order: 0, paper }, { id: "second", order: 1000, paper }]);
  const props = { userId: "u", noteId: "n", surface: { id: "s" }, preferences: { defaultPen: "pen" }, defaultPaper: paper };
  let tree = f.render(f.components.default, props);
  await find(tree, node => node.props?.["aria-label"] === "Add page").props.onClick();
  tree = f.render(f.components.default, props);
  const stack = find(tree, node => node.type === "DocumentViewport" && node.props.reading === false);
  assert.deepEqual(stack.props.children.map(child => child.props.page.id), ["first", "inserted", "second"]);
  assert.equal(stack.props.children[1].props.active, true);
  assert.equal(stack.props.children[1].props.page.order, 500);
  const tools = stack.props.children.map(child => child.props.children.props.writingTools);
  assert.ok(tools.every(value => value === tools[0]), "all pages share the current editing tool");
});


test("the next page preloads before it intersects the viewport in both modes", () => {
  const reader = fixture();
  const reading = reader.render(reader.components.ScrollingPdfPage, { page: { id: "next", paper, pdfPage: 2 }, pdf: {}, number: 2, preload: true });
  assert.equal(reading.props.children[1].props.children.props.width, 1600);
  const editor = fixture(), canvas = { type: "canvas" };
  const editing = editor.render(editor.components.StackedPage, { page: { id: "next", paper }, number: 2, active: false, preload: true, children: canvas });
  assert.equal(editing.props.children.at(-1), canvas);
});

test("only one page below the current editing page is requested ahead of visibility", () => {
  const f = fixture([0, 1, 2, 3].map(index => ({ id: `p${index}`, order: index * 1000, paper })));
  const tree = f.render(f.components.default, { userId: "u", noteId: "n", surface: { id: "s" }, preferences: { defaultPen: "pen" }, defaultPaper: paper });
  const stack = find(tree, node => node.type === "DocumentViewport" && node.props.reading === false);
  assert.deepEqual(stack.props.children.map(child => child.props.preload), [false, true, false, false]);
});


test("every page uses the shared document scale, including unvisited pages", () => {
  const reader = fixture(), editor = fixture();
  const props = { page: { id: "p", paper }, number: 1, active: false };
  assert.equal(reader.render(reader.components.ScrollingPdfPage, props).props.style.width, paper.width * 2);
  assert.equal(editor.render(editor.components.StackedPage, props).props.style.width, paper.width * 2 + 40);
});

test("templates and pasted whiteboard items stay erasable outside whiteboards", () => {
  const { forSurface } = fixture().components;
  const original = [{ id: "diagram", eraseProtected: true }];
  for (const kind of ["ink", "pdf", "canvas"]) {
    assert.deepEqual(forSurface(original, kind), [{ id: "diagram" }]);
  }
  assert.equal(forSurface(original, "whiteboard")[0].eraseProtected, true);
});

test("ink sync waits for all acknowledgments and retains failed drafts for replay", async () => {
  const source = fs.readFileSync(new URL("../src/components/ink-editor.tsx", import.meta.url), "utf8");
  const start = source.indexOf("  const syncEdit =");
  const code = ts.transpileModule(source.slice(start, source.indexOf("  useEffect(", start)), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const calls = [], cleared = [], statuses = [];
  const draft = { before: [], after: ["a"], revision: 1 };
  const scope = {
    useCallback: fn => fn, userId: "user", path: "page", fail: () => statuses.push("failed"),
    draftRef: { current: draft }, pendingWrites: { current: 0 }, retryDraft: { current: false },
    saveInkChanges: (_, before, after) => new Promise((resolve, reject) => calls.push({ before, after, resolve, reject })),
    clearInkDraft: (_, __, revision) => cleared.push(revision), setStatus: status => statuses.push(status),
  };
  const sync = new Function(...Object.keys(scope), code + "return syncEdit;")(...Object.values(scope));
  const first = sync([], ["a"]);
  scope.draftRef.current = { before: [], after: ["a", "b"], revision: 2 };
  const second = sync(["a"], ["a", "b"]);
  assert.deepEqual(calls[1].before, ["a"]);
  calls[1].resolve();
  await second;
  assert.deepEqual(cleared, []);
  calls[0].reject(new Error("offline"));
  await first;
  assert.deepEqual(cleared, []);
  scope.draftRef.current = { before: [], after: ["a", "b", "c"], revision: 3 };
  const retry = sync(["a", "b"], ["a", "b", "c"]);
  assert.deepEqual(calls[2].before, []);
  calls[2].resolve();
  await retry;
  assert.deepEqual(cleared, [3]);
  assert.deepEqual(statuses, ["failed", "Synced"]);
});

test("whiteboard plus inserts on the right with a shared view and one focused editor", () => {
  const f = fixture([{ id: "first", order: 0, paper }, { id: "second", order: 1000, paper }]);
  const props = { userId: "u", noteId: "n", surface: { id: "s", kind: "whiteboard" }, preferences: { defaultPen: "pen" }, defaultPaper: paper };
  const render = () => f.render(f.components.default, props);
  const board = () => {
    const viewport = find(render(), node => node.type === "DocumentViewport");
    assert.equal(viewport.props.pages.length, 1);
    assert.equal(viewport.props.boardKey, "ink-board-view:u:n:s");
    assert.ok(viewport.props.children.length <= 3);
    assert.equal(viewport.props.children.filter(c => c.props.active).length, 1);
    return viewport.props.children.find(c => c.props.active).props.children.props;
  };
  const first = board();
  first.writingTools.setWhiteboardDockOpen(true);
  find(render(), node => node.props?.["aria-label"] === "Add whiteboard to the right").props.onClick();
  const inserted = board();
  assert.equal(inserted.page.id, "inserted");
  assert.equal(inserted.page.order, 500);
  assert.equal(inserted.pageNumber, 2);
  assert.equal(inserted.writingTools.whiteboardDockOpen, true);
  inserted.onTurnBoard(1);
  assert.equal(board().page.id, "second");
  board().onTurnBoard(1);
  assert.equal(board().page.id, "second");
  board().onTurnBoard(-1);
  board().onTurnBoard(-1);
  assert.equal(board().page.id, "first");
  assert.equal(board().boardHistories, first.boardHistories);
});

test("board counter follows drag and springs back on cancel", () => {
  const f = fixture([{ id: "a", order: 0, paper }, { id: "b", order: 1, paper }]);
  const tree = f.render(f.components.default, { userId: "u", noteId: "n", surface: { id: "s", kind: "whiteboard" }, preferences: { defaultPen: "pen" }, defaultPaper: paper });
  let snap;
  const sheet = { dataset: { side: "0" }, offsetWidth: 640, style: {}, getAnimations: () => [], animate: frames => { snap = frames; } };
  const track = { parentElement: { clientWidth: 800, scrollWidth: 800, scrollLeft: 0 },
    querySelector: () => sheet, querySelectorAll: () => [sheet] };
  tree.props.ref.current = {querySelector: () => track};
  const counter = find(tree, n => n.props?.className === "whiteboard-counter").props;
  counter.onPointerDown({ isPrimary: true, button: 0, pointerId: 1, clientX: 200, clientY: 50, currentTarget: {setPointerCapture() {}} });
  counter.onPointerMove({ pointerId: 1, clientX: 110 });
  assert.equal(sheet.style.translate, "-90px");
  counter.onPointerCancel();
  assert.equal(sheet.style.translate, "");
  assert.equal(snap[0].translate, "-90px");
});

for (const reduced of [false, true]) {
  test(`zoomed board swipes land on the opposite side (reduced motion: ${reduced})`, () => {
    const f = fixture([{ id: "a", order: 0, paper }, { id: "b", order: 1, paper }], {}, reduced);
    const scroll = { clientWidth: 800, scrollWidth: 2032, scrollLeft: 120, scrollTop: 350 };
    const sheets = [0, 1].map(side => ({
      dataset: { side: String(side) }, offsetWidth: 2000, style: {},
      getAnimations: () => [], animate(frames) { this.frames = frames; },
    }));
    const track = { parentElement: scroll, querySelector: () => sheets[0], querySelectorAll: () => sheets };
    function render(index) {
      sheets.forEach((sheet, i) => { sheet.dataset.side = String(i - index); });
      const tree = f.render(f.components.default, { userId: "u", noteId: "n", surface: { id: "s", kind: "whiteboard" }, preferences: { defaultPen: "pen" }, defaultPaper: paper });
      tree.props.ref.current = { querySelector: () => track };
      return find(tree, node => node.type === "DocumentViewport").props.children[index].props.children.props;
    }
    const first = render(0);
    first.onDragBoard(-90);
    assert.equal(sheets[1].style.clipPath, "inset(0 0px 0 1232px)");
    first.onTurnBoard(0);
    assert.equal(scroll.scrollLeft, 120);
    first.onDragBoard(-90);
    first.onTurnBoard(1);
    const second = render(1);
    assert.equal(scroll.scrollLeft, 1232);
    assert.equal(scroll.scrollTop, 350);
    assert.equal(sheets[1].frames?.[0].translate, reduced ? undefined : "678px");
    assert.ok(sheets.every(sheet => !sheet.style.translate && !sheet.style.clipPath));
    scroll.scrollLeft = 600;
    second.onDragBoard(80);
    second.onTurnBoard(-1);
    render(0);
    assert.equal(scroll.scrollLeft, 0);
    assert.equal(scroll.scrollTop, 350);
  });
}
