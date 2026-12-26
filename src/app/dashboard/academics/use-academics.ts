"use client";

import { useEffect, useState } from "react";
import { bridgePort, retention, type LocalMode, type Snapshot } from "@/lib/academics";
import { demoSnapshot } from "@/lib/academics-demo";

import type { GradingPlan } from "@/lib/academics-grading";

const messages = {
  pair: "That pairing code is invalid, expired or already used. Restart the local service for a new code.",
  mode: "Choose the same mode you started in the terminal, then enter the local pairing code again.",
  expired: "The local session ended. Restart the service and pair again.",
  unavailable: "The local service did not respond. Check the terminal and try again.",
  offline: "Canvas is unreachable. Check your connection and retry.",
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
  changed: "The material has changed in Canvas. Sync again before indexing.",
  local: "Pairing is available only in Committed on this computer at http://localhost:3000.",
};

type User = { uid: string };
type Session = { profile: string; key: string; mode: LocalMode; expires: number };
type Action = "pair" | "snapshot" | "sync" | "read" | "disconnect" | "clear" | "index" | "forget" | "grading";
type ResponseData = { snapshot: Snapshot | null; mode: LocalMode; session?: string };

// Tab memory only. A new Firebase user object cannot inherit a previous
// account's capability. The browser never receives a Canvas credential.
const sessions = new WeakMap<User, Session>();

export function localOrigin() {
  return typeof window !== "undefined" && ["http://localhost:3000", "http://127.0.0.1:3000", "http://127.0.0.1:3016"].includes(window.location.origin);
}

async function request(action: Action, profile: string, key: string, data: object): Promise<ResponseData> {
  if (!localOrigin()) throw new Error(messages.local);
  let response: Response;
  try {
    response = await fetch(`http://127.0.0.1:${bridgePort}/${action}`, {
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
  const [snapshot, setSnapshot] = useState<Snapshot | null>(() => existing ? null : demoSnapshot(new Date()));
  const [pending, setPending] = useState<Action | null>(existing ? "snapshot" : null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!existing) return;
    let active = true;
    const timer = window.setTimeout(() => {
      request("snapshot", existing.profile, existing.key, {}).then(result => {
        if (active) {
          existing.expires = Date.now() + 30 * 60_000;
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
        setMode(result.mode);
        setSnapshot(result.snapshot);
      } else if (action === "disconnect") {
        if (session) {
          await request(action, session.profile, session.key, {}).catch(() => {
            setError("This page disconnected. Close the local terminal to stop any remaining service.");
          });
        }
        sessions.delete(user);
        setMode("demo");
        setSnapshot(demoSnapshot(new Date()));
      } else {
        if (!session) throw new Error(messages.expired);
        const result = await request(action, session.profile, session.key, data);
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

  async function applyGrading(courseId: string, plan: GradingPlan | null) {
    if (mode !== "demo") return run("grading", {
      courseId, plan, syncedAt: snapshot?.syncedAt, confirm: plan ? "apply-local-grading" : "restore-canvas",
    });
    setSnapshot(current => current && ({
      ...current, courses: current.courses.map(c => c.id === courseId ? { ...c, grading: plan ?? undefined } : c),
    }));
    return true;
  }

  return { mode, snapshot, pending, error, now, run, mark, applyGrading, dismiss: () => setError("") };
}

export type Academics = ReturnType<typeof useAcademics>;
