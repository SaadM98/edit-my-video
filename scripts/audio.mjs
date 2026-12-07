// Audio helpers shared by compose.mjs (mixing), finish.mjs (loudness + music) and qa.mjs (checks).
// Idea borrowed from kurbaitaev/ghost-editor: sound effects are levelled against THIS speaker's measured voice,
// never guessed, and the finished mix is checked with numbers (loudness, true peak, hit levels).
import { spawnSync } from "node:child_process";
import { percentile, run } from "./lib.mjs";

const SR = 16000;

/** Decode any file's audio to mono 16 kHz Int16 samples. */
export function pcm(file) {
  const r = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", String(SR), "-f", "s16le", "-"], { maxBuffer: 1 << 29 });
  if (r.status !== 0) throw new Error(`ffmpeg could not read the audio of ${file}`);
  const b = r.stdout;
  return new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length - (b.length % 2)));
}

const toDb = (x) => 20 * Math.log10(Math.max(x, 1e-6));

/** Peak (dBFS) of a run of samples. */
export function peakDb(samples) {
  let m = 0;
  for (let i = 0; i < samples.length; i++) { const a = Math.abs(samples[i]); if (a > m) m = a; }
  return toDb(m / 32768);
}

/**
 * How loud the speaker really is: the 95th percentile of 50 ms window peaks, counted only inside the
 * windows that hold speech (the quiet gaps would drag it down). `words` = [{start,end}] on the file's timeline.
 */
export function voicePeak(file, words) {
  const s = pcm(file);
  const win = Math.round(SR * 0.05);
  const peaks = [];
  for (const w of words) {
    const a = Math.max(0, Math.floor(w.start * SR)), b = Math.min(s.length, Math.floor(w.end * SR));
    for (let i = a; i + win <= b; i += win) peaks.push(peakDb(s.subarray(i, i + win)));
  }
  // No voice to measure (a silent walk-through): level effects against a typical voice peak, not against silence.
  const NO_VOICE = -45, TYPICAL_VOICE = -6;
  const v = peaks.length < 10 ? peakDb(s) - 3 : percentile(peaks, 95);
  return v < NO_VOICE ? TYPICAL_VOICE : +v.toFixed(1);
}

/** Integrated loudness (LUFS) and true peak (dBTP) of a file's audio (first pass of loudnorm, nothing written). */
export function loudness(file) {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"], { encoding: "utf8", maxBuffer: 1 << 26 });
  const m = /\{[^{}]*"input_i"[^{}]*\}/.exec(r.stderr || "");
  if (!m) throw new Error("could not measure loudness");
  const j = JSON.parse(m[0]);
  return { lufs: Number(j.input_i), truePeak: Number(j.input_tp), lra: Number(j.input_lra), raw: j };
}

const cache = new Map();
/** Peak level (dBFS) of a sound-effect file; cached. */
export function sfxPeak(file) {
  if (!cache.has(file)) cache.set(file, peakDb(pcm(file)));
  return cache.get(file);
}

/** How far below the speaker's loudest words each kind of sound may sit (dB): strong hits close, clicks well under. */
const ROLE_CEILING = [
  [/^(impact|glitch|error|riser)/, -3],
  [/^(whoosh|sparkle|chime|notification)/, -6],
  [/./, -8], // click, pop, ping, typing, key-press
];
export const roleCeiling = (name) => ROLE_CEILING.find(([re]) => re.test(name))[1];

/**
 * Level every cue against the voice. A cue's own `vol` stays as the wish; it is only turned DOWN where the
 * recording is too hot for that kind of sound (a hit must never be louder than the person talking). Never turns up.
 * Also thins crowded cues: the same sound twice within 0.7 s, and more than ~14 per minute (clicks go first).
 */
export function levelCues(cues, sfxFile, voiceDb, duration, perMinute = 14) {
  const kept = [];
  for (const c of [...cues].sort((a, b) => a.t - b.t)) {
    const prev = [...kept].reverse().find((k) => k.name === c.name);
    if (prev && c.t - prev.t < 0.7) continue;
    kept.push(c);
  }
  const maxN = Math.max(4, Math.round((duration / 60) * perMinute));
  let list = kept;
  if (list.length > maxN) {
    const weight = (c) => (c.key ? 4 : /^(impact|riser)/.test(c.name) ? 3 : /^whoosh/.test(c.name) ? 2 : 1);
    const drop = new Set([...list].sort((a, b) => weight(a) - weight(b) || b.t - a.t).slice(0, list.length - maxN));
    list = list.filter((c) => !drop.has(c));
  }
  return list.map((c) => {
    const file = sfxFile(c.name);
    const peak = file ? sfxPeak(file) : -1;
    const maxVol = Math.pow(10, (voiceDb + roleCeiling(c.name) - peak) / 20);
    const vol = +Math.min(c.vol, maxVol).toFixed(3);
    const level = peak + 20 * Math.log10(vol);
    return { ...c, vol, peak: +level.toFixed(1), vsVoice: +(level - voiceDb).toFixed(1) };
  });
}

/** True when the file has an audio stream. */
export const hasAudio = (file) => run("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", file]).trim() !== "";
