# edit-my-video installer for Windows 10/11. Safe to re-run. Mac: install.sh
#   powershell -ExecutionPolicy Bypass -File "$HOME\Developer\edit-my-video\install.ps1"
# Keep this file plain ASCII: Windows PowerShell 5 misreads anything else.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$T = $PSScriptRoot
$Cache = Join-Path $HOME ".cache\edit-my-video"
$Venv = Join-Path $HOME ".venvs\edit-my-video"
$Python = Join-Path $Venv "Scripts\python.exe"

function Step($text) { Write-Host "`n$text" -ForegroundColor White }
function Ok($text) { Write-Host "  OK  $text" -ForegroundColor Green }
function Check($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed (code $LASTEXITCODE). Run the installer again." } }
function Update-SessionPath {
  # Tools installed a moment ago are on the saved PATH but not yet in this window's.
  $saved = @([Environment]::GetEnvironmentVariable("Path", "Machine"), [Environment]::GetEnvironmentVariable("Path", "User"))
  # No duplicates: cmd.exe silently ignores a PATH longer than 8191 characters.
  $env:Path = ((@($env:Path) + $saved) -split ";" | Where-Object { $_ } | Select-Object -Unique) -join ";"
}
function Install-Tool($command, $id) {
  if (Get-Command $command -ErrorAction SilentlyContinue) { Ok $command; return }
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    throw "Windows 'winget' is missing. Install 'App Installer' from the Microsoft Store, then run this again."
  }
  Write-Host "  installing $id (Windows may ask for permission)..."
  winget install --id $id -e --source winget --silent --accept-package-agreements --accept-source-agreements
  Update-SessionPath
  if (-not (Get-Command $command -ErrorAction SilentlyContinue)) {
    throw "$id was installed but '$command' is not found yet. Close this window, open a new one and run the installer again."
  }
  Ok $command
}

Step "1/6 Checking this computer"
Update-SessionPath
$free = [math]::Floor((Get-PSDrive ($HOME.Substring(0, 1))).Free / 1GB)
if ($free -lt 8) { Write-Host "  !  Only $free GB free. Rendering videos needs about 3-5 GB; clear space first." }
Ok "Windows, $free GB free"

Step "2/6 Tools (Git, Node, ffmpeg, uv)"
Install-Tool "git" "Git.Git"
Install-Tool "node" "OpenJS.NodeJS.LTS"
function Test-OldNode { [int](((node -v) -replace "^v", "").Split(".")[0]) -lt 22 }
if (Test-OldNode) {
  winget upgrade --id OpenJS.NodeJS.LTS -e --source winget --silent --accept-package-agreements --accept-source-agreements
  Update-SessionPath
}
if (Test-OldNode) { throw "An old Node.js is in the way: $((Get-Command node).Source). Uninstall it, then run this installer again." }
Install-Tool "ffmpeg" "Gyan.FFmpeg"
Install-Tool "uv" "astral-sh.uv"
# Needed by the speech and face tools; does nothing when it is already there.
if (Get-Command winget -ErrorAction SilentlyContinue) {
  winget install --id Microsoft.VCRedist.2015+.x64 -e --source winget --silent --accept-package-agreements --accept-source-agreements | Out-Null
}

Step "3/6 Speech-to-text and face detection (they run on this computer)"
New-Item -ItemType Directory -Force $Cache | Out-Null
if (-not (Test-Path $Python)) { uv venv --python cpython-3.12-windows-x86_64-none $Venv -q; Check "Creating the Python folder" }
# onnxruntime-directml also lets the cut-out use the graphics chip.
uv pip install -q --python $Python "onnx-asr[hub]==0.12.0" onnxruntime-directml opencv-python-headless pillow-heif
Check "Installing speech-to-text"
& $Python (Join-Path $T "scripts\transcribe.py") --download
Check "Downloading the speech model"
# Face and body finders from OpenCV's own collection (MIT / Apache-2.0), checked against their published fingerprints.
function Get-Model($folder, $name, $hash) {
  $file = Join-Path $Cache $name
  if ((Test-Path $file) -and (Get-FileHash $file -Algorithm SHA256).Hash -eq $hash) { return }
  Invoke-WebRequest -UseBasicParsing -OutFile $file "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/$folder/$name"
  if ((Get-FileHash $file -Algorithm SHA256).Hash -ne $hash) { Remove-Item $file; throw "$name did not download correctly. Run the installer again." }
}
Get-Model "face_detection_yunet" "face_detection_yunet_2023mar.onnx" "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"
Get-Model "object_detection_yolox" "object_detection_yolox_2022nov.onnx" "c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063"
# The speaker cut-out model (the same file the renderer uses), for the graphics chip.
$U2 = Join-Path $Cache "u2net_human_seg.onnx"
$U2Hash = "01eb6a29a5c4d8edb30b56adad9bb3a2a0535338e480724a213e0acfd2d1c73c"
if (-not (Test-Path $U2) -or (Get-FileHash $U2 -Algorithm SHA256).Hash -ne $U2Hash) {
  Invoke-WebRequest -UseBasicParsing -OutFile $U2 "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net_human_seg.onnx"
  if ((Get-FileHash $U2 -Algorithm SHA256).Hash -ne $U2Hash) { Remove-Item $U2; throw "The cut-out model did not download correctly. Run the installer again." }
}
Ok "Speech-to-text and face detection installed"

Step "4/6 Video renderer (HyperFrames) and sound effects"
Push-Location $Cache
try {
  cmd /c "npx -y hyperframes@0.9.64 --version >NUL"
  Check "Installing the video renderer"
  cmd /c "npx -y hyperframes@0.9.64 browser ensure"
  Check "Installing the renderer's browser"
  Ok "HyperFrames renderer ready"
  $sfx = "skills\media-use\audio\assets\sfx"
  if (-not (Test-Path (Join-Path $HOME ".claude\$sfx")) -and -not (Test-Path (Join-Path $HOME ".agents\$sfx"))) {
    cmd /c "npx -y skills add heygen-com/hyperframes --skill media-use -y >NUL 2>&1"
    if ($LASTEXITCODE -eq 0) { Ok "Sound effects installed" }
    else { Write-Host "  !  Sound effects not installed (videos still work, just without whooshes/pops)." }
  } else { Ok "Sound effects found" }
} finally { Pop-Location }

Step "5/6 Registering the skill with Claude Code and Codex"
foreach ($dir in ".claude\skills", ".codex\skills") {
  $parent = Join-Path $HOME $dir
  New-Item -ItemType Directory -Force $parent | Out-Null
  $link = Join-Path $parent "edit-my-video"
  $old = Get-Item $link -Force -ErrorAction SilentlyContinue
  if ($old -and $old.LinkType) { $old.Delete() }
  elseif ($old) { Write-Host "  !  $link already exists as a real folder; leaving it as it is."; continue }
  # A junction needs no administrator rights.
  New-Item -ItemType Junction -Path $link -Target $T | Out-Null
}
New-Item -ItemType Directory -Force (Join-Path $HOME ".config\edit-my-video"), (Join-Path $HOME "Videos\Video Edits") | Out-Null
Ok "Skill linked for Claude Code and Codex"

Step "6/6 Quick self-test"
node (Join-Path $T "scripts\selftest.mjs")
Check "The self-test"

Write-Host "`nDone. IMPORTANT: quit Claude completely (also from the icons near the clock) and open it again." -ForegroundColor Yellow
Write-Host "Then say: `"edit my video`" with your clip."
Write-Host "A page opens: pick the kind of video, go through the steps, choose where to save, press Export."
Write-Host "Updates: the skill pulls the latest version automatically each time you edit."
