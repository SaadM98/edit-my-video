// Where the speaker is, 8 times a second, from the cut-out mask (subject.webm).
// Used by cutout.mjs after a cutout, and by anything that finds an older framing.json without a head box.
//   track = [{ t, cx, top, left, right, bottom, hl, hr, hb }] as fractions of the frame:
//   the whole person (top/left/right/bottom) and the HEAD (hl..hr from top to hb), which is what captions
//   must never cover. null cx = nobody there (a speed-ramped walk-around). Smoothed so things glide.
import { spawnSync } from "node:child_process";
import { detectFaces } from "./platform.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const FPS = 8, W = 108, H = 192, MIN_HEAD = 0.025;
/** Raised when the tracker improves, so a file written by an older one is measured again. */
export const FRAMING_VERSION = 2;
const KEYS = ["cx", "top", "left", "right", "bottom", "hl", "hr", "hb"];

/** The head inside one frame's mask: from the top row down to where the shoulders start. */
export function headOf(rowMin, rowMax, rowCnt, y0, y1) {
  const bodyH = y1 - y0 + 1;
  const minH = Math.max(4, Math.round(H * 0.035)), maxH = Math.max(minH, Math.round(bodyH * 0.34));
  let widest = 0, yb = -1;
  for (let y = y0; y <= Math.min(y1, y0 + maxH); y++) {
    if (y - y0 >= minH && widest > 0 && rowCnt[y] > widest * 1.55) { yb = y; break; } // shoulders: the row jumps wider than the head
    widest = Math.max(widest, rowCnt[y]);
  }
  if (yb < 0) yb = Math.min(y1, y0 + Math.max(minH, Math.round(bodyH * 0.26))); // no clear neck: a typical head share
  let l = W, r = -1;
  for (let y = y0; y < yb; y++) if (rowCnt[y] >= 1) { l = Math.min(l, rowMin[y]); r = Math.max(r, rowMax[y]); }
  return r < 0 ? null : { hl: l / W, hr: (r + 1) / W, hb: yb / H };
}

// A second face counts as part of a group when it is at least this share of the largest one's height (smaller is
// somebody far behind, or a picture) and stays about a second (shorter is a passer-by or a false detection).
const GROUP_SIZE = 0.55, GROUP_WINDOW = FPS;

const samePlace = (a, b) => Math.abs(a.l + a.r - b.l - b.r) / 2 < Math.max(a.r - a.l, b.r - b.l)
  && Math.abs(a.tp + a.b - b.tp - b.b) / 2 < Math.max(a.b - a.tp, b.b - b.tp);
const around = (list, i) => list.slice(Math.max(0, i - GROUP_WINDOW), i + GROUP_WINDOW + 1);
const area = (f) => (f.r - f.l) * (f.b - f.tp);

/**
 * One box per sample from every face found in it: the largest face for somebody on their own, or one box around
 * everyone ({ group: true, top: the highest hair }) when two or more people are really there. null = no face.
 * @param frames [[{ l, r, tp, b }]] faces per sample, as fractions of the frame from the top left
 */
export function groupFaces(frames) {
  const sized = frames.map((faces) => {
    const tallest = Math.max(0, ...faces.map((f) => f.b - f.tp));
    return faces.filter((f) => f.b - f.tp >= GROUP_SIZE * tallest);
  });
  const steady = sized.map((faces, i) => {
    const near = around(sized, i);
    return faces.filter((f) => near.filter((g) => g.some((o) => samePlace(f, o))).length >= Math.min(GROUP_WINDOW, near.length / 2));
  });
  const solo = frames.map((faces) => faces.reduce((best, f) => (!best || area(f) > area(best) ? f : best), null));
  return solo.map((one, i) => {
    const near = around(steady, i);
    if (near.some((faces) => faces.length > 1)) {
      const all = near.flat();
      return {
        group: true,
        l: Math.min(...all.map((f) => f.l)), r: Math.max(...all.map((f) => f.r)),
        tp: Math.min(...all.map((f) => f.tp)), b: Math.max(...all.map((f) => f.b)),
        top: Math.max(0, Math.min(...all.map((f) => f.tp - 0.35 * (f.b - f.tp)))),
      };
    }
    if (one) return one;
    // A missed frame borrows the nearest detection (within about a second); a face does not vanish for one frame.
    for (let d = 1; d <= FPS; d++) { const g = solo[i - d] || solo[i + d]; if (g) return g; }
    return null;
  });
}

/**
 * The detected FACE box in each sample (local face finder, see groupFaces), or null.
 * The cut-out outline alone cannot find the chin on a close-up (it stops where the face widens past the hair),
 * so the face box decides how far down the head really goes. Returns [] when there is no face finder.
 */
export function faceBoxes(video, count) {
  if (!video || !fs.existsSync(video)) return [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "emv-face-"));
  try {
    spawnSync("ffmpeg", ["-v", "error", "-y", "-i", video, "-vf", `fps=${FPS},scale=270:-2`, path.join(dir, "%04d.jpg")], { windowsHide: true });
    const names = fs.readdirSync(dir).filter((n) => n.endsWith(".jpg")).sort();
    const out = detectFaces(names.map((n) => path.join(dir, n)));
    if (out === null) return [];
    const byName = new Map();
    for (const line of out.split("\n")) {
      const found = [...line.matchAll(/F\[([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\]/g)].map((m) => {
        const [x, y, w, h] = [+m[1], +m[2], +m[3], +m[4]];
        return { l: x, r: x + w, tp: 1 - y - h, b: 1 - y }; // Vision's y runs from the bottom
      });
      byName.set(line.split(/\s/)[0], found);
    }
    return groupFaces(names.slice(0, count).map((n) => byName.get(n) || []));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** A body as wide as the frame is scenery only if its top is wide too: a close-up speaker's shoulders touch both
 *  edges, but the head on top of them is narrow. */
export function isScenery(bodyWidth, head) { return bodyWidth >= 0.92 && head.hr - head.hl > 0.5; }

/** @param file the cut-out video (alpha) @param ramps [{start,end}] spans where nobody is tracked */
export function computeFraming(file, ramps = []) {
  const r = spawnSync("ffmpeg", ["-v", "error", "-c:v", "libvpx-vp9", "-i", file, "-vf", `fps=${FPS},alphaextract,scale=${W}:${H}`,
    "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 1 << 28, windowsHide: true });
  const buf = r.stdout || Buffer.alloc(0);
  const n = Math.floor(buf.length / (W * H));
  const raw = [];
  const faces = faceBoxes(path.join(path.dirname(file), "cut.mp4"), n);
  for (let f = 0; f < n; f++) {
    const t = f / FPS, off = f * W * H;
    const rowCnt = new Uint16Array(H), colCnt = new Uint16Array(W), rowMin = new Int16Array(H).fill(W), rowMax = new Int16Array(H).fill(-1);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (buf[off + y * W + x] > 128) { rowCnt[y]++; colCnt[x]++; if (x < rowMin[y]) rowMin[y] = x; if (x > rowMax[y]) rowMax[y] = x; }
    }
    const first = (a, k) => a.findIndex((v) => v >= k);
    const last = (a, k) => { for (let i = a.length - 1; i >= 0; i--) if (a[i] >= k) return i; return -1; };
    const y0 = first(rowCnt, 2), y1 = last(rowCnt, 2), x0 = first(colCnt, 2), x1 = last(colCnt, 2);
    // No person in a sped-up walk-around, and a "person" as wide as the frame is the scenery, not them.
    const inRamp = ramps.some((q) => t >= q.start - 0.1 && t <= q.end + 0.1);
    const ok = !inRamp && y0 >= 0 && x0 >= 0 && y1 - y0 >= 3;
    const face = faces[f];
    // A group is still there when the cut-out misses it, or takes people across the whole frame for scenery.
    const nobody = () => raw.push(face?.group && !inRamp ? { ...trackFromFaces([face])[0], t } : { t, cx: null });
    if (!ok) { nobody(); continue; }
    const head = headOf(rowMin, rowMax, rowCnt, y0, y1) || { hl: x0 / W, hr: (x1 + 1) / W, hb: Math.min((y1 + 1) / H, (y0 + 0.26 * (y1 - y0)) / H) };
    // A body as wide as the frame is only scenery if its top is wide too. A close-up speaker's shoulders touch both
    // edges, but the head on top of them is narrow.
    if (!face?.group && isScenery((x1 - x0 + 1) / W, head)) { nobody(); continue; }
    if (face) { head.hb = Math.max(head.hb, face.b + 0.015); head.hl = Math.min(head.hl, face.l - 0.02); head.hr = Math.max(head.hr, face.r + 0.02); }
    // A "head" under 2.5% of the frame height is a tree or a corner of the house the cut-out picked up, not a person.
    if (head.hb - y0 / H < MIN_HEAD) { raw.push({ t, cx: null }); continue; }
    raw.push({ t, cx: (x0 + x1 + 1) / 2 / W, top: face?.group ? Math.min(y0 / H, face.top) : y0 / H, left: x0 / W, right: (x1 + 1) / W, bottom: (y1 + 1) / H, ...head });
  }
  // A person does not appear for a single frame: a run of fewer than 3 detections is the cut-out picking up scenery.
  for (let i = 0; i < raw.length; ) {
    if (raw[i].cx == null) { i++; continue; }
    let j = i; while (j < raw.length && raw[j].cx != null) j++;
    if (j - i < 3) for (let k = i; k < j; k++) raw[k] = { t: raw[k].t, cx: null };
    i = j;
  }
  // Light smoothing within each run of detections (about a quarter second).
  const track = raw.map((p) => ({ ...p }));
  for (let i = 0; i < raw.length; i++) {
    if (raw[i].cx == null) continue;
    for (const k of KEYS) {
      let sum = 0, wt = 0;
      for (let j = -2; j <= 2; j++) { const q = raw[i + j]; if (!q || q.cx == null) continue; const w = Math.exp(-(j * j) / 2); sum += q[k] * w; wt += w; }
      track[i][k] = sum / wt;
    }
  }
  const out = track.map((p) => (p.cx == null ? { t: +p.t.toFixed(3), cx: null }
    : Object.fromEntries([["t", +p.t.toFixed(3)], ...KEYS.map((k) => [k, +p[k].toFixed(3)])])));
  const med = (a, d) => (a.length ? a.slice().sort((p, q) => p - q)[Math.floor(a.length / 2)] : d);
  const seen = out.filter((p) => p.cx != null);
  return { v: FRAMING_VERSION, cx: +med(seen.map((p) => p.cx), 0.5).toFixed(3), headTop: +med(seen.map((p) => p.top), 0.15).toFixed(3), samples: n, fps: FPS, track: out };
}

/** Head boxes from face detection alone, for a clip with no usable cut-out. Hair adds about a third above the face. */
export function trackFromFaces(faces) {
  const r = (v) => +Math.min(1, Math.max(0, v)).toFixed(3);
  return faces.map((f, i) => {
    const t = +(i / FPS).toFixed(3);
    if (!f) return { t, cx: null };
    const top = r(f.top ?? f.tp - 0.35 * (f.b - f.tp));
    return { t, cx: r((f.l + f.r) / 2), top, left: r(f.l), right: r(f.r), bottom: r(f.b), hl: r(f.l - 0.02), hr: r(f.r + 0.02), hb: r(f.b + 0.015) };
  });
}

export function faceFraming(video) {
  const track = trackFromFaces(faceBoxes(video, Infinity));
  const seen = track.filter((p) => p.cx != null);
  if (!seen.length) return null;
  const med = (k) => seen.map((p) => p[k]).sort((a, b) => a - b)[Math.floor(seen.length / 2)];
  return { v: FRAMING_VERSION, cx: med("cx"), headTop: med("top"), samples: track.length, fps: FPS, track };
}
