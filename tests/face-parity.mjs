// Apple Vision and the OpenCV detector on the same pictures (needs a Mac with both):  node tests/face-parity.mjs a.jpg b.jpg
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { detectFaces, venvPython } from "../scripts/platform.mjs";

const images = process.argv.slice(2);
const py = spawnSync(venvPython(), [path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "scripts", "detect.py"), ...images], { encoding: "utf8" });
assert.equal(py.status, 0, py.stderr);
const apple = detectFaces(images);
const biggest = (line) => [...line.matchAll(/F\[([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\]/g)]
  .map((m) => m.slice(1).map(Number)).sort((a, b) => b[2] * b[3] - a[2] * a[3])[0];
for (const image of images) {
  const name = path.basename(image);
  const find = (out) => biggest(out.split(/\r?\n/).find((l) => l.startsWith(name + " ")) || "");
  const a = find(apple), b = find(py.stdout);
  assert.ok(a && b, `${name}: a face was missed (Apple ${a}, OpenCV ${b})`);
  const edges = ([x, y, w, h]) => ({ left: x, right: x + w, chin: y, top: y + h });
  const A = edges(a), B = edges(b);
  const diff = Object.fromEntries(Object.keys(A).map((k) => [k, +(B[k] - A[k]).toFixed(3)]));
  console.log(`FACE PARITY ${name}: Apple ${JSON.stringify(a)} OpenCV ${JSON.stringify(b)} difference ${JSON.stringify(diff)}`);
  if (process.env.EMV_STRICT) for (const k of Object.keys(diff)) assert.ok(Math.abs(diff[k]) <= 0.06, `${name}: ${k} differs by ${diff[k]}`);
}
