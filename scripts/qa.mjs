#!/usr/bin/env node
// Check a finished video with numbers, the way a careful editor would, and write qa.json.
//   node qa.mjs <project> [video=final.mp4]
// Checks: size and sound, length vs the cut, loudness and true peak, pauses left in the speech,
// black first/last frame, every sound effect against the voice, and how busy the edit is.
// Idea borrowed from kurbaitaev/ghost-editor's QA step. Warnings are advice; nothing here blocks an export.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loudness } from "./audio.mjs";
import { project, readJSON, run, sceneSetup, writeJSON } from "./lib.mjs";

const meanLuma = (file, t) => {
  const r = spawnSync("ffmpeg", ["-v", "error", "-ss", t.toFixed(3), "-i", file, "-frames:v", "1", "-vf", "scale=16:16,format=gray", "-f", "rawvideo", "-"], { maxBuffer: 1 << 20 });
  const b = r.stdout || Buffer.alloc(0);
  return b.length ? b.reduce((s, x) => s + x, 0) / b.length : 255;
};

export function qa(P, file) {
  const warnings = [];
  const warn = (text, level = "warn") => warnings.push({ level, text });
  const info = JSON.parse(run("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file]));
  const v = info.streams.find((s) => s.codec_type === "video"), a = info.streams.find((s) => s.codec_type === "audio");
  const dur = Number(info.format.duration);
  const cut = readJSON(P.f("words-cut.json"), {});
  const metrics = { width: v && v.width, height: v && v.height, seconds: +dur.toFixed(2) };

  if (!v) warn("No picture in the file.", "error");
  if (!a) warn("No sound in the file.", "error");
  if (cut.duration && Math.abs(dur - cut.duration) > 0.4) warn(`The video is ${dur.toFixed(1)}s but the cut is ${Number(cut.duration).toFixed(1)}s: something was dropped or padded.`);
  if (v && a && Math.abs(Number(v.duration || dur) - Number(a.duration || dur)) > 0.15) warn("Picture and sound have different lengths (lip-sync could drift).");

  if (a) {
    const l = loudness(file);
    if (!Number.isFinite(l.lufs)) warn("The video has no audible sound (fine for a silent walk-through; add music or sound effects if you want some).", "info");
    else {
    metrics.lufs = l.lufs; metrics.truePeak = l.truePeak;
    if (l.lufs < -15.5 || l.lufs > -12.5) warn(`Loudness is ${l.lufs.toFixed(1)} LUFS (target -14).`);
    if (l.truePeak > -0.9) warn(`Sound peaks at ${l.truePeak.toFixed(1)} dBTP: it may distort on some phones.`);
    }
  }

  // Pauses left inside the speech (a gap between two words that is not a speed ramp).
  const ramps = cut.ramps || [];
  const inRamp = (t) => ramps.some((r) => t >= r.start - 0.05 && t <= r.end + 0.05);
  const long = [];
  const ws = cut.words || [];
  for (let i = 0; i + 1 < ws.length; i++) {
    const gap = ws[i + 1].start - ws[i].end;
    if (gap > 0.9 && !inRamp(ws[i].end) && !inRamp(ws[i + 1].start)) long.push(`${ws[i].end.toFixed(1)}s (${gap.toFixed(1)}s)`);
  }
  metrics.longPauses = long.length;
  if (long.length) warn(`${long.length} pause${long.length > 1 ? "s" : ""} over 0.9 s still in the speech: ${long.slice(0, 5).join(", ")}. Put cuts back with a tighter pace if that feels slow.`, "info");

  // A black first or last frame flashes at the loop point on Instagram.
  if (v) {
    if (meanLuma(file, 0.05) < 10) warn("The first frame is black.");
    if (meanLuma(file, Math.max(0, dur - 0.12)) < 10) warn("The last frame is black: it will flash when the video loops.");
  }

  // Sound effects vs the voice (levels measured when the video was built).
  const lv = readJSON(P.f("sfx-levels.json"), null);
  if (lv && lv.cues) {
    const hot = lv.cues.filter((c) => c.vsVoice > 1.5);
    const perMin = lv.cues.length / Math.max(1 / 60, dur / 60);
    metrics.sfx = lv.cues.length; metrics.sfxPerMinute = +perMin.toFixed(1);
    if (hot.length) warn(`${hot.length} sound effect${hot.length > 1 ? "s are" : " is"} louder than your voice (${hot.slice(0, 3).map((c) => `${c.name} at ${c.t.toFixed(1)}s`).join(", ")}).`);
    const limit = readJSON(P.f("picks.json"), {}).features?.panels ? 30 : 16;
    if (perMin > limit) warn(`${lv.cues.length} sound effects in ${dur.toFixed(0)}s is busy (aim for under 14 a minute).`, "info");
  }

  // How busy is the edit? Restraint reads as expensive.
  let moments = [];
  try { moments = sceneSetup(P).moments.filter((m) => !m.off); } catch { /* not built yet */ }
  const big = moments.filter((m) => ["burst", "strike", "xmark", "circle", "stamp", "blackout", "mono", "photo"].includes(m.type));
  metrics.bigMoments = big.length;
  if (big.length / Math.max(1 / 60, dur / 60) > 12) warn(`${big.length} big graphics in ${dur.toFixed(0)}s is a lot: one every 4-8 seconds reads cleaner.`, "info");

  const ok = !warnings.some((w) => w.level === "error");
  const result = { at: new Date().toISOString(), ok, metrics, warnings };
  writeJSON(P.f("qa.json"), result);
  return result;
}

export function printQA(r) {
  const m = r.metrics;
  console.log(`QA: ${m.width}x${m.height}, ${m.seconds}s${m.lufs != null ? `, ${m.lufs.toFixed(1)} LUFS, peak ${m.truePeak.toFixed(1)} dBTP` : ""}${m.sfx != null ? `, ${m.sfx} sound effects` : ""}`);
  if (!r.warnings.length) console.log("QA: all checks passed");
  for (const w of r.warnings) console.log(`QA ${w.level}: ${w.text}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const P = project(process.argv[2]);
  const file = P.f(process.argv[3] || "final.mp4");
  if (!fs.existsSync(file)) throw new Error(`${path.basename(file)} not found`);
  printQA(qa(P, file));
}
