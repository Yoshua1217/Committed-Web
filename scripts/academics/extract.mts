import { Worker } from "node:worker_threads";
import { LocalError } from "./http.mts";

type Extracted = { text: string; truncated: boolean };

async function extractPdf(bytes: Buffer): Promise<Extracted> {
  if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") throw new LocalError("file");
  const worker = new Worker(new URL("./pdf-text.mjs", import.meta.url), {
    workerData: bytes, env: {}, execArgv: [], stdout: true, stderr: true,
    resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
  });
  worker.stdout.resume();
  worker.stderr.resume();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<Extracted>((resolve, reject) => {
      const fail = () => reject(new LocalError("extraction"));
      timer = setTimeout(fail, 12_000);
      worker.once("message", result => result?.text ? resolve(result) : fail());
      worker.once("error", fail);
      worker.once("exit", fail);
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

export async function extractText(bytes: Buffer, mime: string): Promise<Extracted> {
  if (mime === "application/pdf" && bytes.length <= 6 * 1024 * 1024) return extractPdf(bytes);
  if (mime !== "text/plain" || bytes.length > 256 * 1024 || bytes.includes(0)) throw new LocalError("file");
  try {
    const value = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text: value.slice(0, 80000), truncated: value.length > 80000 };
  } catch {
    throw new LocalError("extraction");
  }
}
