#!/usr/bin/env bash
# Starts the site on this computer. First run installs everything into .venv.
set -e
cd "$(dirname "$0")"
[ -d .venv ] || python3 -m venv .venv
# YouTube changes often, so yt-dlp is updated on every start.
.venv/bin/python -m pip install -q -U -r requirements.txt || echo "Couldn't update, starting with what's installed."
exec .venv/bin/python app.py "$@"
