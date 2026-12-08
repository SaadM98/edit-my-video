// Run at the end of both installers: is everything the editor needs really here?
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hyperframesEnv, run } from "./lib.mjs";
import { detectFaces, isWin, venvPython } from "./platform.mjs";

const ok = (text) => console.log(`  ✓ ${text}`);
const fail = (text) => { console.error(`  ! ${text}`); process.exit(1); };

hyperframesEnv();
ok("Node 22+ found");

const filters = run("ffmpeg", ["-hide_banner", "-filters"]);
const missing = ["afftdn", "loudnorm", "alimiter", "sidechaincompress"].filter((f) => !filters.includes(` ${f} `));
if (missing.length) fail(`ffmpeg is missing: ${missing.join(", ")}`);
const version = Number((/ffmpeg version n?(\d+)/.exec(run("ffmpeg", ["-version"])) || [])[1]);
if (isWin && version < 7) fail("ffmpeg 7 or newer is needed. Uninstall the old ffmpeg, then run the installer again.");
ok("ffmpeg ready");

const parakeet = path.join(os.homedir(), ".venvs", "parakeet", "bin", "parakeet-mlx");
const whisper = fs.existsSync(venvPython()) && spawnSync(venvPython(), ["-c", "import faster_whisper"]).status === 0;
if (!fs.existsSync(parakeet) && !whisper) fail("Speech-to-text is not installed.");
ok("Speech-to-text ready");

const blank = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "emv-self-")), "blank.png");
run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=gray:s=320x320", "-frames:v", "1", blank]);
const faces = detectFaces([blank]);
fs.rmSync(path.dirname(blank), { recursive: true, force: true });
if (faces === null) fail("Face detection does not run.");
ok("Face detection ready");
