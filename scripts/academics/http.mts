import { setTimeout as sleep } from "node:timers/promises";

const origin = "https://canvas.ualberta.ca";
const maxPageBytes = 4 * 1024 * 1024;
const maxTotalBytes = 48 * 1024 * 1024;
const maxRequests = 240;
const maxPages = 40;
const retryable = new Set([429, 500, 502, 503, 504]);
const paths = /^\/api\/v1\/(?:users\/self\/(?:profile|enrollments)|courses|announcements|calendar_events|courses\/[1-9]\d{0,19}\/(?:assignment_groups|assignments|discussion_topics|files(?:\/[1-9]\d{0,19})?|modules(?:\/[1-9]\d{0,19}\/items)?))$/;

export type Failure = "offline" | "auth" | "access" | "limited" | "invalid" | "unsafe" | "bounds" | "cache" | "busy" | "pair" | "expired" | "mismatch" | "file" | "extraction" | "changed" | "mode"
  | "pdf" | "uncached" | "quota" | "conflict" | "annotation" | "announcementSync" | "fileSync";
export class LocalError extends Error {
  readonly code: Failure;
  readonly status?: number;
  constructor(code: Failure, status?: number) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export type JsonRow = Record<string, unknown>;
export function row(value: unknown): JsonRow {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new LocalError("invalid");
  return value as JsonRow;
}

function nextPage(link: string | null, first: URL): URL | undefined {
  if (!link) return;
  // Follow Canvas' absolute Link verbatim, but never let a link change the
  // resource, identity, course filters or includes of the original request.
  const links = link.split(/,(?=\s*<)/).filter(part => /;\s*rel\s*=\s*"?next"?(?:\s*;|\s*$)/i.test(part));
  if (!links.length) return;
  const href = links[0].match(/^\s*<([^>]+)>/)?.[1];
  if (!href || links.length !== 1 || href.length > 4096 || !URL.canParse(href)) throw new LocalError("unsafe");
  const target = new URL(href);
  if (target.origin !== origin || target.username || target.password || target.hash || target.pathname !== first.pathname) {
    throw new LocalError("unsafe");
  }
  const keys = new Set([...first.searchParams.keys(), ...target.searchParams.keys()]);
  for (const key of keys) {
    if (["page", "bookmark", "cursor", "page_token"].includes(key)) continue;
    if (key === "per_page" && target.searchParams.getAll(key).length <= 1) {
      const size = target.searchParams.get(key);
      if (size === null || (/^[1-9]\d?$/.test(size) && Number(size) <= 50)) continue;
    }
    if (JSON.stringify(first.searchParams.getAll(key).sort()) !== JSON.stringify(target.searchParams.getAll(key).sort())) {
      throw new LocalError("unsafe");
    }
  }
  return target;
}

function delayMs(retryAfter: string | null, attempt: number) {
  const floor = 500 * 2 ** attempt;
  if (!retryAfter) return floor;
  const delay = /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
  // Never shorten a server-mandated backoff. Return control to the user.
  if (delay > 10000) throw new LocalError("limited");
  return Number.isFinite(delay) ? Math.max(floor, delay) : floor;
}

// The only Canvas transport. One instance per sync, strictly sequential.
// Never put an exception from fetch, a raw response or a request URL on the wire.
export function canvasHttp(
  secret: string, request: typeof fetch = fetch,
  pause: (ms: number) => Promise<void> = sleep,
) {
  if (!secret || /[^\x21-\x7e]/.test(secret)) throw new LocalError("auth");
  let requests = 0;
  let total = 0;
  const deadline = Date.now() + 120_000;

  async function readBytes(response: Response, limit: number) {
    if (!response.body) throw new LocalError("invalid");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      total += value.byteLength;
      if (bytes > limit || total > maxTotalBytes) {
        await reader.cancel();
        throw new LocalError("bounds");
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  }

  async function json(response: Response) {
    if (!/^application\/json(?:\+canvas-string-ids)?(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) {
      await response.body?.cancel();
      throw new LocalError("invalid");
    }
    const bytes = await readBytes(response, maxPageBytes);
    try {
      const data: unknown = JSON.parse(bytes.toString("utf8"));
      if (JSON.stringify(data).includes(secret)) throw new LocalError("unsafe");
      return data;
    } catch (e) {
      throw e instanceof LocalError ? e : new LocalError("invalid");
    }
  }

  async function get(url: URL) {
    if (url.origin !== origin || !paths.test(url.pathname) || url.username || url.password || url.hash ||
        [...url.searchParams.values()].some(value => value.includes(secret))) {
      throw new LocalError("unsafe");
    }
    for (let attempt = 0; ; attempt++) {
      const remaining = deadline - Date.now();
      if (++requests > maxRequests || remaining <= 0) throw new LocalError("bounds");
      let wait = 500 * 2 ** attempt;
      try {
        const result = await request(url, {
          method: "GET", credentials: "omit", redirect: "manual", cache: "no-store",
          signal: AbortSignal.timeout(Math.min(12_000, remaining)),
          headers: { Accept: "application/json+canvas-string-ids", Authorization: "Bearer " + secret },
        });
        if (result.ok) return { data: await json(result), link: result.headers.get("link") };
        await result.body?.cancel();
        if (result.status >= 300 && result.status < 400) throw new LocalError("unsafe");
        if (result.status === 401) throw new LocalError("auth", 401);
        if (result.status === 403 || result.status === 404) throw new LocalError("access", result.status);
        if (!retryable.has(result.status)) throw new LocalError("invalid", result.status);
        if (attempt >= 2) throw new LocalError(result.status === 429 ? "limited" : "offline", result.status);
        wait = delayMs(result.headers.get("retry-after"), attempt);
      } catch (error) {
        if (error instanceof LocalError) throw error;
        if (attempt >= 2) throw new LocalError("offline");
      }
      if (Date.now() + wait >= deadline) throw new LocalError("bounds");
      await pause(wait);
    }
  }

  async function list(path: string, params: Record<string, string | string[]> = {}) {
    if (!paths.test("/api/v1/" + path)) throw new LocalError("unsafe");
    // This route must never become a general discussion or replies reader.
    const topics = path.endsWith("/discussion_topics");
    if (topics && (params.only_announcements !== "true" || params.exclude_context_module_locked_topics !== "true")) {
      throw new LocalError("unsafe");
    }
    const first = new URL("/api/v1/" + path, origin);
    first.searchParams.set("per_page", "50");
    for (const [key, value] of Object.entries(params)) {
      if (topics ? !["only_announcements", "exclude_context_module_locked_topics"].includes(key) :
        !["type", "type[]", "state[]", "enrollment_type", "enrollment_state", "include[]", "context_codes[]", "start_date", "end_date", "active_only"].includes(key)) {
        throw new LocalError("unsafe");
      }
      for (const item of [value].flat()) first.searchParams.append(key, item);
    }
    let url: URL | undefined = first;
    const visited = new Set<string>();
    const results: JsonRow[] = [];
    while (url) {
      if (visited.size >= maxPages || visited.has(url.href)) throw new LocalError("bounds");
      visited.add(url.href);
      const { data, link } = await get(url);
      if (!Array.isArray(data) || data.length > 100) throw new LocalError("invalid");
      results.push(...data.map(row));
      url = nextPage(link, first);
    }
    return results;
  }

  // File delivery is deliberately separate from the authenticated API.
  // A Canvas file URL may point or redirect to a CDN. Never follow it,
  // forward a bearer to it or accept a URL supplied by the browser.
  async function download(href: unknown, course: string, file: string, mime: string, size: number) {
    if (![course, file].every(key => /^[1-9]\d{0,19}$/.test(key))) throw new LocalError("file");
    if (typeof href !== "string" || href.length > 4096 || !URL.canParse(href) || href.includes(secret) ||
        size < 1 || size > 6 * 1024 * 1024 || !["application/pdf", "text/plain"].includes(mime)) throw new LocalError("file");
    const url = new URL(href);
    if (url.origin !== origin || url.username || url.password || url.hash ||
        !["/files/" + file + "/download", "/courses/" + course + "/files/" + file + "/download"].includes(url.pathname) ||
        [...url.searchParams.keys()].some(key => !["download_frd", "verifier"].includes(key)) ||
        [...url.searchParams.values()].some(value => value.includes(secret))) throw new LocalError("file");
    try {
      const remaining = deadline - Date.now();
      if (++requests > maxRequests || remaining <= 0) throw new LocalError("bounds");
      const result = await request(url, {
        method: "GET", credentials: "omit", redirect: "manual", cache: "no-store",
        signal: AbortSignal.timeout(Math.min(remaining, 12000)), headers: { Accept: mime },
      });
      if (result.status !== 200 || result.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== mime ||
          Number(result.headers.get("content-length")) > size) {
        await result.body?.cancel();
        throw new LocalError("file");
      }
      const bytes = await readBytes(result, size);
      if (bytes.length !== size || bytes.includes(secret)) throw new LocalError("file");
      return bytes;
    } catch (e) {
      throw e instanceof LocalError ? e : new LocalError("file");
    }
  }

  return {
    list,
    download,
    // Optional file details must leave room for the remaining primary lists.
    roomForExtra(reserve: number) {
      return requests + reserve < maxRequests && total < maxTotalBytes * .8 && Date.now() + reserve * 500 < deadline;
    },
    async metadata(course: string, file: string) {
      if (![course, file].every(key => /^[1-9]\d{0,19}$/.test(key))) throw new LocalError("unsafe");
      return row((await get(new URL("/api/v1/courses/" + course + "/files/" + file, origin))).data);
    },
    async profile() { return row((await get(new URL("/api/v1/users/self/profile", origin))).data); },
  };
}
