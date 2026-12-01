#!/usr/bin/env node
// Cut the speaker out of the background (for "Behind You" captions, hook
// titles behind the head, and speaker framing). Local model; a few minutes.
//   node cutout.mjs <project>
// Writes subject.webm (speaker on transparent background, same timing as
// cut.mp4) and framing.json ({ cx, headTop }: where the speaker sits, 0..1).
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { hyperframesCmd, project, run, writeJSON } from "./lib.mjs";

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
      const { cmd, args, env, cwd } = hyperframesCmd(["remove-background", src, "-o", tmp, "--quality", "balanced"]);
      run(cmd, args, { env, cwd, stdio: ["ignore", "inherit", "inherit"] });
      if (fs.statSync(src).mtimeMs !== cutStamp) {
        fs.rmSync(tmp, { force: true });
        throw new Error("The video was re-cut while this ran — run cutout.mjs again.");
      }
      fs.renameSync(tmp, out);
    } finally {
      fs.rmSync(lock, { force: true });
    }
  }
}
writeJSON(P.f("framing.json"), framing(out));
console.log(out);

/** Median horizontal centre of the speaker and top of their head, from the alpha mask. */
function framing(file) {
  const W = 64, H = 36;
  const r = spawnSync("ffmpeg", ["-v", "error", "-c:v", "libvpx-vp9", "-i", file, "-vf", `fps=1,alphaextract,scale=${W}:${H}`,
    "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 1 << 26 });
  const buf = r.stdout || Buffer.alloc(0);
  const n = Math.floor(buf.length / (W * H));
  const cx = [], top = [], track = [];
  for (let f = 0; f < n; f++) {
    let sx = 0, s = 0, t = -1;
    for (let y = 0; y < H; y++) {
      let row = 0;
      for (let x = 0; x < W; x++) { const a = buf[f * W * H + y * W + x]; sx += x * a; s += a; row += a; }
      if (t < 0 && row > W * 40) t = y;
    }
    if (s > 0) cx.push(sx / s / W);
    if (t >= 0) top.push(t / H);
    track.push({ t: f, cx: s > 0 ? +(sx / s / W).toFixed(3) : null, top: t >= 0 ? +(t / H).toFixed(3) : null });
  }
  const med = (a, d) => (a.length ? a.sort((p, q) => p - q)[Math.floor(a.length / 2)] : d);
  return { cx: +med(cx, 0.5).toFixed(3), headTop: +med(top, 0.15).toFixed(3), samples: n, track };
}
