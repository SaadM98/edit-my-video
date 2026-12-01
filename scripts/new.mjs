#!/usr/bin/env node
// Start an edit from one clip or several clips of the same home (in order):
//   node new.mjs <clip1> [clip2 ...] [photo1 photo2 ...] [name] [--follow]
// Creates ~/Movies/Video Edits/<name>/ with source.mp4: every clip framed for a
// 1080x1920 reel and joined in order. project.json lists each clip and where it starts.
// By default every clip keeps its ORIGINAL framing (the middle 9:16 of the shot). With --follow the camera
// finds the person and follows them with a smooth zoom + pan that keeps them centred.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { EDITS_DIR, probe, run, writeJSON } from "./lib.mjs";
import { cameraFilter, personPresent, planCamera, trackPerson } from "./camera.mjs";

const args = process.argv.slice(2);
const follow = args.includes("--follow");
const rest = args.filter((a) => a !== "--follow" && a !== "--no-zoom");
const files = rest.filter((a) => fs.existsSync(a) && fs.statSync(a).isFile()).map((a) => path.resolve(a));
// Photos the agent wants shown (listing photos, rooms): they go around/over the agent, never cutting away.
const IMG = /\.(jpe?g|png|webp|heic|heif)$/i;
const clips = files.filter((f) => !IMG.test(f));
const photoFiles = files.filter((f) => IMG.test(f));
const nameArg = rest.find((a) => !files.includes(path.resolve(a)));
if (!clips.length) {
  console.error("Usage: node new.mjs <clip1> [clip2 ...] [photo1 photo2 ...] [name] [--follow]");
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
  // Is anyone on camera? (decides the video kind). Only with --follow does the camera zoom and follow them.
  // Footage with nobody in it (a home tour) is never zoomed: no following a tree.
  const present = personPresent(file, info, tmp, `c${i}`);
  const cam = follow && present !== false ? planCamera(cachedTrack(file, info, i), info, info.duration) : null;
  console.log(`clip ${i + 1}: ${path.basename(file)} ${info.width}x${info.height} ${info.duration.toFixed(1)}s` +
    (cam ? `  → camera follows the speaker (zoom ${cam.zMean}x average, ${cam.zPeak}x peak)` : present === false ? "  → nobody on camera: kept as wide footage" : "") + (info.hasAudio ? "" : "  WARNING: no audio"));
  return { file, info, cam, person: present !== false };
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

// Photos: kept from before when re-framing; otherwise copied into the project as photos/1.jpg, 2.jpg ... (HEIC converted), at most 1600 px wide.
let photos = [];
if (!photoFiles.length && fs.existsSync(path.join(root, "project.json"))) {
  try { photos = JSON.parse(fs.readFileSync(path.join(root, "project.json"), "utf8")).photos || []; } catch { photos = []; }
}
if (photoFiles.length) fs.mkdirSync(path.join(root, "photos"), { recursive: true });
photoFiles.forEach((f, i) => {
  const out = path.join(root, "photos", `${i + 1}.jpg`);
  const heic = /\.hei[cf]$/i.test(f);
  if (heic && fs.existsSync("/usr/bin/sips")) run("/usr/bin/sips", ["-s", "format", "jpeg", "-Z", "1600", f, "--out", out]);
  else run("ffmpeg", ["-v", "error", "-y", "-i", f, "-vf", "scale='min(1600,iw)':-2", "-q:v", "3", out]);
  photos.push({ src: `photos/${i + 1}.jpg`, from: path.basename(f) });
});
// What kind of video is this? talking-head = the agent on camera (maybe with photos); tour = house clips only (speed-ramp);
// mixed = the agent on camera plus house clips. Claude uses this to pick the treatment (see SKILL.md).
const withPerson = plan.filter((c) => c.person).length;
const format = withPerson === plan.length ? "talking-head" : withPerson === 0 ? "tour" : "mixed";

let t = 0;
const clipList = plan.map((c) => { const e = { file: c.file, start: +t.toFixed(3), duration: +c.info.duration.toFixed(3), zoom: c.cam ? c.cam.zMean : 1, track: Boolean(c.cam), person: c.person }; t += c.info.duration; return e; });
const info = probe(src);
writeJSON(path.join(root, "project.json"), { name: base, source: src, clips: clipList, format, photos, camera: follow ? "follow" : "off", created: new Date().toISOString(), ...info });
console.log(root);
console.log(`${clips.length} clip${clips.length > 1 ? "s" : ""}${photos.length ? ` + ${photos.length} photo${photos.length > 1 ? "s" : ""}` : ""} → ${info.width}x${info.height} ${info.duration.toFixed(1)}s`);
console.log(`FORMAT ${format}${photos.length ? " + photos" : ""}`);

/** The person-tracking pass is the slow part: remember it per clip so switching the camera on and off is quick. */
function cachedTrack(file, info, i) {
  const cacheFile = path.join(root, "track-cache.json");
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(cacheFile, "utf8")); } catch { cache = {}; }
  const st = fs.statSync(file), key = `${file}|${st.size}|${Math.round(st.mtimeMs)}`;
  if (!cache[key]) { cache[key] = trackPerson(file, info, tmp, `c${i}`); fs.writeFileSync(cacheFile, JSON.stringify(cache)); }
  return cache[key];
}

/** No person found (or the camera is off): the middle 9:16 of the frame. */
function staticFilter(info) {
  let ch = Math.min(info.height, (info.width * 16) / 9);
  ch = Math.round(ch / 2) * 2;
  const cw = Math.round((ch * 9) / 16 / 2) * 2;
  return `crop=${cw}:${ch}:${Math.round((info.width - cw) / 2)}:${Math.round((info.height - ch) / 2)},scale=${OUT_W}:${OUT_H}:flags=lanczos,setsar=1,fps=${FPS},format=yuv420p`;
}
