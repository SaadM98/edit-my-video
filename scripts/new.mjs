#!/usr/bin/env node
// Start an edit from one clip or several clips of the same home (in order):
//   node new.mjs <clip1> [clip2 ...] [name] [--no-zoom]
// Creates ~/Movies/Video Edits/<name>/ with source.mp4: every clip framed for a
// 1080x1920 reel (auto zoom-in when the person is small in the shot) and joined
// in order. project.json lists each clip and where it starts. The camera finds the person and
// follows them with a smooth zoom + pan (--no-zoom keeps a centred crop).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { EDITS_DIR, probe, run, writeJSON } from "./lib.mjs";
import { cameraFilter, personPresent, planCamera, trackPerson } from "./camera.mjs";

const args = process.argv.slice(2);
const noZoom = args.includes("--no-zoom");
const rest = args.filter((a) => a !== "--no-zoom");
const clips = rest.filter((a) => fs.existsSync(a) && fs.statSync(a).isFile()).map((a) => path.resolve(a));
const nameArg = rest.find((a) => !clips.includes(path.resolve(a)));
if (!clips.length) {
  console.error("Usage: node new.mjs <clip1> [clip2 ...] [name] [--no-zoom]");
  process.exit(1);
}
const base = (nameArg || path.basename(clips[0], path.extname(clips[0])))
  .replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "video";
const root = path.join(EDITS_DIR, base);
fs.mkdirSync(root, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "emv-new-"));

const OUT_W = 1080, OUT_H = 1920, FPS = 30;
const plan = clips.map((file, i) => {
  const info = probe(file);
  // Find the person, then plan a smooth zoom + pan that follows them (null = nobody found: centred crop).
  // Footage with nobody in it (a home tour) is left alone: no zoom, no following a tree.
  const present = noZoom ? false : personPresent(file, info, tmp, `c${i}`);
  const cam = noZoom || present === false ? null : planCamera(trackPerson(file, info, tmp, `c${i}`), info, info.duration);
  console.log(`clip ${i + 1}: ${path.basename(file)} ${info.width}x${info.height} ${info.duration.toFixed(1)}s` +
    (cam ? `  → camera follows the speaker (zoom ${cam.zMean}x average, ${cam.zPeak}x peak)` : present === false ? "  → nobody on camera: kept as wide footage" : "") + (info.hasAudio ? "" : "  WARNING: no audio"));
  return { file, info, cam };
});

// Frame + join. Each clip: the camera follows the speaker (zoom + pan) at 1080x1920, 30 fps, 48 kHz.
const inputs = [], parts = [];
plan.forEach((c, i) => {
  inputs.push("-i", c.file);
  parts.push(`[${i}:v]${c.cam ? cameraFilter(c.cam) : staticFilter(c.info)}[v${i}]`);
  parts.push(c.info.hasAudio
    ? `[${i}:a]aresample=48000,aformat=channel_layouts=stereo[a${i}]`
    : `anullsrc=r=48000:cl=stereo,atrim=0:${c.info.duration.toFixed(3)}[a${i}]`);
});
parts.push(`${plan.map((_, i) => `[v${i}][a${i}]`).join("")}concat=n=${plan.length}:v=1:a=1[v][a]`);
const src = path.join(root, "source.mp4");
const partial = path.join(root, "source.partial.mp4");
run("ffmpeg", ["-v", "error", "-y", ...inputs, "-filter_complex", parts.join(";"), "-map", "[v]", "-map", "[a]",
  "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", partial]);
fs.renameSync(partial, src);
fs.rmSync(tmp, { recursive: true, force: true });

let t = 0;
const clipList = plan.map((c) => { const e = { file: c.file, start: +t.toFixed(3), duration: +c.info.duration.toFixed(3), zoom: c.cam ? c.cam.zMean : 1, track: Boolean(c.cam) }; t += c.info.duration; return e; });
const info = probe(src);
writeJSON(path.join(root, "project.json"), { name: base, source: src, clips: clipList, created: new Date().toISOString(), ...info });
console.log(root);
console.log(`${clips.length} clip${clips.length > 1 ? "s" : ""} → ${info.width}x${info.height} ${info.duration.toFixed(1)}s`);

/** No person found (or --no-zoom): the middle 9:16 of the frame. */
function staticFilter(info) {
  let ch = Math.min(info.height, (info.width * 16) / 9);
  ch = Math.round(ch / 2) * 2;
  const cw = Math.round((ch * 9) / 16 / 2) * 2;
  return `crop=${cw}:${ch}:${Math.round((info.width - cw) / 2)}:${Math.round((info.height - ch) / 2)},scale=${OUT_W}:${OUT_H}:flags=lanczos,setsar=1,fps=${FPS},format=yuv420p`;
}
