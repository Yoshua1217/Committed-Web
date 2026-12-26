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
    CREATE TABLE IF NOT EXISTS snapshots(account TEXT PRIMARY KEY, body BLOB NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS private_notes(
      account TEXT NOT NULL, slot TEXT NOT NULL, revision INTEGER NOT NULL, body BLOB NOT NULL,
      PRIMARY KEY(account, slot)
    ) STRICT;`);
  const load = db.prepare("SELECT body FROM snapshots WHERE account = ?");
  const save = db.prepare("INSERT INTO snapshots(account, body) VALUES(?, ?) ON CONFLICT(account) DO UPDATE SET body=excluded.body");
  const clear = db.prepare("DELETE FROM snapshots WHERE account = ?");
  const readNote = db.prepare("SELECT revision, body FROM private_notes WHERE account = ? AND slot = ?");
  const writeNote = db.prepare(`INSERT INTO private_notes(account, slot, revision, body) VALUES(?, ?, ?, ?)
    ON CONFLICT(account, slot) DO UPDATE SET revision=excluded.revision, body=excluded.body`);
  const version = db.prepare("SELECT revision, length(body) AS size FROM private_notes WHERE account = ? AND slot = ?");
  const used = db.prepare("SELECT sum(length(body)) AS size FROM private_notes WHERE account = ?");
  /** @param {string} json */
  function seal(json) {
    const bytes = Buffer.from(json);
    if (bytes.length > maxBytes) throw new Error("Local storage limit");
    return synthetic ? bytes : windowsProtect(bytes, true);
  }
  /** @param {unknown} bytes */
  function unseal(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > maxBytes + 8192) throw new Error("Invalid cache");
    return Buffer.from(synthetic ? bytes : windowsProtect(bytes, false)).toString("utf8");
  }
  return {
    /** @param {string} account */
    load(account) {
      const bytes = load.get(account)?.body;
      if (!bytes) return null;
      return unseal(bytes);
    },
    /** @param {string} account @param {string} json */
    save(account, json) {
      // A single atomic replacement keeps the prior complete sync on failure.
      save.run(account, seal(json));
    },
    /** @param {string} account */
    clear(account) { clear.run(account); },
    /** @param {string} account @param {string} slot */
    readPrivate(account, slot) {
      const row = readNote.get(account, slot);
      if (!row) return null;
      const payload = JSON.parse(unseal(row.body));
      if (payload.account !== account || payload.slot !== slot || payload.revision !== row.revision) throw new Error("Invalid record");
      return { revision: Number(row.revision), data: payload.data };
    },
    // Store a PDF and the new table of contents together. Subsequent edits
    // replace only one encrypted page, conditional on the last seen revision.
    /** @param {string} account @param {{ slot: string, revision: number, data: unknown }[]} rows */
    writePrivate(account, rows) {
      const sealed = rows.map(({ slot, revision, data }) => ({
        slot, revision, body: seal(JSON.stringify({ account, slot, revision: revision + 1, data })),
      }));
      db.exec("BEGIN IMMEDIATE");
      try {
        let size = Number(used.get(account)?.size ?? 0);
        for (const row of sealed) {
          const prior = version.get(account, row.slot);
          if (Number(prior?.revision ?? 0) !== row.revision) { db.exec("ROLLBACK"); return "conflict"; }
          size += row.body.length - Number(prior?.size ?? 0);
          if (size > 320 * 1024 * 1024) { db.exec("ROLLBACK"); return "quota"; }
          writeNote.run(account, row.slot, row.revision + 1, row.body);
        }
        db.exec("COMMIT");
        return "saved";
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    close() { db.close(); },
  };
}
