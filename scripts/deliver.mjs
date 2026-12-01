#!/usr/bin/env node
// Copy the finished video to the folder the person chose. Only the Export button on the page calls this.
//   node deliver.mjs <project> <folder> <file name without .mp4>
import fs from "node:fs";
import path from "node:path";
import { project, writeJSON } from "./lib.mjs";

const P = project(process.argv[2]);
const dir = path.resolve(process.argv[3] || "");
const name = String(process.argv[4] || P.meta.name).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "").replace(/\.mp4$/i, "").trim() || P.meta.name;
if (!fs.existsSync(P.f("final.mp4"))) throw new Error("No finished video yet.");
if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`That folder does not exist: ${dir}`);
fs.accessSync(dir, fs.constants.W_OK);
// Never overwrite something already there.
let out = path.join(dir, `${name}.mp4`), n = 2;
while (fs.existsSync(out)) out = path.join(dir, `${name} (${n++}).mp4`);
fs.copyFileSync(P.f("final.mp4"), out);
writeJSON(P.f("delivered.json"), { path: out, at: new Date().toISOString() });
console.log(`Saved: ${out}`);
