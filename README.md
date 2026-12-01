# edit-my-video

Free, local AI editor for talking-to-camera clips (made for real estate agents' Reels).
Drop in a 15 s – 2 min clip → pauses, ums and retakes cut → captions, motion graphics,
a camera that zooms in and follows the speaker, captions that sit around the speaker in the scene,
speed ramps on silent walk-arounds, listing photos that float, orbit or fill the screen around the agent
(never cutting away), punch-in zooms and sound effects → a post-ready 1080×1920 MP4. Claude Code drives it
(see `SKILL.md`); you pick the looks on a local preview page.

Nothing leaves your computer. The only cost is your Claude subscription.

## Install (Mac with Apple Silicon)

Steps for the AI agent (Claude Code or Codex) doing the install:

1. If `git` is missing, run `xcode-select --install` and ask the person to click Install.
2. If Homebrew is missing, install it from https://brew.sh; the person types their Mac password themselves.
3. `git clone https://github.com/SaadM98/edit-my-video.git ~/Developer/edit-my-video`
   (already there? `git -C ~/Developer/edit-my-video pull`).
4. `bash ~/Developer/edit-my-video/install.sh` and report any warnings.
5. Ask for name, title, brokerage, phone, website and brand colour; save them to
   `~/.config/edit-my-video/brand.json` as `{"name":"","title":"","brokerage":"","phone":"","website":"","accent":"#FF7A3D"}`.

Updates arrive automatically: the skill runs `git pull` each time a video is edited.

## Use

Open Claude Code or Codex and say: "edit this video: ~/Desktop/clip.mov". Claude follows `SKILL.md`.

## How it works

| Step | Script | What it does |
|---|---|---|
| 1 | `scripts/new.mjs` | project folder in `~/Movies/Video Edits/<name>` |
| 2 | `scripts/transcribe.mjs` | words + exact timing (Parakeet, 30 s chunks), flags hidden ums from the audio level |
| 3 | `scripts/plan.mjs` | cut list: pauses, ums, dead air, spoken "cut that" markers; retake hints; `--cut wA-wB` |
| 4 | `scripts/render-cut.mjs` | tightened, colour-graded, loudness-normalised `cut.mp4` (frame-accurate joins, 30 ms fades) |
| 5 | `scripts/cutout.mjs` | speaker cutout (`subject.webm`) + where the speaker sits (`framing.json`) |
| 6 | `picker/server.mjs` | the pick page: cuts, 5 caption looks, graphics themes, export |
| 7 | `scripts/compose.mjs` | HyperFrames composition → `final.mp4` |

`engine/captions.js`, `engine/graphics.js` and `engine/scene.js` are shared by the preview page and
the final render, so what you pick is exactly what renders.

## Licences

Code: MIT. Fonts (Montserrat, Anton, Inter, Playfair Display): SIL OFL 1.1. GSAP: GreenSock
standard no-charge licence. HyperFrames: Apache-2.0. Sound effects: Pixabay Content Licence
(not redistributed here; read from the local HyperFrames install).
