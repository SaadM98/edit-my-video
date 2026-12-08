#!/usr/bin/env node
// Start the page for a project (if it is not already running) and open it in the browser.
// The page's server keeps running on its own, so closing the terminal or the chat does not break the page.
//   node open.mjs <project> [--no-open]      → prints the address
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { openUrl } from "./platform.mjs";
import { TOOL_DIR, project, readJSON } from "./lib.mjs";

const P = project(process.argv[2]);
const quiet = process.argv.includes("--no-open");
const asks = async (port) => {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/state`, { signal: AbortSignal.timeout(1500) });
    return (await r.json()).name; // which project is answering
  } catch { return null; }
};
let port = null;
for (let p = 4777; p < 4800 && port == null; p++) {
  const who = await asks(p);
  if (who === P.meta.name) { port = p; break; }       // already running for this project
  if (who === null) {                                   // free: start it here, detached
    const log = fs.openSync(path.join(P.root, "page.log"), "a");
    const child = spawn(process.execPath, [path.join(TOOL_DIR, "picker", "server.mjs"), P.root, String(p)], { detached: true, windowsHide: true, stdio: ["ignore", log, log], cwd: TOOL_DIR });
    child.unref();
    for (let i = 0; i < 30 && (await asks(p)) !== P.meta.name; i++) await new Promise((r) => setTimeout(r, 200));
    port = p;
  }
}
if (port == null) throw new Error("No free port between 4777 and 4799.");
const url = `http://localhost:${port}`;
const scenes = readJSON(P.f("moments.json"), { moments: [] }).moments.filter((m) => m.type === "panel");
const looks = new Set(scenes.map((m) => m.from)).size;
if (looks < Math.min(scenes.length, 6)) console.warn(`WARNING: ${scenes.length} graphics use only ${looks} library look(s). Give each its own (GUIDE.md 5a).`);
if (!quiet) openUrl(url);
console.log(url);
