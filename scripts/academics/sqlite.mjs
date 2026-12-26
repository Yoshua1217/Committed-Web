import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join, isAbsolute, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Node 24's built-in SQLite is isolated here. The web app still targets the
// Node 20 declarations. No credentials or academic text in commands, argv,
// environment variables, temporary files or SQLite journals.
const maxBytes = 12 * 1024 * 1024;

/** @param {Uint8Array} bytes @param {boolean} protect */
export function windowsProtect(bytes, protect) {
  if (process.platform !== "win32" || !process.env.SystemRoot) throw new Error("Windows required");
  const executable = join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const command = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Security
    $inputBytes = [System.IO.MemoryStream]::new()
    [Console]::OpenStandardInput().CopyTo($inputBytes)
    $result = [System.Security.Cryptography.ProtectedData]::${protect ? "Protect" : "Unprotect"}(
      $inputBytes.ToArray(), $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::OpenStandardOutput().Write($result, 0, $result.Length)
  `;
  const result = spawnSync(executable, ["-NoProfile", "-NonInteractive", "-Command", command], {
    input: bytes, maxBuffer: maxBytes + 8192, windowsHide: true, timeout: 15000,
  });
  if (result.status !== 0 || !result.stdout?.length) throw new Error("Cache protection failed");
  return result.stdout;
}

/** @param {boolean} synthetic */
export function sqliteStore(synthetic) {
  let file = ":memory:";
  if (!synthetic) {
    const root = process.env.LOCALAPPDATA;
    if (process.platform !== "win32" || !root || !isAbsolute(root) || root.startsWith("\\\\")) throw new Error("Local profile required");
    const dir = join(root, "Committed", "Academics");
    if (!relative(process.cwd(), dir).startsWith("..")) throw new Error("Cache path must be outside the working tree");
    mkdirSync(dir, { recursive: true });
    file = join(dir, "canvas-v1.sqlite");
  }
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA trusted_schema=OFF;
    PRAGMA secure_delete=ON;
    PRAGMA busy_timeout=2500;
    CREATE TABLE IF NOT EXISTS snapshots(account TEXT PRIMARY KEY, body BLOB NOT NULL) STRICT;`);
  const load = db.prepare("SELECT body FROM snapshots WHERE account = ?");
  const save = db.prepare("INSERT INTO snapshots(account, body) VALUES(?, ?) ON CONFLICT(account) DO UPDATE SET body=excluded.body");
  const clear = db.prepare("DELETE FROM snapshots WHERE account = ?");
  return {
    /** @param {string} account */
    load(account) {
      const bytes = load.get(account)?.body;
      if (!bytes) return null;
      if (!(bytes instanceof Uint8Array) || bytes.byteLength > maxBytes + 8192) throw new Error("Invalid cache");
      const data = synthetic ? bytes : windowsProtect(bytes, false);
      return Buffer.from(data).toString("utf8");
    },
    /** @param {string} account @param {string} json */
    save(account, json) {
      const bytes = Buffer.from(json);
      if (bytes.length > maxBytes) throw new Error("Cache size exceeded");
      // A single atomic replacement keeps the prior complete sync on failure.
      save.run(account, synthetic ? bytes : windowsProtect(bytes, true));
    },
    /** @param {string} account */
    clear(account) { clear.run(account); },
    close() { db.close(); },
  };
}
