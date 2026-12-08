// Does this computer draw the finished video like an Apple-chip Mac?   node tests/render-parity.mjs [--record]
// fixtures/frame-*.jpg were rendered on Apple silicon (--record) from the same made-up project.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../scripts/lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), fixtures = path.join(here, "fixtures");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "emv-render-"));
const words = JSON.parse(fs.readFileSync(path.join(fixtures, "speech.mac.json"), "utf8"))
  .filter((w) => w.end < 9.5).map((w, i) => ({ id: `w${i}`, ...w }));
run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0x2b3a55:s=1080x1920:r=30:d=10", "-i", path.join(fixtures, "speech.wav"),
  "-vf", "drawbox=x=240:y=700:w=600:h=1220:color=0xc9a27e:t=fill,format=yuv420p", "-c:v", "libx264", "-c:a", "aac", "-t", "10", path.join(dir, "cut.mp4")]);
const write = (name, data) => fs.writeFileSync(path.join(dir, name), JSON.stringify(data));
write("project.json", { name: "render", source: path.join(dir, "cut.mp4"), duration: 10, width: 1080, height: 1920, fps: 30 });
write("words-cut.json", { duration: 10, width: 1080, height: 1920, fps: 30, joins: [], ramps: [], clipJoins: [], words });
write("picks.json", { style: "stack", sfx: false, punch: false });
write("moments.json", { moments: [
  { id: "m1", type: "burst", text: "~welcome to|*this*|~beautiful home", at: "w1", until: "w8" },
  { id: "m2", type: "icon", name: "house", at: "w12", until: "w18" },
] });
const r = spawnSync(process.execPath, [path.join(here, "..", "scripts", "compose.mjs"), dir], { encoding: "utf8", maxBuffer: 1 << 28 });
console.log((r.stdout + r.stderr).split("\n").slice(-12).join("\n"));
assert.equal(r.status, 0, "the render failed");

const times = [1.5, 5.5, 8.2];
for (const [i, t] of times.entries()) {
  const reference = path.join(fixtures, `frame-${i + 1}.jpg`);
  const mine = process.argv.includes("--record") ? reference : path.join(dir, `frame-${i + 1}.jpg`);
  run("ffmpeg", ["-v", "error", "-y", "-ss", String(t), "-i", path.join(dir, "final.mp4"), "-frames:v", "1", "-vf", "scale=540:960", "-q:v", "3", mine]);
  if (mine === reference) continue;
  const cmp = spawnSync("ffmpeg", ["-hide_banner", "-i", reference, "-i", mine, "-lavfi", "ssim", "-f", "null", "-"], { encoding: "utf8" });
  const ssim = Number(/All:([\d.]+)/.exec(cmp.stderr)?.[1]);
  console.log(`RENDER PARITY frame ${i + 1} at ${t}s: ${(ssim * 100).toFixed(2)}% the same`);
  if (process.env.EMV_FRAMES) fs.copyFileSync(mine, path.join(process.env.EMV_FRAMES, `frame-${i + 1}.jpg`));
  assert.ok(ssim >= 0.97, `frame ${i + 1} looks different`);
}
