"use client";

import { useEffect, useState } from "react";
import { bridgePort, browserTestPort, retention, type Course, type Material, type LocalMode, type Snapshot } from "@/lib/academics";
import { organize, setLocalDone, type CourseLayout } from "@/lib/academics-courses";
import type { NoteAction } from "@/lib/academics-pdf";
import { createNotebook, type LocalNotebook } from "./local-notebook";
import { demoSnapshot } from "@/lib/academics-demo";
import { localOrigin } from "@/lib/academics-setup";
import type { GradingPlan } from "@/lib/academics-grading";

const messages = {
  pair: "That pairing code is invalid, expired or already used. Restart the local service for a new code.",
  mode: "Choose the same mode you started in the terminal, then enter the local pairing code again.",
  expired: "The local session ended. Restart the service and pair again.",
  unavailable: "The local service did not respond. Check the terminal and try again.",
  offline: "Canvas is unreachable. Check your connection and retry.",
  announcementSync: "The announcement request failed. Try syncing again when Canvas is available.",
  fileSync: "Canvas could not return files or modules. Try syncing again later.",
  auth: "Canvas could not verify your account. Check access privately in Canvas and restart the service.",
  access: "Canvas denied access. Check your institutional permissions.",
  mismatch: "Another Canvas identity owns this cache. Reconnect the original account or clear its offline cache first.",
  limited: "Sync is rate limited. Wait at least 30 seconds before trying again.",
  busy: "A local operation is already running. Try again shortly.",
  invalid: "The response was incomplete or unexpected. The last successful snapshot is unchanged.",
  unsafe: "A redirect, course or identity check failed. Sync stopped to protect your data.",
  bounds: "Sync reached a request, time or size limit. No partial results were saved.",
  cache: "Windows could not open or update the protected cache. Check your local profile and disk space.",
  file: "This file requires a different host, a redirect or an unsupported format. Open the original in Canvas.",
  extraction: "No readable text was found. Scans, protected documents and some encoded files need the original viewer.",
  changed: "This material has changed in Canvas. Sync again to get the new version.",
  pdf: "This PDF is damaged, protected or outside the 200-page limit. Open the original in Canvas.",
  uncached: "There is no local copy of this PDF yet. Reconnect in personal mode to open it once.",
  quota: "This computer’s Canvas notebook has reached its storage limit. Existing notes are unchanged.",
  conflict: "This page has changed elsewhere. Reopen the note to see the saved version. Your changes did not replace it.",
  annotation: "This annotation exceeds the page limit or uses an unsupported format. Undo your last change and retry.",
  local: "Pairing is available only in Committed on this computer at http://localhost:3000.",
};

type User = { uid: string };
type Session = { profile: string; key: string; mode: LocalMode; expires: number };
type Action = "organize" | "done" | "resolve" | "pair" | "snapshot" | "sync" | "read" | "disconnect" | "clear" | "index" | "forget" | "grading";
type ResponseData = { version?: number; snapshot: Snapshot | null; mode: LocalMode; session?: string };

// Tab memory only. A new Firebase user object cannot inherit a previous
// account's capability. The browser never receives a Canvas credential.
const sessions = new WeakMap<User, Session>();
const examples = new WeakMap<User, Snapshot>();
const notebooks = new WeakMap<User, { session?: Session; notebook: LocalNotebook }>();

async function transport(action: Action | NoteAction, profile: string, key: string, data: object) {
  if (!localOrigin()) throw new Error(messages.local);
  let response: Response;
  try {
    const port = window.location.origin === "http://127.0.0.1:3016" ? browserTestPort : bridgePort;
    response = await fetch(`http://127.0.0.1:${port}/${action}`, {
      method: "POST", mode: "cors", credentials: "omit", cache: "no-store", redirect: "error",
      referrerPolicy: "no-referrer", signal: AbortSignal.timeout(action === "sync" ? 150000 : 60000),
      headers: {
        "Content-Type": "application/json", "X-Academics-Profile": profile,
        Authorization: "Bearer " + key,
      },
      body: JSON.stringify(data),
    });
  } catch {
    throw new Error(messages.unavailable);
  }
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const code: keyof typeof messages = result?.error;
    throw new Error(Object.hasOwn(messages, code) ? messages[code] : messages.invalid);
  }
  return result;
}

export function notebookFor(user: User) {
  const session = sessions.get(user);
  const previous = notebooks.get(user);
  if (previous && previous.session === session) return previous.notebook;
  const expired = () => sessions.get(user) !== session || (!!session && Date.now() >= session.expires);
  const notebook = createNotebook(session?.mode ?? "demo", async (action, data) => {
    if (!session || expired()) throw new Error(messages.expired);
    const result = await transport(action, session.profile, session.key, data);
    if (sessions.get(user) !== session || !result) throw new Error(messages.expired);
    session.expires = Date.now() + 30 * 60_000;
    return result;
  }, expired);
  notebooks.set(user, { session, notebook });
  return notebook;
}

async function request(action: Action, profile: string, key: string, data: object): Promise<ResponseData> {
  const result = await transport(action, profile, key, data);
  if (action === "disconnect") return result;
  if (!result || !["mock", "offline", "live"].includes(result.mode) ||
    (action === "pair" && !/^[a-f0-9]{64}$/.test(result.session)) ||
    (result.snapshot !== null && (!Array.isArray(result.snapshot?.courses) || !Array.isArray(result.snapshot?.changes) ||
      !Number.isFinite(Date.parse(result.snapshot?.syncedAt))))) throw new Error(messages.invalid);
  return result;
}

async function profileHash(user: User) {
  const bytes = new TextEncoder().encode("committed/academics/v1/" + user.uid);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, value => value.toString(16).padStart(2, "0")).join("");
}

export function useAcademics(user: User) {
  const [existing] = useState(() => sessions.get(user));
  const [mode, setMode] = useState<LocalMode | "demo">(existing?.mode ?? "demo");
  const [snapshot, setSnapshot] = useState<Snapshot | null>(() => existing ? null : examples.get(user) ?? demoSnapshot(new Date()));
  const [pending, setPending] = useState<Action | "openPdf" | null>(existing ? "snapshot" : null);
  const [legacy, setLegacy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (mode === "demo" && snapshot) examples.set(user, snapshot);
  }, [mode, snapshot, user]);

  useEffect(() => {
    if (!existing) return;
    let active = true;
    const timer = window.setTimeout(() => {
      request("snapshot", existing.profile, existing.key, {}).then(result => {
        if (active) {
          existing.expires = Date.now() + 30 * 60_000;
          setLegacy(result.version !== 2);
          setSnapshot(result.snapshot);
        }
      }).catch(e => {
        if (active) setError(e.message);
      }).finally(() => {
        if (active) setPending(null);
      });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [existing]);

  useEffect(() => {
    const update = () => {
      const time = Date.now();
      setNow(time);
      const session = sessions.get(user);
      if (session && time >= session.expires) {
        sessions.delete(user);
        setSnapshot(null);
        setError(messages.expired);
      } else if (session && snapshot && time - Date.parse(snapshot.syncedAt) >= retention) {
        setSnapshot(null);
      }
    };
    const timer = window.setInterval(update, 30_000);
    window.addEventListener("focus", update);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", update); };
  }, [user, snapshot]);

  async function run(action: Action, data: object = {}, code = "") {
    if (pending) return false;
    setPending(action);
    setError("");
    try {
      let session = sessions.get(user);
      if (action === "pair") {
        if (!localOrigin()) throw new Error(messages.local);
        if (!/^AC-[a-f0-9]{32}$/.test(code)) throw new Error(messages.pair);
        const profile = await profileHash(user);
        const result = await request(action, profile, code, data);
        session = { profile, key: result.session!, mode: result.mode, expires: Date.now() + 30 * 60_000 };
        sessions.set(user, session);
        setLegacy(result.version !== 2);
        setMode(result.mode);
        setSnapshot(result.snapshot);
      } else if (action === "disconnect") {
        if (session) {
          await request(action, session.profile, session.key, {}).catch(() => {
            setError("This page disconnected. Close the local terminal to stop any remaining service.");
          });
        }
        sessions.delete(user);
        setLegacy(false);
        setMode("demo");
        setSnapshot(demoSnapshot(new Date()));
      } else {
        if (!session) throw new Error(messages.expired);
        const result = await request(action, session.profile, session.key, data);
        setLegacy(result.version !== 2);
        session.expires = Date.now() + 30 * 60_000;
        setSnapshot(result.snapshot);
      }
      setNow(Date.now());
      return true;
    } catch (e) {
      setError(e instanceof Error && Object.values(messages).includes(e.message) ? e.message : messages.invalid);
      return false;
    } finally {
      setPending(null);
    }
  }

  function mark(courseId: string, id: string, read: boolean) {
    if (mode !== "demo") return void run("read", { courseId, id, read });
    setSnapshot(current => current && ({
      ...current, courses: current.courses.map(c => c.id !== courseId ? c : {
        ...c, announcements: c.announcements.map(a => a.id === id ? { ...a, read } : a),
      }),
    }));
  }

  async function saveCourses(courses: CourseLayout) {
    if (mode !== "demo") return run("organize", { courses, syncedAt: snapshot?.syncedAt });
    const next = snapshot && organize(snapshot, courses);
    if (next) setSnapshot(next);
    return !!next;
  }

  async function markDone(courseId: string, id: string, done: boolean) {
    if (mode !== "demo") return run("done", { courseId, id, done, syncedAt: snapshot?.syncedAt });
    const next = snapshot && setLocalDone(snapshot, courseId, id, done);
    if (next) setSnapshot(next);
    return !!next;
  }

  async function applyGrading(courseId: string, plan: GradingPlan | null) {
    if (mode !== "demo") return run("grading", {
      courseId, plan, syncedAt: snapshot?.syncedAt, confirm: plan ? "apply-local-grading" : "restore-canvas",
    });
    setSnapshot(current => current && ({
      ...current, courses: current.courses.map(c => c.id === courseId ? { ...c, grading: plan ?? undefined } : c),
    }));
    return true;
  }

  async function openPdf(course: Course, material: Material | File) {
    if (pending) return false;
    setPending("openPdf");
    setError("");
    try {
      const book = notebookFor(user);
      if (mode !== book.mode || book.expired()) throw new Error(messages.expired);
      if (material instanceof File) {
        if (!snapshot || legacy) throw new Error(messages.unavailable);
        await book.importPdf(course, material, snapshot.syncedAt);
      } else await book.open(course, material);
      return true;
    } catch (e) {
      setError(e instanceof Error && Object.values(messages).includes(e.message) ? e.message : messages.pdf);
      return false;
    } finally { setPending(null); }
  }

  return { mode, snapshot, pending, error, now, run, mark, legacy, markDone, saveCourses, applyGrading, openPdf, dismiss: () => setError("") };
}

export type Academics = ReturnType<typeof useAcademics>;
