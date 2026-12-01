# Install prompt (paste into Claude Code)

Send everything below the line to anyone with a Mac (Apple chip, M1 or newer). They paste it into
Claude Code (the Code tab in the Claude desktop app) or Codex (ChatGPT's coding app). No GitHub account needed.

---

Please install the edit-my-video skill on this Mac:

1. If `git` isn't available, run `xcode-select --install` and let me click Install, then continue.
2. If Homebrew isn't installed, install it from https://brew.sh (I'll type my Mac password myself).
3. Download the skill: `git clone https://github.com/SaadM98/edit-my-video.git ~/Developer/edit-my-video`
   (if that folder already exists, run `git -C ~/Developer/edit-my-video pull` instead).
4. Run the installer and show me any warnings: `bash ~/Developer/edit-my-video/install.sh`
5. When it's ready, ask me for my name, title, brokerage, phone, website and brand colour, and
   save them to `~/.config/edit-my-video/brand.json` as the skill describes.

After this I'll edit videos by saying "edit this video: <path to my clip>". The skill updates
itself every time I use it.
