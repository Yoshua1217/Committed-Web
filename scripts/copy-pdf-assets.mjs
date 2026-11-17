import { cpSync, mkdirSync, readFileSync } from "node:fs";
const { version } = JSON.parse(readFileSync("node_modules/pdfjs-dist/package.json", "utf8"));
mkdirSync("public", { recursive: true });
// Match the compatibility API build and prevent stale workers after upgrades.
cpSync("node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs", `public/pdf.worker.${version}.min.mjs`);
for (const [source, target] of [["cmaps", "pdf-cmaps"], ["standard_fonts", "pdf-fonts"], ["wasm", "pdf-wasm"]]) cpSync(`node_modules/pdfjs-dist/${source}`, `public/${target}`, { recursive: true });
