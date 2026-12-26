import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { canvasHttp } from "../scripts/academics/http.mts";
import { canvasSource } from "../scripts/academics/reader.mts";
import { extractText, pdfPages } from "../scripts/academics/extract.mts";
import { PDFDocument } from "pdf-lib";
import { mockCanvas } from "../scripts/academics/mock.mts";
import { reconcile } from "../scripts/academics/cache.mts";

const token = randomUUID();
const base = "https://canvas.ualberta.ca";
const link = base + "/files/1/download?download_frd=1";
const mime = "text/plain";

test("Notes only accepts complete, readable PDFs within page and geometry bounds", async () => {
  await assert.rejects(pdfPages(Buffer.from("<html>login</html>%%EOF")), { code: "file" });
  await assert.rejects(pdfPages(Buffer.from("%PDF-1.5 truncated")), { code: "pdf" });
  await assert.rejects(pdfPages(Buffer.from("%PDF-1.5\nbroken\n%%EOF")), { code: "pdf" });
  const long = await PDFDocument.create();
  for (let i = 0; i < 201; i++) long.addPage([612, 792]);
  await assert.rejects(pdfPages(Buffer.from(await long.save())), { code: "pdf" });
  const huge = await PDFDocument.create();
  huge.addPage([10000, 10000]);
  await assert.rejects(pdfPages(Buffer.from(await huge.save())), { code: "pdf" });
});

test("Notes revalidates enrollment, mime, file name, size, version and availability before retaining a PDF", async () => {
  const mock = mockCanvas();
  const api = canvasSource(token, mock);
  const file = (await api.sync("9901")).courses[0].materials[0];
  await assert.rejects(api.pdf("9901", "102", file), { code: "access" });
  await assert.rejects(api.pdf("9901", "101", { ...file, type: "Text" }), { code: "file" });
  await assert.rejects(api.pdf("9901", "101", { ...file, size: 6 * 1024 * 1024 + 1 }), { code: "file" });
  await assert.rejects(api.pdf("9901", "101", { ...file, filename: "Different.pdf" }), { code: "changed" });
  for (const [fields, code] of [
    [{ hidden_for_user: true }, "access"], [{ course_id: "102" }, "access"], [{ locked: true }, "access"],
    [{ size: 1 }, "changed"], [{ "content-type": "text/html" }, "changed"], [{ updated_at: "2020-01-01T00:00:00Z" }, "changed"],
    [{ url: "https://other.invalid/files/51/download" }, "file"],
  ]) {
    let downloads = 0;
    const source = canvasSource(token, async (url, options) => {
      if (url.pathname.endsWith("/download")) downloads++;
      const result = await mock(url, options);
      return url.pathname.endsWith("/files/51") ? Response.json({ ...await result.json(), ...fields }) : result;
    });
    await assert.rejects(source.pdf("9901", "101", file), { code });
    assert.equal(downloads, 0);
  }
  for (const status of [302, 403, 404, 410]) {
    const source = canvasSource(token, (url, options) => url.pathname.endsWith("/download")
      ? Promise.resolve(new Response("expired", { status })) : mock(url, options));
    await assert.rejects(source.pdf("9901", "101", file), { code: "file" });
  }
});

test("file downloads have no bearer or cookies, allow only a matching same-host file and refuse redirects", async () => {
  const requests = [];
  const client = canvasHttp(token, async (url, options) => {
    requests.push({ url, options });
    return new Response(null, { status: 302, headers: { Location: "https://cdn.invalid/private" } });
  });
  for (const href of [
    "https://cdn.invalid/files/1/download", "http://canvas.ualberta.ca/files/1/download",
    base + "/courses/8/files/1/download", base + "/files/2/download",
    link + "&access_token=forbidden", link + "&next=https://outside.invalid", link + "#part",
    "https://user@canvas.ualberta.ca/files/1/download",
  ]) await assert.rejects(client.download(href, "7", "1", mime, 3), { code: "file" });
  assert.equal(requests.length, 0);
  await assert.rejects(client.download(link, "7", "1", mime, 3), { code: "file" });
  assert.equal(requests.length, 1);
  const { options } = requests[0];
  assert.equal(options.method, "GET");
  assert.equal(options.redirect, "manual");
  assert.equal(options.credentials, "omit");
  assert.equal(options.headers.Authorization, undefined);
  assert.equal(JSON.stringify(requests).includes(token), false);
});

test("metadata size and type are enforced while streaming and before extracting", async () => {
  for (const [body, type, code] of [
    ["data", "text/plain", "bounds"],
    ["hi", "text/plain", "file"],
    ["abc", "text/html", "file"],
    ["abc", "application/pdf", "file"],
  ]) {
    const http = canvasHttp(token, async () => new Response(body, { headers: { "Content-Type": type } }));
    await assert.rejects(http.download(link, "4", "1", mime, 3), { code });
  }
  await assert.rejects(extractText(Buffer.from("<html>"), "application/pdf"), { code: "file" });
  await assert.rejects(extractText(Buffer.from([65, 0, 3]), mime), { code: "file" });
  await assert.rejects(extractText(Buffer.from([255, 254]), mime), { code: "extraction" });
  await assert.rejects(extractText(Buffer.alloc(256 * 1024 + 1), mime), { code: "file" });
  const truncated = await extractText(Buffer.from("z".repeat(90000)), mime);
  assert.equal(truncated.text.length, 80000);
  assert.equal(truncated.truncated, true);
});

test("a sync downloads no attachments, explicit selections index a PDF and a TXT locally", async () => {
  const mock = mockCanvas();
  const downloads = [];
  const service = canvasSource(token, async (url, init) => {
    if (url.pathname.endsWith("/download")) downloads.push(url.pathname);
    return mock(url, init);
  });
  const data = await service.sync("9901");
  const [pdf, txt, module] = data.courses[0].materials;
  assert.equal(downloads.length, 0);
  await assert.rejects(service.index("9901", "101", module), { code: "file" });
  await assert.rejects(service.index("9901", "101", { ...pdf, size: 99999999 }), { code: "file" });
  await assert.rejects(service.index("9901", "303", txt), { code: "access" });
  await assert.rejects(service.index("999", "101", txt), { code: "auth" });
  await assert.rejects(service.index("9901", "101", { ...pdf, title: "wrong.pdf" }), { code: "changed" });
  assert.equal(downloads.length, 0);
  pdf.indexed = await service.index("9901", "101", pdf);
  txt.indexed = await service.index("9901", "101", txt);
  assert.match(pdf.indexed.text, /glossary/);
  assert.match(txt.indexed.text, /Valgrind/);
  assert.deepEqual(downloads, ["/files/51/download", "/files/52/download"]);
  const next = await service.sync("9901");
  next.courses[0].materials[0].size++;
  const refreshed = reconcile(data, next);
  assert.equal(refreshed.courses[0].materials[0].indexed, undefined);
  assert.equal(refreshed.courses[0].materials[1].indexed.text, txt.indexed.text);
});

test("changed visibility and identity are rechecked before fetching file bytes", async () => {
  const mock = mockCanvas();
  const original = canvasSource(token, mock);
  const file = (await original.sync("9901")).courses[0].materials[1];
  for (const fields of [{ hidden_for_user: true }, { locked_for_user: true }, { course_id: "44" }, { id: "6" }]) {
    let downloaded = false;
    const reader = canvasSource(token, async (url, options) => {
      if (url.pathname.endsWith("/download")) downloaded = true;
      const result = await mock(url, options);
      return url.pathname.endsWith("/files/52") ? Response.json({ ...await result.json(), ...fields }) : result;
    });
    await assert.rejects(reader.index("9901", "101", file), { code: "access" });
    assert.equal(downloaded, false);
  }
});
