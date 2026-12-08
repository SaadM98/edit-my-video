#!/usr/bin/env node
// Apply edit.json: write cut.mp4 (tightened video, clean loud audio) and
// words-cut.json (caption words on the new timeline + where the cuts land).
//   node render-cut.mjs <project>
import fs from "node:fs";
import { MAX_SECONDS, probe, project, readJSON, rampSetpts, run, solveRamp, writeJSON } from "./lib.mjs";
import { swap } from "./platform.mjs";

const P = project(process.argv[2]);
const T = readJSON(P.f("words.json"), null);
const edit = readJSON(P.f("edit.json"), null);
if (!T || !edit) throw new Error("Run transcribe.mjs and plan.mjs first.");
const info = probe(P.meta.source);
const fps = info.fps;
const snap = (t) => Math.round(t * fps) / fps;

// Keep = everything not inside an active cut, snapped to whole frames so
// picture and sound stay in sync across dozens of joins.
const active = edit.cuts.filter((c) => c.on).sort((a, b) => a.start - b.start);
const keeps = [];
let t = 0;
for (const c of active) {
  if (c.start > t) keeps.push([t, c.start]);
  t = Math.max(t, c.end);
}
if (t < info.duration) keeps.push([t, info.duration]);
const normal = keeps
  .map(([a, b]) => [snap(a), Math.min(snap(b), Math.floor(info.duration * fps) / fps)])
  .filter(([a, b]) => b - a >= 3 / fps);
if (!normal.length) throw new Error("Nothing left after cuts.");
// Speed ramps (silent footage that fast-forwards and eases back): split the kept pieces at the ramp edges.
const feats = readJSON(P.f("picks.json"), {}).features || {};
const ramps = feats.ramps === false ? [] : (edit.ramps || []).filter((r) => r.on).map((r) => ({ ...r, start: snap(r.start), end: snap(r.end) }));
const segs = [];
for (const [a, b] of normal) {
  let t0 = a;
  for (const r of ramps.filter((x) => x.end > a && x.start < b).sort((x, y) => x.start - y.start)) {
    const ra = Math.max(t0, r.start, a), rb = Math.min(b, r.end);
    if (rb - ra < 1) continue;
    if (ra - t0 >= 3 / fps) segs.push({ a: t0, b: ra });
    const solved = solveRamp(rb - ra, Math.max(1.5, Math.min(rb - ra, r.outLen * ((rb - ra) / (r.end - r.start)))), fps);
    segs.push({ a: ra, b: rb, ramp: { id: r.id, peak: solved.peak, ...solved } });
    t0 = rb;
  }
  if (b - t0 >= 3 / fps) segs.push({ a: t0, b });
}

// Long side capped at 1920 so 4K phone clips stay fast; even sizes for x264.
const scale = Math.min(1, 1920 / Math.max(info.width, info.height));
const W = Math.round((info.width * scale) / 2) * 2, H = Math.round((info.height * scale) / 2) * 2;
const n = segs.length;
const parts = [
  // Light, clean grade: a touch more contrast and colour, gentle sharpening ("crisp").
  `[0:v]fps=${fps},scale=${W}:${H}:flags=lanczos,setsar=1,eq=contrast=1.06:saturation=1.12:gamma=0.98,` +
    `unsharp=5:5:0.45:5:5:0,split=${n}${segs.map((_, i) => `[vi${i}]`).join("")}`,
  `[0:a]aresample=48000,asplit=${n}${segs.map((_, i) => `[ai${i}]`).join("")}`,
];
const F = 0.03; // 30 ms fades at every join: no clicks
segs.forEach(({ a, b, ramp }, i) => {
  if (ramp) {
    // Fast-forward with a soft blend between frames (motion blur), time re-mapped along the ease curve; no sound (sfx goes on top later).
    const frames = Math.round(ramp.outLen * fps);
    parts.push(`[vi${i}]trim=start=${a.toFixed(4)}:end=${b.toFixed(4)},setpts=PTS-STARTPTS,` +
      `${ramp.peak >= 2.5 ? "tmix=frames=3:weights='1 2 1'," : ""}setpts='${rampSetpts(ramp.table)}',fps=${fps},trim=end_frame=${frames},setpts=PTS-STARTPTS[v${i}]`);
    parts.push(`anullsrc=r=48000:cl=stereo,atrim=0:${(frames / fps).toFixed(4)},asetpts=PTS-STARTPTS[a${i}]`);
    parts.push(`[ai${i}]anullsink`);
    return;
  }
  parts.push(`[vi${i}]trim=start=${a.toFixed(4)}:end=${b.toFixed(4)},setpts=PTS-STARTPTS[v${i}]`);
  parts.push(`[ai${i}]atrim=start=${a.toFixed(4)}:end=${b.toFixed(4)},asetpts=PTS-STARTPTS,` +
    `afade=t=in:st=0:d=${F},afade=t=out:st=${(b - a - F).toFixed(4)}:d=${F}[a${i}]`);
});
parts.push(`${segs.map((_, i) => `[v${i}][a${i}]`).join("")}concat=n=${n}:v=1:a=1[cv][ca]`);
// Rumble filter + loudness to social-media level (-14 LUFS).
// Gentle "better than nothing" voice cleanup (feature "audio", on by default). Deliberately light:
// a little noise reduction, a touch of warmth + clarity, soft de-ess, mild compression.
const clean = feats.audio === false ? "" :
  "afftdn=nr=8:nf=-42:tn=1," +                                  // light noise reduction, tracks the room
  "equalizer=f=120:t=q:w=1:g=1.5,equalizer=f=350:t=q:w=1.2:g=-1.5," + // warmth, less boxy phone sound
  "equalizer=f=3500:t=q:w=1.5:g=2,deesser=i=0.3," +             // clarity, softer "s"
  "acompressor=threshold=-22dB:ratio=2.2:attack=15:release=180:makeup=1.5,";
parts.push(`[ca]highpass=f=75,${clean}loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[outa]`);

// Write to a temp file and swap in at the end, so nothing reading cut.mp4
// (the cutout model, the preview page) ever sees a half-written file.
const out = P.f("cut.mp4");
const partial = P.f("cut.partial.mp4");
run("ffmpeg", ["-v", "error", "-y", "-i", P.meta.source, "-filter_complex", parts.join(";"),
  "-map", "[cv]", "-map", "[outa]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
  "-pix_fmt", "yuv420p", "-r", String(fps), "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", partial]);
swap(partial, out);

// Caption words on the new timeline; filler/cut words dropped.
let offset = 0;
const segMap = segs.map(({ a, b, ramp }) => { const len = ramp ? Math.round(ramp.outLen * fps) / fps : b - a; const m = { a, b, out: offset, len, ramp: Boolean(ramp) }; offset += len; return m; });
const toOut = (time) => {
  const s = segMap.find((m) => time >= m.a - 1e-3 && time <= m.b + 1e-3);
  if (!s) return null;
  if (!s.ramp) return s.out + Math.min(Math.max(time, s.a), s.b) - s.a;
  return s.out + ((Math.min(Math.max(time, s.a), s.b) - s.a) / (s.b - s.a)) * s.len; // inside a ramp: roughly proportional (only used for clip starts)
};
const words = [];
for (const w of T.words) {
  if (w.filler) continue;
  const mid = (w.start + w.end) / 2;
  // A spoken word never plays inside a ramp (its end can be stretched into the quiet that follows): use the normal piece it starts in.
  const seg = segMap.find((m) => !m.ramp && mid >= m.a && mid <= m.b) || segMap.find((m) => !m.ramp && w.start >= m.a - 0.02 && w.start < m.b);
  if (!seg) continue;
  const s = toOut(Math.max(w.start, seg.a));
  const e = toOut(Math.min(w.end, seg.b));
  words.push({ id: w.id, text: w.text, start: +s.toFixed(3), end: +Math.max(e, s + 0.05).toFixed(3) });
}
const realDur = Number(run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out]).trim());
// Where each active cut lands in cut.mp4 (for "jump to this cut" in the picker).
const cutsOut = {};
for (const c of active) {
  const next = segMap.find((m) => m.a >= c.end - 1e-3);
  if (next) cutsOut[c.id] = +next.out.toFixed(3);
}
writeJSON(P.f("words-cut.json"), {
  duration: realDur, width: W, height: H, fps,
  joins: segMap.slice(1).filter((m, k) => !m.ramp && !segMap[k].ramp).map((m) => +m.out.toFixed(3)),
  ramps: segMap.filter((m) => m.ramp).map((m) => ({ start: +m.out.toFixed(3), end: +(m.out + m.len).toFixed(3) })),
  cutsOut,
  clipJoins: (P.meta.clips || []).slice(1).map((c) => toOut(c.start + 0.001)).filter((x) => x != null).map((x) => +x.toFixed(3)),
  words,
});
if (realDur > MAX_SECONDS + 0.5) console.log(`OVER 2:00 — the edit is ${realDur.toFixed(1)}s. Tighten the pace or cut whole sections (ask the user which) before exporting.`);
console.log(`cut.mp4: ${realDur.toFixed(1)}s (from ${info.duration.toFixed(1)}s), ${n} pieces, ${W}x${H}`);
