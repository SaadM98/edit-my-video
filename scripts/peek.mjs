#!/usr/bin/env node
// Look before you join: one row of frames per clip, in the order given, so the right order
// for a home tour (street → front door → main floor → kitchen → bedrooms → backyard) can be decided.
//   node peek.mjs <clip1> <clip2> ...   → prints the clip list and the path of a contact sheet
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EDITS_DIR, probe, run } from "./lib.mjs";

const clips = process.argv.slice(2).filter((a) => fs.existsSync(a)).map((a) => path.resolve(a));
if (!clips.length) { console.error("Usage: node peek.mjs <clip1> <clip2> ..."); process.exit(1); }
const dir = path.join(EDITS_DIR, "_peek");
fs.mkdirSync(dir, { recursive: true });
const rows = [];
clips.forEach((f, i) => {
  const info = probe(f);
  const frames = [0.1, 0.35, 0.6, 0.85].map((k, j) => {
    const out = path.join(dir, `r${i}-${j}.jpg`);
    run("ffmpeg", ["-v", "error", "-y", "-ss", String(info.duration * k), "-i", f, "-frames:v", "1", "-vf", "scale=-2:300", out]);
    return out;
  });
  const row = path.join(dir, `row${i}.jpg`);
  run("ffmpeg", ["-v", "error", "-y", ...frames.flatMap((x) => ["-i", x]), "-filter_complex", "hstack=inputs=4", row]);
  rows.push(row);
  console.log(`row ${i + 1}: ${path.basename(f)}  ${info.duration.toFixed(1)}s  ${info.width}x${info.height}${info.hasAudio ? "" : "  (no audio)"}  created ${fs.statSync(f).mtime.toISOString().slice(0, 16)}`);
});
const sheet = path.join(dir, "sheet.jpg");
run("ffmpeg", ["-v", "error", "-y", ...rows.flatMap((x) => ["-i", x]), "-filter_complex", `vstack=inputs=${rows.length}`, sheet]);
console.log(sheet);
void os;
