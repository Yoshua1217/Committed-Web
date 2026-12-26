import { Worker } from "node:worker_threads";
import { LocalError } from "./http.mts";

type Extracted = { text: string; truncated: boolean };

async function inspectPdf(bytes: Buffer, mode: "text" | "pages"): Promise<Extracted & { pages: number }> {
  if (bytes.length > 6 * 1024 * 1024 || !bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new LocalError("file");
  const worker = new Worker(new URL("./pdf-text.mjs", import.meta.url), {
    workerData: { bytes, mode }, env: {}, execArgv: [], stdout: true, stderr: true,
    resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
  });
  worker.stdout.resume();
  worker.stderr.resume();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<Extracted & { pages: number }>((resolve, reject) => {
      const fail = () => reject(new LocalError(mode === "text" ? "extraction" : "pdf"));
      timer = setTimeout(fail, 12_000);
      worker.once("message", result => (mode === "text" ? result?.text : result?.pages) ? resolve(result) : fail());
      worker.once("error", fail);
      worker.once("exit", fail);
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

export async function pdfPages(bytes: Buffer) {
  if (!bytes.subarray(-2048).includes("%%EOF")) throw new LocalError("pdf");
  return (await inspectPdf(bytes, "pages")).pages;
}

export async function extractText(bytes: Buffer, mime: string): Promise<Extracted> {
  if (mime === "application/pdf" && bytes.length <= 6 * 1024 * 1024) return inspectPdf(bytes, "text");
  if (mime !== "text/plain" || bytes.length > 256 * 1024 || bytes.includes(0)) throw new LocalError("file");
  try {
    const value = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text: value.slice(0, 80000), truncated: value.length > 80000 };
  } catch {
    throw new LocalError("extraction");
  }
}
