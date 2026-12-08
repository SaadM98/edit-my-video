#!/usr/bin/env node
// Last audio pass on a rendered video: optional music bed that ducks under the voice, then a two-pass
// loudness normalise (-14 LUFS, true peak -1.5 dBTP, the level Reels / TikTok / Shorts expect).
// The picture is copied untouched. Called by compose.mjs; can also be run by hand:
//   node finish.mjs <project> <in.mp4> <out.mp4>
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loudness } from "./audio.mjs";
import { project, readJSON, run } from "./lib.mjs";
import { swap } from "./platform.mjs";

/** Music file the person picked, if any: picks.music = { file: "music.mp3", volume: 0.3 } (file inside the project folder). */
export function musicOf(P) {
  const m = readJSON(P.f("picks.json"), {}).music;
  if (!m || !m.file || m.off) return null;
  const file = P.f(m.file);
  return fs.existsSync(file) ? { file, volume: Math.max(0.03, Math.min(1, Number(m.volume) || 0.3)) } : null;
}

export function finish(P, input, output) {
  const dur = Number(run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", input]).trim());
  const music = musicOf(P);
  const mix = P.f("mix.tmp.wav");
  try {
    if (music) {
      // Music loops to the video's length, fades in and out, and is pushed down whenever the voice (and effects) speak.
      const f = [
        `[1:a]aresample=48000,atrim=0:${dur.toFixed(3)},asetpts=PTS-STARTPTS,volume=${music.volume},afade=t=in:d=1.2,afade=t=out:st=${Math.max(0, dur - 1.6).toFixed(3)}:d=1.6[m]`,
        `[0:a]aresample=48000,asplit=2[v][k]`,
        `[m][k]sidechaincompress=threshold=0.03:ratio=9:attack=15:release=450:makeup=1[md]`,
        `[v][md]amix=inputs=2:duration=first:normalize=0[mix]`,
      ].join(";");
      run("ffmpeg", ["-v", "error", "-y", "-i", input, "-stream_loop", "-1", "-i", music.file, "-filter_complex", f, "-map", "[mix]", "-ac", "2", "-ar", "48000", mix]);
    } else {
      run("ffmpeg", ["-v", "error", "-y", "-i", input, "-vn", "-ac", "2", "-ar", "48000", mix]);
    }
    const m = loudness(mix).raw;
    // Gain to exactly -14 LUFS (never more than +6 dB), then a limiter just under the -1.5 dBTP ceiling. loudnorm alone
    // cannot lift a mix whose peaks already touch the ceiling (it stayed at -16 LUFS with music), a limiter can.
    const measured = Number(m.input_i); // "-inf" when there is no sound at all (silent walk-through, effects off): nothing to level
    const gain = Number.isFinite(measured) ? Math.max(-12, Math.min(6, -14 - measured)) : 0;
    const af = `volume=${gain.toFixed(2)}dB,alimiter=limit=0.79:attack=5:release=80:level=disabled,aresample=48000`;
    const partial = output.replace(/\.mp4$/, ".finish.tmp.mp4"); // never the same name as the input (compose passes final.partial.mp4)
    run("ffmpeg", ["-v", "error", "-y", "-i", input, "-i", mix, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-af", af,
      "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", partial]);
    swap(partial, output);
  } finally {
    fs.rmSync(mix, { force: true });
  }
  return { music: Boolean(music) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, input, output] = process.argv.slice(2);
  if (!input || !output) throw new Error("Usage: finish.mjs <project> <in.mp4> <out.mp4>");
  const r = finish(project(dir), path.resolve(input), path.resolve(output));
  console.log(`${output}  (loudness set to -14 LUFS${r.music ? ", music added" : ""})`);
}
