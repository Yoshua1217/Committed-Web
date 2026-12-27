import { canMarkDone, retention, type Snapshot } from "../../src/lib/academics.ts";
import { LocalError } from "./http.mts";
import type { sqliteStore } from "./sqlite.mjs";

export type Storage = ReturnType<typeof sqliteStore>;
interface Envelope {
  version: 1;
  account: string;
  owner: string;
  snapshot: Snapshot;
}

function safeStorage<T>(action: () => T) {
  try {
    return action();
  } catch {
    throw new LocalError("cache");
  }
}

export function loadCache(db: Storage, account: string, owner: string | null, now = Date.now()) {
  const saved = safeStorage(() => {
    const raw = db.load(account);
    if (!raw) return null;
    const data: Envelope = JSON.parse(raw);
    if (data.version !== 1 || data.account !== account || !/^[1-9]\d{0,19}$/.test(data.owner) ||
        !Array.isArray(data.snapshot.courses) || !Array.isArray(data.snapshot.changes) ||
        !Number.isFinite(Date.parse(data.snapshot.syncedAt))) throw new Error("Invalid snapshot");
    return data;
  });
  if (!saved) return null;
  // Never silently replace a Committed profile's cache with a different
  // Canvas identity. Clearing that profile is an explicit offline operation.
  if (owner !== null && owner !== saved.owner) throw new LocalError("mismatch");
  if (now - Date.parse(saved.snapshot.syncedAt) >= retention) return null;
  for (const course of saved.snapshot.courses) {
    for (const file of course.materials) {
      if (file.indexed && now - Date.parse(file.indexed.at) >= retention) delete file.indexed;
    }
  }
  return saved;
}

export function saveCache(db: Storage, account: string, owner: string, snapshot: Snapshot) {
  const data: Envelope = { version: 1, account, owner, snapshot };
  safeStorage(() => db.save(account, JSON.stringify(data)));
}

export function clearCache(db: Storage, account: string) {
  safeStorage(() => db.clear(account));
}

// Carry forward local reads and a short timeline only while the course,
// assignment and corresponding posted score are still available to this user.
export function reconcile(previous: Snapshot | null, incoming: Snapshot): Snapshot {
  if (!previous) return incoming;
  const changes: Snapshot["changes"] = [];
  const visible = new Set<string>();
  const prior = new Map(previous.courses.map(c => [c.id, c]));
  for (const course of incoming.courses) {
    const old = prior.get(course.id);
    if (!old) continue;
    // A local name belongs to this Canvas course. Personal completion
    // marks apply only to an unchanged task, never to a revised deadline.
    if (old.nickname) course.nickname = old.nickname;
    const done = new Map(old.assignments.filter(a => a.doneHere).map(a => [a.id, a]));
    for (const item of course.assignments) {
      const before = done.get(item.id);
      if (before && canMarkDone(item) && before.due === item.due && before.title === item.title &&
          before.groupId === item.groupId && before.method === item.method) item.doneHere = true;
    }
    // Keep a confirmed outline only for the exact offering. Changes to
    // assignments or available points suspend the projection on review.
    if (old.grading && old.code === course.code && old.term === course.term) course.grading = old.grading;
    const files = new Map(old.materials.map(file => [file.id, file]));
    for (const item of course.materials) {
      const last = files.get(item.id);
      if (item.fileId && last?.indexed && item.updated && item.updated === last.updated &&
          item.title === last.title && item.size === last.size && item.type === last.type &&
          Date.parse(incoming.syncedAt) - Date.parse(last.indexed.at) < retention) {
        item.indexed = last.indexed;
      }
    }
    const notices = new Map(old.announcements.map(a => [a.id, a]));
    for (const notice of course.announcements) {
      const before = notices.get(notice.id);
      notice.read = !!before?.read && before.title === notice.title && before.body === notice.body && before.posted === notice.posted;
    }
    const grades = new Map(old.assignments.map(a => [a.id, a.score]));
    for (const item of course.assignments) {
      if (item.score === null) continue;
      visible.add(course.id + "/" + item.id);
      const before = grades.get(item.id);
      if (before !== undefined && before !== item.score) {
        changes.push({
          courseId: course.id, assignmentId: item.id, before, after: item.score, at: incoming.syncedAt,
        });
      }
    }
  }
  if (previous.organized) {
    const order = new Map(previous.courses.map((course, index) => [course.id, index]));
    const rank = (id: string) => order.get(id) ?? order.size;
    incoming.courses.sort((a, b) => rank(a.id) - rank(b.id));
    incoming.organized = true;
  }
  const oldest = Date.parse(incoming.syncedAt) - retention;
  const history = previous.changes.filter(change =>
    visible.has(change.courseId + "/" + change.assignmentId) && Date.parse(change.at) > oldest);
  return { ...incoming, changes: [...changes, ...history].slice(0, 60) };
}
