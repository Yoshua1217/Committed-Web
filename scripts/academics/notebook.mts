import { randomUUID } from "node:crypto";
import { indexLimit, type Snapshot } from "../../src/lib/academics.ts";
import { annotationLimit, createNoteInfo, noteLimit, pageInk, sameDocument, type NoteInfo } from "../../src/lib/academics-pdf.ts";
import type { Storage } from "./cache.mts";
import { LocalError, type JsonRow } from "./http.mts";
import type { canvasSource } from "./reader.mts";

type Entry = { owner: string; info: NoteInfo };
type Shelf = { revision: number; entries: Entry[] };
type Context = {
  account: string; owner: string; snapshot: Snapshot | null;
  source: ReturnType<typeof canvasSource> | null;
  beforeDownload: () => void;
};
export const noteRoutes = ["/notes/list", "/notes/open", "/notes/file", "/notes/page", "/notes/save"];

function protectedStore<T>(action: () => T): T {
  try { return action(); } catch { throw new LocalError("cache"); }
}

// One notebook object per one-use paired service. A profile and a Canvas
// identity must both match. A note outlives the short-lived sync snapshot.
export function privateNotebook(db: Storage) {
  let shelf: Shelf | null = null;
  let boundAccount = "";
  function write(account: string, rows: Parameters<Storage["writePrivate"]>[1]) {
    const result = protectedStore(() => db.writePrivate(account, rows));
    if (result === "conflict" || result === "quota") throw new LocalError(result);
  }

  return async function notes(path: string, input: JsonRow, ctx: Context) {
    const { account, source, snapshot } = ctx;
    if (!account || (boundAccount && boundAccount !== account)) throw new LocalError("access");
    boundAccount = account;
    if (!shelf) {
      const saved = protectedStore(() => db.readPrivate(account, "contents"));
      if (saved && !Array.isArray(saved.data)) throw new LocalError("cache");
      shelf = { revision: saved?.revision ?? 0, entries: saved?.data ?? [] };
    }
    const owners = new Set(shelf.entries.map(e => e.owner));
    // Without an active snapshot, offline reopening is safe only if this
    // Committed profile has a single unambiguous local Canvas identity.
    const owner = ctx.owner || (!source && owners.size === 1 ? [...owners][0] : "");
    const entries = shelf.entries.filter(e => e.owner === owner).map(e => e.info);
    if (path === "/notes/list") return { notes: entries };
    if (path === "/notes/open") {
      const course = snapshot?.courses.find(c => c.id === input.courseId);
      const file = course?.materials.find(m => m.id === input.id);
      if (!course || !file?.fileId || !owner) throw new LocalError("access");
      if (file.type !== "PDF" || !file.size || file.size > indexLimit(file)) throw new LocalError("file");
      if (input.updated !== file.updated) throw new LocalError("changed");
      const existing = entries.find(note => sameDocument(note, course, file));
      if (existing) return { note: existing };
      if (!source) throw new LocalError("uncached");
      if (shelf.entries.length >= noteLimit) throw new LocalError("quota");
      ctx.beforeDownload();
      const { bytes, pages } = await source.pdf(owner, course.id, file);
      const info = createNoteInfo(course, file, pages, randomUUID());
      const next = [{ owner, info }, ...shelf.entries];
      write(account, [
        { slot: "contents", revision: shelf.revision, data: next },
        { slot: info.id, revision: 0, data: bytes.toString("base64") },
      ]);
      shelf = { revision: shelf.revision + 1, entries: next };
      return { note: info };
    }
    const note = entries.find(n => n.id === input.noteId);
    if (!note) throw new LocalError("access");
    if (path === "/notes/file") {
      const pdf = protectedStore(() => db.readPrivate(account, note.id));
      if (!pdf || typeof pdf.data !== "string" || Buffer.byteLength(pdf.data, "base64") !== note.size) throw new LocalError("cache");
      return { pdf: pdf.data };
    }
    const page = input.page;
    if (typeof page !== "number" || !Number.isInteger(page) || page < 1 || page > note.pages) throw new LocalError("invalid");
    const slot = note.id + "/" + page;
    if (path === "/notes/page") {
      const saved = protectedStore(() => db.readPrivate(account, slot));
      if (!saved) return { revision: 0, objects: [] };
      const objects = pageInk.safeParse(saved.data);
      if (!objects.success) throw new LocalError("cache");
      return { revision: saved.revision, objects: objects.data };
    }
    if (path !== "/notes/save" || typeof input.revision !== "number" || !Number.isSafeInteger(input.revision) ||
        input.revision < 0 || !Array.isArray(input.objects) ||
        Buffer.byteLength(JSON.stringify(input.objects)) > annotationLimit) throw new LocalError("annotation");
    const ink = pageInk.safeParse(input.objects);
    if (!ink.success) throw new LocalError("annotation");
    write(account, [{ slot, revision: input.revision, data: ink.data }]);
    return { revision: input.revision + 1 };
  };
}
