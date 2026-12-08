#!/usr/bin/env node
// Build the HyperFrames project from the picks and render final.mp4.
//   node compose.mjs <project> [--no-render] [--start 0 --end 10]
// Uses the SAME engine files as the picker page, so the render matches the preview.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { levelCues, voicePeak } from "./audio.mjs";
import { finish } from "./finish.mjs";
import { printQA, qa } from "./qa.mjs";
import { TOOL_DIR, findSfxDir, hyperframesCmd, project, readJSON, run, sceneSetup, writeJSON } from "./lib.mjs";
import { swap } from "./platform.mjs";

const P = project(process.argv[2]);
const argv = process.argv.slice(3);
const flag = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const noRender = argv.includes("--no-render");
if (!fs.existsSync(P.f("cut.mp4"))) throw new Error("Run render-cut.mjs first.");
const { cut, picks, brand, framing, W, H, pos, moments } = sceneSetup(P);

const engine = (f) => fs.readFileSync(path.join(TOOL_DIR, "engine", f), "utf8");
const shim = {};
for (const f of ["captions.js", "graphics.js", "reel.js", "panels.js", "explainer.js", "scene.js"]) new Function("window", "globalThis", engine(f))(shim, shim);
const { EMVCaptions, EMVGraphics, EMVReel, EMVPanels, EMVExplainer, EMVScene } = shim;
const explainer = EMVExplainer.isActive(moments);

const R = P.f("render");
const A = path.join(R, "assets");
fs.mkdirSync(path.join(A, "fonts"), { recursive: true });
fs.mkdirSync(path.join(A, "sfx"), { recursive: true });
const place = (src, dst) => {
  fs.rmSync(dst, { force: true });
  try { fs.linkSync(src, dst); } catch { fs.copyFileSync(src, dst); }
};
place(P.f("cut.mp4"), path.join(A, "cut.mp4"));
for (const f of fs.readdirSync(path.join(TOOL_DIR, "assets/fonts"))) place(path.join(TOOL_DIR, "assets/fonts", f), path.join(A, "fonts", f));
place(path.join(TOOL_DIR, "assets/vendor/gsap.min.js"), path.join(A, "gsap.min.js"));

// Speaker cutout: needed for Behind You captions and hook titles behind the head.
const subj = P.f("subject.webm");
const hasCutout = fs.existsSync(subj) && fs.statSync(subj).mtimeMs > fs.statSync(P.f("cut.mp4")).mtimeMs;
const behind = !explainer && Boolean(EMVCaptions.STYLES[picks.style]?.behind);
if (behind && !hasCutout) throw new Error("Behind You needs the speaker cutout: run cutout.mjs first.");
// Things that sit behind the speaker beyond the opening title need the whole cutout.
const behindAll = !explainer && (behind || ["negative", "stack"].includes(picks.style)) || moments.some((m) => EMVReel.needsBehind(m));
const useCutout = hasCutout && (behindAll || moments.some((m) => m.type === "hook" && !m.off));
// Disk-lean: Behind You captions need the whole cutout; a hook title only needs its few seconds.
let cutoutWin = null;
fs.rmSync(path.join(A, "subject.webm"), { force: true });
if (useCutout && behindAll) place(subj, path.join(A, "subject.webm"));
else if (useCutout) {
  const hooks = EMVGraphics.schedule(moments, cut.words, cut.duration).filter((s) => s.m.type === "hook");
  const a = Math.max(0, Math.min(...hooks.map((s) => s.t0)) - 0.3), b = Math.min(cut.duration, Math.max(...hooks.map((s) => s.t1)) + 0.3);
  cutoutWin = { start: +a.toFixed(3), dur: +(b - a).toFixed(3) };
  run("ffmpeg", ["-v", "error", "-y", "-c:v", "libvpx-vp9", "-ss", String(a), "-to", String(b), "-i", subj,
    "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "28", "-auto-alt-ref", "0", "-an", path.join(A, "subject.webm")]);
}

const D = +cut.duration.toFixed(3);
if (D > 120.5) throw new Error(`This edit is ${D.toFixed(0)}s; the maximum is 2:00. Put back fewer cuts, use a tighter pace, or remove a section, then export again.`);
// 3D icons and the agent's own photos used by the moments.
fs.mkdirSync(path.join(A, "icons"), { recursive: true });
for (const m of moments.filter((x) => !x.off)) {
  if (m.type === "icon") place(path.join(TOOL_DIR, "assets/icons", (m.name || "sparkles") + ".png"), path.join(A, "icons", (m.name || "sparkles") + ".png"));
  if (m.type === "panel") for (const [, dir, file] of String(m.html || "").matchAll(/(?:src|href)="(photos|icons)\/([^"]+)"/g)) {
    const from = dir === "icons" ? path.join(TOOL_DIR, "assets/icons", file) : P.f(path.join("photos", file));
    fs.mkdirSync(path.join(A, dir), { recursive: true });
    if (fs.existsSync(from)) place(from, path.join(A, dir, file));
  }
  if (m.type === "photo") for (const src of [].concat(m.src || [])) {
    fs.mkdirSync(path.dirname(path.join(A, src)), { recursive: true });
    place(P.f(src), path.join(A, src));
  }
}
const data = {
  W, H, pos, duration: D, look: picks.look, transition: picks.transition, style: picks.style, accent: picks.accent, theme: picks.theme,
  gfxAccent: picks.gfxAccent || brand.accent || null, brand, moments, words: cut.words, joins: cut.joins,
  punch: picks.punch !== false, fixes: picks.fixes, replace: picks.replace, hasCutout: useCutout, headTop: framing.headTop,
  iconBase: "assets/icons/", photoBase: "assets/", track: framing.track || null, clipJoins: cut.clipJoins || [], ramps: cut.ramps || [],
};

// Sound effects, placed in sync with the graphics.
let sfxTags = "";
const sfxDir = picks.sfx !== false ? findSfxDir() : null;
if (sfxDir) {
  const manifest = readJSON(path.join(sfxDir, "manifest.json"), {});
  const wanted = (explainer ? EMVExplainer.cues({ moments, words: cut.words, duration: D }) : EMVGraphics.cues({ moments, words: cut.words, duration: D })
    .concat(EMVReel.cues({ moments, words: cut.words, duration: D, joins: cut.joins, clipJoins: cut.clipJoins || [], ramps: cut.ramps || [], punch: picks.punch !== false, transition: picks.transition })))
    .filter((c) => manifest[c.name]);
  // Levelled against THIS speaker's measured voice (a hit is never louder than the person talking) and thinned when crowded.
  const voiceDb = voicePeak(P.f("cut.mp4"), cut.words);
  const cues = levelCues(wanted, (name) => path.join(sfxDir, manifest[name].file), voiceDb, D, explainer ? 28 : 14);
  writeJSON(P.f("sfx-levels.json"), { voiceDb, wanted: wanted.length, cues });
  cues.forEach((c, i) => {
    const meta = manifest[c.name];
    const dst = path.join(A, "sfx", meta.file);
    if (!fs.existsSync(dst)) fs.copyFileSync(path.join(sfxDir, meta.file), dst);
    const len = Math.min(meta.duration, D - c.t).toFixed(3);
    sfxTags += `\n  <audio id="sfx-${i}" src="assets/sfx/${meta.file}" data-start="${c.t.toFixed(3)}" data-duration="${len}" data-track-index="${20 + i}" data-volume="${c.vol}"></audio>`;
  });
  console.log(`Sound effects: ${cues.length} (of ${wanted.length} wanted), voice peaks ${voiceDb} dBFS`);
} else fs.rmSync(P.f("sfx-levels.json"), { force: true });

const css = [EMVCaptions.fontFaceCSS("assets/fonts/"), EMVCaptions.css(), EMVGraphics.css(), EMVReel.css(), EMVPanels.css(), EMVScene.css()].join("\n");
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=${W}, height=${H}" />
<title>${P.meta.name}</title>
<script src="assets/gsap.min.js"></script>
<style>
${css}
body { margin: 0; background: #000; }
#root { position: relative; width: 100%; height: 100%; overflow: hidden; background: #000; }
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-width="${W}" data-height="${H}" data-duration="${D}" data-fps="${cut.fps}">
  ${EMVScene.html({ D, video: "assets/cut.mp4", cutout: useCutout ? "assets/subject.webm" : null, cutoutStart: cutoutWin?.start, cutoutDur: cutoutWin?.dur, pos, look: picks.look })}
  <audio id="a-roll-audio" src="assets/cut.mp4" data-start="0" data-duration="${D}" data-track-index="10" data-volume="1"></audio>${sfxTags}
</div>
<script>
${engine("captions.js")}
</script>
<script>
${engine("graphics.js")}
</script>
<script>
${engine("reel.js")}
</script>
<script>
${engine("panels.js")}
</script>
<script>
${engine("explainer.js")}
</script>
<script>
${engine("scene.js")}
</script>
<script>
window.EMV_DATA = ${JSON.stringify(data).replace(/</g, "\\u003c")};
EMVCaptions.loadFonts().then(function () {
  var tl = gsap.timeline({ paused: true });
  EMVScene.build({ gsap: gsap, tl: tl, root: document.getElementById("root"), data: window.EMV_DATA });
  // Icons/photos must be decoded before frames are captured.
  return Promise.all(Array.prototype.map.call(document.images, function (i) { return i.decode().catch(function () {}); }))
    .then(function () { window.__timelines["main"] = tl; });
});
</script>
</body>
</html>
`;
fs.writeFileSync(path.join(R, "index.html"), html);
writeJSON(path.join(R, "edit-my-video.json"), { builtFrom: P.root, picks, at: new Date().toISOString() });
console.log(`Composition: ${path.join(R, "index.html")}  (${W}x${H}, ${D}s, captions: ${picks.style}, theme: ${picks.theme}, ${moments.filter((m) => !m.off).length} graphics)`);
if (noRender) process.exit(0);

const outFile = flag("--end") ? P.f("preview-clip.mp4") : P.f("final.mp4");
const partial = outFile.replace(/\.mp4$/, ".partial.mp4");
const extra = [];
if (flag("--start")) extra.push("--start", flag("--start"));
if (flag("--end")) extra.push("--end", flag("--end"));
// Space check: frames are unpacked to disk before rendering (JPEG for video, PNG for the cutout).
const span = flag("--end") ? Math.min(D, Number(flag("--end"))) - Number(flag("--start") || 0) : D; // a test clip only unpacks its own frames
const frames = Math.ceil(Math.max(1, span) * cut.fps);
const needGB = (frames * 0.25 + (useCutout ? (behindAll ? frames : Math.min(frames, cutoutWin.dur * cut.fps)) * 2.5 : 0)) / 1024 + 1.5;
const freeGB = fs.statfsSync(os.tmpdir()).bavail * fs.statfsSync(os.tmpdir()).bsize / 1024 ** 3;
if (freeGB < needGB) {
  throw new Error(`Not enough free disk space to render: about ${needGB.toFixed(1)} GB needed, ${freeGB.toFixed(1)} GB free. Free up space and try again.`);
}
const { cmd, args, env, cwd } = hyperframesCmd(["render", R, "-o", partial, "--fps", String(cut.fps), "--quality", "looks",
  "--video-frame-format", "jpg", "--quiet", ...extra]);
const t0 = Date.now();
try {
  run(cmd, args, { env, cwd, stdio: ["ignore", "inherit", "inherit"] });
} finally {
  // HyperFrames keeps unpacked frames in a temp cache; on a full disk that matters, so clear it.
  for (const d of fs.readdirSync(os.tmpdir())) if (/^hyperframes-extract-cache-/.test(d)) fs.rmSync(path.join(os.tmpdir(), d), { recursive: true, force: true });
}
console.log(`rendered in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
if (flag("--end")) {
  swap(partial, outFile); // a quick test clip: no final audio pass
  console.log(outFile);
} else {
  // Music (if chosen) ducked under the voice, then loudness set to -14 LUFS; the picture is copied untouched.
  const r = finish(P, partial, outFile);
  fs.rmSync(partial, { force: true });
  console.log(`${outFile}  (loudness -14 LUFS${r.music ? ", music added" : ""})`);
  try { printQA(qa(P, outFile)); } catch (e) { console.log(`QA skipped: ${e.message.split("\n")[0]}`); }
}
