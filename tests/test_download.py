import subprocess
import sys
import zipfile
from pathlib import Path

import pytest
import yt_dlp

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import download_zip as d

SONGS = [{"id": "aaaaaaaaaaa", "title": "Who? What/Where", "artist": "Öö"}, {"id": "bbbbbbbbbbb", "title": "Gone", "artist": "X"},
         {"id": "ccccccccccc", "title": "Who? What/Where", "artist": "Öö"}]


@pytest.fixture(autouse=True)
def home(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(d, "CACHE", tmp_path / "cache")
    monkeypatch.setattr(d, "load_songs", lambda: SONGS)


def test_zip(monkeypatch):
    from mutagen.easyid3 import EasyID3

    def fake(self, url, download=True):
        if "bbb" in url:
            raise yt_dlp.utils.DownloadError("Video unavailable")
        subprocess.run([d.ffmpeg(), "-v", "error", "-f", "lavfi", "-i", "sine=duration=1",
                        self.params["outtmpl"]["default"].replace("%(ext)s", "webm")], check=True)

    monkeypatch.setattr(yt_dlp.YoutubeDL, "extract_info", fake)
    d.main()
    archive = zipfile.ZipFile("Holy Grail of Music.zip")
    assert archive.namelist() == ["Öö - Who_ What_Where.mp3", "Öö - Who_ What_Where (2).mp3"]
    archive.extractall("out")
    assert EasyID3("out/Öö - Who_ What_Where.mp3")["title"] == ["Who? What/Where"]


def test_blocked(monkeypatch):
    def fake(*a, **k):
        raise yt_dlp.utils.DownloadError("Sign in to confirm you’re not a bot")

    monkeypatch.setattr(yt_dlp.YoutubeDL, "extract_info", fake)
    with pytest.raises(SystemExit, match="blocking"):
        d.main()
    assert not list(Path().glob("*.zip*"))
