# Install prompt

Send this one line to anyone with a Mac (Apple chip, M1 or newer). They paste it into
Claude Code (the Code tab in the Claude desktop app) or Codex. No GitHub account needed.

---

Install the edit-my-video skill from https://github.com/SaadM98/edit-my-video: install git or Homebrew first if they are missing, clone it to ~/Developer/edit-my-video, run `bash ~/Developer/edit-my-video/install.sh`, then tell me when it is ready.

---

That is all. `install.sh` downloads and installs everything it needs (ffmpeg, Node, the speech model, the video
renderer, sound effects) and links the skill into Claude Code and Codex. There are no questions to answer.

## Using it

Say "edit my video" and give it a clip (or several home clips, or a clip plus photos). It prepares the edit, opens
a page, and stops. You pick the kind of video, go through the steps, choose a folder and press **Export**.
Nothing is saved anywhere until you press Export.
