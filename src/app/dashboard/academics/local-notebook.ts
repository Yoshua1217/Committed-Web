import { annotationLimit, createNoteInfo, pageInk, sameDocument, type InkRevision, type NoteAction, type NoteInfo } from "@/lib/academics-pdf";
import type { Course, LocalMode, Material } from "@/lib/academics";
import type { InkObject } from "@/lib/ink-model";

type Send = (action: NoteAction, data: object) => Promise<{
  notes?: NoteInfo[]; note?: NoteInfo; pdf?: string; revision?: number; objects?: unknown;
}>;

// Only the unconnected, fictional demo uses in-tab data. Personal and
// offline modes always read and save through the paired local notebook.
export function createNotebook(mode: LocalMode | "demo", send: Send, expired: () => boolean) {
  const samples: NoteInfo[] = [];
  const samplePages = new Map<string, InkRevision>();
  const temporary = mode === "demo";
  const invalid = "Could not open this local note. Check the companion and try again.";
  return {
    mode, expired,
    current: null as NoteInfo | null,
    clearSelection() { this.current = null; },
    async open(course: Course, item: Material) {
      let note: NoteInfo | undefined;
      if (temporary) {
        note = samples.find(n => sameDocument(n, course, item));
        if (!note) {
          note = createNoteInfo(course, item, 2, crypto.randomUUID());
          samples.unshift(note);
        }
      } else {
        note = (await send("notes/open", { courseId: course.id, id: item.id, updated: item.updated })).note;
      }
      if (!note || !sameDocument(note, course, item)) throw new Error(invalid);
      this.current = note;
    },
    async importPdf(course: Course, file: File, syncedAt: string) {
      if (temporary || expired() || file.type !== "application/pdf" || !/\.pdf$/i.test(file.name) ||
          file.size <= 0 || file.size > 6 * 1024 * 1024) throw new Error(invalid);
      const pdf = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = reader.onabort = () => reject(new Error(invalid));
        reader.onload = () => {
          const value = String(reader.result);
          const prefix = "data:application/pdf;base64,";
          if (!value.startsWith(prefix)) reject(new Error(invalid));
          else resolve(value.slice(prefix.length));
        };
        reader.readAsDataURL(file);
      });
      const { note } = await send("notes/import", {
        courseId: course.id, syncedAt, filename: file.name, type: file.type, pdf, confirm: "save-private-pdf",
      });
      if (!note || note.courseId !== course.id || note.term !== course.term || note.size !== file.size) throw new Error(invalid);
      this.current = note;
    },
    async list() {
      if (temporary) return [...samples];
      const { notes } = await send("notes/list", {});
      if (!Array.isArray(notes)) throw new Error(invalid);
      return notes;
    },
    async file(note: NoteInfo) {
      let bytes: Uint8Array<ArrayBuffer>;
      if (temporary) {
        const { samplePdf } = await import("@/lib/academics-sample-pdf");
        bytes = new Uint8Array(await samplePdf(note.filename));
      } else {
        const { pdf } = await send("notes/file", { noteId: note.id });
        if (!pdf || pdf.length > 8 * 1024 * 1024) throw new Error(invalid);
        const raw = atob(pdf);
        if (raw.length !== note.size || !raw.startsWith("%PDF-")) throw new Error(invalid);
        bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      }
      return new Blob([bytes], { type: "application/pdf" });
    },
    async page(noteId: string, page: number): Promise<InkRevision> {
      if (temporary) return samplePages.get(noteId + "/" + page) ?? { objects: [], revision: 0 };
      const data = await send("notes/page", { noteId, page });
      const ink = pageInk.safeParse(data.objects);
      if (!ink.success || typeof data.revision !== "number" || !Number.isSafeInteger(data.revision)) throw new Error(invalid);
      return { objects: ink.data, revision: data.revision };
    },
    async save(noteId: string, page: number, revision: number, items: InkObject[]) {
      const result = pageInk.safeParse(items);
      if (!result.success || new TextEncoder().encode(JSON.stringify(items)).length > annotationLimit) {
        throw new Error("This page cannot save that annotation. Undo your last change and try again.");
      }
      const objects = result.data;
      if (temporary) {
        const key = noteId + "/" + page;
        if ((samplePages.get(key)?.revision ?? 0) !== revision) throw new Error("The sample page changed. Reopen the note.");
        samplePages.set(key, { objects, revision: revision + 1 });
        return revision + 1;
      }
      const saved = await send("notes/save", { noteId, page, revision, objects });
      if (saved.revision !== revision + 1) throw new Error("The last change could not be confirmed. Reopen the note before editing.");
      return saved.revision;
    },
  };
}

export type LocalNotebook = ReturnType<typeof createNotebook>;
