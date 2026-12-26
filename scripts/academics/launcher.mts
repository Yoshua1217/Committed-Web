import { execFile, spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { bridgePort, type LocalMode } from "../../src/lib/academics.ts";

const host = "127.0.0.1";
const port = 3000;
const root = fileURLToPath(new URL("../../", import.meta.url));
const next = fileURLToPath(new URL("../../node_modules/next/dist/bin/next", import.meta.url));

// Probe loopback only. Never post a code, use a redirect or shut down a
// listener we did not create. A normal local Committed server can be reused.
export async function checkLocalApp(request: typeof fetch = fetch) {
  try {
    const response = await request("http://" + host + ":" + port + "/dashboard/academics", {
      redirect: "manual", signal: AbortSignal.timeout(45_000), credentials: "omit", cache: "no-store",
    });
    if (response.status !== 200 || !response.headers.get("content-type")?.includes("text/html")) return "other";
    const html = await response.text();
    return html.includes("<title>Committed</title>") && html.includes("/_next/static/") &&
      html.includes("dashboard/academics") ? "ready" : "other";
  } catch (e) {
    return e instanceof Error && (e.cause as NodeJS.ErrnoException)?.code === "ECONNREFUSED" ? "closed" : "other";
  }
}

export async function prepareLocalApp() {
  // Fail before the hidden prompt if a companion is already in use.
  const probe = createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once("error", () => reject(new Error("The companion port is in use. Use your existing terminal or disconnect it first.")));
    probe.listen(bridgePort, host, () => probe.close(() => resolve()));
  });

  console.log("Checking local Committed on this computer…");
  const state = await checkLocalApp();
  if (state === "ready") return;
  if (state !== "closed") throw new Error("Port 3000 did not return the Committed Academics page. Check your existing server.");
  console.log("Starting Committed on loopback. The first start may take a minute.");
  const child = spawn(process.execPath, [next, "dev", "--hostname", host, "--port", String(port)], {
    cwd: root, windowsHide: true, stdio: "ignore", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  });
  let exited = false;
  child.once("error", () => { exited = true; });
  child.once("exit", () => { exited = true; });
  child.unref();
  process.once("exit", () => { if (!exited) child.kill(); });
  const end = Date.now() + 90_000;
  while (Date.now() < end && !exited) {
    await delay(500);
    const result = await checkLocalApp();
    if (result === "ready" && !exited) return;
    if (result === "other") break;
  }
  throw new Error("Could not start Committed. Check Node 24 and the project dependencies, then try again.");
}

export function openLocalSetup(mode: LocalMode) {
  if (process.platform !== "win32" || !["live", "mock", "offline"].includes(mode)) return;
  const url = "http://localhost:3000/dashboard/academics?canvasSetup=" + mode;
  // The external browser receives a fixed loopback URL and mode only.
  execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Start-Process -FilePath '" + url + "'"],
    { windowsHide: true, timeout: 10_000 }, error => {
      if (error) console.log("Open " + url + " in your browser.");
    });
}
