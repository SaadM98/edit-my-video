# Install prompt (paste into Claude Code)

Send this to someone you've given access to the private GitHub repo. They paste it into Claude Code
(the Code tab in the Claude desktop app, or `claude` in Terminal) on their Mac.

---

Please install my video editing skill on this Mac:

1. Make sure the GitHub CLI is installed and logged in (`brew install gh`, then `gh auth login` —
   let me do the browser login myself). The repo is private, so my account needs access to it.
2. Clone it: `gh repo clone REPLACE_OWNER/edit-my-video ~/Developer/edit-my-video`
   (if that folder already exists, just run `git -C ~/Developer/edit-my-video pull`).
3. Run the installer and show me any warnings: `bash ~/Developer/edit-my-video/install.sh`
4. Tell me when it's ready. Then ask me for my name, title, brokerage, phone, website and brand
   colour, and save them to `~/.config/edit-my-video/brand.json` as described in the skill.

After this I'll edit videos by saying "edit this video: <path>". The skill updates itself from
GitHub every time I use it.
