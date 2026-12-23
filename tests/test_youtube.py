"""The two ways of reading YouTube, fed with the answers YouTube gives."""
import urllib.parse

import pytest
import yt_dlp

from grail import youtube


def test_official_api(monkeypatch):
    def answer(url):
        path, query = url.split("?")
        q = dict(urllib.parse.parse_qsl(query))
        if path.endswith("playlistItems"):
            first = "pageToken" not in q
            ids = ["aaaaaaaaaaa", "ggggggggggg"] if first else ["bbbbbbbbbbb"]
            return {"items": [{"contentDetails": {"videoId": i}} for i in ids]} | ({"nextPageToken": "2"} if first else {})
        names = {"aaaaaaaaaaa": ("Queen - Bohemian Rhapsody (Official Video)", "Queen Official", "PT5M59S"),
                 "bbbbbbbbbbb": ("Africa", "Toto - Topic", "PT4M55S")}
        return {"items": [{"id": i, "snippet": {"title": names[i][0], "channelTitle": names[i][1]},
                           "contentDetails": {"duration": names[i][2]}} for i in q["id"].split(",") if i in names]}

    monkeypatch.setattr(youtube, "API_KEY", "key")
    monkeypatch.setattr(youtube, "_get_json", answer)
    songs, gone = youtube.fetch_playlist("PLx")
    assert [(s["title"], s["artist"], s["duration"]) for s in songs] == [
        ("Bohemian Rhapsody", "Queen", 359), ("Africa", "Toto", 295)]
    assert gone == 1
    assert youtube.fetch_video("bbbbbbbbbbb")["title"] == "Africa"
    with pytest.raises(youtube.YouTubeError):
        youtube.fetch_video("ggggggggggg")


def test_blocked_video_still_gets_a_name(monkeypatch):
    def blocked(*a, **k):
        raise yt_dlp.utils.DownloadError("Sign in to confirm you're not a bot")

    monkeypatch.setattr(yt_dlp.YoutubeDL, "extract_info", blocked)
    monkeypatch.setattr(youtube, "_get_json", lambda url: {"title": "Africa", "author_name": "Toto - Topic"})
    assert youtube.fetch_video("bbbbbbbbbbb") == {
        "video_id": "bbbbbbbbbbb", "title": "Africa", "artist": "Toto", "duration": None}
    with pytest.raises(youtube.YouTubeError, match="blocking"):
        youtube.fetch_playlist("PLx")
