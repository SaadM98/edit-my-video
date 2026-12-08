// Does this computer hear what an Apple-chip Mac hears?   node tests/speech-parity.mjs [--record]
// fixtures/speech.mac.json was recorded on Apple silicon (--record) from the same wav.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const wav = path.join(here, "fixtures", "speech.wav"), reference = path.join(here, "fixtures", "speech.mac.json");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "emv-parity-"));
fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify({ name: "parity", source: wav, duration: (fs.statSync(wav).size - 44) / 32000 }));
const r = spawnSync(process.execPath, [path.join(here, "..", "scripts", "transcribe.mjs"), dir], { encoding: "utf8" });
console.log(r.stdout + r.stderr);
assert.equal(r.status, 0);
const words = JSON.parse(fs.readFileSync(path.join(dir, "words.json"), "utf8")).words.filter((w) => !w.guess)
  .map(({ text, start, end }) => ({ text, start, end }));
if (process.argv.includes("--record")) {
  fs.writeFileSync(reference, JSON.stringify(words) + "\n");
  console.log(`recorded ${words.length} words`);
  process.exit(0);
}

const mac = JSON.parse(fs.readFileSync(reference, "utf8"));
const bare = (w) => w.text.toLowerCase().replace(/[^a-z0-9]/g, "");
// Longest common run of words, in order.
const L = Array.from({ length: mac.length + 1 }, () => new Array(words.length + 1).fill(0));
for (let i = mac.length - 1; i >= 0; i--) for (let j = words.length - 1; j >= 0; j--) {
  L[i][j] = bare(mac[i]) === bare(words[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
}
const pairs = [];
for (let i = 0, j = 0; i < mac.length && j < words.length;) {
  if (bare(mac[i]) === bare(words[j])) pairs.push([mac[i++], words[j++]]);
  else if (L[i + 1][j] >= L[i][j + 1]) console.log(`Mac only: ${mac[i++].text}`);
  else console.log(`Here only: ${words[j++].text}`);
}
const off = (key) => pairs.map(([a, b]) => Math.abs(a[key] - b[key])).sort((a, b) => a - b);
const at = (list, p) => list[Math.floor((list.length - 1) * p)].toFixed(3);
const match = pairs.length / Math.max(mac.length, words.length);
console.log(`SPEECH PARITY: ${(match * 100).toFixed(1)}% same words (${pairs.length}/${mac.length}); ` +
  `start off by median ${at(off("start"), 0.5)}s, 95% ${at(off("start"), 0.95)}s; end median ${at(off("end"), 0.5)}s, 95% ${at(off("end"), 0.95)}s`);
assert.ok(match >= 0.97, "different words");
assert.ok(Number(at(off("start"), 0.95)) <= 0.12 && Number(at(off("end"), 0.95)) <= 0.12, "word times differ");
