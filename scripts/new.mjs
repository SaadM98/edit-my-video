#!/usr/bin/env node
// Start an edit from one clip or several clips of the same home (in order):
//   node new.mjs <clip1> [clip2 ...] [name] [--no-zoom]
// Creates ~/Movies/Video Edits/<name>/ with source.mp4: every clip framed for a
// 1080x1920 reel (auto zoom-in when the person is small in the shot) and joined
// in order. project.json lists each clip and where it starts.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { EDITS_DIR, hyperframesCmd, probe, run, writeJSON } from "./lib.mjs";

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
  const box = noZoom ? null : personBox(file, info, i);
  const crop = frameFor(info, box);
  console.log(`clip ${i + 1}: ${path.basename(file)} ${info.width}x${info.height} ${info.duration.toFixed(1)}s` +
    (crop.zoom > 1.01 ? `  → zoomed in ${crop.zoom.toFixed(2)}x on the speaker` : "") + (info.hasAudio ? "" : "  WARNING: no audio"));
  return { file, info, crop };
});

// Frame + join. Each clip: crop to 9:16 around the speaker, scale to 1080x1920, 30 fps, 48 kHz.
const inputs = [], parts = [];
plan.forEach((c, i) => {
  inputs.push("-i", c.file);
  const { x, y, w, h } = c.crop;
  parts.push(`[${i}:v]crop=${w}:${h}:${x}:${y},scale=${OUT_W}:${OUT_H}:flags=lanczos,setsar=1,fps=${FPS},format=yuv420p[v${i}]`);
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
const clipList = plan.map((c) => { const e = { file: c.file, start: +t.toFixed(3), duration: +c.info.duration.toFixed(3), zoom: +c.crop.zoom.toFixed(2) }; t += c.info.duration; return e; });
const info = probe(src);
writeJSON(path.join(root, "project.json"), { name: base, source: src, clips: clipList, created: new Date().toISOString(), ...info });
console.log(root);
console.log(`${clips.length} clip${clips.length > 1 ? "s" : ""} → ${info.width}x${info.height} ${info.duration.toFixed(1)}s`);

// ---------------------------------------------------------------------------------
/** Where the person is (fractions of the frame), from 3 sample frames cut out by the local model. */
function personBox(file, info, i) {
  const boxes = [];
  for (const f of [0.25, 0.5, 0.75]) {
    const png = path.join(tmp, `c${i}-${f}.png`), cut = path.join(tmp, `c${i}-${f}-cut.png`);
    spawnSync("ffmpeg", ["-v", "error", "-y", "-ss", String(info.duration * f), "-i", file, "-frames:v", "1", "-vf", "scale=540:-2", png]);
    if (!fs.existsSync(png)) continue;
    const { cmd, args: a, env, cwd } = hyperframesCmd(["remove-background", png, "-o", cut]);
    spawnSync(cmd, a, { env, cwd, stdio: "ignore" });
    if (!fs.existsSync(cut)) continue;
    const W = 64, H = Math.round((64 * info.height) / info.width);
    const r = spawnSync("ffmpeg", ["-v", "error", "-i", cut, "-vf", `alphaextract,scale=${W}:${H}`, "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 1 << 24 });
    const px = r.stdout;
    if (!px || px.length < W * H) continue;
    let top = -1, bottom = -1, sx = 0, s = 0;
    for (let y = 0; y < H; y++) {
      let row = 0;
      for (let x = 0; x < W; x++) { const v = px[y * W + x]; row += v; sx += x * v; s += v; }
      if (row > W * 6) { if (top < 0) top = y; bottom = y; } // any row the person appears in
    }
    if (top >= 0 && s > 0) boxes.push({ top: top / H, bottom: (bottom + 1) / H, cx: sx / s / W });
  }
  if (!boxes.length) return null;
  const med = (k) => boxes.map((b) => b[k]).sort((p, q) => p - q)[Math.floor(boxes.length / 2)];
  return { top: med("top"), bottom: med("bottom"), cx: med("cx") };
}

/** 9:16 crop (source pixels) that shows the speaker from just above the head to about the waist. */
function frameFor(info, box) {
  const W = info.width, H = info.height;
  let ch = Math.min(H, (W * 16) / 9);
  if (box) {
    const personH = (box.bottom - box.top) * H;
    // Only when the person is tiny (lots of empty space above/below): zoom so they fill ~65% of the
    // frame height, whole body still in shot. Normal framing is left alone. Max 2x.
    if (personH < 0.4 * H) ch = Math.max(0.5 * H, Math.min(ch, personH / 0.65));
  }
  ch = Math.round(ch / 2) * 2;
  const cw = Math.round((ch * 9) / 16 / 2) * 2;
  const cx = box ? box.cx * W : W / 2;
  const top = box ? box.top * H - 0.18 * ch : (H - ch) / 2;
  const x = Math.round(Math.max(0, Math.min(W - cw, cx - cw / 2)));
  const y = Math.round(Math.max(0, Math.min(H - ch, top)));
  return { x, y, w: cw, h: ch, zoom: Math.min(H, (W * 16) / 9) / ch };
}
