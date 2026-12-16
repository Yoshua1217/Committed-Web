import type { MarkdownNote, NoteFolder } from "./notes-service";

export function partitionNotebooks(folders: NoteFolder[]): {
  activeNotebooks: NoteFolder[];
  archivedNotebooks: NoteFolder[];
} {
  const activeNotebooks: NoteFolder[] = [];
  const archivedNotebooks: NoteFolder[] = [];
  for (const folder of folders) {
    if (folder.kind !== "notebook") continue;
    if (folder.archived) archivedNotebooks.push(folder);
    else activeNotebooks.push(folder);
  }
  return { activeNotebooks, archivedNotebooks };
}

/** Collects the target folder plus every nested subfolder inside it. */
export function collectDescendantFolderIds(folderId: string, folders: NoteFolder[]): Set<string> {
  const target = folders.find((folder) => folder.id === folderId);
  const ids = new Set<string>([folderId]);
  if (target?.kind === "notebook") {
    for (const folder of folders) {
      if (folder.notebookId === folderId) ids.add(folder.id);
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const folder of folders) {
      if (folder.parentId && ids.has(folder.parentId) && !ids.has(folder.id)) {
        ids.add(folder.id);
        changed = true;
      }
    }
  }
  return ids;
}

/** Collects every note belonging to the target folder or any of its descendants. */
export function collectFolderNotes(folderId: string, folders: NoteFolder[], notes: MarkdownNote[]): MarkdownNote[] {
  const target = folders.find((folder) => folder.id === folderId);
  const folderIds = collectDescendantFolderIds(folderId, folders);
  return notes.filter((note) =>
    folderIds.has(note.folderId) || (target?.kind === "notebook" && note.notebookId === folderId),
  );
}

/** Picks the next active note to show after deleting or archiving away from the current selection. */
export function pickFallbackNote(
  notes: MarkdownNote[],
  excludedNoteIds: Set<string>,
  archivedNotebookIds: Set<string>,
): MarkdownNote | null {
  const remaining = notes.filter((note) => !excludedNoteIds.has(note.id));
  return remaining.find((note) => !archivedNotebookIds.has(note.notebookId)) ?? null;
}

export function formatFolderDeleteSummary(subfolderCount: number, noteCount: number): string {
  const parts: string[] = [];
  if (noteCount > 0) parts.push(`${noteCount} note${noteCount === 1 ? "" : "s"}`);
  if (subfolderCount > 0) parts.push(`${subfolderCount} subfolder${subfolderCount === 1 ? "" : "s"}`);
  if (!parts.length) return "will be permanently removed from your notes on every device.";
  return `and its ${parts.join(" and ")} will be permanently removed from your notes on every device.`;
}
