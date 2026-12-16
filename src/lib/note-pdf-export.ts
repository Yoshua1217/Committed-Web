import type { InkPage, NoteSurface } from "./ink-model";

export type PdfExportMode = "all" | "current" | "bookmarks" | "custom";

export function isPdfExportableSurface(surface: NoteSurface | null | undefined): surface is NoteSurface {
  return Boolean(surface && !surface.deleted && (surface.kind === "pdf" || surface.kind === "ink" || surface.kind === "whiteboard"));
}

export function sanitizeExportBaseName(value: string, fallback = "Note"): string {
  return value
    .replace(/\.pdf$/i, "")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "")
    .trim() || fallback;
}

export function pdfExportFilename(noteTitle: string, surface: Pick<NoteSurface, "kind" | "name">): string {
  const genericSurface = surface.kind !== "pdf" && /^(handwriting|whiteboard)$/i.test(surface.name.trim());
  const rawName = genericSurface && noteTitle.trim() ? noteTitle : (surface.name.trim() || noteTitle.trim() || "Note");
  const base = sanitizeExportBaseName(rawName, "Note");
  return surface.kind === "pdf" ? `${base}-annotated.pdf` : `${base}.pdf`;
}

export function parsePageRange(input: string, totalPages: number): { pageNumbers: number[]; error: string | null } {
  const trimmed = input.trim();
  if (!trimmed) return { pageNumbers: [], error: "Enter page numbers like 1-4, 7." };
  if (totalPages < 1) return { pageNumbers: [], error: "There are no pages to export." };

  const numbers = new Set<number>();
  for (const rawPart of trimmed.split(",")) {
    const part = rawPart.trim();
    if (!part) return { pageNumbers: [], error: "Use page numbers like 1-4, 7." };
    const pieces = part.split("-").map((piece) => piece.trim());
    if (pieces.length > 2 || pieces.some((piece) => !/^\d+$/.test(piece))) {
      return { pageNumbers: [], error: "Use page numbers like 1-4, 7." };
    }
    const start = Number(pieces[0]);
    const end = pieces.length === 2 ? Number(pieces[1]) : start;
    if (start < 1 || end < start || end > totalPages) {
      return { pageNumbers: [], error: `Choose pages between 1 and ${totalPages}.` };
    }
    for (let page = start; page <= end; page += 1) numbers.add(page);
  }
  return { pageNumbers: Array.from(numbers).sort((a, b) => a - b), error: null };
}

export function selectPagesForPdfExport(
  pages: InkPage[],
  mode: PdfExportMode,
  options: { currentPageId?: string | null; customRange?: string } = {},
): { pages: InkPage[]; error: string | null } {
  if (!pages.length) return { pages: [], error: "There are no pages to export." };
  if (mode === "all") return { pages, error: null };
  if (mode === "current") {
    const current = pages.find((page) => page.id === options.currentPageId) ?? pages[0];
    return { pages: current ? [current] : [], error: current ? null : "No active page found." };
  }
  if (mode === "bookmarks") {
    const bookmarked = pages.filter((page) => page.bookmark);
    return bookmarked.length
      ? { pages: bookmarked, error: null }
      : { pages: [], error: "No bookmarked pages yet." };
  }
  const parsed = parsePageRange(options.customRange ?? "", pages.length);
  if (parsed.error) return { pages: [], error: parsed.error };
  const selected = new Set(parsed.pageNumbers);
  return { pages: pages.filter((_, index) => selected.has(index + 1)), error: null };
}
