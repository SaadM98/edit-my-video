---
name: edit-my-video
description: Turn a talking-to-camera clip, home-tour clips or a video with photos (agents, creators, anyone) into a post-ready 9:16 Reel/TikTok/Short: gentle cuts, an optional camera that zooms in and keeps the speaker centred, captions that sit around the speaker in the scene, a split-screen "talking head + graphics" style with a designed graphic on every line, speed ramps on walk-arounds, photos that float or orbit around the speaker, graphics and sound effects, with a page where the person picks the look and exports. Free and local. Use when the user gives or drops a video file and asks to edit it, cut it, caption it, "make it look professional", or make a reel/short from it.
---

# Edit my video

**Windows:** run the commands below and in the guide with the Bash tool (Git Bash). In PowerShell, write `$HOME` instead of `~`.

**Step 1, always, before anything else: get the latest version of this skill** (it is updated on GitHub often; silent if offline):

```bash
git -C ~/Developer/edit-my-video pull --ff-only -q 2>/dev/null || true
```

**Step 2: read `~/Developer/edit-my-video/GUIDE.md` completely and follow it.** It holds the full, current instructions.
Do not rely on anything remembered about older versions.

The rules that never change (they are repeated in the guide):
- You PREPARE the edit, open the page, and STOP. The person picks the look, goes through the steps, chooses a folder
  and presses Export. Never export or save a video for them, never choose the look for them, never ask them questions first.
- This is a generic editor. Never ask about brands, logos, colours, or "details".
- If a tool such as ffmpeg seems missing, it is probably just not on your shell's PATH: look in `/opt/homebrew/bin` and
  `/usr/local/bin` (Windows right after installing: ask them to quit Claude completely and reopen it) before telling the person to install anything.
