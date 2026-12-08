#!/usr/bin/env bash
# edit-my-video installer for macOS (Apple chip or Intel). Safe to re-run. Windows: install.ps1
#   bash ~/Developer/edit-my-video/install.sh
set -euo pipefail
T="$(cd "$(dirname "$0")" && pwd)"
ok() { printf "  \033[32m✓\033[0m %s\n" "$1"; }
step() { printf "\n\033[1m%s\033[0m\n" "$1"; }

step "1/6 Checking this Mac"
[ "$(uname)" = "Darwin" ] || { echo "This installer is for macOS. On Windows run install.ps1."; exit 1; }
# hw.optional.arm64 stays 1 even in a shell running under Rosetta.
APPLE=0; [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = "1" ] && APPLE=1
FREE_GB=$(df -g "$HOME" | awk 'NR==2{print $4}')
[ "$FREE_GB" -ge 8 ] || echo "  ! Only ${FREE_GB} GB free. Rendering videos needs about 3–5 GB free; clear space first."
ok "macOS on $([ $APPLE = 1 ] && echo "Apple silicon" || echo Intel), ${FREE_GB} GB free"

step "2/6 Homebrew tools (ffmpeg, Node, uv)"
# Some shells (agent sandboxes) do not have Homebrew on PATH even when it is installed.
for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && eval "$("$b" shellenv)"; done
if ! command -v brew >/dev/null; then
  echo "  Homebrew is missing; installing it (your Mac password may be asked once)…"
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" || { echo "Homebrew could not be installed. Install it from https://brew.sh then run this again."; exit 1; }
  for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && eval "$("$b" shellenv)"; done
fi
for p in ffmpeg node uv; do
  if brew list --versions "$p" >/dev/null 2>&1; then ok "$p"; else brew install "$p"; fi
done

step "3/6 Speech-to-text (runs on this Mac)"
if [ $APPLE = 1 ]; then
  if [ -x "$HOME/.venvs/parakeet/bin/parakeet-mlx" ]; then ok "Parakeet already installed"
  else
    uv venv "$HOME/.venvs/parakeet" -q
    VIRTUAL_ENV="$HOME/.venvs/parakeet" uv pip install -q parakeet-mlx
    ok "Parakeet installed"
  fi
else
  VENV="$HOME/.venvs/edit-my-video"
  [ -x "$VENV/bin/python" ] || uv venv --python 3.11 "$VENV" -q
  # Ready-built packages only: newer releases that dropped Intel Macs are skipped instead of compiled.
  uv pip install -q --python "$VENV/bin/python" --only-binary :all: "onnx-asr[cpu,hub]==0.12.0"
  "$VENV/bin/python" "$T/scripts/transcribe.py" --download
  ok "Parakeet installed"
fi

step "4/6 Video renderer (HyperFrames) and sound effects"
mkdir -p "$HOME/.cache/edit-my-video"
( cd "$HOME/.cache/edit-my-video" && PATH="/opt/homebrew/bin:$PATH" npx -y hyperframes@0.9.64 --version >/dev/null ) && ok "HyperFrames renderer ready"
if [ ! -d "$HOME/.claude/skills/media-use/audio/assets/sfx" ] && [ ! -d "$HOME/.agents/skills/media-use/audio/assets/sfx" ]; then
  ( cd "$HOME/.cache/edit-my-video" && PATH="/opt/homebrew/bin:$PATH" npx -y skills add heygen-com/hyperframes --skill media-use -y >/dev/null 2>&1 ) \
    && ok "Sound effects installed" || echo "  ! Sound effects not installed (videos still work, just without whooshes/pops)."
else ok "Sound effects found"; fi

step "5/6 Registering the skill with Claude Code and Codex"
mkdir -p "$HOME/.claude/skills"
ln -sfn "$T" "$HOME/.claude/skills/edit-my-video"
mkdir -p "$HOME/.codex/skills"
ln -sfn "$T" "$HOME/.codex/skills/edit-my-video"
mkdir -p "$HOME/.config/edit-my-video" "$HOME/Movies/Video Edits"
ok "Skill linked for Claude Code (~/.claude/skills) and Codex (~/.codex/skills)"

step "6/6 Quick self-test"
PATH="/opt/homebrew/bin:$PATH" node "$T/scripts/selftest.mjs"

printf "\n\033[1mDone.\033[0m Open Claude Code or Codex and say: \"edit my video\" with your clip.\n"
printf "A page opens: pick the kind of video, go through the steps, choose where to save, press Export.\n"
printf "Updates: the skill pulls the latest version automatically each time you edit.\n"
