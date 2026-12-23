"""Downloading every song with yt-dlp and packing them into one zip."""
import re
import shutil
import subprocess
import tempfile
import threading
import time
import zipfile
from pathlib import Path

from .youtube import explain, ydl_options


def ffmpeg_path():
    found = shutil.which("ffmpeg")
    if found:
        return found
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def fetch_audio(video_id, folder):
    """YouTube -> mp3 in `folder`. Already downloaded songs are reused."""
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / f"{video_id}.mp3"
    if target.exists():
        return target
    import yt_dlp
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        options = ydl_options(format="bestaudio/best", noplaylist=True, ffmpeg_location=ffmpeg_path(),
                              outtmpl=str(Path(tmp) / "audio.%(ext)s"))
        with yt_dlp.YoutubeDL(options) as ydl:
            ydl.extract_info(f"https://www.youtube.com/watch?v={video_id}", download=True)
        source = next(Path(tmp).glob("audio.*"))
        part = Path(tmp) / "done.mp3"
        subprocess.run([ffmpeg_path(), "-v", "error", "-y", "-i", str(source), "-vn", "-c:a", "libmp3lame",
                        "-q:a", "2", str(part)], check=True, stdin=subprocess.DEVNULL)
        part.replace(target)
    return target


def file_name(song, used):
    base = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", f"{song['artist']} - {song['title']}")
    base = base.strip(" .")[:150].strip(" .") or song["video_id"]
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


def build_zip(songs, zip_path, cache, progress=lambda done, song: None, cancelled=lambda: False,
              fetch=fetch_audio):
    """-> list of {song, reason} that failed. Stops early if YouTube is blocking us outright."""
    failed, used, blocked = [], set(), 0
    # mp3s don't compress further, so store them as they are.
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_STORED) as archive:
        for i, song in enumerate(songs):
            if cancelled():
                break
            progress(i, song)
            try:
                add_to_zip(archive, fetch(song["video_id"], cache), song, used)
                blocked = 0
            except Exception as e:  # one broken song must not stop the rest
                reason = explain(e)
                failed.append({"title": song["title"], "artist": song["artist"], "reason": reason})
                blocked = blocked + 1 if "blocking" in reason else 0
                if blocked == 3 and not used:
                    raise Blocked from e
    return failed


class Blocked(Exception):
    pass


class ZipJob:
    """One zip job at a time, shared by everyone who is logged in."""

    def __init__(self, data_dir):
        self.cache, self.zips = data_dir / "audio", data_dir / "zips"
        self.lock = threading.Lock()
        self.state = {"status": "idle"}
        self.stop = False

    def start(self, songs):
        with self.lock:
            if self.state["status"] == "running":
                return
            self.stop = False
            self.state = {"status": "running", "done": 0, "total": len(songs), "current": "", "failed": []}
        threading.Thread(target=self._run, args=(songs,), daemon=True).start()

    def _run(self, songs):
        path = self.zips / f"{int(time.time())}.zip"
        try:
            self.zips.mkdir(parents=True, exist_ok=True)
            for old in self.zips.glob("*.zip"):
                try:
                    old.unlink()
                except OSError:
                    pass  # still being downloaded by someone (Windows)

            def progress(done, song):
                self.state.update(done=done, current=f"{song['artist']} – {song['title']}")

            failed = build_zip(songs, path, self.cache, progress, lambda: self.stop)
            if self.stop:
                path.unlink(missing_ok=True)
                self.state = {"status": "idle"}
            elif len(failed) == len(songs):
                path.unlink(missing_ok=True)
                self.state.update(status="failed", failed=failed, error="None of the songs could be downloaded.")
            else:
                self.state.update(status="ready", done=len(songs), failed=failed, file=path.name,
                                  size=path.stat().st_size)
        except Blocked:
            path.unlink(missing_ok=True)
            self.state.update(status="failed", blocked=True, error="YouTube is blocking downloads from this server.")
        except Exception as e:
            print("zip job failed:", repr(e), flush=True)
            path.unlink(missing_ok=True)
            self.state.update(status="failed", error="Building the zip failed. Is the disk full?")

    def outdated(self):
        """The list changed, so a finished zip no longer matches it."""
        with self.lock:
            if self.state["status"] == "ready":
                self.state = {"status": "idle"}

    def forget(self, video_id):
        (self.cache / f"{video_id}.mp3").unlink(missing_ok=True)
