#!/usr/bin/env node
// Decide what to cut. Writes edit.json.
//   node plan.mjs <project> [--pace off|relaxed|natural|tight]   rebuild the cut list (off = no cuts)
//   node plan.mjs <project> --cut w120-w135 "why"    remove words (retakes)
//   node plan.mjs <project> --keep-words w120-w135   undo a --cut
//   node plan.mjs <project> --off c-w83 | --on c-w83 restore / re-apply one cut
//   node plan.mjs <project> --ramp 3.7-21.2 [peak]   speed-ramp a stretch of the SOURCE (seconds); silent footage is ramped automatically
//   node plan.mjs <project> --ramp-off r-clip2 | --ramp-on r-clip2   turn one ramp off / on
//
// Default pace is RELAXED: only long pauses, dead air at the start/end and
// spoken "cut that out" markers are removed automatically. Ums, breaths and
// short pauses stay, and a pause cut never removes anything with sound in it.
// Natural/Tight also cut ums and shorter pauses. Retakes (start a sentence,
// flub it, say it again) are listed as hints; Claude cuts the first attempt.
import { envelope, fmtTime, project, readJSON, solveRamp, writeJSON } from "./lib.mjs";

const PACES = {
  off: { maxGap: Infinity, sentenceGap: Infinity, padAfter: 0, padBefore: 0, sentencePad: 0, fillers: false, quietOnly: true, noTrim: true },
  relaxed: { maxGap: 0.75, sentenceGap: 0.9, padAfter: 0.22, padBefore: 0.14, sentencePad: 0.34, fillers: false, quietOnly: true },
  natural: { maxGap: 0.5, sentenceGap: 0.6, padAfter: 0.12, padBefore: 0.08, sentencePad: 0.24, fillers: true, quietOnly: false },
  tight: { maxGap: 0.3, sentenceGap: 0.35, padAfter: 0.08, padBefore: 0.06, sentencePad: 0.16, fillers: true, quietOnly: false },
};
const MARKER_RE =
  /\b(cut (that|this)( part| bit)? out|scratch that|let me (redo|restart|start over|try (that|this) again|say (that|this) again|do (that|this) again)|start (that|this) over|one more time|take two)\b/i;

const [dir, ...args] = process.argv.slice(2);
const P = project(dir);
const T = readJSON(P.f("words.json"), null);
if (!T) throw new Error("Run transcribe.mjs first.");
const edit = readJSON(P.f("edit.json"), { pace: "relaxed", remove: [], off: [] });
edit.rampManual = edit.rampManual || [];
edit.rampOff = edit.rampOff || [];

// ---- commands that change intent ------------------------------------------
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--pace") edit.pace = args[++i];
  else if (a === "--cut") {
    const [from, to] = parseRange(args[++i]);
    const reason = args[i + 1] && !args[i + 1].startsWith("--") ? args[++i] : "retake";
    edit.remove = edit.remove.filter((r) => !(r.from === from && r.to === to));
    edit.remove.push({ from, to, reason, by: "claude" });
  } else if (a === "--keep-words") {
    const [from, to] = parseRange(args[++i]);
    edit.remove = edit.remove.filter((r) => !(r.from === from && r.to === to));
  } else if (a === "--off") edit.off = [...new Set([...edit.off, args[++i]])];
  else if (a === "--on") { const id = args[++i]; edit.off = edit.off.filter((x) => x !== id); }
  else if (a === "--ramp") {
    const m = /^([\d.]+)-([\d.]+)$/.exec(args[++i] || "");
    if (!m) throw new Error('Bad ramp range - use seconds of the source, e.g. --ramp 3.7-21.2');
    const peak = args[i + 1] && /^[\d.]+$/.test(args[i + 1]) ? Number(args[++i]) : null;
    edit.rampManual = edit.rampManual.filter((r) => r.id !== `r-${m[1]}`);
    edit.rampManual.push({ id: `r-${m[1]}`, start: Number(m[1]), end: Number(m[2]), peak });
  } else if (a === "--ramp-off") edit.rampOff = [...new Set([...edit.rampOff, args[++i]])];
  else if (a === "--ramp-on") { const id = args[++i]; edit.rampOff = edit.rampOff.filter((x) => x !== id); }
}
if (!PACES[edit.pace]) throw new Error(`Unknown pace "${edit.pace}" (tight | natural)`);

// ---- spoken retake markers ("I'll cut that part out. Okay.") -------------
const all = T.words;
const real = all.filter((w) => !w.guess);
const hints = [];
for (let i = 0; i < real.length; i++) {
  const text = real.slice(i, i + 6).map((w) => w.text).join(" ");
  const m = text.match(MARKER_RE);
  if (!m || text.indexOf(m[0]) !== 0) continue;
  // Back up to the start of the marker sentence ("I'll ..."), forward over
  // trailing "okay / ok / alright / so" filler.
  let s = i;
  while (s > 0 && i - s < 3 && !/[.!?]$/.test(real[s - 1].text)) s--;
  let e = i + m[0].split(/\s+/).length - 1;
  while (e + 1 < real.length && /^(okay|ok|alright|all right|so|um|uh)[.,!]?$/i.test(real[e + 1].text)) e++;
  const range = { from: real[s].id, to: real[e].id, reason: "spoken cut marker", by: "auto" };
  if (!edit.remove.some((r) => r.from === range.from && r.to === range.to)) edit.remove.push(range);
  hints.push(`Spoken cut marker at ${fmtTime(real[s].start)} ("${m[0]}") — check what came just before it; that part may need cutting too.`);
  i = e;
}
// Restarts: the same 3 words said again within 15 s, with either a long stop
// or no finished sentence in between. (Deliberate repetition — "You tell
// your assistant… You tell your assistant…" — finishes its sentence.)
const norm = (w) => w.text.toLowerCase().replace(/[^a-z0-9']/g, "");
const COMMON = /^(all of the|one of the|a lot of|i want to|you want to|you need to|this is a|it is a)$/;
for (let i = 0; i + 2 < real.length; i++) {
  const g = [0, 1, 2].map((k) => norm(real[i + k])).join(" ");
  if (COMMON.test(g)) continue;
  for (let j = i + 3; j + 2 < real.length && real[j].start - real[i].start < 15; j++) {
    if ([0, 1, 2].map((k) => norm(real[j + k])).join(" ") !== g) continue;
    const span = real.slice(i, j);
    const longStop = span.some((w, k) => k + 1 < span.length ? span[k + 1].start - w.end > 0.8 : real[j].start - w.end > 0.8);
    const finished = span.some((w) => /[.!?]$/.test(w.text));
    if (longStop || !finished) {
      hints.push(`Restart? "${g}…" at ${fmtTime(real[i].start)} (w${real[i].id.slice(1)}) and again at ${fmtTime(real[j].start)} (w${real[j].id.slice(1)}) — keep the better (usually the last) take.`);
      i = j; // one hint per restart
    }
    break;
  }
}
// Long stop in the middle of a sentence = abandoned line, often re-said after.
for (let i = 0; i + 1 < real.length; i++) {
  const stop = real[i + 1].start - real[i].end;
  if (stop >= 1.5 && !/[.!?,]$/.test(real[i].text)) {
    hints.push(`Stopped mid-sentence for ${stop.toFixed(1)}s after "${real.slice(Math.max(0, i - 5), i + 1).map((w) => w.text).join(" ")}" (w${real[i].id.slice(1)}) at ${fmtTime(real[i].end)} — check for a restart.`);
  }
}

// ---- compute cuts ----------------------------------------------------------
const pace = PACES[edit.pace];
const { db, hop } = envelope(P.f("audio16k.wav"));
const loud = (t) => db[Math.max(0, Math.min(db.length - 1, Math.round(t / hop)))] > T.voiceDb;
const tailEdge = (t) => { let x = t; while (x < t + 0.12 && loud(x)) x += hop; return x; };
const headEdge = (t) => { let x = t; while (x > t - 0.1 && loud(x)) x -= hop; return x; };
// Real silences from the sound level (speech-to-text stretches words into them).
const silences = [];
{
  let s = -1;
  for (let i = 0; i <= db.length; i++) {
    const quiet = i < db.length && db[i] <= T.voiceDb;
    if (quiet && s < 0) s = i;
    if (!quiet && s >= 0) {
      const last = silences[silences.length - 1];
      if (last && (s * hop - last.end) < 0.05) last.end = i * hop; // ignore 40 ms blips
      else if ((i - s) * hop >= 0.08) silences.push({ start: s * hop, end: i * hop });
      s = -1;
    }
  }
}

const idx = new Map(all.map((w, i) => [w.id, i]));
const removedBy = new Map(); // index in `all` -> reason
for (const r of edit.remove) {
  const a = idx.get(r.from), b = idx.get(r.to);
  if (a == null || b == null) continue;
  for (let k = Math.min(a, b); k <= Math.max(a, b); k++) removedBy.set(k, r.reason);
}
// Removed = retake/marker words, plus ums only on Natural/Tight. Guessed ums
// (voice with no word) are never tokens on Relaxed — their audio just stays.
const isCut = (i) => removedBy.has(i) || (pace.fillers && all[i].filler);
const keptIdx = all.map((w, i) => i).filter((i) => !isCut(i) && !all[i].guess);
// Silent footage (no words at all) has nothing to trim: keep it whole, let the speed ramps handle it.
const noSpeech = all.every((w) => w.guess);
if (keptIdx.length === 0 && !noSpeech) throw new Error("Every word would be cut.");

const cuts = [];
if (!noSpeech) {
const firstW = all[keptIdx[0]];
const headEnd = headEdge(firstW.start) - 0.08;
if (!pace.noTrim && headEnd > 0.1) cuts.push({ id: "c-head", start: 0, end: +headEnd.toFixed(3), reason: "start", text: "" });

for (let n = 0; n + 1 < keptIdx.length; n++) {
  const ia = keptIdx[n], ib = keptIdx[n + 1];
  const a = all[ia], b = all[ib];
  const betweenIdx = [];
  for (let k = ia + 1; k < ib; k++) if (isCut(k)) betweenIdx.push(k);
  const between = betweenIdx.map((k) => all[k]);
  const sentenceEnd = /[.!?]$/.test(a.text);
  const allowed = sentenceEnd ? pace.sentenceGap : pace.maxGap;
  let start, end;
  if (between.length) {
    start = tailEdge(a.end) + (sentenceEnd ? pace.sentencePad : pace.padAfter);
    end = headEdge(b.start) - pace.padBefore;
    start = Math.max(a.end + 0.02, Math.min(start, between[0].start - 0.01));
    end = Math.min(b.start - 0.02, Math.max(end, between[between.length - 1].end + 0.01));
  } else {
    // Measure the true pause between the two words from the audio.
    const w0 = a.start + 0.6 * (a.end - a.start), w1 = b.start + 0.4 * (b.end - b.start);
    const runs = silences.filter((r) => r.end > w0 && r.start < w1);
    if (!runs.length) continue;
    let gs = Math.max(runs[0].start, w0), ge = Math.min(runs[runs.length - 1].end, w1);
    if (pace.quietOnly) {
      // Only the single longest silence — never anything with sound in it.
      const best = runs.reduce((x, r) => (Math.min(r.end, w1) - Math.max(r.start, w0) > Math.min(x.end, w1) - Math.max(x.start, w0) ? r : x));
      gs = Math.max(best.start, w0); ge = Math.min(best.end, w1);
    }
    if (ge - gs <= allowed) continue;
    start = gs + (sentenceEnd ? pace.sentencePad : pace.padAfter);
    end = ge - pace.padBefore;
  }
  if (end - start < 0.08) continue;
  const removedWords = between.filter((w) => !w.guess);
  const firstRemoved = betweenIdx.find((k) => removedBy.has(k));
  const reason = firstRemoved != null ? removedBy.get(firstRemoved) : between.length ? "um / uh" : "pause";
  cuts.push({
    id: `c-${a.id}`, start: +start.toFixed(3), end: +end.toFixed(3), reason,
    text: removedWords.length ? removedWords.map((w) => w.text).join(" ") : between.length ? "um" : "",
  });
}
const lastW = all[keptIdx[keptIdx.length - 1]];
const tailStart = tailEdge(lastW.end) + 0.3;
if (!pace.noTrim && T.duration - tailStart > 0.1) cuts.push({ id: "c-tail", start: +tailStart.toFixed(3), end: T.duration, reason: "end", text: "" });
}

for (const c of cuts) c.on = !edit.off.includes(c.id);
edit.ramps = planRamps();
// Silent house footage that is going to be speed-ramped is content, not dead air: never cut it away.
const protectedSpans = edit.ramps.filter((r) => r.on);
const kept = [];
for (const c of cuts) {
  let pieces = [[c.start, c.end]];
  for (const r of protectedSpans) pieces = pieces.flatMap(([a, b]) => (b <= r.start || a >= r.end ? [[a, b]] : [[a, Math.min(b, r.start)], [Math.max(a, r.end), b]].filter(([x, y]) => y - x >= 0.08)));
  pieces.forEach(([a, b], i) => kept.push({ ...c, id: i ? `${c.id}-${i}` : c.id, start: +a.toFixed(3), end: +b.toFixed(3) }));
}
cuts.length = 0;
cuts.push(...kept);
edit.cuts = cuts;
edit.hints = hints;
writeJSON(P.f("edit.json"), edit);

const on = cuts.filter((c) => c.on);
for (const r of edit.ramps) console.log(`RAMP ${r.id}: ${r.start.toFixed(1)}-${r.end.toFixed(1)}s of the source, up to ${r.peak}x faster -> about ${r.outLen.toFixed(1)}s${r.on ? "" : " (off)"}`);
const removed = on.reduce((s, c) => s + (c.end - c.start), 0);
const by = {};
for (const c of on) by[c.reason] = (by[c.reason] || 0) + 1;
console.log(`${on.length} cuts, ${removed.toFixed(1)}s removed → ${(T.duration - removed).toFixed(1)}s  ` +
  Object.entries(by).map(([k, v]) => `${k}: ${v}`).join(", "));
for (const h of hints) console.log("HINT " + h);
{
  const rampSaved = edit.ramps.filter((r) => r.on).reduce((n, r) => n + (r.end - r.start - r.outLen), 0);
  const finalLen = T.duration - removed - rampSaved;
  if (finalLen > 120) console.log(`WARNING: this edit is about ${Math.round(finalLen)}s and the maximum is 2:00 (Reels and Shorts limits). Tell the person now: use a tighter pace, cut a section with --cut, or split it into two videos. It will not export as is.`);
}

/**
 * Speed ramps (the fast-forward-and-ease look pros use on walk-throughs): footage where nobody speaks.
 * Automatic: a whole clip with no words in it, or (one-clip videos) a word-free stretch of 6 s or more.
 * Manual: --ramp A-B. Each one: ease up to a peak speed, cruise, ease back to normal, ending ~5-7 s long.
 */
function planRamps() {
  const spans = [];
  const clips = P.meta.clips || [];
  const voiced = (a, b) => real.some((w) => w.start >= a - 0.05 && w.start < b); // a word's end can be stretched into the next clip
  if (clips.length > 1) {
    clips.forEach((c, i) => { if (c.duration >= 4 && !voiced(c.start, c.start + c.duration)) spans.push({ id: `r-clip${i + 1}`, start: c.start, end: c.start + c.duration, peak: null }); });
  } else {
    let from = 0;
    const edges = [...real.map((w) => [w.start, w.end]), [T.duration, T.duration]];
    for (const [s, e] of edges) { if (s - from >= 6) spans.push({ id: `r-${from.toFixed(1)}`, start: from + 0.3, end: s - 0.3, peak: null }); from = Math.max(from, e); }
  }
  for (const m of edit.rampManual) spans.push({ ...m });
  return spans.filter((r) => r.end - r.start >= 2).map((r) => {
    const len = r.end - r.start;
    const target = Math.min(len, Math.max(4.5, Math.min(7.5, len * 0.35)));
    const solved = r.peak ? null : solveRamp(len, target, 30);
    const peak = r.peak || solved.peak;
    const outLen = r.peak ? solveRamp(len, len / (1 + (peak - 1) * 0.55), 30).outLen : solved.outLen;
    return { id: r.id, start: +r.start.toFixed(3), end: +r.end.toFixed(3), peak, outLen: +outLen.toFixed(3), on: !edit.rampOff.includes(r.id) };
  });
}

function parseRange(s) {
  const m = /^(w\d+)(?:-(w\d+))?$/.exec(s || "");
  if (!m) throw new Error(`Bad word range "${s}" — use w12-w20`);
  return [m[1], m[2] || m[1]];
}
