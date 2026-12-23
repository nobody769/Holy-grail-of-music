import io
import subprocess
import time
import zipfile

import pytest
from mutagen.easyid3 import EasyID3

import app as site
from grail import db as database
from grail import downloads, youtube

H = {"X-Grail": "1"}
ME = {"username": "robin", "name": "Robin", "password": "long-enough-1"}


def song(video_id, title, artist, duration=200):
    return {"video_id": video_id, "title": title, "artist": artist, "duration": duration}


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    with database.connect() as db:
        for t in ("songs", "users"):
            db.run(f"DELETE FROM {t}")
    database.init()
    site.failures.clear()
    videos = {"aaaaaaaaaaa": song("aaaaaaaaaaa", "Bohemian Rhapsody", "Queen", 355),
              "bbbbbbbbbbb": song("bbbbbbbbbbb", "Bohemian Rhapsody", "Queen", 360),
              "ccccccccccc": song("ccccccccccc", "Take On Me", "a-ha", 225)}
    monkeypatch.setattr(youtube, "fetch_video", lambda v: dict(videos[v]))
    monkeypatch.setattr(youtube, "fetch_playlist", lambda p: ([dict(v) for v in videos.values()], 2))


@pytest.fixture
def client():
    return site.app.test_client()


def login(c, username="admin", password="admin"):
    return c.post("/api/login", json={"username": username, "password": password}, headers=H)


@pytest.fixture
def robin(client):
    login(client)
    assert client.put("/api/me", json=ME, headers=H).status_code == 200
    return client


def add(c, url="https://youtu.be/aaaaaaaaaaa", **extra):
    return c.post("/api/songs", json={"url": url, **extra}, headers=H)


def test_visitors_only_look(client):
    assert client.get("/").status_code == 200
    assert client.get("/api/songs").json == {"songs": []}
    assert add(client).status_code == 401
    for method, path in [("get", "/api/users"), ("post", "/api/users"), ("delete", "/api/users/1"),
                         ("put", "/api/me"), ("put", "/api/songs/1"), ("delete", "/api/songs/1"),
                         ("post", "/api/zip"), ("get", "/api/zip"), ("delete", "/api/zip"), ("get", "/api/zip/file")]:
        assert getattr(client, method)(path, headers=H).status_code == 401, path


def test_first_login_forces_change(client):
    assert login(client).json["user"]["must_change"]
    assert add(client).status_code == 403
    assert client.get("/api/users").status_code == 403
    for bad in ({"username": "admin"}, {"password": "admin"}, {"password": ""}, {"name": ""}, {"username": "a b"}):
        assert client.put("/api/me", json=ME | bad, headers=H).status_code == 400, bad
    assert client.put("/api/me", json=ME, headers=H).status_code == 200
    assert add(client).status_code == 200
    other = site.app.test_client()
    assert login(other).status_code == 401  # admin/admin is dead
    assert login(other, "Robin", ME["password"]).status_code == 200
    database.init()
    assert login(site.app.test_client()).status_code == 401  # and stays dead after a restart


def test_requests_from_other_sites_refused(robin):
    assert robin.post("/api/songs", json={"url": "x"}).status_code == 403


def test_accounts(robin):
    new = {"username": "friend", "name": "Friend", "password": "password-2"}
    assert robin.post("/api/users", json=new, headers=H).status_code == 200
    assert robin.post("/api/users", json=new, headers=H).status_code == 400
    friend = site.app.test_client()
    assert login(friend, "friend", "password-2").status_code == 200
    users = {u["username"]: u for u in friend.get("/api/users").json["users"]}
    assert "pw" not in users["robin"]
    assert friend.delete(f"/api/users/{users['robin']['id']}", headers=H).status_code == 400
    assert robin.delete(f"/api/users/{users['friend']['id']}", headers=H).status_code == 200
    assert add(friend).status_code == 401  # logged out the moment the account is deleted


def test_password_change_needs_current_and_logs_out_others(robin):
    other = site.app.test_client()
    login(other, "robin", ME["password"])
    assert robin.put("/api/me", json=ME | {"password": "brand-new-9"}, headers=H).status_code == 400
    ok = ME | {"password": "brand-new-9", "current_password": ME["password"]}
    assert robin.put("/api/me", json=ok, headers=H).status_code == 200
    assert robin.get("/api/users").status_code == 200
    assert other.get("/api/users").status_code == 401


def test_login_throttle(client):
    for _ in range(8):
        assert login(client, "admin", "nope").status_code == 401
    assert login(client).status_code == 429


def test_adding_and_duplicates(robin):
    assert add(robin, "https://example.com").status_code == 400
    assert add(robin).json["added"][0]["title"] == "Bohemian Rhapsody"
    same = add(robin, "https://www.youtube.com/watch?v=aaaaaaaaaaa").json
    assert same["duplicates"][0]["same_video"] and not same["added"]
    assert add(robin, "https://www.youtube.com/watch?v=aaaaaaaaaaa", force=True).json["added"] == []
    twin = add(robin, "https://youtu.be/bbbbbbbbbbb").json
    assert not twin["duplicates"][0]["same_video"] and not twin["added"]
    assert add(robin, "https://youtu.be/bbbbbbbbbbb", force=True).json["added"]
    assert len(robin.get("/api/songs").json["songs"]) == 2


def test_playlist(robin):
    link = "https://www.youtube.com/watch?v=aaaaaaaaaaa&list=PLx"
    assert add(robin, link).json == {"choose": True}
    assert len(add(robin, link, take="song").json["added"]) == 1
    r = add(robin, link, take="playlist").json
    assert [s["title"] for s in r["added"]] == ["Take On Me"]
    assert len(r["duplicates"]) == 2 and r["unavailable"] == 2


def test_edit_delete(robin):
    add(robin)
    s = robin.get("/api/songs").json["songs"][0]
    assert s["added_by"] == "Robin"
    robin.put(f"/api/songs/{s['id']}", json={"title": "Bo Rhap", "artist": "Queen"}, headers=H)
    assert robin.get("/api/songs").json["songs"][0]["title"] == "Bo Rhap"
    robin.delete(f"/api/songs/{s['id']}", headers=H)
    assert robin.get("/api/songs").json["songs"] == []


def wait(c):
    for _ in range(100):
        state = c.get("/api/zip").json
        if state["status"] != "running":
            return state
        time.sleep(.1)
    raise AssertionError("zip never finished")


def test_zip(robin, monkeypatch):
    """Everything real except YouTube itself: yt-dlp's download step writes a local tone."""
    import yt_dlp

    def fake(self, url, download=True, **_):
        if "ccccccccccc" in url:
            raise yt_dlp.utils.DownloadError("Video unavailable")
        subprocess.run([downloads.ffmpeg_path(), "-v", "error", "-f", "lavfi", "-i", "sine=duration=1",
                        self.params["outtmpl"]["default"].replace("%(ext)s", "webm")], check=True)

    monkeypatch.setattr(yt_dlp.YoutubeDL, "extract_info", fake)
    add(robin, "https://youtube.com/playlist?list=PLx")
    add(robin, "https://youtu.be/bbbbbbbbbbb", force=True)
    robin.post("/api/zip", headers=H)
    state = wait(robin)
    assert state["status"] == "ready" and [f["artist"] for f in state["failed"]] == ["a-ha"]
    archive = zipfile.ZipFile(io.BytesIO(robin.get("/api/zip/file").data))
    assert sorted(archive.namelist()) == ["Queen - Bohemian Rhapsody (2).mp3", "Queen - Bohemian Rhapsody.mp3"]
    assert EasyID3(io.BytesIO(archive.read("Queen - Bohemian Rhapsody.mp3")))["artist"] == ["Queen"]
    add(robin, "https://youtu.be/bbbbbbbbbbb")  # duplicate: nothing changed
    assert robin.get("/api/zip").json["status"] == "ready"
    robin.delete(f"/api/songs/{robin.get('/api/songs').json['songs'][0]['id']}", headers=H)
    assert robin.get("/api/zip").json["status"] == "idle"


def test_zip_blocked(robin, monkeypatch):
    import yt_dlp

    def fake(*a, **k):
        raise yt_dlp.utils.DownloadError("Sign in to confirm you’re not a bot")

    monkeypatch.setattr(yt_dlp.YoutubeDL, "extract_info", fake)
    monkeypatch.setattr(downloads.ZipJob, "forget", lambda *a: None)
    for i in range(4):
        with database.connect() as db:
            db.run("INSERT INTO songs (video_id,title,artist,duration,added_by,added_at) VALUES (?,?,?,?,?,?)",
                   f"zzzzzzzzzz{i}", f"T{i}", "A", 1, "x", "x")
    robin.post("/api/zip", headers=H)
    state = wait(robin)
    assert state["status"] == "failed" and state["blocked"]


def test_reset_admin(robin):
    database.reset_admin()
    c = site.app.test_client()
    assert login(c).json["user"]["must_change"]
    assert robin.get("/api/users").status_code == 401
