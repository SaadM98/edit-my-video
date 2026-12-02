# edit-my-video

Free, local AI editor that turns a talking-to-camera clip, a set of home-tour clips, or a clip plus photos into a
post-ready 9:16 video (Reels, TikTok, Shorts). A camera that zooms in and follows the speaker, captions that sit
around them in the scene, photos that float or orbit around them, speed ramps on walk-arounds, graphics and sound
effects. Claude Code or Codex prepares it; you pick the look and export on a local page.

Nothing leaves your computer. The only cost is your Claude subscription.

## Install (Mac with Apple Silicon)

Paste this into Claude Code or Codex:

> Install the edit-my-video skill from https://github.com/SaadM98/edit-my-video: install git or Homebrew first if they are missing, clone it to ~/Developer/edit-my-video, run `bash ~/Developer/edit-my-video/install.sh`, then tell me when it is ready.

`install.sh` does everything (ffmpeg, Node, speech-to-text, the video renderer, sound effects) and is safe to re-run.
If `git` is missing run `xcode-select --install` first. Updates arrive automatically: the skill pulls the latest
version each time a video is edited.

## Use

Say "edit my video" and give it a clip, several home clips, or a clip plus photos. A page opens:

1. **Style:** pick the kind of video from four pictures (talking head, talking head + photos, home tour, you + home clips).
2. **Cuts, Text, Captions, Extras:** go through the steps; the preview is exactly what gets rendered.
3. **Export:** choose a folder, name the file, press Export. Nothing is saved before that.

## How it works

| Step | Script | What it does |
|---|---|---|
| 1 | `scripts/new.mjs` | project folder in `~/Movies/Video Edits/<name>` |
| 2 | `scripts/transcribe.mjs` | words + exact timing (Parakeet, 30 s chunks), flags hidden ums from the audio level |
| 3 | `scripts/plan.mjs` | cut list: pauses, ums, dead air, spoken "cut that" markers; retake hints; `--cut wA-wB` |
| 4 | `scripts/render-cut.mjs` | tightened, colour-graded, loudness-normalised `cut.mp4` (frame-accurate joins, 30 ms fades) |
| 5 | `scripts/cutout.mjs` | speaker cutout (`subject.webm`) + where the speaker sits (`framing.json`) |
| 6 | `picker/server.mjs` | the page: format, cuts, caption looks, graphics, photo layouts, export |
| 7 | `scripts/compose.mjs` + `deliver.mjs` | only when the person presses Export: HyperFrames render → `final.mp4`, copied to the folder they chose |

`engine/captions.js`, `engine/graphics.js` and `engine/scene.js` are shared by the preview page and
the final render, so what you pick is exactly what renders.

## Licences

Code: MIT. Fonts (Montserrat, Anton, Inter, Playfair Display): SIL OFL 1.1. GSAP: GreenSock
standard no-charge licence. HyperFrames: Apache-2.0. Sound effects: Pixabay Content Licence
(not redistributed here; read from the local HyperFrames install).

## For whoever changes this skill

Everyone's copy updates itself: `SKILL.md` is a tiny stub that runs `git pull` and then reads `GUIDE.md`. So:

- Put instructions in `GUIDE.md`, never in `SKILL.md`. Keep `SKILL.md` as small and stable as possible: a change to it only
  reaches people on their *next* run, while a change to `GUIDE.md`, `scripts/`, `engine/` or `picker/` reaches them on the
  very run after the pull.
- A change reaches people only after `git push origin main`. Their copy must be a git clone at `~/Developer/edit-my-video`
  (what the install message does). Sandboxes that block `git pull` need the install message run again once.
