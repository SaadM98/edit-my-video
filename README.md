# edit-my-video

Free, local AI editor that turns a talking-to-camera clip, a set of home-tour clips, or a clip plus photos into a
post-ready 9:16 video (Reels, TikTok, Shorts). A camera that zooms in and follows the speaker, captions that sit
around them in the scene, photos that float or orbit around them, speed ramps on walk-arounds, graphics and sound
effects. Claude Code or Codex prepares it; you pick the look and export on a local page.

Your video never leaves your computer. The only cost is your Claude subscription.

## Install

Works on Windows 10/11 and on Macs (Apple chip or Intel). Paste the line for your computer into Claude Code (the **Code**
tab in the Claude desktop app) or Codex. A normal Claude chat cannot install it.

**Windows**

> Install the edit-my-video skill from https://github.com/SaadM98/edit-my-video on this Windows computer: if git is missing run `winget install --id Git.Git -e --source winget`, clone it to Developer\edit-my-video in my home folder, run `powershell -ExecutionPolicy Bypass -File "$HOME\Developer\edit-my-video\install.ps1"` in PowerShell, then tell me when it is ready and to quit and reopen Claude.

**Mac**

> Install the edit-my-video skill from https://github.com/SaadM98/edit-my-video: install git or Homebrew first if they are missing, clone it to ~/Developer/edit-my-video, run `bash ~/Developer/edit-my-video/install.sh`, then tell me when it is ready.

The installer does everything (ffmpeg, Node, speech-to-text, the video renderer, sound effects) and is safe to re-run.
The first install downloads a few gigabytes (mostly the speech model), so use good Wi-Fi and have 8 GB of free space.
On a Mac without `git`, run `xcode-select --install` first. Updates arrive automatically: the skill pulls the latest
version each time a video is edited.

Without an Apple chip everything still runs on your own computer, but slower (cutting out the speaker is the slow part),
using the same speech model as an Apple-chip Mac.

## Use

Say "edit my video" and give it a clip, several home clips, or a clip plus photos. A page opens:

1. **Style:** pick the kind of video (talking head, talking head + photos, home tour, you + home clips), then one of seven styles that decide how it comes out: Talking head + graphics (you underneath, a motion graphic on every line, made in the style of entries you star in the Motion library), Simple & clean (captions only), Bold & loud (big words, shakes, full-screen moments, stamps), Numbers & market (figures count up), Listing showcase (your photos + price graphics), Luxury & cinematic (serif, film colours, photos as a backdrop), Home tour (room names, whips).
2. **Cuts, Text, Captions, Extras:** go through the steps; the preview is exactly what gets rendered. Extras holds the colour look, transitions, sound effects and optional music.
3. **Export:** choose a folder, name the file, press Export. Nothing is saved before that.

## Motion library

The **Talking head + graphics** style makes each graphic from a different look in your motion library (the examples at
prompt-motion.com). It is set up on first use: the list is fetched and a starting set of looks is suggested. Click
**Motion library** at the top of the editor page to star the ones you want or remove the ones you do not. After your first
video, press **Like** or **Don't use** under each graphic in the Extras step; later videos follow those choices. Browsing and
building graphics needs internet; your video is never sent anywhere. The examples belong to their creators and are not
included in this repository.

## How it works

| Step | Script | What it does |
|---|---|---|
| 1 | `scripts/new.mjs` | project folder in `Movies/Video Edits/<name>` (Windows: `Videos/Video Edits/<name>`) |
| 2 | `scripts/transcribe.mjs` | words + exact timing (Parakeet on every computer), flags hidden ums from the audio level |
| 3 | `scripts/plan.mjs` | cut list: pauses, ums, dead air, spoken "cut that" markers; retake hints; `--cut wA-wB` |
| 4 | `scripts/render-cut.mjs` | tightened, colour-graded, loudness-normalised `cut.mp4` (frame-accurate joins, 30 ms fades) |
| 5 | `scripts/cutout.mjs` | speaker cutout (`subject.webm`) + where the speaker and their head sit (`framing.json`; captions are kept off the face using it) |
| 6 | `picker/server.mjs` | the page: format, cuts, caption looks, graphics, photo layouts, export |
| 3b | `scripts/takes.mjs` | groups repeated attempts of the same line and keeps the best (finished, full, no stumbles, later); `--apply` cuts the sure ones |
| 7 | `scripts/compose.mjs` + `deliver.mjs` | only when the person presses Export: sound effects levelled against the measured voice, HyperFrames render, then `finish.mjs` (optional music that ducks under the voice, loudness −14 LUFS) and `qa.mjs` (quality check shown on the page), copied to the folder they chose |

`engine/captions.js`, `engine/graphics.js`, `engine/reel.js` and `engine/scene.js` are shared by the preview page and
the final render, so what you pick is exactly what renders. `engine/feel.js` holds the styles' recipes (what each adds from the spoken words; it only ever replaces graphics it added itself).

## Licences

Code: MIT. Fonts (Montserrat, Anton, Inter, Playfair Display): SIL OFL 1.1. GSAP: GreenSock
standard no-charge licence. HyperFrames: Apache-2.0. Sound effects: Pixabay Content Licence
(not redistributed here; read from the local HyperFrames install).

Ideas credited to [kurbaitaev/ghost-editor](https://github.com/kurbaitaev/ghost-editor) (MIT): scoring the takes of a
retaken line, levelling sound effects against the speaker's measured voice, ducked music, and a numeric QA check of the
finished video. The code here is written for this project's own pipeline.

## For whoever changes this skill
Run `node --test tests/*.test.mjs` before committing (style recipes, transitions, take picking).

Everyone's copy updates itself: `SKILL.md` is a tiny stub that runs `git pull` and then reads `GUIDE.md`. So:

- Put instructions in `GUIDE.md`, never in `SKILL.md`. Keep `SKILL.md` as small and stable as possible: a change to it only
  reaches people on their *next* run, while a change to `GUIDE.md`, `scripts/`, `engine/` or `picker/` reaches them on the
  very run after the pull.
- A change reaches people only after `git push origin main`. Their copy must be a git clone at `~/Developer/edit-my-video`
  (what the install message does). Sandboxes that block `git pull` need the install message run again once.
