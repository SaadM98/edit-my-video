#!/usr/bin/env node
// Start an edit: node new.mjs <video file> [name]
// Creates ~/Movies/Video Edits/<name>/project.json pointing at the clip.
import fs from "node:fs";
import path from "node:path";
import { EDITS_DIR, probe, writeJSON } from "./lib.mjs";

const [src, nameArg] = process.argv.slice(2);
if (!src || !fs.existsSync(src)) {
  console.error("Usage: node new.mjs <video file> [name]");
  process.exit(1);
}
const source = path.resolve(src);
const base = (nameArg || path.basename(source, path.extname(source)))
  .replace(/[^\w\- ]+/g, "")
  .trim()
  .replace(/\s+/g, "-")
  .toLowerCase() || "video";
const root = path.join(EDITS_DIR, base);
fs.mkdirSync(root, { recursive: true });

// Clips dropped in from temp folders may vanish later, so keep a copy.
let kept = source;
if (/^\/(private\/)?(tmp|var)\//.test(source)) {
  kept = path.join(root, "source" + path.extname(source));
  fs.copyFileSync(source, kept);
}

const info = probe(kept);
writeJSON(path.join(root, "project.json"), {
  name: base,
  source: kept,
  created: new Date().toISOString(),
  ...info,
});
console.log(root);
console.log(
  `${info.width}x${info.height} ${info.fps}fps ${info.duration.toFixed(1)}s` +
    (info.hdr ? "  (HDR source: colours are converted to normal video)" : "") +
    (info.hasAudio ? "" : "  WARNING: no audio track"),
);
