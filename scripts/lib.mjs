// Shared helpers for edit-my-video. No dependencies beyond Node 22+.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const TOOL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const EDITS_DIR = process.env.EMV_EDITS_DIR || path.join(os.homedir(), "Movies", "Video Edits");

/** Run a command; throw with the tail of its output on failure. Returns stdout. */
export function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, ...opts });
  if (r.error) throw new Error(`${cmd} failed to start: ${r.error.message}`);
  if (r.status !== 0) {
    const tail = (r.stderr || r.stdout || "").trim().split("\n").slice(-15).join("\n");
    throw new Error(`${cmd} exited ${r.status}\n${tail}`);
  }
  return r.stdout;
}

export const has = (cmd) =>
  spawnSync("sh", ["-c", `command -v "${cmd}"`], { encoding: "utf8" }).status === 0;

export const readJSON = (f, fallback) =>
  fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : fallback;

export const writeJSON = (f, data) => fs.writeFileSync(f, JSON.stringify(data, null, 2) + "\n");

/** One folder per video. project.json says where the source clip is. */
export function project(dir) {
  if (!dir) throw new Error("Usage: <script> <projectDir>");
  const root = path.resolve(dir);
  const meta = readJSON(path.join(root, "project.json"), null);
  if (!meta) throw new Error(`No project.json in ${root} (run new.mjs first)`);
  return { root, meta, f: (name) => path.join(root, name) };
}

/** ffprobe summary: duration, display size (rotation applied), fps, HDR, audio. */
export function probe(file) {
  const out = run("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file]);
  const j = JSON.parse(out);
  const v = j.streams.find((s) => s.codec_type === "video");
  const a = j.streams.find((s) => s.codec_type === "audio");
  if (!v) throw new Error("No video stream found");
  const [n, d] = (v.avg_frame_rate || v.r_frame_rate || "30/1").split("/").map(Number);
  const rawFps = d ? n / d : 30;
  const rot = Number(v.tags?.rotate ?? v.side_data_list?.find((s) => s.rotation != null)?.rotation ?? 0);
  const swap = Math.abs(rot) % 180 === 90;
  return {
    duration: Number(j.format.duration),
    width: swap ? v.height : v.width,
    height: swap ? v.width : v.height,
    fps: [24, 25, 30, 50, 60].reduce((b, c) => (Math.abs(c - rawFps) < Math.abs(b - rawFps) ? c : b), 30),
    hdr: ["arib-std-b67", "smpte2084"].includes(v.color_transfer),
    hasAudio: Boolean(a),
  };
}

/** Loudness envelope of a mono 16-bit wav: dB per `hopMs` frame. */
export function envelope(wavFile, hopMs = 10) {
  const buf = fs.readFileSync(wavFile);
  let off = 12, start = -1, len = 0, rate = 16000;
  while (off < buf.length - 8) {
    const id = buf.toString("ascii", off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === "fmt ") rate = buf.readUInt32LE(off + 12);
    if (id === "data") { start = off + 8; len = Math.min(size, buf.length - start); break; }
    off += 8 + size + (size % 2);
  }
  if (start < 0) throw new Error("wav has no data chunk");
  const hop = Math.round((rate * hopMs) / 1000);
  const n = Math.floor(len / 2 / hop);
  const db = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = 0; k < hop; k++) {
      const s = buf.readInt16LE(start + (i * hop + k) * 2) / 32768;
      sum += s * s;
    }
    db[i] = 10 * Math.log10(sum / hop + 1e-10);
  }
  return { db, hop: hopMs / 1000 };
}

export function percentile(values, p) {
  const s = Float32Array.from(values).sort();
  return s[Math.min(s.length - 1, Math.max(0, Math.floor((p / 100) * s.length)))];
}

export const FILLER_RE = /^(u+m+|u+h+m*|e+r+m+|e+r+|a+h+|h+m+|m+h*m+)$/i;
export const bare = (t) => t.toLowerCase().replace(/[^a-z']/g, "");
export const isFiller = (t) => FILLER_RE.test(bare(t));

/** HyperFrames needs Node 22+. Find one even if the shell's default is older. */
export const HF_VERSION = "0.9.64";
export function hyperframesEnv() {
  const major = (v) => Number(String(v).replace(/^v/, "").split(".")[0]);
  const dirs = [path.dirname(process.execPath)];
  if (major(process.version) < 22) {
    dirs.length = 0;
    const nvm = path.join(os.homedir(), ".nvm/versions/node");
    const nvmDirs = fs.existsSync(nvm)
      ? fs.readdirSync(nvm).sort((a, b) => major(b) - major(a)).map((v) => path.join(nvm, v, "bin"))
      : [];
    dirs.push("/opt/homebrew/bin", "/usr/local/bin", ...nvmDirs);
  }
  for (const d of dirs) {
    const node = path.join(d, "node");
    if (!fs.existsSync(node) || !fs.existsSync(path.join(d, "npx"))) continue;
    const v = spawnSync(node, ["-v"], { encoding: "utf8" }).stdout || "";
    if (major(v) >= 22) {
      return { npx: path.join(d, "npx"), env: { ...process.env, PATH: `${d}:${process.env.PATH}` } };
    }
  }
  throw new Error("HyperFrames needs Node.js 22 or newer. Install it (brew install node) and retry.");
}

/** Arguments to run the pinned HyperFrames CLI through npx. */
export function hyperframesCmd(args) {
  const { npx, env } = hyperframesEnv();
  // Run from a neutral folder: the CLI reads any .env in its working directory.
  const cwd = path.join(os.homedir(), ".cache", "edit-my-video");
  fs.mkdirSync(cwd, { recursive: true });
  return { cmd: npx, args: ["-y", `hyperframes@${HF_VERSION}`, ...args], env, cwd };
}

/** Saved once per person: name, title, brokerage, phone, website, accent. */
export const BRAND_FILE = path.join(os.homedir(), ".config", "edit-my-video", "brand.json");

/** The free sound effects that ship with HyperFrames (Pixabay licence, no attribution needed). */
export function findSfxDir() {
  const home = os.homedir();
  const tail = path.join("media-use", "audio", "assets", "sfx");
  const fixed = [path.join(home, ".claude/skills", tail), path.join(home, ".agents/skills", tail)];
  const npx = path.join(home, ".npm/_npx");
  const cached = fs.existsSync(npx)
    ? fs.readdirSync(npx).map((d) => path.join(npx, d, "node_modules/hyperframes/dist/skills", tail))
    : [];
  return [...fixed, ...cached].find((d) => fs.existsSync(path.join(d, "manifest.json"))) || null;
}

/** The parts of an edit someone can switch on or off. Most videos: captions + light touches. */
export const FEATURE_DEFAULTS = { cuts: true, captions: true, graphics: true, fullscreen: false, zoom: true, sfx: true, audio: true };
const FULLSCREEN = new Set(["list", "big", "cta"]);

/** Everything both the picker and the render need to build the same scene. */
export function sceneSetup(P) {
  const cut = readJSON(P.f("words-cut.json"), null);
  const picks = {
    canvas: "reel", style: "negative", accent: null, theme: "editorial", gfxAccent: null,
    punch: true, sfx: true, fixes: {}, replace: [], momentsOff: [],
    ...readJSON(P.f("picks.json"), {}),
  };
  const brand = { ...readJSON(BRAND_FILE, {}), ...(picks.brand || {}) };
  const framing = readJSON(P.f("framing.json"), { cx: 0.5, headTop: 0.2 });
  const reel = picks.canvas !== "original";
  const W = reel ? 1080 : cut.width, H = reel ? 1920 : cut.height;
  // object-position that puts the speaker's centre in the middle of a cover-cropped frame
  const shownW = cut.width * Math.max(W / cut.width, H / cut.height);
  const px = shownW > W + 1 ? (W / 2 - framing.cx * shownW) / (W - shownW) : 0.5;
  const pos = `${(Math.min(1, Math.max(0, px)) * 100).toFixed(1)}% 50%`;
  // What the person asked for (Claude asks first; the page can change it).
  const features = { ...FEATURE_DEFAULTS, ...(picks.features || {}) };
  picks.features = features;
  if (!features.captions) picks.style = "none";
  picks.punch = features.zoom && picks.punch !== false;
  picks.sfx = features.sfx && picks.sfx !== false;
  const allowed = (m) => (FULLSCREEN.has(m.type) ? features.fullscreen : features.graphics);
  const moments = (readJSON(P.f("moments.json"), { moments: [] }).moments || [])
    .map((m) => ({ ...m, off: picks.momentsOff.includes(m.id) || !allowed(m) }));
  return { cut, picks, brand, framing, W, H, pos, moments };
}

/** Finished videos are at most 2 minutes (Reels/TikTok sweet spot). */
export const MAX_SECONDS = 120;

export const fmtTime = (t) => {
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(1).padStart(4, "0")}`;
};
