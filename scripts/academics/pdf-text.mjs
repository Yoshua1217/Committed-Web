import { parentPort, workerData } from "node:worker_threads";

// In-memory text extraction only. No document URLs, link following,
// rendering, attachments, actions, scripts, external fonts or OCR.
async function extract() {
  globalThis.fetch = async () => { throw new Error("Network disabled"); };
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({
    data: new Uint8Array(workerData), verbosity: 0, disableRange: true, disableStream: true,
    disableAutoFetch: true, enableXfa: false, useWorkerFetch: false, useSystemFonts: false,
    disableFontFace: true, isOffscreenCanvasSupported: false, maxImageSize: 0,
  });
  try {
    const pdf = await task.promise;
    let text = "";
    const count = Math.min(pdf.numPages, 40);
    for (let n = 1; n <= count && text.length < 80000; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      for (const item of content.items) {
        if (!("str" in item)) continue;
        text += item.str + (item.hasEOL ? "\n" : " ");
        if (text.length >= 80000) break;
      }
      text += "\n";
      page.cleanup();
    }
    return { text: text.slice(0, 80000), truncated: text.length > 80000 || count < pdf.numPages };
  } finally {
    await task.destroy();
  }
}

extract().then(value => parentPort.postMessage(value), () => parentPort.postMessage(null));
