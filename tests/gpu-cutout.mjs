// Windows: the graphics-chip cut-out must match the processor one. (CI has no real chip: Windows' software
// DirectX device stands in, which checks the maths, not the speed.)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hyperframesCmd, run } from "../scripts/lib.mjs";
import { venvPython } from "../scripts/platform.mjs";

const T = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "emv-gpu-"));
const clip = path.join(dir, "clip.mp4"), gpu = path.join(dir, "gpu.webm"), cpu = path.join(dir, "cpu.webm");
run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0x2b3a55:s=360x640:r=30:d=0.2",
  "-vf", "drawbox=x=90:y=200:w=180:h=440:color=0xc9a27e:t=fill,format=yuv420p", clip]);
const r = spawnSync(venvPython(), [path.join(T, "scripts", "cutout.py"), clip, gpu, "360", "640", "30", "18"],
  { encoding: "utf8", env: { ...process.env, EMV_GPU_FORCE: "1" } });
console.log(r.stdout + r.stderr);
if (r.status === 3) { console.log("GPU: no DirectX device here, nothing to compare"); process.exit(0); }
assert.equal(r.status, 0);
const { cmd, args, env, cwd } = hyperframesCmd(["remove-background", clip, "-o", cpu, "--quality", "balanced", "--device", "cpu"]);
run(cmd, args, { env, cwd });
const cmp = spawnSync("ffmpeg", ["-hide_banner", "-c:v", "libvpx-vp9", "-i", cpu, "-c:v", "libvpx-vp9", "-i", gpu,
  "-lavfi", "[0:v]alphaextract[a];[1:v]alphaextract[b];[a][b]ssim", "-f", "null", "-"], { encoding: "utf8" });
const ssim = Number(/All:([\d.]+)/.exec(cmp.stderr)?.[1]);
console.log(`GPU PARITY: cut-out mask ${(ssim * 100).toFixed(2)}% the same`);
assert.ok(ssim >= 0.97);
