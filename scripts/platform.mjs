// Everything that differs between macOS and Windows lives here.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const isWin = process.platform === "win32";
const isMac = process.platform === "darwin";
const here = (name) => fileURLToPath(new URL(name, import.meta.url));
export const CACHE_DIR = path.join(os.homedir(), ".cache", "edit-my-video");

/** The Python installed by install.ps1 / install.sh for computers without an Apple chip. */
export function venvPython() {
  const root = path.join(os.homedir(), ".venvs", "edit-my-video");
  return isWin ? path.join(root, "Scripts", "python.exe") : path.join(root, "bin", "python");
}

/** Agent shells often miss freshly installed tools; add the usual places ourselves. */
export function extendPath() {
  const extra = isWin
    ? [
      path.dirname(process.execPath),
      path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Microsoft", "WinGet", "Links"),
    ]
    : ["/opt/homebrew/bin", "/usr/local/bin"];
  const current = (process.env.PATH || "").split(path.delimiter);
  process.env.PATH = [...new Set([...extra, ...current])].filter(Boolean).join(path.delimiter);
}

/** Put a finished file in place. Windows will not rename over a file the page still has open: remove it first. */
export function swap(from, to) {
  if (isWin) fs.rmSync(to, { force: true, maxRetries: 10, retryDelay: 200 });
  fs.renameSync(from, to);
}

export const has = (cmd) => spawnSync(isWin ? "where" : "which", [cmd], { stdio: "ignore" }).status === 0;

/** Windows limits a command line to 32k characters: hand long ffmpeg filters over in a file (ffmpeg 7+). */
export function shortenFfmpegArgs(args, limit = 8000) {
  const files = [];
  const out = [...args];
  for (let i = 0; i < out.length - 1; i++) {
    if (!["-filter_complex", "-vf"].includes(out[i]) || out[i + 1].length <= limit) continue;
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "emv-filter-")), "filter.txt");
    fs.writeFileSync(file, out[i + 1]);
    out[i] = out[i] === "-vf" ? "-/filter:v" : "-/filter_complex";
    out[i + 1] = file;
    files.push(file);
  }
  return { args: out, cleanup: () => files.forEach((f) => fs.rmSync(path.dirname(f), { recursive: true, force: true })) };
}

let detector;
/** Face finder: Apple Vision on a Mac, OpenCV elsewhere. null when neither is available. */
function faceDetector() {
  if (detector !== undefined) return detector;
  if (isMac) {
    const bin = path.join(CACHE_DIR, "detect");
    if (!fs.existsSync(bin)) { // first use on this computer
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      spawnSync("swiftc", ["-O", here("./detect.swift"), "-o", bin], { stdio: "ignore" });
    }
    detector = fs.existsSync(bin) ? { cmd: bin, args: [] } : null;
  } else {
    const py = venvPython();
    const ready = fs.existsSync(py) && spawnSync(py, [here("./detect.py"), "--check"], { stdio: "ignore", windowsHide: true }).status === 0;
    detector = ready ? { cmd: py, args: [here("./detect.py")] } : null;
  }
  if (!detector) console.warn("WARNING: face detection is not available, so captions may cover the face. Run the installer again.");
  return detector;
}

/** One output line per picture ("name F[x,y,w,h] ..."), or null when there is no detector. */
export function detectFaces(images) {
  const d = faceDetector();
  if (!d) return null;
  let out = "";
  for (let i = 0; i < images.length; i += 100) { // in batches: long videos have hundreds of frames
    const r = spawnSync(d.cmd, [...d.args, ...images.slice(i, i + 100)], { encoding: "utf8", maxBuffer: 1 << 26, windowsHide: true });
    if (r.status !== 0) {
      console.warn(`WARNING: face detection failed: ${(r.stderr || r.error?.message || "").trim().split("\n").pop()}`);
      return null;
    }
    out += r.stdout;
  }
  return out;
}

/** HEIC photos from iPhones to JPEG, at most 1600 px. Returns false when this computer has no converter. */
export function convertHeic(from, to) {
  const [cmd, args] = isMac
    ? ["/usr/bin/sips", ["-s", "format", "jpeg", "-Z", "1600", from, "--out", to]]
    : [venvPython(), [here("./heic.py"), from, to]];
  return fs.existsSync(cmd) && spawnSync(cmd, args, { stdio: "ignore" }).status === 0;
}

const powershell = (script) => ["powershell.exe", ["-NoProfile", "-STA", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass", "-Command",
  "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; " +
  "$top = New-Object System.Windows.Forms.Form -Property @{TopMost=$true}; " + script]];

/** The command that shows the system's own "choose" window and prints the chosen path. */
export function dialogCommand(kind) {
  if (isWin) {
    return kind === "folder"
      ? powershell("$d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = 'Where should your video be saved?'; " +
        "if ($d.ShowDialog($top) -eq 'OK') { $d.SelectedPath }")
      : powershell("$d = New-Object System.Windows.Forms.OpenFileDialog; $d.Title = 'Pick a song for your video'; " +
        "$d.Filter = 'Audio|*.mp3;*.m4a;*.wav;*.aac;*.flac;*.ogg;*.wma'; if ($d.ShowDialog($top) -eq 'OK') { $d.FileName }");
  }
  return ["osascript", ["-e", kind === "folder"
    ? 'POSIX path of (choose folder with prompt "Where should your video be saved?")'
    : 'POSIX path of (choose file with prompt "Pick a song for your video" of type {"public.audio"})']];
}

/** Resolves to the chosen path, or "" when cancelled. */
export function choose(kind) {
  return new Promise((resolve) => {
    const ch = spawn(...dialogCommand(kind));
    let out = "";
    ch.stdout.setEncoding("utf8");
    ch.stdout.on("data", (d) => { out += d; });
    ch.on("error", () => resolve(""));
    ch.on("close", () => resolve(out.trim().replace(/(?<=[^:\\/])[\\/]$/, "")));
  });
}

export function openUrl(url) {
  if (isMac) spawnSync("open", [url]);
  else if (isWin) spawnSync("rundll32", ["url.dll,FileProtocolHandler", url]);
}

/** Show a file selected in Finder / File Explorer. */
export function reveal(file) {
  if (isMac) spawn("open", ["-R", file]);
  else if (isWin) spawn("explorer.exe", [`/select,"${file}"`], { windowsVerbatimArguments: true });
}
