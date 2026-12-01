// Virtual camera: find the person in a clip, then build a smooth zoom + pan that keeps
// them framed (like a camera operator following them), as an ffmpeg filter.
// Local only (HyperFrames' background-removal model on a small, low-rate copy of the clip).
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import os from "node:os";
import { TOOL_DIR, hyperframesCmd } from "./lib.mjs";

const TRACK_FPS = 6;     // person measurements per second
const GRID = 15;         // camera path samples per second
const OUT_W = 1080, OUT_H = 1920;
const FILL = 0.62;       // the person fills about this much of the frame height
const HEAD_ROOM = 0.17;  // top of the head sits this far from the top of the frame
const MIN_CROP_W = 300;  // never crop tighter than this many source pixels wide (stays sharp)
const ZOOM_CAP = 2.6;

/**
 * Is there a person in this clip at all? Home-tour footage often has nobody on camera, and the
 * background-removal model would happily "follow" a tree. Apple's built-in Vision framework
 * (free, local, macOS) says whether it sees a person or a face in 8 frames across the clip.
 * Returns true / false, or null when Vision is not available (then the mask alone decides).
 */
export function personPresent(file, info, workDir, tag) {
  const bin = path.join(os.homedir(), ".cache", "edit-my-video", "detect");
  if (!fs.existsSync(bin)) {
    fs.mkdirSync(path.dirname(bin), { recursive: true });
    spawnSync("swiftc", ["-O", path.join(TOOL_DIR, "scripts", "detect.swift"), "-o", bin], { stdio: "ignore" });
  }
  if (!fs.existsSync(bin)) return null;
  const frames = [];
  for (let k = 0; k < 8; k++) {
    const png = path.join(workDir, `${tag}-v${k}.png`);
    spawnSync("ffmpeg", ["-v", "error", "-y", "-ss", String(((k + 0.5) / 8) * info.duration), "-i", file, "-frames:v", "1", png]);
    if (fs.existsSync(png)) frames.push(png);
  }
  if (!frames.length) return null;
  const out = spawnSync(bin, frames, { encoding: "utf8" }).stdout || "";
  const hits = out.split("\n").filter((l) => /H\[|F\[/.test(l)).length;
  return hits >= Math.max(1, Math.ceil(frames.length * 0.25));
}

/** Where the person is, ~6 times a second: [{ t, l, tp, r, b }] as fractions of the frame, or { t, none } when absent. */
export function trackPerson(file, info, workDir, tag) {
  const w = Math.min(480, info.width) & ~1;
  const prox = path.join(workDir, `${tag}-prox.mp4`), alpha = path.join(workDir, `${tag}-prox.webm`);
  spawnSync("ffmpeg", ["-v", "error", "-y", "-i", file, "-vf", `fps=${TRACK_FPS},scale=${w}:-2`, "-c:v", "libx264", "-crf", "20", "-an", prox]);
  if (!fs.existsSync(prox)) return [];
  const { cmd, args, env, cwd } = hyperframesCmd(["remove-background", prox, "-o", alpha, "--quality", "fast"]);
  spawnSync(cmd, args, { env, cwd, stdio: "ignore" });
  if (!fs.existsSync(alpha)) return [];
  const W = 192, H = Math.max(8, Math.round((W * info.height) / info.width));
  const r = spawnSync("ffmpeg", ["-v", "error", "-c:v", "libvpx-vp9", "-i", alpha, "-vf", `alphaextract,scale=${W}:${H}`,
    "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 1 << 28 });
  const buf = r.stdout || Buffer.alloc(0);
  const n = Math.floor(buf.length / (W * H));
  const out = [];
  for (let f = 0; f < n; f++) {
    const off = f * W * H;
    const rows = new Uint16Array(H), cols = new Uint16Array(W);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (buf[off + y * W + x] > 128) { rows[y]++; cols[x]++; }
    const first = (a) => a.findIndex((v) => v >= 2);
    const last = (a) => { for (let i = a.length - 1; i >= 0; i--) if (a[i] >= 2) return i; return -1; };
    const y0 = first(rows), y1 = last(rows), x0 = first(cols), x1 = last(cols);
    const ok = y0 >= 0 && x0 >= 0 && (y1 - y0) >= 3 && (x1 - x0) >= 1;
    out.push({ t: f / TRACK_FPS, ...(ok ? { l: x0 / W, tp: y0 / H, r: (x1 + 1) / W, b: (y1 + 1) / H } : { none: true }) });
  }
  return out;
}

const gauss = (arr, sigmaSamples) => {
  const k = Math.ceil(sigmaSamples * 3), out = new Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    let s = 0, wsum = 0;
    for (let j = -k; j <= k; j++) {
      const v = arr[Math.min(arr.length - 1, Math.max(0, i + j))];
      const wt = Math.exp(-(j * j) / (2 * sigmaSamples * sigmaSamples));
      s += v * wt; wsum += wt;
    }
    out[i] = s / wsum;
  }
  return out;
};
const lerpAt = (pts, key, t) => {
  if (t <= pts[0].t) return pts[0][key];
  for (let i = 1; i < pts.length; i++) if (t <= pts[i].t) { const a = pts[i - 1], b = pts[i], u = (t - a.t) / (b.t - a.t || 1); return a[key] + (b[key] - a[key]) * u; }
  return pts[pts.length - 1][key];
};

/**
 * The camera path for one clip: for every GRID step, how far zoomed in (z >= 1) and where.
 * Returns null when nobody was found (then the clip is just centred).
 */
export function planCamera(samples, info, duration) {
  const found = samples.filter((s) => !s.none);
  if (found.length < Math.max(3, samples.length * 0.25)) return null;
  const baseCh = Math.min(info.height, (info.width * 16) / 9), baseCw = (baseCh * 9) / 16;
  const zMax = Math.max(1, Math.min(ZOOM_CAP, baseCw / MIN_CROP_W));
  const pts = found.map((s) => ({ t: s.t, h: (s.b - s.tp) * info.height, cx: ((s.l + s.r) / 2) * info.width, top: s.tp * info.height }));
  // Median of the nearby measurements (kills single-frame glitches), then a smooth path.
  // Look-ahead smoothing is fine: this is offline.
  const n = Math.max(2, Math.ceil(duration * GRID));
  const raw = { z: [], cx: [], top: [], h: [] };
  for (let i = 0; i < n; i++) {
    const t = Math.min(duration, i / GRID);
    const near = pts.filter((p) => Math.abs(p.t - t) <= 0.5);
    const pick = (k) => { const v = (near.length ? near : pts).map((p) => p[k]).sort((a, b) => a - b); return near.length ? v[Math.floor(v.length / 2)] : lerpAt(pts, k, t); };
    const h = pick("h");
    const ch = Math.min(baseCh, Math.max(baseCh / zMax, h / FILL));
    raw.z.push(Math.log(baseCh / ch));
    raw.cx.push(pick("cx"));
    raw.top.push(pick("top"));
    raw.h.push(h);
  }
  const sig = (s) => Math.max(1, s * GRID);
  const z = gauss(raw.z, sig(0.9)).map(Math.exp);
  const cx = gauss(raw.cx, sig(0.7)), top = gauss(raw.top, sig(0.7)), hs = gauss(raw.h, sig(0.9));
  const s0 = OUT_W / baseCw;
  const path = [];
  for (let i = 0; i < n; i++) {
    const zi = z[i], ch = baseCh / zi, cw = baseCw / zi;
    const x = Math.max(0, Math.min(info.width - cw, cx[i] - cw / 2));
    // Centre the person up and down. When they fill the frame (close-up) that leaves HEAD_ROOM above the head;
    // when the zoom is capped and they are small, they sit in the middle instead of high up.
    const hr = Math.max(HEAD_ROOM, Math.min(0.5, (1 - Math.min(1, hs[i] / ch)) / 2));
    const y = Math.max(0, Math.min(info.height - ch, top[i] - hr * ch));
    path.push({ t: i / GRID, z: zi, X: x * s0 * zi, Y: y * s0 * zi, Wf: info.width * s0 * zi, Hf: info.height * s0 * zi });
  }
  return { path, zMax, zMean: +(path.reduce((s, p) => s + p.z, 0) / path.length).toFixed(2), zPeak: +Math.max(...path.map((p) => p.z)).toFixed(2) };
}

/** Ramer-Douglas-Peucker: keep only the points that matter for a straight-line interpolation. */
function simplify(pts, key, tol) {
  const keep = new Set([0, pts.length - 1]);
  const rec = (a, b) => {
    let worst = -1, wi = -1;
    for (let i = a + 1; i < b; i++) {
      const u = (pts[i].t - pts[a].t) / (pts[b].t - pts[a].t || 1);
      const d = Math.abs(pts[a][key] + (pts[b][key] - pts[a][key]) * u - pts[i][key]);
      if (d > worst) { worst = d; wi = i; }
    }
    if (worst > tol && wi > 0) { keep.add(wi); rec(a, wi); rec(wi, b); }
  };
  rec(0, pts.length - 1);
  return [...keep].sort((a, b) => a - b).map((i) => pts[i]);
}

/** ffmpeg expression in `t`: straight lines between the kept points. */
function expr(pts, key) {
  const f = (v) => +v.toFixed(2);
  let e = String(f(pts[pts.length - 1][key]));
  for (let i = pts.length - 1; i > 0; i--) {
    const a = pts[i - 1], b = pts[i];
    const slope = (b[key] - a[key]) / (b.t - a.t || 1);
    e = `if(lt(t,${+b.t.toFixed(3)}),${f(a[key])}+(${+slope.toFixed(3)})*(t-${+a.t.toFixed(3)}),${e})`;
  }
  return e;
}

/** The ffmpeg filter chain that crops this clip to 1080x1920 following the camera path. */
export function cameraFilter(cam) {
  const wExpr = expr(simplify(cam.path, "Wf", 3), "Wf"), hExpr = expr(simplify(cam.path, "Hf", 3), "Hf");
  const xExpr = expr(simplify(cam.path, "X", 1.5), "X"), yExpr = expr(simplify(cam.path, "Y", 1.5), "Y");
  return `scale=w='trunc((${wExpr})/2)*2':h='trunc((${hExpr})/2)*2':eval=frame:flags=bicubic,` +
    `crop=${OUT_W}:${OUT_H}:x='max(0,min(iw-${OUT_W},${xExpr}))':y='max(0,min(ih-${OUT_H},${yExpr}))',setsar=1,` +
    `unsharp=5:5:0.5:5:5:0,fps=30,format=yuv420p`;
}
