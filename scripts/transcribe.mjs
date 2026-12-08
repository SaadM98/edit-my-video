#!/usr/bin/env node
// Words + timing for a project, all on this computer (free).
//   node transcribe.mjs <projectDir>
// Writes: audio16k.wav, words.json, transcript.md
//
// Speech-to-text: Parakeet (Apple Silicon, tight word timing) in 30 s chunks;
// the same model through ONNX on Windows and Intel Macs (transcribe.py). Both tend to hide "um", so we also look for
// stretches of voice that no word explains and flag them as likely fillers.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  TOOL_DIR, envelope, fmtTime, has, isFiller, percentile, project, run, writeJSON,
} from "./lib.mjs";
import { venvPython } from "./platform.mjs";

const P = project(process.argv[2]);
const wav = P.f("audio16k.wav");
if (!fs.existsSync(wav) || fs.statSync(wav).mtimeMs < fs.statSync(P.meta.source).mtimeMs) {
  run("ffmpeg", ["-v", "error", "-y", "-i", P.meta.source, "-vn", "-ar", "16000", "-ac", "1",
    "-c:a", "pcm_s16le", wav]);
}

const words = transcribeWords(wav).map((w, i) => ({ id: `w${i}`, ...w, filler: isFiller(w.text) }));
if (words.length === 0) {
  // Silent footage (a home walk-through with no narration) is normal, not an error: carry on with an empty transcript.
  const { db } = envelope(wav);
  const floorDb = +percentile(db, 8).toFixed(1);
  writeJSON(P.f("words.json"), { duration: P.meta.duration, speechDb: floorDb, floorDb, voiceDb: floorDb, words: [] });
  fs.writeFileSync(P.f("transcript.md"), `# Transcript: no speech found, ${P.meta.duration.toFixed(1)}s (silent footage)\n`);
  console.log("0 words: no speech found, treating this as silent footage (a home tour). Use --pace off in plan.mjs.");
  console.log(P.f("transcript.md"));
  process.exit(0);
}

// --- loudness levels: speech vs room noise -------------------------------
const { db, hop } = envelope(wav);
const frameOf = (t) => Math.max(0, Math.min(db.length - 1, Math.round(t / hop)));
const inWords = [];
for (const w of words) if (!w.filler) for (let i = frameOf(w.start); i < frameOf(w.end); i++) inWords.push(db[i]);
const speechDb = percentile(inWords, 60);
const floorDb = percentile(db, 8);
const voiceDb = Math.max(floorDb + 6, floorDb + 0.45 * (speechDb - floorDb));

// --- voice that no word explains -> likely "um"/"uh" ---------------------
const guesses = [];
const covered = new Uint8Array(db.length);
for (const w of words) for (let i = frameOf(w.start - 0.05); i <= frameOf(w.end + 0.05); i++) covered[i] = 1;
let runStart = -1, runSum = 0;
for (let i = 0; i <= db.length; i++) {
  const voiced = i < db.length && db[i] > voiceDb && !covered[i];
  if (voiced) { if (runStart < 0) { runStart = i; runSum = 0; } runSum += db[i]; continue; }
  if (runStart >= 0) {
    const dur = (i - runStart) * hop, mean = runSum / (i - runStart);
    // Speech-loud, short, and not explained by any word. Breaths are quieter.
    if (dur >= 0.18 && dur <= 1.2 && mean >= speechDb - 12) {
      guesses.push({ start: +(runStart * hop).toFixed(3), end: +(i * hop).toFixed(3), text: "(um?)", filler: true, guess: true });
    }
    runStart = -1;
  }
}
guesses.forEach((g, i) => (g.id = `f${i}`));

const all = [...words, ...guesses].sort((a, b) => a.start - b.start);
const duration = P.meta.duration;
writeJSON(P.f("words.json"), {
  duration, speechDb: +speechDb.toFixed(1), floorDb: +floorDb.toFixed(1), voiceDb: +voiceDb.toFixed(1),
  words: all,
});
fs.writeFileSync(P.f("transcript.md"), transcriptView(all, duration));

const fillers = all.filter((w) => w.filler);
console.log(`${words.length} words, ${fillers.length} likely fillers ` +
  `(${fillers.filter((f) => f.guess).length} found from the audio), speech ${speechDb.toFixed(0)} dB, room ${floorDb.toFixed(0)} dB`);
console.log(P.f("transcript.md"));

// -------------------------------------------------------------------------
function transcribeWords(wavFile) {
  const parakeet = process.env.EMV_PARAKEET || path.join(os.homedir(), ".venvs/parakeet/bin/parakeet-mlx");
  if (fs.existsSync(parakeet)) {
    run(parakeet, [wavFile, "--output-format", "json", "--output-dir", P.root, "--output-template", "asr",
      "--chunk-duration", "30", "--overlap-duration", "5"]);
    const j = JSON.parse(fs.readFileSync(P.f("asr.json"), "utf8"));
    const out = [];
    for (const t of j.sentences.flatMap((s) => s.tokens)) {
      if (t.text.startsWith(" ") || out.length === 0) out.push({ text: t.text.trim(), start: t.start, end: t.end });
      else { const w = out[out.length - 1]; w.text += t.text; w.end = t.end; }
    }
    return out.filter((w) => w.text).map((w) => ({ ...w, start: +w.start.toFixed(3), end: +w.end.toFixed(3) }));
  }
  const python = venvPython();
  if (fs.existsSync(python)) { // Windows and Intel Macs
    run(python, [path.join(TOOL_DIR, "scripts", "transcribe.py"), wavFile, P.f("asr.json")]);
    return JSON.parse(fs.readFileSync(P.f("asr.json"), "utf8"));
  }
  if (has("whisper-cli")) {
    const model = process.env.EMV_WHISPER_MODEL ||
      path.join(os.homedir(), ".cache/hyperframes/whisper/models/ggml-small.en.bin");
    run("whisper-cli", ["-m", model, "-f", wavFile, "-ml", "1", "-sow", "-oj", "-of", P.f("asr"), "-np",
      "--prompt", "Um, so, uh, I was like, you know, hmm. Okay."]);
    const j = JSON.parse(fs.readFileSync(P.f("asr.json"), "utf8"));
    return j.transcription
      .map((s) => ({ text: s.text.trim(), start: s.offsets.from / 1000, end: s.offsets.to / 1000 }))
      .filter((w) => w.text);
  }
  throw new Error("No speech-to-text found. Run the installer again (install.sh on a Mac, install.ps1 on Windows).");
}

/** Compact view for Claude: one sentence per line, every word tagged with its id number. */
function transcriptView(list, total) {
  const lines = [
    `# Transcript — ${list.filter((w) => !w.filler).length} words, ${total.toFixed(1)}s (source timeline)`,
    "Word ids: `word#12` = w12. Pauses ≥0.3s: `‖0.6s`. Fillers: `[uh#w40]`, voice with no word: `[um?#f3 0.4s]`.",
    "Cut a retake: `node scripts/plan.mjs <project> --cut w120-w135 \"retake\"`.",
    "",
  ];
  let line = [], lineStart = null, prevEnd = 0;
  const flush = () => { if (line.length) lines.push(`[${fmtTime(lineStart)}] ${line.join(" ")}`); line = []; lineStart = null; };
  for (const w of list) {
    const gap = w.start - prevEnd;
    if (gap >= 0.3 && line.length) line.push(`‖${gap.toFixed(1)}s`);
    if (lineStart === null) lineStart = w.start;
    const n = w.id.slice(1);
    if (w.guess) line.push(`[um?#${w.id} ${(w.end - w.start).toFixed(1)}s]`);
    else if (w.filler) line.push(`[${w.text}#${w.id}]`);
    else line.push(`${w.text}#${n}`);
    prevEnd = Math.max(prevEnd, w.end);
    if (/[.!?]$/.test(w.text) && line.length >= 4) flush();
  }
  flush();
  return lines.join("\n") + "\n";
}
