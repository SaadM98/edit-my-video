// Shared helpers for edit-my-video. No dependencies beyond Node 22+.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { computeFraming, faceFraming, FRAMING_VERSION } from "./framing.mjs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extendPath, isWin, shortenFfmpegArgs, venvPython } from "./platform.mjs";
export { has } from "./platform.mjs";

extendPath();

export const TOOL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const EDITS_DIR = process.env.EMV_EDITS_DIR || path.join(os.homedir(), isWin ? "Videos" : "Movies", "Video Edits");

/** Run a command; throw with the tail of its output on failure. Returns stdout. */
export function run(cmd, args, opts = {}) {
  const short = isWin && cmd === "ffmpeg" ? shortenFfmpegArgs(args) : { args, cleanup: () => {} };
  const r = spawnSync(cmd, short.args, { encoding: "utf8", maxBuffer: 1 << 28, windowsHide: true, ...opts });
  short.cleanup();
  if (r.error) throw new Error(`${cmd} failed to start: ${r.error.message}`);
  if (r.status !== 0) {
    const tail = (r.stderr || r.stdout || "").trim().split("\n").slice(-15).join("\n");
    throw new Error(`${cmd} exited ${r.status}\n${tail}`);
  }
  return r.stdout;
}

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
  if (isWin) {
    // npx is a .cmd file there, which Node cannot start directly: run npm's own script with this Node.
    const cli = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js");
    if (Number(process.versions.node.split(".")[0]) >= 22 && fs.existsSync(cli)) {
      return { npx: process.execPath, pre: [cli], env: { ...process.env } };
    }
    throw new Error("HyperFrames needs Node.js 22 or newer. Run install.ps1 again.");
  }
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
      return { npx: path.join(d, "npx"), pre: [], env: { ...process.env, PATH: `${d}:${process.env.PATH}` } };
    }
  }
  throw new Error("HyperFrames needs Node.js 22 or newer. Install it (brew install node) and retry.");
}

/** Arguments to run the pinned HyperFrames CLI through npx. */
export function hyperframesCmd(args) {
  const { npx, pre, env } = hyperframesEnv();
  // Run from a neutral folder: the CLI reads any .env in its working directory.
  const cwd = path.join(os.homedir(), ".cache", "edit-my-video");
  fs.mkdirSync(cwd, { recursive: true });
  return { cmd: npx, args: [...pre, "-y", `hyperframes@${HF_VERSION}`, ...args], env, cwd };
}

/** Speaker cut-out (transparent .webm). Windows tries the graphics chip first (cutout.py checks itself). */
export function removeBackground(src, out, quality, opts = {}) {
  if (isWin && process.arch === "x64" && fs.existsSync(venvPython())) {
    const v = probe(src);
    const crf = { fast: "30", balanced: "18" }[quality];
    const r = spawnSync(venvPython(), [path.join(TOOL_DIR, "scripts", "cutout.py"), src, out, String(v.width), String(v.height), String(v.fps), crf],
      { windowsHide: true, stdio: "inherit", ...opts });
    if (r.status === 0 && fs.existsSync(out)) return;
    fs.rmSync(out, { force: true });
  }
  const { cmd, args, env, cwd } = hyperframesCmd(["remove-background", src, "-o", out, "--quality", quality]);
  run(cmd, args, { env, cwd, ...opts });
}

/** Saved once per person: name, title, brokerage, phone, website, accent. */
export const BRAND_FILE = path.join(os.homedir(), ".config", "edit-my-video", "brand.json");

/** The free sound effects that ship with HyperFrames (Pixabay licence, no attribution needed). */
export function findSfxDir() {
  const home = os.homedir();
  const tail = path.join("media-use", "audio", "assets", "sfx");
  const fixed = [path.join(home, ".claude/skills", tail), path.join(home, ".agents/skills", tail)];
  const caches = [path.join(home, ".npm", "_npx"), path.join(process.env.LOCALAPPDATA || home, "npm-cache", "_npx")];
  const cached = caches.filter((c) => fs.existsSync(c))
    .flatMap((c) => fs.readdirSync(c).map((d) => path.join(c, d, "node_modules/hyperframes/dist/skills", tail)));
  return [...fixed, ...cached].find((d) => fs.existsSync(path.join(d, "manifest.json"))) || null;
}

/** The parts of an edit someone can switch on or off. Most videos: captions + light touches. */
export const FEATURE_DEFAULTS = { cuts: true, captions: true, graphics: true, fullscreen: false, zoom: true, sfx: true, audio: true, ramps: true, photos: true, panels: false };
const FULLSCREEN = new Set(["list", "big", "cta"]);

/** A hand-written panel from <project>/panels/, cleaned of anything that could run code or go online. */
function customPanel(P, file) {
  if (!/^panels\/[\w-]+\.html$/.test(String(file || ""))) return "";
  const full = P.f(file);
  if (!fs.existsSync(full)) { console.warn(`Custom panel not found: ${file}`); return ""; }
  const shim = {};
  new Function("window", "globalThis", fs.readFileSync(path.join(TOOL_DIR, "engine", "panels.js"), "utf8"))(shim, shim);
  return shim.EMVPanels.sanitize(fs.readFileSync(full, "utf8"));
}

/** Everything both the picker and the render need to build the same scene. */
export function sceneSetup(P) {
  const cut = readJSON(P.f("words-cut.json"), null);
  const hasSubject = fs.existsSync(P.f("subject.webm"));
  const picks = {
    canvas: "reel", style: hasSubject ? "scene" : "negative", accent: null, theme: "editorial", gfxAccent: null,
    punch: true, sfx: true, fixes: {}, replace: [], momentsOff: [],
    ...readJSON(P.f("picks.json"), {}),
  };
  const brand = { ...readJSON(BRAND_FILE, {}), ...(picks.brand || {}) };
  let framing = readJSON(P.f("framing.json"), { cx: 0.5, headTop: 0.2 });
  // An older tracker left no head box, or found nobody at all; the cut-out is still there, so measure it again (seconds).
  const subj = P.f("subject.webm");
  const tracked = () => (framing.track || []).some((p) => p.cx != null);
  if (framing.v !== FRAMING_VERSION && framing.track && (!tracked() || framing.track.some((p) => p.cx != null && p.hb == null)) && fs.existsSync(subj)) {
    framing = computeFraming(subj, readJSON(P.f("words-cut.json"), {}).ramps || []);
    writeJSON(P.f("framing.json"), framing);
  }
  // The split screen cannot place the speaker without knowing where the head is: fall back to face detection, once.
  const written = readJSON(P.f("moments.json"), { moments: [] }).moments || [];
  if (picks.features?.panels && written.some((m) => m.type === "panel") && !tracked() && !framing.facesTried && fs.existsSync(P.f("cut.mp4"))) {
    framing = { ...(faceFraming(P.f("cut.mp4")) || framing), facesTried: true };
    writeJSON(P.f("framing.json"), framing);
  }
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
  // Panels ("Talking head + graphics") are a whole look of their own: they replace the other graphics, never stack on them.
  // Switching scenes on when none were written must not wipe the other graphics.
  // A scene whose file is missing or empty is left out, never shown as a blank block.
  const scenes = written.map((m) => (m.type === "panel" ? { ...m, html: customPanel(P, m.file) } : m));
  const split = features.panels && scenes.some((m) => m.type === "panel" && m.html);
  const allowed = (m) => (split ? m.type === "panel" : m.type === "panel" ? false : m.type === "photo" ? features.photos : FULLSCREEN.has(m.type) ? features.fullscreen : features.graphics);
  const moments = scenes.map((m) => ({ ...m, off: picks.momentsOff.includes(m.id) || !allowed(m) || (m.type === "panel" && !m.html) }));
  return { cut, picks, brand, framing, W, H, pos, moments };
}

/** Finished videos are at most 2 minutes (Reels/TikTok sweet spot). */
export const MAX_SECONDS = 120;

export const fmtTime = (t) => {
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(1).padStart(4, "0")}`;
};

// ---- speed ramps -------------------------------------------------------------------------------
/** Speed over a ramp, x = 0..1 through it: eases up from normal to `peak`, cruises, eases back down. */
const smooth = (a, b, x) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
const speedAt = (x, peak) => (x < 0.5 ? 1 + (peak - 1) * smooth(0.02, 0.28, x) : 1 + (peak - 1) * (1 - smooth(0.74, 1, x)));

/** For a span of `len` seconds: where each input time lands on the output, for a given peak speed. */
function rampTable(len, peak, fps) {
  const steps = Math.max(24, Math.ceil(len * 6));
  const table = [{ u: 0, o: 0 }];
  let o = 0;
  for (let i = 1; i <= steps; i++) {
    o += (len / steps) / speedAt((i - 0.5) / steps, peak);
    table.push({ u: (len * i) / steps, o });
  }
  const outLen = Math.max(1 / fps, Math.round(o * fps) / fps); // whole frames
  const k = outLen / o;
  return { table: table.map((p) => ({ u: p.u, o: p.o * k })), outLen };
}

/** Pick the peak speed so the span ends up about `target` seconds long. */
export function solveRamp(len, target, fps = 30) {
  let lo = 1.05, hi = 14;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    const out = rampTable(len, mid, fps).outLen;
    if (out > target) lo = mid; else hi = mid;
  }
  const peak = (lo + hi) / 2;
  return { peak: +peak.toFixed(2), ...rampTable(len, peak, fps) };
}

/** ffmpeg setpts expression (input seconds T -> output PTS) for a ramp table. */
export function rampSetpts(full) {
  // ffmpeg's expression parser chokes on very deep nesting: keep only the points a straight line can't replace.
  const keep = new Set([0, full.length - 1]);
  const rec = (a, b) => {
    let worst = 0, wi = -1;
    for (let i = a + 1; i < b; i++) {
      const u = (full[i].u - full[a].u) / (full[b].u - full[a].u);
      const d = Math.abs(full[a].o + (full[b].o - full[a].o) * u - full[i].o);
      if (d > worst) { worst = d; wi = i; }
    }
    if (worst > 0.004 && wi > 0) { keep.add(wi); rec(a, wi); rec(wi, b); }
  };
  rec(0, full.length - 1);
  const table = [...keep].sort((x, y) => x - y).map((i) => full[i]);
  const f = (v) => +v.toFixed(4);
  let e = String(f(table[table.length - 1].o));
  for (let i = table.length - 1; i > 0; i--) {
    const a = table[i - 1], b = table[i];
    e = `if(lt(T,${f(b.u)}),${f(a.o)}+(${f((b.o - a.o) / (b.u - a.u))})*(T-${f(a.u)}),${e})`;
  }
  return `(${e})/TB`;
}
