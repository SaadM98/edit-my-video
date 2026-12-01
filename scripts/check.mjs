#!/usr/bin/env node
// Check a render before calling it done.
//   node check.mjs <project> [video=final.mp4]
// Prints size/length/audio and writes check-sheet.jpg: one frame per graphic moment.
import fs from "node:fs";
import path from "node:path";
import { TOOL_DIR, project, readJSON, run, sceneSetup } from "./lib.mjs";

const P = project(process.argv[2]);
const file = P.f(process.argv[3] || "final.mp4");
if (!fs.existsSync(file)) throw new Error(`${file} not found`);
const info = JSON.parse(run("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file]));
const v = info.streams.find((s) => s.codec_type === "video");
const a = info.streams.find((s) => s.codec_type === "audio");
const dur = Number(info.format.duration);
const cut = readJSON(P.f("words-cut.json"), {});
console.log(`${path.basename(file)}: ${v.width}x${v.height}, ${dur.toFixed(2)}s (cut ${Number(cut.duration || 0).toFixed(2)}s), audio: ${a ? "yes" : "NO"}`);

// One frame ~0.9 s into each graphic (plus the start), on the cut timeline.
const shim = {};
new Function("window", "globalThis", fs.readFileSync(path.join(TOOL_DIR, "engine/graphics.js"), "utf8"))(shim, shim);
const { moments } = sceneSetup(P);
const plan = shim.EMVGraphics.schedule(moments, cut.words || [], cut.duration || dur);
const times = [0.6, ...plan.map((s) => Math.min(s.t1 - 0.2, s.t0 + 0.9))].filter((t) => t < dur - 0.1).slice(0, 12);
const dir = P.f("check");
fs.mkdirSync(dir, { recursive: true });
for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f));
times.forEach((t, i) => {
  run("ffmpeg", ["-v", "error", "-y", "-ss", t.toFixed(3), "-i", file, "-frames:v", "1", "-vf", "scale=360:-2",
    path.join(dir, `f_${String(i).padStart(2, "0")}.jpg`)]);
});
const cols = Math.min(6, times.length), rows = Math.ceil(times.length / cols);
run("ffmpeg", ["-v", "error", "-y", "-i", path.join(dir, "f_%02d.jpg"), "-vf", `tile=${cols}x${rows}:padding=6:color=black`,
  "-frames:v", "1", P.f("check-sheet.jpg")]);
console.log(`frames at: ${times.map((t) => t.toFixed(1)).join(", ")}`);
console.log(P.f("check-sheet.jpg"));
