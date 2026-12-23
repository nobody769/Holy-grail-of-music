@echo off
rem Downloads every song in the Holy Grail of Music into one zip next to this file.
cd /d "%~dp0"
set "PATH=%USERPROFILE%\.local\bin;%PATH%"
where uv >nul 2>nul || powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://astral.sh/uv/install.ps1 | iex"
uv run --refresh https://nobody769.github.io/Holy-grail-of-music/download_zip.py
pause
