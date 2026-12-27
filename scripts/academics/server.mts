import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { bridgePort, retention, type LocalMode, type Snapshot } from "../../src/lib/academics.ts";
import { organize, setLocalDone } from "../../src/lib/academics-courses.ts";
import { validatePlan } from "../../src/lib/academics-grading.ts";
import { annotationLimit } from "../../src/lib/academics-pdf.ts";
import { noteRoutes, privateNotebook } from "./notebook.mts";
import { clearCache, loadCache, reconcile, saveCache, type Storage } from "./cache.mts";
import { LocalError, row, type JsonRow } from "./http.mts";
import { query } from "./queries.mts";
import type { canvasSource } from "./reader.mts";

type Source = ReturnType<typeof canvasSource>;
const pairLifetime = 10 * 60_000;
const idleLifetime = 30 * 60_000;

function matches(actual: string | undefined, expected: string) {
  if (!actual || !expected) return false;
  const a = Buffer.from(actual);
  const b = Buffer.from("Bearer " + expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function body(req: IncomingMessage): Promise<JsonRow> {
  if (req.headers["content-type"] !== "application/json") throw new LocalError("invalid");
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (req.url === "/notes/import") {
      // A single base64-encoded 6 MiB PDF, plus bounded local metadata.
      if (size > 8 * 1024 * 1024 + 2048) throw new LocalError("pdf");
    } else if (req.url === "/notes/save") {
      if (size > annotationLimit + 512) throw new LocalError("annotation");
    } else if (size > (req.url === "/grading" ? 512 * 1024 : req.url === "/organize" ? 8192 : 1024)) throw new LocalError("invalid");
    chunks.push(chunk);
  }
  try {
    return row(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } catch {
    throw new LocalError("invalid");
  }
}

export async function startBridge(
  mode: LocalMode, db: Storage, source: Source | null, port = bridgePort,
) {
  if ((mode === "offline") !== (source === null)) throw new LocalError("invalid");
  const origins = new Set(["http://localhost:3000", "http://127.0.0.1:3000"]);
  if (mode === "mock") origins.add("http://127.0.0.1:3016");
  const code = "AC-" + randomBytes(16).toString("hex");
  let attempts = 0;
  let expires = Date.now() + pairLifetime;
  let session = "";
  let origin = "";
  let profile = "";
  let owner = "";
  let snapshot: Snapshot | null = null;
  let busy = false;
  let lastSync = 0;
  let lastFile = 0;
  const notes = privateNotebook(db);
  function beforeDownload() {
    if (mode === "live" && Date.now() - lastFile < 5000) throw new LocalError("limited");
    lastFile = Date.now();
  }

  const server = createServer({ requestTimeout: 5000, headersTimeout: 5000, maxHeaderSize: 4096 }, async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Type", "application/json");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    res.setHeader("Vary", "Origin");
    const send = (status: number, payload: object) => {
      res.statusCode = status;
      res.end(JSON.stringify(payload));
    };
    const from = req.headers.origin;
    if (req.socket.remoteAddress !== "127.0.0.1" || req.headers.host !== "127.0.0.1:" + req.socket.localPort ||
        !from || !origins.has(from) || !["/pair", "/sync", "/snapshot", "/read", "/resolve", "/index", "/forget", "/grading", "/organize", "/done", "/clear", "/disconnect", ...noteRoutes].includes(req.url ?? "")) {
      return send(403, { error: "access" });
    }
    res.setHeader("Access-Control-Allow-Origin", from);
    if (req.method === "OPTIONS") {
      if (req.headers["access-control-request-method"] !== "POST") return send(405, { error: "invalid" });
      res.setHeader("Access-Control-Allow-Methods", "POST");
      res.setHeader("Access-Control-Allow-Headers", "authorization, content-type, x-academics-profile");
      res.statusCode = 204;
      return res.end();
    }
    if (req.method !== "POST") return send(405, { error: "invalid" });
    const account = req.headers["x-academics-profile"];
    if (typeof account !== "string" || !/^[a-f0-9]{64}$/.test(account)) return send(403, { error: "access" });
    if (Date.now() >= expires) return send(401, { error: "expired" });
    const pairing = req.url === "/pair";
    if (pairing) {
      if (session || attempts >= 8 || !matches(req.headers.authorization, code)) {
        attempts++;
        return send(401, { error: "pair" });
      }
    } else if (!matches(req.headers.authorization, session) || from !== origin || profile !== account) {
      return send(401, { error: "expired" });
    }
    if (busy) return send(409, { error: "busy" });
    busy = true;
    try {
      const input = await body(req);
      if (pairing) {
        if (input.mode !== mode) throw new LocalError("mode");
        const verified = source ? await source.identify() : null;
        const cached = loadCache(db, account, verified);
        owner = verified ?? cached?.owner ?? "";
        snapshot = cached?.snapshot ?? null;
        profile = account;
        origin = from;
        session = randomBytes(32).toString("hex");
      } else if (req.url === "/disconnect") {
        session = "";
        snapshot = null;
        send(200, {});
        server.close();
        return;
      } else if (req.url === "/clear") {
        if (input.confirm !== "clear-local-cache") throw new LocalError("invalid");
        clearCache(db, profile);
        snapshot = null;
      } else {
        if (snapshot && Date.now() - Date.parse(snapshot.syncedAt) >= retention) snapshot = null;
        if (req.url && noteRoutes.includes(req.url)) {
          const result = await notes(req.url, input, { account: profile, owner, snapshot, source, beforeDownload });
          expires = Date.now() + idleLifetime;
          return send(200, result);
        } else if (req.url === "/sync") {
          if (!source) throw new LocalError("offline");
          if (mode === "live" && Date.now() - lastSync < 30_000) throw new LocalError("limited");
          lastSync = Date.now();
          const incoming = await source.sync(owner);
          const next = reconcile(snapshot, incoming);
          saveCache(db, profile, owner, next);
          snapshot = next;
        } else if (req.url === "/resolve") {
          if (!source) throw new LocalError("offline");
          if (!snapshot || input.syncedAt !== snapshot.syncedAt) throw new LocalError("invalid");
          const next = structuredClone(snapshot);
          const course = next.courses.find(c => c.id === input.courseId);
          const link = course?.materials.find(m => m.id === input.id);
          if (!course || !link?.linkedId || link.availability !== "check") throw new LocalError("access");
          beforeDownload();
          const resolved = await source.resolveLink(owner, course.id, link);
          course.materials[course.materials.indexOf(link)] = resolved;
          if (resolved.availability) {
            const issues = course.issues ??= [];
            const restricted = issues.find(i => i.area === "Linked files" && i.reason === "restricted");
            if (restricted) restricted.count = (restricted.count ?? 1) + 1;
            else issues.push({ area: "Linked files", reason: "restricted" });
          }
          saveCache(db, profile, owner, next);
          snapshot = next;
        } else if (req.url === "/index" || req.url === "/forget") {
          if (!snapshot) throw new LocalError("invalid");
          const next = structuredClone(snapshot);
          const course = next.courses.find(c => c.id === input.courseId);
          const file = course?.materials.find(m => m.id === input.id);
          if (!course || !file?.fileId) throw new LocalError("access");
          if (req.url === "/index") {
            if (!source || file.indexed) throw new LocalError("invalid");
            if (next.courses.reduce((count, c) => count + c.materials.filter(m => m.indexed).length, 0) >= 25) {
              throw new LocalError("bounds");
            }
            beforeDownload();
            file.indexed = await source.index(owner, course.id, file);
          } else {
            if (input.confirm !== "forget-local-text") throw new LocalError("invalid");
            delete file.indexed;
          }
          saveCache(db, profile, owner, next);
          snapshot = next;
        } else if (req.url === "/organize" || req.url === "/done") {
          if (!snapshot || input.syncedAt !== snapshot.syncedAt) throw new LocalError("invalid");
          const next = req.url === "/organize" ? organize(snapshot, input.courses) :
            setLocalDone(snapshot, input.courseId, input.id, input.done);
          if (!next) throw new LocalError("invalid");
          saveCache(db, profile, owner, next);
          snapshot = next;
        } else if (req.url === "/grading") {
          if (!snapshot || input.syncedAt !== snapshot.syncedAt) throw new LocalError("invalid");
          const next = structuredClone(snapshot);
          const course = next.courses.find(c => c.id === input.courseId);
          if (!course) throw new LocalError("access");
          if (input.plan === null && input.confirm === "restore-canvas") {
            delete course.grading;
          } else {
            const plan = validatePlan(course, input.plan);
            if (!plan || input.confirm !== "apply-local-grading") throw new LocalError("invalid");
            course.grading = plan;
          }
          saveCache(db, profile, owner, next);
          snapshot = next;
        } else if (req.url === "/read") {
          const course = snapshot?.courses.find(c => c.id === input.courseId);
          const notice = course?.announcements.find(a => a.id === input.id);
          if (!snapshot || !notice || typeof input.read !== "boolean") throw new LocalError("invalid");
          const before = notice.read;
          notice.read = input.read;
          try {
            saveCache(db, profile, owner, snapshot);
          } catch (e) {
            notice.read = before;
            throw e;
          }
        }
      }
      expires = Date.now() + idleLifetime;
      send(200, { version: 2, mode, snapshot, ...(pairing ? { session } : {}) });
    } catch (e) {
      // No stack traces, Canvas error bodies, URLs, logs or token echoes.
      send(400, { error: e instanceof LocalError ? e.code : "invalid" });
    } finally {
      busy = false;
    }
  });
  server.maxConnections = 12;
  server.keepAliveTimeout = 1000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const timer = setInterval(() => {
    if (!busy && Date.now() >= expires) server.close();
  }, 5000);
  timer.unref();
  server.once("close", () => {
    clearInterval(timer);
    session = "";
    snapshot = null;
    db.close();
  });
  // This function is available only to the optional terminal that started
  // the process. It has no HTTP route and cannot extend the pairing lifetime.
  function inspect(line: string) {
    const valid = !!session && Date.now() < expires && snapshot && Date.now() - Date.parse(snapshot.syncedAt) < retention;
    return query(valid ? snapshot : null, line);
  }
  return { server, code, inspect };
}
