"""Build the zip on your own computer from a list that lives online.

    python download_zip.py https://your-site.example
"""
import json
import sys
import urllib.request
from pathlib import Path

from grail.downloads import Blocked, build_zip


def main():
    if len(sys.argv) != 2:
        sys.exit("Usage: python download_zip.py https://your-site.example")
    site = sys.argv[1].rstrip("/")
    if "://" not in site:
        site = "https://" + site
    with urllib.request.urlopen(site + "/api/songs", timeout=120) as r:
        songs = json.load(r)["songs"][::-1]
    if not songs:
        sys.exit("The list is empty.")
    out = Path("Holy Grail of Music.zip")
    try:
        failed = build_zip(songs, out, Path("data") / "audio",
                           lambda i, s: print(f"[{i + 1}/{len(songs)}] {s['artist']} - {s['title']}", flush=True))
    except Blocked:
        out.unlink(missing_ok=True)
        sys.exit("YouTube is blocking this connection. Turn off any VPN and try again.")
    for f in failed:
        print(f"Skipped {f['artist']} - {f['title']}: {f['reason']}")
    print(f"Done: {out.resolve()} ({len(songs) - len(failed)} of {len(songs)} songs)")


if __name__ == "__main__":
    main()
