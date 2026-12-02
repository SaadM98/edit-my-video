#!/usr/bin/env node
// Cut the speaker out of the background (for "Behind You" captions, hook
// titles behind the head, and speaker framing). Local model; a few minutes.
//   node cutout.mjs <project>
// Writes subject.webm (speaker on transparent background, same timing as
// cut.mp4) and framing.json ({ cx, headTop }: where the speaker sits, 0..1).
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { hyperframesCmd, project, readJSON, run, writeJSON } from "./lib.mjs";

const P = project(process.argv[2]);
const src = P.f("cut.mp4"), out = P.f("subject.webm");
if (!fs.existsSync(src)) throw new Error("Run render-cut.mjs first.");
const fresh = () => fs.existsSync(out) && fs.statSync(out).mtimeMs > fs.statSync(src).mtimeMs;

if (!fresh()) {
  // One cutout at a time: it's heavy. A second request waits for the first.
  const lock = P.f("cutout.lock");
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const holder = fs.existsSync(lock) ? Number(fs.readFileSync(lock, "utf8")) : 0;
  if (holder && alive(holder)) {
    console.log("A cutout is already running — waiting for it to finish…");
    while (fs.existsSync(lock) && alive(holder)) await new Promise((r) => setTimeout(r, 2000));
    if (!fresh()) { console.log("The other cutout stopped without a result — run this again."); process.exit(1); }
  } else {
    fs.writeFileSync(lock, String(process.pid));
    // Leftovers from an interrupted run.
    for (const f of fs.readdirSync(P.root)) if (/subject\.partial\.webm$/.test(f)) fs.rmSync(P.f(f), { force: true });
    try {
      const cutStamp = fs.statSync(src).mtimeMs;
      const tmp = P.f("subject.partial.webm");
      // The background-removal tool prints nothing while it works, so the page shows an estimated bar:
      // measured ~3.4 frames/s on Apple silicon plus ~12 s of start-up (a 30 s clip is about 4½ minutes).
      const secs = Number(run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", src]).trim()) || 30;
      writeJSON(P.f("cutout.progress.json"), { startedAt: Date.now(), estSeconds: Math.round((secs * 30) / 3.4 + 12) });
      const { cmd, args, env, cwd } = hyperframesCmd(["remove-background", src, "-o", tmp, "--quality", "balanced"]);
      run(cmd, args, { env, cwd, stdio: ["ignore", "inherit", "inherit"] });
      if (fs.statSync(src).mtimeMs !== cutStamp) {
        fs.rmSync(tmp, { force: true });
        throw new Error("The video was re-cut while this ran — run cutout.mjs again.");
      }
      fs.renameSync(tmp, out);
    } finally {
      fs.rmSync(lock, { force: true });
      fs.rmSync(P.f("cutout.progress.json"), { force: true });
    }
  }
}
writeJSON(P.f("framing.json"), framing(out));
console.log(out);

/**
 * Where the speaker is, 8 times a second, from the cut-out mask: { cx, headTop, track } with
 * track = [{ t, cx, top, left, right, bottom }] as fractions of the frame (null = nobody there,
 * e.g. in a speed-ramped walk-around). Smoothed, so things anchored to it glide instead of jitter.
 */
function framing(file) {
  const FPS = 8, W = 108, H = 192;
  const r = spawnSync("ffmpeg", ["-v", "error", "-c:v", "libvpx-vp9", "-i", file, "-vf", `fps=${FPS},alphaextract,scale=${W}:${H}`,
    "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 1 << 28 });
  const buf = r.stdout || Buffer.alloc(0);
  const n = Math.floor(buf.length / (W * H));
  const ramps = readJSON(P.f("words-cut.json"), {}).ramps || [];
  const raw = [];
  for (let f = 0; f < n; f++) {
    const t = f / FPS, off = f * W * H;
    const rows = new Uint16Array(H), cols = new Uint16Array(W);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (buf[off + y * W + x] > 128) { rows[y]++; cols[x]++; }
    const first = (a, k) => a.findIndex((v) => v >= k);
    const last = (a, k) => { for (let i = a.length - 1; i >= 0; i--) if (a[i] >= k) return i; return -1; };
    const y0 = first(rows, 2), y1 = last(rows, 2), x0 = first(cols, 2), x1 = last(cols, 2);
    // No person in a sped-up walk-around, and a "person" as wide as the frame is the scenery, not them.
    const inRamp = ramps.some((q) => t >= q.start - 0.1 && t <= q.end + 0.1);
    const ok = !inRamp && y0 >= 0 && x0 >= 0 && y1 - y0 >= 3 && (x1 - x0 + 1) / W < 0.92;
    raw.push(ok ? { t, cx: (x0 + x1 + 1) / 2 / W, top: y0 / H, left: x0 / W, right: (x1 + 1) / W, bottom: (y1 + 1) / H } : { t, cx: null });
  }
  // Light smoothing within each run of detections (about a quarter second).
  const keys = ["cx", "top", "left", "right", "bottom"];
  const track = raw.map((p) => ({ ...p }));
  for (let i = 0; i < raw.length; i++) {
    if (raw[i].cx == null) continue;
    for (const k of keys) {
      let sum = 0, wt = 0;
      for (let j = -2; j <= 2; j++) { const q = raw[i + j]; if (!q || q.cx == null) continue; const w = Math.exp(-(j * j) / 2); sum += q[k] * w; wt += w; }
      track[i][k] = sum / wt;
    }
  }
  const out = track.map((p) => (p.cx == null ? { t: +p.t.toFixed(3), cx: null } : { t: +p.t.toFixed(3), cx: +p.cx.toFixed(3), top: +p.top.toFixed(3), left: +p.left.toFixed(3), right: +p.right.toFixed(3), bottom: +p.bottom.toFixed(3) }));
  const med = (a, d) => (a.length ? a.slice().sort((p, q) => p - q)[Math.floor(a.length / 2)] : d);
  const seen = out.filter((p) => p.cx != null);
  return { cx: +med(seen.map((p) => p.cx), 0.5).toFixed(3), headTop: +med(seen.map((p) => p.top), 0.15).toFixed(3), samples: n, fps: FPS, track: out };
}
