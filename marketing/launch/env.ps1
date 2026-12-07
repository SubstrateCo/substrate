# Dot-source this before cargo commands on Windows:  . .\env.ps1
# fframes links a prebuilt FFmpeg 9 shared build and needs LLVM for bindgen.
$fframesHome = Join-Path $env:LOCALAPPDATA 'fframes'
$env:FFMPEG_DIR = Join-Path $fframesHome 'ffmpeg-n9.1-latest-win64-gpl-shared-9.1'
$env:LIBCLANG_PATH = 'C:\Program Files\LLVM\bin'
# Keep build output out of the OneDrive-synced project folder.
$env:CARGO_TARGET_DIR = Join-Path $fframesHome 'target-launch'
if ($env:PATH -notlike "*$env:FFMPEG_DIR\bin*") { $env:PATH = "$env:FFMPEG_DIR\bin;$env:PATH" }
