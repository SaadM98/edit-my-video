#!/usr/bin/env node
// The preview + pick page for one video. Local only (binds 127.0.0.1).
//   node picker/server.mjs <project> [port]
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import os from "node:os";
import { TOOL_DIR, findSfxDir, project, readJSON, sceneSetup, writeJSON } from "../scripts/lib.mjs";
import { ensureLibrary, loadLibrary, setStatus } from "../scripts/library.mjs";

const P = project(process.argv[2]);
const feelShim = {};
new Function("window", "globalThis", fs.readFileSync(path.join(TOOL_DIR, "engine", "feel.js"), "utf8"))(feelShim, feelShim);
const { EMVFeel } = feelShim;

/** A Style adds its own graphics from the spoken words. Only moments marked auto are replaced; the person's and agent's are kept. */
function applyStyleGraphics(presetId) {
  const cut = readJSON(P.f("words-cut.json"), null);
  if (!cut) return;
  const file = readJSON(P.f("moments.json"), { moments: [] });
  const mine = file.moments.filter((m) => !m.auto);
  file.moments = mine.concat(presetId ? EMVFeel.recipe(presetId, cut.words, mine, (readJSON(P.f("project.json"), {}).photos || []).map((x) => x.src)) : []);
  writeJSON(P.f("moments.json"), file);
}
const PORT = Number(process.argv[3] || process.env.EMV_PORT || 4777);
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".mp4": "video/mp4", ".webm": "video/webm", ".woff2": "font/woff2",
  ".png": "image/png", ".jpg": "image/jpeg", ".txt": "text/plain; charset=utf-8",
};

// Background jobs the page can start: re-cut, cutout, export.
const jobs = {};
function startJob(name, steps) {
  if (jobs[name] && jobs[name].state === "running") return jobs[name];
  const job = { state: "running", log: "", started: Date.now() };
  jobs[name] = job;
  (async () => {
    for (const [script, ...args] of steps) {
      const code = await new Promise((resolve) => {
        const ch = spawn(process.execPath, [path.join(TOOL_DIR, "scripts", script), P.root, ...args], { cwd: TOOL_DIR });
        const add = (d) => { job.log = (job.log + d).slice(-4000); };
        ch.stdout.on("data", add);
        ch.stderr.on("data", add);
        ch.on("error", (e) => { add(String(e)); resolve(1); });
        ch.on("close", resolve);
      });
      if (code !== 0) { job.state = "error"; job.ended = Date.now(); return; }
    }
    job.state = "done";
    job.ended = Date.now();
    // New cut or framing: rebuild the speaker cutout in the background so captions can sit behind them again.
    if ((name === "cut" || name === "camera") && !(jobs.cutout && jobs.cutout.state === "running")) startJob("cutout", [["cutout.mjs"]]);
  })();
  return job;
}

const send = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

// The editor page shows graphics written by an AI: it may only run and load its own files, and talk to this server.
const PAGE_POLICY = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";

function serveFile(req, res, file) {
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, { error: "not found" });
  const size = fs.statSync(file).size;
  const type = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
  const head = { "content-type": type, "accept-ranges": "bytes", "cache-control": "no-store" };
  if (file === path.join(TOOL_DIR, "picker", "index.html")) head["content-security-policy"] = PAGE_POLICY;
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
  if (!m) {
    res.writeHead(200, { ...head, "content-length": size });
    return fs.createReadStream(file).pipe(res);
  }
  let start = m[1] ? Number(m[1]) : size - Number(m[2]);
  let end = m[1] && m[2] ? Number(m[2]) : size - 1;
  end = Math.min(end, size - 1);
  if (start < 0 || start > end) {
    res.writeHead(416, { "content-range": `bytes */${size}` });
    return res.end();
  }
  res.writeHead(206, { ...head, "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 });
  fs.createReadStream(file, { start, end }).pipe(res);
}

/** Resolve `rel` under `base`, refusing anything that escapes it. */
function inside(base, rel) {
  const f = path.resolve(base, rel);
  return f.startsWith(base + path.sep) ? f : null;
}

const readBody = (req) => new Promise((resolve, reject) => {
  let b = "";
  req.on("data", (d) => { b += d; if (b.length > 1e6) req.destroy(); });
  req.on("end", () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } });
});

function state() {
  const meta = readJSON(P.f("project.json"), P.meta); // re-read: re-framing rewrites it while the page is open
  const mt = (f) => (fs.existsSync(P.f(f)) ? fs.statSync(P.f(f)).mtimeMs : 0);
  const cut = readJSON(P.f("words-cut.json"), null);
  const sc = cut ? sceneSetup(P) : null;
  const sfxDir = findSfxDir();
  const manifest = sfxDir ? readJSON(path.join(sfxDir, "manifest.json"), {}) : {};
  return {
    name: P.meta.name,
    meta,
    edit: readJSON(P.f("edit.json"), null),
    cut,
    picks: sc ? sc.picks : readJSON(P.f("picks.json"), {}),
    scene: sc && { W: sc.W, H: sc.H, pos: sc.pos, framing: sc.framing, brand: sc.brand, moments: sc.moments },
    format: meta.format || null,
    photos: meta.photos || [],
    looks: looks(), // which library entry each graphic was made from, and what the person thinks of it
    musicPrompts: fs.existsSync(P.f("music-prompts.txt")) ? fs.readFileSync(P.f("music-prompts.txt"), "utf8") : "",
    post: fs.existsSync(P.f("post.txt")) ? fs.readFileSync(P.f("post.txt"), "utf8") : "",
    delivered: readJSON(P.f("delivered.json"), null),
    qa: readJSON(P.f("qa.json"), null),
    folders: ["Downloads", "Desktop", "Movies", "Documents"].map((n) => ({ label: n, path: path.join(os.homedir(), n) })).filter((f) => fs.existsSync(f.path)),
    sfx: Object.fromEntries(Object.entries(manifest).map(([k, v]) => [k, v.file])),
    files: {
      cut: mt("cut.mp4"),
      subject: mt("subject.webm") > mt("cut.mp4") ? mt("subject.webm") : 0,
      final: mt("final.mp4") > mt("picks.json") ? mt("final.mp4") : 0,
    },
    jobs,
    cutoutProgress: readJSON(P.f("cutout.progress.json"), null),
  };
}

function looks() {
  try {
    const { items, state } = loadLibrary();
    return Object.fromEntries(items.map((x) => [x.id, { name: x.name, status: state[x.id] || "normal" }]));
  }
  catch (e) { console.warn(e.message); return {}; }
}

const server = http.createServer(async (req, res) => {
  try {
    const p = decodeURIComponent(new URL(req.url, "http://local").pathname);
    if (req.method === "GET") {
      if (p === "/") return serveFile(req, res, path.join(TOOL_DIR, "picker", "index.html"));
      if (p === "/app.js") return serveFile(req, res, path.join(TOOL_DIR, "picker", "app.js"));
      if (p.startsWith("/engine/") || p.startsWith("/assets/")) return serveFile(req, res, inside(TOOL_DIR, p.slice(1)));
      if (p.startsWith("/p/")) return serveFile(req, res, inside(P.root, p.slice(3)));
      if (p.startsWith("/sfx/")) { const d = findSfxDir(); return serveFile(req, res, d && inside(d, p.slice(5))); }
      if (p === "/api/state") return send(res, 200, state());
      if (p === "/library") return serveFile(req, res, path.join(TOOL_DIR, "picker", "library.html"));
      if (p === "/api/library") {
        await ensureLibrary().catch((e) => console.warn("Motion library not fetched:", e.message)); // offline: shows as empty
        return send(res, 200, loadLibrary());
      }
    }
    if (req.method === "POST") {
      const body = await readBody(req);
      if (p === "/api/library") {
        return setStatus(body.id, body.status) ? send(res, 200, { ok: true }) : send(res, 400, { error: "unknown item or status" });
      }
      if (p === "/api/cuts") {
        const edit = readJSON(P.f("edit.json"), {});
        if (Array.isArray(body.off)) edit.off = body.off.filter((x) => typeof x === "string");
        if (["off", "relaxed", "natural", "tight"].includes(body.pace)) edit.pace = body.pace;
        writeJSON(P.f("edit.json"), edit);
        startJob("cut", [["plan.mjs"], ["render-cut.mjs"]]);
        return send(res, 200, { ok: true });
      }
      if (p === "/api/picks") {
        const allowed = ["style", "accent", "punch", "canvas", "theme", "gfxAccent", "sfx", "momentsOff", "features", "fixes", "format", "look", "preset", "transition"];
        const next = { ...readJSON(P.f("picks.json"), {}) };
        const before = next.preset;
        for (const k of allowed) if (k in body) next[k] = body[k];
        writeJSON(P.f("picks.json"), next);
        if ("preset" in body && body.preset !== before) applyStyleGraphics(body.preset);
        return send(res, 200, next);
      }
      if (p === "/api/music") {
        // Optional background music: the person picks a song from their own computer; it is copied into the project
        // and ducked under the voice at export. {} = choose a file, {volume} = level, {clear:true} = remove.
        const next = { ...readJSON(P.f("picks.json"), {}) };
        if (body.clear) {
          if (next.music && next.music.file) fs.rmSync(P.f(next.music.file), { force: true });
          delete next.music;
        } else if (body.volume != null && next.music) {
          next.music = { ...next.music, volume: Math.max(0.03, Math.min(1, Number(body.volume) || 0.3)) };
        } else {
          const chosen = await new Promise((resolve) => {
            const ch = spawn("osascript", ["-e", 'POSIX path of (choose file with prompt "Pick a song for your video" of type {"public.audio"})']);
            let o = "";
            ch.stdout.on("data", (d) => { o += d; });
            ch.on("error", () => resolve(""));
            ch.on("close", () => resolve(o.trim()));
          });
          if (!chosen || !fs.existsSync(chosen)) return send(res, 200, { cancelled: true });
          const ext = (path.extname(chosen) || ".mp3").toLowerCase().replace(/[^.a-z0-9]/g, "");
          if (next.music && next.music.file) fs.rmSync(P.f(next.music.file), { force: true });
          const file = `music${ext}`;
          fs.copyFileSync(chosen, P.f(file));
          next.music = { file, name: path.basename(chosen), volume: (next.music && next.music.volume) || 0.3 };
        }
        writeJSON(P.f("picks.json"), next);
        return send(res, 200, { music: next.music || null });
      }
      if (p === "/api/moments") {
        // Edit the words inside graphics: [{ id, field, value }]
        const FIELDS = ["text", "title", "label", "place", "sub", "value", "tag", "address", "labelA", "valueA", "labelB", "valueB", "change"];
        const LAYOUTS = ["float", "orbit", "backdrop", "full", "cards"];
        const file = readJSON(P.f("moments.json"), { moments: [] });
        for (const e of Array.isArray(body.edits) ? body.edits : []) {
          const m = file.moments.find((x) => x.id === e.id);
          if (m && FIELDS.includes(e.field) && typeof e.value === "string") m[e.field] = e.value.slice(0, 200);
          if (m && m.type === "photo" && e.field === "layout" && LAYOUTS.includes(e.value)) m.layout = e.value;
        }
        writeJSON(P.f("moments.json"), file);
        return send(res, 200, { ok: true });
      }
      if (p === "/api/camera") {
        // Camera on (follow and zoom) or off (original framing): re-frames from the original clips, then re-cuts.
        startJob("camera", [["reframe.mjs", body.on ? "follow" : "off"], ["render-cut.mjs"]]);
        return send(res, 200, { ok: true });
      }
      if (p === "/api/cutout") { startJob("cutout", [["cutout.mjs"]]); return send(res, 200, { ok: true }); }
      if (p === "/api/folder") {
        // The system "choose a folder" window (macOS), so the person picks where the video goes.
        const out = await new Promise((resolve) => {
          const ch = spawn("osascript", ["-e", 'POSIX path of (choose folder with prompt "Where should your video be saved?")']);
          let o = "";
          ch.stdout.on("data", (d) => { o += d; });
          ch.on("error", () => resolve(""));
          ch.on("close", () => resolve(o.trim()));
        });
        return send(res, 200, out ? { path: out.replace(/\/$/, "") } : { cancelled: true });
      }
      if (p === "/api/export") {
        // Nothing leaves the project folder until this is called from the Export button, with a folder and a name.
        const dir = String(body.dir || "");
        if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return send(res, 400, { error: "Choose a folder first." });
        const fresh = fs.existsSync(P.f("final.mp4")) && body.reuse === true;
        startJob("export", [...(fresh ? [] : [["compose.mjs"]]), ["deliver.mjs", dir, String(body.name || P.meta.name)]]);
        return send(res, 200, { ok: true });
      }
      if (p === "/api/reveal") {
        const d = readJSON(P.f("delivered.json"), null);
        if (d && fs.existsSync(d.path)) spawn("open", ["-R", d.path]);
        return send(res, 200, { ok: true });
      }
    }
    send(res, 404, { error: "not found" });
  } catch (e) {
    send(res, 500, { error: String((e && e.message) || e) });
  }
});
server.listen(PORT, "127.0.0.1", () => console.log(`Picker ready: http://localhost:${PORT}  (${P.root})`));
