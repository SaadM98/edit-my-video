#!/usr/bin/env node
// Re-frame an existing project from its original clips: camera "follow" (zoom + keep the speaker centred) or "off" (original framing).
// The words, cuts and photos stay as they are (same clips, same timing).
//   node reframe.mjs <project> follow|off
import path from "node:path";
import { spawnSync } from "node:child_process";
import { TOOL_DIR, project } from "./lib.mjs";

const P = project(process.argv[2]);
const mode = process.argv[3] === "follow" ? "follow" : "off";
const clips = (P.meta.clips || []).map((c) => c.file);
if (!clips.length) throw new Error("This project has no original clips on record.");
const r = spawnSync(process.execPath, [path.join(TOOL_DIR, "scripts", "new.mjs"), ...clips, P.meta.name, ...(mode === "follow" ? ["--follow"] : [])], { stdio: "inherit" });
process.exit(r.status || 0);
