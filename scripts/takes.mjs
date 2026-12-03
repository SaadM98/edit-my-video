#!/usr/bin/env node
// Find the retakes in a talking-head recording and pick the best take of each line.
//   node takes.mjs <project>            list every group of repeated attempts, with the recommended one
//   node takes.mjs <project> --apply    cut the losing attempts of every HIGH-confidence group (same as plan.mjs --cut)
// People say a sentence, dislike it, and say it again. This groups those attempts and scores them
// (finished sentence, full length, no stumbles, later beats earlier because people warm up), the idea
// behind kurbaitaev/ghost-editor's take selection. Only clear mess-ups are cut automatically; groups
// it is less sure about are listed for a human or Claude to judge. Deliberate repetition is left alone.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TOOL_DIR, bare, fmtTime, project, readJSON, run } from "./lib.mjs";

const GAP = 0.8;          // a stop this long ends an attempt (or marks a stumble inside one)
const WINDOW = 45;        // a retake comes within this many seconds of the attempt it replaces
const END = /[.!?]["')\]]*$/;

/** Split the words into attempts: a sentence end or a long stop closes one. */
export function attempts(words) {
  const real = words.filter((w) => !w.guess);
  const out = [];
  let cur = [];
  const close = () => { if (cur.length) out.push(cur); cur = []; };
  real.forEach((w, i) => {
    cur.push(w);
    const next = real[i + 1];
    if (END.test(w.text) || (next && next.start - w.end >= GAP)) close();
  });
  close();
  return out.map((ws) => {
    const content = ws.filter((w) => !w.filler);
    const norm = content.map((w) => bare(w.text)).filter(Boolean);
    const stops = ws.slice(0, -1).filter((w, k) => ws[k + 1].start - w.end > GAP).length;
    const repeats = norm.filter((t, k) => k && t === norm[k - 1]).length;
    return {
      ws, from: ws[0].id, to: ws[ws.length - 1].id, start: ws[0].start, end: ws[ws.length - 1].end,
      norm, complete: END.test(ws[ws.length - 1].text), fillers: ws.length - content.length, stops, repeats,
    };
  }).filter((a) => a.norm.length > 0);
}

const shingles = (norm) => {
  const s = new Set();
  if (norm.length < 3) norm.forEach((t) => s.add(t));
  for (let i = 0; i + 1 < norm.length; i++) s.add(norm[i] + " " + norm[i + 1]);
  return s;
};
const overlap = (a, b) => {
  const A = shingles(a), B = shingles(b);
  let n = 0;
  for (const x of A) if (B.has(x)) n++;
  return n / Math.max(1, Math.min(A.size, B.size));
};

/** Does `later` replace `early`? Same opening and either the first was abandoned or it is the same line said again. */
function isRetake(early, later) {
  if (later.start - early.end > WINDOW || later.norm.length < 2) return false;
  const sameOpening = early.norm.slice(0, 2).join(" ") === later.norm.slice(0, 2).join(" ");
  const sim = overlap(early.norm, later.norm);
  const abandoned = !early.complete || early.stops > 0;
  if (sameOpening && abandoned) return true;                 // started it, stopped, started again
  if (sim >= 0.8 && early.norm.length >= 3) return true;     // the same sentence, said again
  return false;
}

function score(a, k, group) {
  const maxN = Math.max(...group.map((x) => x.norm.length));
  return (a.complete ? 2 : 0) + 2 * (a.norm.length / maxN) - a.stops - 0.4 * a.fillers - a.repeats + (group.length > 1 ? 0.5 * (k / (group.length - 1)) : 0);
}

/** Groups of attempts at the same line, each with the one to keep. */
export function groups(words) {
  const at = attempts(words);
  const parent = at.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length; j++) if (isRetake(at[i], at[j])) parent[find(j)] = find(i);
  const by = new Map();
  at.forEach((a, i) => by.set(find(i), [...(by.get(find(i)) || []), a]));
  return [...by.values()].filter((g) => g.length > 1).map((g) => {
    const scores = g.map((a, k) => score(a, k, g));
    const best = scores.indexOf(Math.max(...scores));
    const losers = g.filter((_, k) => k !== best);
    // Sure when the keeper is the last attempt, finished, and every loser is clearly worse (abandoned, stumbled or shorter).
    const keeper = g[best];
    const clearlyWorse = (l) => !l.complete || l.stops > 0 || l.norm.length < keeper.norm.length * 0.85 || l.repeats > keeper.repeats;
    const confident = best === g.length - 1 && keeper.complete && g.length <= 4 && losers.every(clearlyWorse);
    return { attempts: g, best, scores, confident, cut: losers };
  });
}

const text = (a) => a.ws.map((w) => w.text).join(" ");

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const P = project(process.argv[2]);
  const T = readJSON(P.f("words.json"), null);
  if (!T) throw new Error("Run transcribe.mjs first.");
  const gs = groups(T.words);
  if (!gs.length) { console.log("No retakes found: nothing to pick between."); process.exit(0); }
  gs.forEach((g, n) => {
    console.log(`\nTAKES ${n + 1}: ${g.attempts.length} attempts, ${g.confident ? "HIGH confidence" : "REVIEW (judge it yourself)"}`);
    g.attempts.forEach((a, k) => {
      const mark = k === g.best ? "KEEP" : "cut ";
      console.log(`  ${mark} ${a.from}-${a.to}  ${fmtTime(a.start)}  score ${g.scores[k].toFixed(1)}${a.complete ? "" : "  (unfinished)"}${a.stops ? `  (${a.stops} stop)` : ""}  "${text(a).slice(0, 90)}"`);
    });
  });
  if (process.argv.includes("--apply")) {
    const args = gs.filter((g) => g.confident).flatMap((g) => g.cut.flatMap((a) => ["--cut", `${a.from}-${a.to}`, "retake (auto: later take is better)"]));
    if (!args.length) { console.log("\nNothing was sure enough to cut automatically."); process.exit(0); }
    console.log("\n" + run("node", [path.join(TOOL_DIR, "scripts/plan.mjs"), P.root, ...args]).trim());
  } else console.log("\nRun again with --apply to cut the HIGH-confidence ones. Judge the REVIEW ones yourself (plan.mjs --cut wA-wB).");
}
