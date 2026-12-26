import { randomBytes } from "node:crypto";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline";
import { canvasSource } from "./reader.mts";
import { startBridge } from "./server.mts";
import { sqliteStore } from "./sqlite.mjs";
import { mockCanvas } from "./mock.mts";
import { openLocalSetup, prepareLocalApp } from "./launcher.mts";

// Never accept a token through arguments, environment, redirected input or the
// web page. Raw TTY input avoids echo and shell history. No token is persisted.
async function readPrivateToken() {
  if (!stdin.isTTY || !stdout.isTTY) throw new Error("Interactive terminal required");
  stdout.write("Only continue if UAlberta permits your personal API test. Ctrl+C cancels.\n");
  stdin.setRawMode(true);
  try {
    stdout.write("Canvas personal token for this process only (hidden): ");
    const token = await new Promise<string>((resolve, reject) => {
      let value = "";
      const receive = (chunk: Buffer) => {
        for (const byte of chunk) {
          if (byte === 13 || byte === 10) {
            stdin.off("data", receive);
            return resolve(value);
          }
          if (byte === 8 || byte === 127) value = value.slice(0, -1);
          else if (byte >= 33 && byte <= 126 && value.length < 512) value += String.fromCharCode(byte);
          else {
            stdin.off("data", receive);
            return reject(new Error("Cancelled"));
          }
        }
      };
      stdin.on("data", receive);
    });
    if (!/^[A-Za-z0-9._~+/-]{20,510}={0,2}$/.test(token) || token.startsWith("AC-")) throw new Error("Invalid input");
    return token;
  } finally {
    stdin.setRawMode(false);
    stdin.pause();
    stdout.write("\n");
  }
}

async function main() {
  const mode = process.argv[2];
  const interactive = process.argv.length === 4 && process.argv[3] === "--inspect";
  const start = process.argv.length === 4 && process.argv[3] === "--start";
  if ((process.argv.length !== 3 && !interactive && !start) || !(mode === "live" || mode === "mock" || mode === "offline") ||
      !stdout.isTTY || !stdin.isTTY) {
    console.error("Use npm run academics:mock, academics:offline or academics:live in a private terminal. Optional flag --inspect.");
    process.exitCode = 1;
    return;
  }
  if (mode !== "mock" && process.platform !== "win32") {
    console.error("The protected cache requires Windows. Use academics:mock for synthetic data.");
    process.exitCode = 1;
    return;
  }
  if (start) {
    try {
      await prepareLocalApp();
    } catch (e) {
      console.error(e instanceof Error ? e.message : "Check the local Committed app and try again.");
      process.exitCode = 1;
      return;
    }
  }
  if (mode === "live") {
    stdout.write("For your own permitted development test, check Canvas > Account > Settings > Approved Integrations.\n");
    stdout.write("If New Access Token is missing or permission is unclear, stop here and ask UAlberta Canvas support.\n");
    stdout.write("Never share a token or put it in a browser form, chat, file or command. Only the AC- pairing code goes into Committed.\n");
  }
  const source = mode === "mock" ? canvasSource(randomBytes(32).toString("hex"), mockCanvas()) :
    mode === "live" ? canvasSource(await readPrivateToken()) : null;
  const db = sqliteStore(mode === "mock");
  try {
    const { server, code, inspect } = await startBridge(mode, db, source);
    stdout.write(`\nCommitted Academics · ${mode} · loopback only\n`);
    stdout.write("Open http://localhost:3000/dashboard/academics and choose Connect Canvas.\n");
    stdout.write(`One-time local pairing code (10 minutes): ${code}\n`);
    stdout.write("Keep this window private. Disconnect or press Ctrl+C to stop. Idle timeout: 30 minutes.\n");
    if (start) openLocalSetup(mode);
    if (interactive) {
      const terminal = createInterface({ input: stdin, output: stdout, historySize: 0, prompt: "academics> " });
      stdout.write("Read-only queries use this window after pairing. Type help for commands.\n");
      terminal.prompt();
      terminal.on("line", line => {
        if (line.trim() === "exit") return terminal.close();
        const result = inspect(line);
        stdout.write(JSON.stringify(result, null, 2) + "\n");
        terminal.prompt();
      });
      terminal.once("close", () => { if (server.listening) server.close(); });
      server.once("close", () => terminal.close());
    }
    process.once("SIGINT", () => server.close());
    process.once("SIGTERM", () => server.close());
  } catch {
    db.close();
    throw new Error("Unavailable");
  }
}

main().catch(() => {
  console.error("Academics did not start. Check the private terminal input, Windows profile and local port 47831.");
  process.exitCode = 1;
});
