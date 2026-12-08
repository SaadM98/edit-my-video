# Install prompt

Send the line for their computer. They paste it into Claude Code (the Code tab in the Claude desktop app) or Codex.
No GitHub account needed. A normal Claude chat cannot install it.

## Windows

---

Install the edit-my-video skill from https://github.com/SaadM98/edit-my-video on this Windows computer: if git is missing run `winget install --id Git.Git -e --source winget`, clone it to Developer\edit-my-video in my home folder, run `powershell -ExecutionPolicy Bypass -File "$HOME\Developer\edit-my-video\install.ps1"` in PowerShell, then tell me when it is ready and to quit and reopen Claude.

---

## Mac (Apple chip or Intel)

---

Install the edit-my-video skill from https://github.com/SaadM98/edit-my-video: install git or Homebrew first if they are missing, clone it to ~/Developer/edit-my-video, run `bash ~/Developer/edit-my-video/install.sh`, then tell me when it is ready.

---

That is all. The installer downloads and installs everything it needs (ffmpeg, Node, the speech model, the video
renderer, sound effects) and links the skill into Claude Code and Codex. There are no questions to answer; Windows may
ask for permission while installing tools.

## Using it

Say "edit my video" and give it a clip (or several home clips, or a clip plus photos). It prepares the edit, opens
a page, and stops. You pick the kind of video, go through the steps, choose a folder and press **Export**.
Nothing is saved anywhere until you press Export.
