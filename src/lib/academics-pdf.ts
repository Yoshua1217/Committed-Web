import { z } from "zod";
import type { Course, Material } from "./academics.ts";

export const noteLimit = 32;
export const annotationLimit = 1024 * 1024;
export const pageLimit = 200;
const coord = z.number().min(-16384).max(16384);
const fraction = z.number().min(0).max(1);
const point = z.strictObject({ x: coord, y: coord, p: fraction, t: z.number().nonnegative() });

// Only local strokes and plain-text labels. No arbitrary image URLs, remote
// resources, task references, embedded HTML or synced note identifiers.
export const pageInk = z.array(z.strictObject({
  id: z.uuid(), kind: z.enum(["stroke", "text"]),
  points: z.array(point).max(20000), color: z.string().regex(/^#[a-fA-F0-9]{6}$/),
  width: z.number().positive().max(1024), opacity: fraction, pressure: fraction,
  style: z.enum(["pen", "highlighter"]), order: z.number().nonnegative(),
  text: z.string().trim().min(1).max(500).optional(),
  x: coord.optional(), y: coord.optional(), w: coord.optional(), h: coord.optional(),
})).max(2500).refine(items =>
  new Set(items.map(v => v.id)).size === items.length &&
  items.every(item => item.kind === "text"
    ? item.text && item.x !== undefined && item.y !== undefined && !item.points.length
    : item.points.length > 0 && item.text === undefined));

export type PrivateInk = z.infer<typeof pageInk>;
export type InkRevision = { revision: number; objects: PrivateInk };
export type NoteInfo = {
  id: string;
  localCopy?: true;
  courseId: string;
  code: string;
  term: string;
  fileId: string;
  filename: string;
  module: string;
  updated: string;
  added: string;
  size: number;
  pages: number;
};
export type NoteAction = "notes/import" | "notes/open" | "notes/list" | "notes/file" | "notes/page" | "notes/save";

export function safePdfName(original: string) {
  const name = original.normalize("NFC").split(/[/\\]/).at(-1) ?? "";
  const cleaned = name.replace(/[\p{Cc}\p{Cf}<>:"|?*]/gu, "_").replace(/^[. ]+|[. ]+$/g, "");
  const stem = cleaned.replace(/\.pdf$/i, "").slice(0, 156).trim() || "Canvas document";
  const prefix = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem) ? "_" : "";
  return prefix + stem + (cleaned.match(/\.pdf$/i)?.[0] ?? ".pdf");
}

export function sameDocument(doc: NoteInfo, course: Course, item: Material) {
  return doc.courseId === course.id && doc.fileId === item.fileId && doc.updated === item.updated &&
    doc.size === item.size && doc.term === course.term && doc.filename === safePdfName(item.filename || item.title);
}

export function createNoteInfo(course: Course, item: Material, pages: number, id: string): NoteInfo {
  if (!item.fileId || !item.size || !item.updated) throw new Error("Missing file metadata");
  return {
    id, courseId: course.id, code: course.code, term: course.term, module: item.module,
    fileId: item.fileId, filename: safePdfName(item.filename || item.title),
    updated: item.updated, added: new Date().toISOString(), size: item.size, pages,
  };
}
