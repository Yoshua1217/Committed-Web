// Optional browser smoke. Requires the demo Firebase emulators, the actual
// Next dev entry on 127.0.0.1:3016 and optional Playwright. See docs/academics.md.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { startBridge } from "../scripts/academics/server.mts";
import { canvasSource } from "../scripts/academics/reader.mts";
import { sqliteStore } from "../scripts/academics/sqlite.mjs";
import { mockCanvas } from "../scripts/academics/mock.mts";
import { browserTestPort } from "../src/lib/academics.ts";

const require = createRequire(new URL("../.next-ink-test/academics-qa/browser-tools/package.json", import.meta.url));
const { chromium } = require("playwright");
const origin = "http://127.0.0.1:3016";
const emulators = await (await fetch("http://127.0.0.1:4400/emulators", { redirect: "error" })).json();
assert.equal(emulators.auth.port, 9099);
assert.equal(emulators.firestore.port, 8085);
const temp = ".next-ink-test/academics-qa";
mkdirSync(temp, { recursive: true });
const browser = await chromium.launch({ channel: process.env.ACADEMICS_BROWSER || "chrome", headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 940 }, acceptDownloads: true, serviceWorkers: "block" });
const page = await context.newPage();
const failures = [];
const external = new Set();
const academicRequests = [];
let checkPrivate = false;
const label = "Review pointer indirection 4318";
let simulateFailure = false;
let simulateStale = false;
let simulateEmpty = false;
const synthetic = mockCanvas();
const mockReader = canvasSource(randomUUID(), async (url, options) => {
  if (simulateFailure) return Response.json({}, { status: 401 });
  if (simulateEmpty && url.pathname === "/api/v1/courses") return Response.json([]);
  return synthetic(url, options);
});
const source = {
  ...mockReader,
  async sync(owner) {
    const data = await mockReader.sync(owner);
    if (simulateStale) data.syncedAt = new Date(Date.now() - 13 * 60 * 60 * 1000).toISOString();
    return data;
  },
};
const bridge = await startBridge("mock", sqliteStore(true), source, browserTestPort);
page.setDefaultTimeout(25000);
const button = name => page.getByRole("button", { name, exact: true });
const section = name => page.getByRole("navigation", { name: "Academics sections" }).getByRole("button", { name });
const shot = name => page.screenshot({ path: temp + "/" + name + ".png", animations: "disabled" });
const visible = async text => page.getByText(text, { exact: true }).first().waitFor();
page.on("pageerror", error => failures.push(error.message.slice(0, 150)));
await context.route("**/*", route => {
  const url = new URL(route.request().url());
  if (url.port !== String(browserTestPort)) {
    const data = route.request().postDataBuffer() ?? Buffer.alloc(0);
    if ([label, "Pointers and arrays.pdf", "Make a glossary of the central ideas", bridge.code].some(value =>
      data.includes(value) || url.href.includes(encodeURIComponent(value)))) failures.push("private content left companion");
    if (checkPrivate && url.port === "9199") failures.push("storage request while annotating");
  }
  if (url.origin === origin || (url.hostname === "127.0.0.1" && ["9099", "8085", "9199", String(browserTestPort)].includes(url.port))) {
    if (url.port === String(browserTestPort)) academicRequests.push(url.pathname);
    return route.continue();
  }
  if (url.hostname !== "fonts.googleapis.com" && url.hostname !== "fonts.gstatic.com") external.add(url.hostname);
  return route.abort();
});

async function checkWidth(width) {
  await page.setViewportSize({ width, height: width < 700 ? 844 : 940 });
  const layout = await page.locator("main").evaluate(el => {
    const search = el.querySelector('input[aria-label="Search academics"]').parentElement.getBoundingClientRect();
    const selector = el.querySelector('select[aria-label="Filter courses"]').getBoundingClientRect();
    return {
      overflow: el.scrollWidth - el.clientWidth,
      intersection: Math.min(search.right, selector.right) - Math.max(search.left, selector.left) > 1 &&
        Math.min(search.bottom, selector.bottom) - Math.max(search.top, selector.top) > 1,
    };
  });
  if (layout.overflow > 1 || layout.intersection) failures.push({ width, ...layout });
}

async function audit(name) {
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  const issues = await page.evaluate(async () => {
    const { violations } = await window.axe.run(document.querySelector("main"), { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] });
    return violations.map(v => ({ id: v.id, elements: v.nodes.slice(0, 3).map(n => n.target.join(" ")) }));
  });
  if (issues.length) failures.push({ name, issues });
}

async function openNotebook(mock) {
  const start = academicRequests.length;
  checkPrivate = true;
  await section("Materials").click();
  const title = page.getByRole("button", { name: /Pointers and arrays\.pdf/ });
  if (mock) {
    await title.click();
    await page.getByRole("dialog").getByRole("button", { name: "Open in Notes" }).click();
  } else {
    await title.locator("..").getByRole("button", { name: "Open in Notes" }).click();
  }
  await page.waitForURL(origin + "/dashboard/notes/canvas");
  await visible("Pointers and arrays.pdf");
  const background = page.locator(".ink-pdf-background");
  await background.waitFor();
  await background.evaluate(img => img.decode());
  assert.equal(context.pages().length, 1);
  assert.equal(await background.evaluate(img => img.src.startsWith("blob:") && img.naturalWidth > 500), true);
  await button("Fit page").click();
  const box = await background.boundingBox();
  const x = box.x + box.width * .18;
  const y = box.y + box.height * .44;
  await button("Definition blue").click();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 34, y + 18, { steps: 8 });
  await page.mouse.move(x + 74, y - 10, { steps: 8 });
  await page.mouse.up();
  await visible("1 annotation");
  await button("Undo").click();
  await visible("0 annotations");
  await button("Redo").click();
  await visible("1 annotation");
  await button("Add or edit text").click();
  await page.mouse.click(x, y + 44);
  await page.getByRole("textbox", { name: "Text annotation" }).fill(label);
  await button("Add annotation").click();
  await visible("2 annotations");
  await visible(mock ? "Saved in mock" : "In this tab");
  await shot(mock ? "canvas-annotated" : "canvas-demo");
  await audit("canvas-annotation");
  await button("Next page").click();
  await visible("0 annotations");
  assert.equal(await page.getByLabel("PDF page", { exact: true }).inputValue(), "2");
  await button("Previous page").click();
  await visible("2 annotations");
  await page.setViewportSize({ width: 360, height: 780 });
  await shot("canvas-phone");
  assert.equal(await page.locator("main").evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
  await page.setViewportSize({ width: 1440, height: 940 });
  await button("Canvas PDFs").click();
  await page.getByRole("heading", { name: "Canvas PDFs" }).waitFor();
  await page.getByRole("button", { name: /Pointers and arrays\.pdf/ }).click();
  await visible("2 annotations");
  async function editLabel() {
    await button("Fit page").click();
    const frame = await background.boundingBox();
    await button("Add or edit text").click();
    await page.mouse.click(frame.x + frame.width * .18 + 5, frame.y + frame.height * .44 + 49);
    await button("Save text").waitFor();
    return page.getByRole("textbox", { name: "Text annotation" });
  }
  const edit = await editLabel();
  assert.equal(await edit.inputValue(), label);
  await edit.fill(label + " revised");
  await button("Save text").click();
  await visible("2 annotations");
  await visible(mock ? "Saved in mock" : "In this tab");
  assert.equal(await page.evaluate(sample => JSON.stringify([localStorage, sessionStorage]).includes(sample), label), false);
  await button("Academics").click();
  await visible("My courses");
  await section("Materials").click();
  await title.locator("..").getByRole("button", { name: "Open in Notes" }).click();
  await visible("2 annotations");
  const reopened = await editLabel();
  assert.equal(await reopened.inputValue(), label + " revised");
  await button("Cancel").click();
  await button("Canvas PDFs").click();
  await page.getByRole("button", { name: /Pointers and arrays\.pdf/ }).waitFor();
  assert.equal(await page.getByRole("button", { name: /Pointers and arrays\.pdf/ }).count(), 1);
  await shot("canvas-shelf");
  await page.locator("main").getByRole("link", { name: "Academics" }).click();
  await visible("My courses");
  const requests = academicRequests.slice(start);
  if (mock) {
    assert.equal(requests.filter(p => p === "/notes/open").length, 2);
    assert.ok(requests.filter(p => p === "/notes/save").length >= 2);
  } else assert.deepEqual(requests, []);
  checkPrivate = false;
  console.log("PASS " + (mock ? "paired" : "sample") + " PDF inside Notes, ink, undo, text, turn pages, shelf, reopen, isolation");
}

try {
  // Sign in through the normal root screen with a disposable emulator-only identity.
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await button("Create Account").click();
  await page.locator('input[type="email"]').fill(randomUUID() + "@example.invalid");
  await page.locator('input[type="password"]').fill(randomUUID());
  await button("Create Account").click();
  await page.waitForURL(origin + "/dashboard");
  await button("Academics").click();
  await page.waitForURL(origin + "/dashboard/academics");
  await visible("My courses");
  assert.equal(academicRequests.length, 0);
  console.log("PASS root sign-in, dashboard, sidebar, disconnected demo");
  await shot("overview-dark");
  await audit("overview");
  await button("Plan study time").click();
  await page.getByRole("spinbutton", { name: /Study minutes for Lab 4/ }).fill("300");
  await visible("Suggested sessions");
  await page.getByText(/more minutes before its deadline/).waitFor();
  await shot("study-preview");
  await page.keyboard.press("Escape");
  await page.getByLabel("Filter courses").selectOption("102");
  await button("Plan study time").click();
  await page.getByLabel("Start each day").fill("14:00");
  await visible("Reserved 60 minutes this week for Canvas events.");
  await page.keyboard.press("Escape");
  await page.getByLabel("Filter courses").selectOption("");
  assert.equal(academicRequests.length, 0);
  console.log("PASS local study windows and conflicts");
  await button("View grades for CMPUT 201").click();
  await visible("88%");
  const scenario = page.getByRole("spinbutton", { name: /What-if points for Lab 4/ });
  await scenario.fill("20");
  await visible("91%");
  await audit("what-if");
  await scenario.fill("21");
  await visible("Use a score between zero and the points available.");
  await button("Reset").click();
  await shot("grades");
  await page.getByLabel("Filter courses").selectOption("103");
  await page.getByText(/Estimates paused/).waitFor();
  assert.equal(await page.getByRole("spinbutton").count(), 0);
  await page.getByLabel("Filter courses").selectOption("");
  await section("Assignments").click();
  await button("Submitted").click();
  await visible("Quiz 3 · Sampling");
  await button("All").click();
  await page.getByRole("button", { name: /Lab 4 · Memory/ }).first().click();
  await visible("Rubric");
  await page.keyboard.press("Escape");
  await section("Materials").click();
  await page.getByLabel("Material type").selectOption("PDF");
  await visible("Pointers and arrays.pdf");
  await audit("materials");
  await page.getByLabel("Search academics").fill("office hours");
  await visible("1 result");
  await page.getByRole("button", { name: /Practical Programming.*Syllabus/ }).click();
  await page.getByRole("dialog").getByRole("heading", { name: "Office hours" }).waitFor();
  await page.keyboard.press("Escape");
  await button("Clear search").click();
  await section("Announcements").click();
  await button("Unread only").click();
  await button("Mark read here: Extra lab time this week").click();
  await page.getByText("Extra lab time this week", { exact: true }).waitFor({ state: "hidden" });
  await section("Calendar").click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /Export .* to .ics/ }).click();
  const contents = await readFile(await (await download).path(), "utf8");
  assert.ok(contents.includes("BEGIN:VEVENT") && contents.endsWith("END:VCALENDAR\r\n"));
  await shot("calendar");
  console.log("PASS what-if calculation, ambiguous grading, assignment rubric, types, syllabus search, local read, calendar file");
  await openNotebook(false);
  await section("Overview").click();
  await button("Connect Canvas").click();
  await shot("connection");
  await audit("connection");
  const pairing = page.getByLabel("One-time local pairing code");
  await pairing.fill("invalid");
  await button("Pair this computer").click();
  await page.getByRole("dialog").getByRole("alert").waitFor();
  assert.equal(academicRequests.length, 0);
  await button("Offline").click();
  await pairing.fill(bridge.code);
  await button("Pair this computer").click();
  await page.getByText(/Choose the same mode/).waitFor();
  await button("Mock sync").click();
  await pairing.fill(bridge.code);
  await button("Pair this computer").click();
  await visible("Ready for a first sync");
  await button("Sync now").click();
  await visible("My courses");
  await page.getByText(/Canvas · Mock sync/).waitFor();
  await button("View grades for CMPUT 201").click();
  await button("Import syllabus for CMPUT 201").click();
  const upload = page.getByLabel("Grading JSON file");
  const example = JSON.parse(await readFile("skills/extract-syllabus-grades/references/example.json", "utf8"));
  const now = new Date();
  example.course.term = now.getMonth() < 4 ? "Winter" : now.getMonth() < 8 ? "Summer" : "Fall";
  example.course.year = now.getFullYear();
  const file = content => ({ name: "course.grading.json", mimeType: "application/json", buffer: Buffer.from(content) });
  await upload.setInputFiles(file("{"));
  await page.getByRole("alert").getByText(/not valid JSON/).or(page.getByText(/not valid JSON/)).first().waitFor();
  await upload.setInputFiles(file(JSON.stringify({ ...example, course: { ...example.course, year: 2000 } })));
  await visible("The syllabus year differs from the Canvas term.");
  assert.ok(await button("Apply locally").isDisabled());
  await upload.setInputFiles(file(JSON.stringify(example)));
  await page.getByLabel("Weight for Labs").fill("31");
  await visible("Course adds up to 101 of 100.");
  await page.getByLabel("Weight for Labs").fill("30");
  await page.getByLabel("Match Canvas group Labs").selectOption("labs");
  await page.getByLabel("Match assignment Text indexer").selectOption("indexer");
  await page.getByLabel("Match assignment Command line interpreter").selectOption("shell");
  await visible("Syllabus · 87.4138%");
  assert.ok(await button("Apply locally").isDisabled());
  assert.equal(academicRequests.filter(p => p === "/grading").length, 0);
  await page.getByLabel(/I checked this offering/).check();
  await audit("syllabus-import");
  await shot("syllabus-review");
  await page.setViewportSize({ width: 360, height: 760 });
  const review = page.getByRole("dialog");
  assert.equal(await review.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
  await page.setViewportSize({ width: 1440, height: 940 });
  await button("Apply locally").click();
  await visible("87.4138%");
  await page.getByRole("spinbutton", { name: /What-if points for Lab 4/ }).fill("20");
  await page.getByRole("spinbutton", { name: /What-if points for Command line/ }).fill("100");
  await visible("97.2%");
  await visible("Dropped in this estimate");
  await shot("syllabus-applied");
  await button("Sync now").click();
  await button("Review syllabus for CMPUT 201").click();
  await button("Restore Canvas calculation").click();
  await button("Confirm restore").click();
  await button("Import syllabus for CMPUT 201").waitFor();
  await visible("88%");
  assert.equal(academicRequests.filter(p => p === "/grading").length, 2);
  await page.getByLabel("Filter courses").selectOption("");
  console.log("PASS actual grading JSON, correction, explicit mapping, dropped grade, protected resync and undo");
  await section("Materials").click();
  await page.getByRole("button", { name: /Pointers and arrays\.pdf/ }).click();
  await button("Index text locally").click();
  await page.getByRole("dialog").getByText(/glossary/).waitFor();
  await page.keyboard.press("Escape");
  await page.getByLabel("Search academics").fill("glossary");
  await visible("1 result");
  await button("Clear search").click();
  await section("Overview").click();
  console.log("PASS explicit PDF indexing and local full-text search");
  await openNotebook(true);
  simulateFailure = true;
  await button("Sync now").click();
  await page.getByRole("alert").getByText(/Canvas could not verify/).waitFor();
  await visible("My courses");
  simulateFailure = false;
  await button("Dismiss error").click();
  simulateStale = true;
  await button("Sync now").click();
  await page.getByText(/This copy is over 12 hours old/).waitFor();
  simulateStale = false;
  await button("Bible").click();
  await page.waitForURL(origin + "/dashboard/bible");
  await button("Academics").click();
  await page.getByText(/Canvas · Mock sync/).waitFor();
  await visible("My courses");
  simulateEmpty = true;
  await button("Sync now").click();
  await visible("No active student courses");
  simulateEmpty = false;
  await button("Sync now").click();
  await visible("My courses");
  assert.equal(await page.evaluate(code => JSON.stringify([localStorage, sessionStorage]).includes(code), bridge.code), false);
  await button("Connection settings").click();
  await button("Clear local cache").click();
  await button("Confirm clear").click();
  await visible("Ready for a first sync");
  await button("Connection settings").click();
  await button("Disconnect").click();
  await visible("Canvas · Sample data");
  console.log("PASS loopback mode guard, pairing, refresh failure, stale/empty states, navigation, clear, disconnect");
  await button("Bible").click();
  await page.waitForURL(origin + "/dashboard/bible");
  await page.locator("main h1").first().waitFor();
  await page.getByRole("heading", { name: "Library", exact: true }).waitFor();
  await page.getByRole("heading", { name: "My Bible" }).waitFor();
  await button("+ New challenge").click();
  await page.getByRole("heading", { name: "New challenge" }).waitFor();
  await page.keyboard.press("Escape");
  await button("Log reading").click();
  await page.getByRole("heading", { name: "Log reading" }).waitFor();
  await page.keyboard.press("Escape");
  console.log("PASS Bible library, challenge and reading forms");
  await button("Tools").click();
  await visible("Goals & Buckets");
  await page.locator("main").getByRole("button", { name: /Tasks/ }).click();
  await page.waitForURL(origin + "/dashboard/tasks");
  await button("Tools").click();
  await page.getByRole("button", { name: /Goals & Buckets/ }).click();
  await page.waitForURL(origin + "/dashboard/overview");
  await button("Calendar").click();
  await page.getByRole("group", { name: "Calendar view" }).waitFor();
  await button("Next").click();
  await button("Previous").click();
  await page.getByText("Tasks & calendar settings", { exact: true }).click();
  assert.equal(await page.locator("details.calendar-options").evaluate(el => el.open), true);
  await button("Notes").click();
  await page.getByRole("link", { name: /Canvas PDFs/ }).click();
  await page.getByRole("heading", { name: "Canvas PDFs" }).waitFor();
  await visible("No PDFs here yet");
  console.log("PASS Tools, Tasks, Goals and Buckets, Calendar, Notes shelf after disconnect");
  // A new disposable emulator-only whiteboard must still use the ordinary
  // editor, independently of the private PDF shelf.
  await page.locator("main").getByRole("link", { name: "Notes", exact: true }).click();
  // Wait until the disposable account has restored its default notebook.
  // The first animation frame otherwise races an immediate New note click.
  await page.locator(".notes-title-input").first().waitFor();
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await page.locator('.notes-create-actions button[title="New note"]').click();
  await page.locator(".ink-new-note-options").getByRole("button", { name: /Whiteboard/ }).click();
  await visible("Board 1 / 1");
  await button("Add whiteboard to the right").click();
  await visible("Board 2 / 2");
  await button("Previous page").click();
  await visible("Board 1 / 2");
  await page.locator("main .ink-ui").getByRole("button", { name: "Settings", exact: true }).first().click();
  await page.getByRole("dialog", { name: "Handwriting settings" }).getByRole("tab", { name: "Whiteboard", exact: true }).click();
  await button("Download PNG").waitFor();
  await visible("Erase protection");
  await button("Close settings").click();
  console.log("PASS normal whiteboard creation, board navigation, PNG and eraser settings");
  await button("Bible").click();
  await page.waitForURL(origin + "/dashboard/bible");
  await page.setViewportSize({ width: 390, height: 844 });
  await button("Open more navigation").click();
  await page.getByRole("menuitem", { name: "Academics" }).click();
  await visible("My courses");
  await shot("mobile-dark");
  await page.evaluate(() => {
    localStorage.setItem("committed-dark-mode", "false");
    window.dispatchEvent(new Event("committed-theme-change"));
  });
  await page.locator("html:not(.dark)").waitFor();
  await shot("mobile-light");
  await audit("mobile-light");
  for (const width of [320, 375, 390, 412, 600, 768, 830, 940, 960, 1024, 1280]) await checkWidth(width);
  await shot("overview-light");
  await page.setViewportSize({ width: 320, height: 720 });
  await section("Assignments").click();
  await shot("small-assignments");
  await checkWidth(320);
  await section("Grades").click();
  await checkWidth(320);
  assert.ok((await button("Reset").first().boundingBox()).height < 42);
  await shot("small-grades");
  await section("Calendar").click();
  await checkWidth(320);
  await shot("small-calendar");
  await section("Announcements").click();
  await checkWidth(320);
  await section("Materials").click();
  await checkWidth(320);
  console.log("PASS Bible route, mobile More, light/dark layouts");
  await page.goto(origin + "/dashboard/academics?canvasSetup=live", { waitUntil: "domcontentloaded" });
  await page.getByRole("dialog", { name: "Connect Canvas" }).waitFor();
  assert.equal(await button("Personal test").getAttribute("aria-pressed"), "true");
  await page.getByLabel("One-time local pairing code").waitFor();
  await audit("personal setup");
  console.log("PASS local launcher mode, pairing form and mobile setup");
  await page.setViewportSize({ width: 1280, height: 840 });
  await shot("local-setup");
  assert.deepEqual([...external], [], "Unexpected attempts outside loopback");
  assert.deepEqual(failures, []);
  console.log("PASS browser smoke, responsive dimensions, accessibility and network checks");
} catch (error) {
  console.error("Failure at", new URL(page.url()).pathname, "with", failures, [...external]);
  await shot("error-" + Date.now()).catch(() => {});
  throw error;
} finally {
  bridge.server.close();
  await browser.close();
}
