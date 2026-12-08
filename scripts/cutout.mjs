#!/usr/bin/env node
// Cut the speaker out of the background (for "Behind You" captions, hook
// titles behind the head, and speaker framing). Local model; a few minutes.
//   node cutout.mjs <project>
// Writes subject.webm (speaker on transparent background, same timing as
// cut.mp4) and framing.json ({ cx, headTop }: where the speaker sits, 0..1).
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { hyperframesCmd, project, readJSON, run, writeJSON } from "./lib.mjs";
import { swap } from "./platform.mjs";
import { computeFraming } from "./framing.mjs";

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
      writeJSON(P.f("cutout.progress.json"), { startedAt: Date.now(), estSeconds: Math.round((secs * 30) / (process.arch === "arm64" && process.platform === "darwin" ? 3.4 : 0.9) + 12) });
      const { cmd, args, env, cwd } = hyperframesCmd(["remove-background", src, "-o", tmp, "--quality", "balanced"]);
      run(cmd, args, { env, cwd, stdio: ["ignore", "inherit", "inherit"] });
      if (fs.statSync(src).mtimeMs !== cutStamp) {
        fs.rmSync(tmp, { force: true });
        throw new Error("The video was re-cut while this ran — run cutout.mjs again.");
      }
      swap(tmp, out);
    } finally {
      fs.rmSync(lock, { force: true });
      fs.rmSync(P.f("cutout.progress.json"), { force: true });
    }
  }
}
writeJSON(P.f("framing.json"), computeFraming(out, readJSON(P.f("words-cut.json"), {}).ramps || []));
console.log(out);
