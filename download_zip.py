# /// script
# requires-python = ">=3.10"
# dependencies = ["yt-dlp[default,deno]", "imageio-ffmpeg", "mutagen"]
# ///
"""Downloads every song in the Holy Grail of Music as mp3 and packs them into one zip.

    uv run --refresh https://nobody769.github.io/Holy-grail-of-music/download_zip.py
"""
import json
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

REPO = "nobody769/Holy-grail-of-music"
CACHE = Path.home() / ".cache" / "holy-grail-of-music"  # songs you already have aren't downloaded again
OUT = Path("Holy Grail of Music.zip")


class Blocked(Exception):
    pass


def load_songs():
    """GitHub's API is always up to date; its file server is the backup and can lag five minutes."""
    error = None
    for url in (f"https://api.github.com/repos/{REPO}/contents/songs.json?ref=data",
                f"https://raw.githubusercontent.com/{REPO}/data/songs.json"):
        try:
            request = urllib.request.Request(url, headers={"Accept": "application/vnd.github.raw+json"})
            with urllib.request.urlopen(request, timeout=60) as r:
                return json.load(r)
        except OSError as e:
            error = e
    sys.exit(f"Couldn't read the list from GitHub: {error}")


def ffmpeg():
    found = shutil.which("ffmpeg")
    if found:
        return found
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def explain(error):
    text = str(error).lower()
    if "not a bot" in text or "http error 429" in text:
        return "YouTube is blocking this connection"
    if "private" in text or "unavailable" in text or "removed" in text:
        return "the video isn't available any more"
    if "confirm your age" in text:
        return "the video is age-restricted"
    return str(error).strip().splitlines()[-1][:200] if str(error).strip() else repr(error)


def fetch_audio(video_id):
    import yt_dlp
    target = CACHE / f"{video_id}.mp3"
    if target.exists():
        return target
    CACHE.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=CACHE) as tmp:
        options = {"quiet": True, "no_warnings": True, "noprogress": True, "color": "never", "format": "bestaudio/best",
                   "noplaylist": True, "retries": 3, "socket_timeout": 20, "ffmpeg_location": ffmpeg(),
                   "outtmpl": str(Path(tmp) / "audio.%(ext)s")}
        with yt_dlp.YoutubeDL(options) as ydl:
            ydl.extract_info(f"https://www.youtube.com/watch?v={video_id}", download=True)
        done = Path(tmp) / "done.mp3"
        subprocess.run([ffmpeg(), "-v", "error", "-y", "-i", str(next(Path(tmp).glob("audio.*"))), "-vn",
                        "-c:a", "libmp3lame", "-q:a", "2", str(done)], check=True, stdin=subprocess.DEVNULL)
        done.replace(target)
    return target


def file_name(song, used):
    base = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", f"{song['artist']} - {song['title']}")
    base = base.strip(" .")[:150].strip(" .") or song["id"]
    name, n = base, 2
    while name.lower() in used:
        name, n = f"{base} ({n})", n + 1
    used.add(name.lower())
    return name + ".mp3"


def add_to_zip(archive, mp3, song, used):
    from mutagen.easyid3 import EasyID3
    from mutagen.id3 import ID3NoHeaderError
    with tempfile.TemporaryDirectory() as tmp:
        copy = Path(tmp) / "song.mp3"
        shutil.copyfile(mp3, copy)
        try:
            tags = EasyID3(copy)
        except ID3NoHeaderError:
            tags = EasyID3()
        tags["title"], tags["artist"] = song["title"], song["artist"]
        tags.save(copy)
        archive.write(copy, file_name(song, used))


def build_zip(songs, out):
    failed, used, blocked = [], set(), 0
    with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as archive:  # mp3s don't compress further
        for i, song in enumerate(songs, 1):
            print(f"[{i}/{len(songs)}] {song['artist']} - {song['title']}", flush=True)
            try:
                add_to_zip(archive, fetch_audio(song["id"]), song, used)
                blocked = 0
            except Exception as e:  # one broken song must not stop the rest
                reason = explain(e)
                print("    skipped:", reason, flush=True)
                failed.append((song, reason))
                blocked = blocked + 1 if "blocking" in reason else 0
                if blocked == 3:
                    raise Blocked from e
    return failed


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="replace")  # old Windows consoles can't print every letter
    songs = load_songs()
    if not songs:
        sys.exit("The list is empty.")
    part = OUT.with_name(OUT.name + ".part")
    try:
        failed = build_zip(songs, part)
    except Blocked:
        part.unlink(missing_ok=True)
        sys.exit("\nYouTube is blocking this connection. Turn off any VPN, wait a while and try again. "
                 "The songs you already got are kept.")
    except KeyboardInterrupt:
        part.unlink(missing_ok=True)
        sys.exit("\nStopped. The songs you already got are kept for next time.")
    if len(failed) == len(songs):
        part.unlink(missing_ok=True)
        sys.exit("\nNone of the songs could be downloaded.")
    part.replace(OUT)
    print(f"\nDone: {OUT.resolve()}\n{len(songs) - len(failed)} of {len(songs)} songs.")


if __name__ == "__main__":
    main()
