// The whole pipeline on a real machine: node tests/e2e.mjs <face.jpg>   (after the installer; used by CI)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const T = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "emv e2e é-"));   // spaces and accents, like real user folders
process.env.EMV_EDITS_DIR = path.join(work, "Video Edits");
const { run } = await import("../scripts/lib.mjs");
const { convertHeic, dialogCommand, isWin, venvPython } = await import("../scripts/platform.mjs");
const step = (name) => console.log(`\n=== ${name}`);
const node = (script, ...args) => {
  step(`${script} ${args.slice(1).join(" ")}`);
  const r = spawnSync(process.execPath, [path.join(T, "scripts", script), ...args], { encoding: "utf8", maxBuffer: 1 << 28 });
  console.log(r.stdout + r.stderr);
  assert.equal(r.status, 0, `${script} failed`);
  return r.stdout + r.stderr;
};
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));

step("a talking video");
const speech = path.join(work, isWin ? "speech.wav" : "speech.aiff");
const line = "Welcome to this beautiful home. The kitchen is brand new. Call me today to book a showing.";
if (isWin) run("powershell.exe", ["-NoProfile", "-Command",
  `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${speech}'); $s.Speak('${line}'); $s.Dispose()`]);
else run("say", ["-o", speech, line]);
const clip = path.join(work, "my clip.mp4");
run("ffmpeg", ["-v", "error", "-y", "-loop", "1", "-i", process.argv[2], "-i", speech,
  "-vf", "split[a][b];[a]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,gblur=sigma=40[bg];[b]scale=420:-2[fg];[bg][fg]overlay=(W-w)/2:H-h,fps=30,format=yuv420p", "-c:v", "libx264", "-c:a", "aac", "-shortest", clip]);

step("a very long ffmpeg filter (Windows command-line limit)");
run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=s=64x64:d=0.2", "-vf", Array(3000).fill("null").join(",") + ",format=yuv420p", "-f", "null", "-"]);

const photos = [];
if (isWin) {
  step("iPhone HEIC photo");
  const heic = path.join(work, "room.heic"), jpg = path.join(work, "room.jpg");
  run(venvPython(), ["-c", "import sys; from PIL import Image; from pillow_heif import register_heif_opener; register_heif_opener(); Image.new('RGB',(2000,1500),'red').save(sys.argv[1])", heic]);
  assert.ok(convertHeic(heic, jpg) && fs.statSync(jpg).size > 0, "HEIC not converted");
  photos.push(heic);

  step("folder and file windows load (without waiting for a click)");
  for (const kind of ["folder", "file"]) {
    const [cmd, args] = dialogCommand(kind);
    run(cmd, args.map((a) => a.replace("$d.ShowDialog($top) -eq 'OK'", "$false")));
  }
}

const out = node("new.mjs", clip, ...photos, "e2e", "--follow");
assert.match(out, /FORMAT talking-head/, "the face was not found");
const P = path.join(process.env.EMV_EDITS_DIR, "e2e");
assert.equal(read(path.join(P, "project.json")).clips[0].track, true, "the camera did not follow the speaker");

if (isWin) process.env.EMV_MODEL_DIR = path.join(work, "model folder é"); // like an accented Windows user name
node("transcribe.mjs", P);
const words = read(path.join(P, "words.json")).words.filter((w) => !w.filler);
const heard = words.map((w) => w.text.toLowerCase()).join(" ");
assert.match(heard, /kitchen/, `speech-to-text heard: ${heard}`);
assert.ok(words.every((w) => w.end >= w.start), "bad word times");

node("plan.mjs", P);
node("render-cut.mjs", P);
step("re-cut while the preview still has the video open");
const held = fs.createReadStream(path.join(P, "cut.mp4"), { highWaterMark: 16 });
await new Promise((r) => held.once("readable", r));
node("render-cut.mjs", P);
held.destroy();
const started = Date.now();
node("cutout.mjs", P);
const framing = read(path.join(P, "framing.json"));
console.log(`cutout took ${Math.round((Date.now() - started) / 1000)}s for a ${Math.round(read(path.join(P, "words-cut.json")).duration)}s clip`);
assert.ok(framing.track.some((p) => p.cx != null && p.hb != null), "no head box found");

step("the page");
const url = node("open.mjs", P, "--no-open").trim().split("\n").pop().replace("localhost", "127.0.0.1");
const state = await (await fetch(`${url}/api/state`)).json();
assert.equal(state.name, "e2e");

node("compose.mjs", P);
assert.ok(fs.statSync(path.join(P, "final.mp4")).size > 100_000, "no finished video");
node("deliver.mjs", P, work, "finished video");
assert.ok(fs.existsSync(path.join(work, "finished video.mp4")));
console.log("\nALL GOOD");
process.exit(0);
