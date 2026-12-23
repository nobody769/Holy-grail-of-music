"""Holy Grail of Music: a shared list of great songs."""
import os
import sys
import threading
import time
from datetime import datetime, timedelta, timezone

from flask import Flask, abort, g, jsonify, request, send_file, session
from flask.sessions import SecureCookieSessionInterface
from werkzeug.exceptions import HTTPException
from werkzeug.security import check_password_hash, generate_password_hash

from grail import db as database
from grail import youtube
from grail.downloads import ZipJob
from grail.matching import SongIndex


class Cookies(SecureCookieSessionInterface):
    def get_cookie_secure(self, app):
        return request.is_secure  # https online, plain http on your own computer


if os.environ.get("RENDER") and not database.DATABASE_URL:
    sys.exit("Set DATABASE_URL first: without it, Render deletes the whole list every time the site goes to sleep.")

app = Flask(__name__, static_folder="static", static_url_path="/static")
app.session_interface = Cookies()
app.config.update(SECRET_KEY=database.init(), SESSION_COOKIE_SAMESITE="Lax", SESSION_COOKIE_NAME="grail",
                  PERMANENT_SESSION_LIFETIME=timedelta(days=30), MAX_CONTENT_LENGTH=64 * 1024)
zip_job = ZipJob(database.DATA_DIR)
add_lock = threading.Lock()
failures, failures_lock = {}, threading.Lock()
DUMMY_HASH = generate_password_hash("nobody")


# ---------- helpers ----------

def problem(message, code=400, **extra):
    return jsonify(error=message, **extra), code


def field(name, limit=200):
    value = (request.get_json(silent=True) or {}).get(name)
    return value.strip()[:limit] if isinstance(value, str) else ""


def password_field(name="password"):
    value = (request.get_json(silent=True) or {}).get(name)
    return value if isinstance(value, str) and len(value) <= 200 else ""


def current_user():
    if "user" not in g:
        g.user = None
        if session.get("uid"):
            with database.connect() as db:
                user = db.one("SELECT * FROM users WHERE id = ?", session["uid"])
            if user and user["session_no"] == session.get("no"):
                g.user = user
    return g.user


def need_login(setup_ok=False):
    user = current_user()
    if not user:
        abort(401, "Log in first.")
    if user["must_change"] and not setup_ok:
        abort(403, "Choose your own username, name and password first.")
    return user


def public_user(user):
    return {k: user[k] for k in ("id", "username", "name")} | {
        "is_main": bool(user["is_main"]), "must_change": bool(user["must_change"])}


def check_account(username, name, password=None):
    if not username or any(c.isspace() for c in username) or len(username) > 40:
        return "The username can't be empty, contain spaces or be longer than 40 characters."
    if not name:
        return "Fill in a name."
    if password is not None and len(password) < 8:
        return "The password must be at least 8 characters."
    return None


def username_taken(db, username, except_id=0):
    return db.one("SELECT id FROM users WHERE username = ? AND id <> ?", username, except_id)


def too_many_tries(key, limit):
    """Failed logins in the last five minutes."""
    now = time.time()
    with failures_lock:
        for k in [k for k, times in failures.items() if times[-1] < now - 300]:
            del failures[k]
        return len([t for t in failures.get(key, []) if t > now - 300]) >= limit


@app.before_request
def same_site_only():
    # Browsers won't let another website send this header, so logged-in people can't be tricked into actions.
    if request.method not in ("GET", "HEAD") and request.headers.get("X-Grail") != "1":
        abort(403, "Request refused.")


@app.after_request
def headers(response):
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; img-src 'self' https://i.ytimg.com data:; frame-ancestors 'none'; "
        "base-uri 'none'; form-action 'self'")
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    if request.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.errorhandler(HTTPException)
def http_error(e):
    return problem(e.description, e.code) if request.path.startswith("/api/") else e


@app.errorhandler(Exception)
def crash(e):
    app.logger.exception("unexpected error")
    return problem("Something broke on the server. Try again.", 500)


# ---------- everyone ----------

@app.get("/")
def home():
    return app.send_static_file("index.html")


@app.get("/api/songs")
def list_songs():
    with database.connect() as db:
        return jsonify(songs=db.all("SELECT * FROM songs ORDER BY id DESC"))


@app.get("/api/me")
def me():
    user = current_user()
    return jsonify(user=public_user(user) if user else None)


@app.post("/api/login")
def login():
    username, password = field("username").lower(), password_field()
    mine = (request.remote_addr, username)
    if too_many_tries(mine, 8) or too_many_tries("everyone", 100):
        return problem("Too many wrong tries. Wait five minutes.", 429)
    with database.connect() as db:
        user = db.one("SELECT * FROM users WHERE username = ?", username)
    if not check_password_hash(user["pw"] if user else DUMMY_HASH, password) or not user:
        with failures_lock:
            for key in (mine, "everyone"):
                failures.setdefault(key, []).append(time.time())
        return problem("Wrong username or password.", 401)
    with failures_lock:
        failures.pop(mine, None)
    session.clear()
    session.permanent = True
    session["uid"], session["no"] = user["id"], user["session_no"]
    return jsonify(user=public_user(user))


@app.post("/api/logout")
def logout():
    session.clear()
    return jsonify(ok=True)


# ---------- your own account ----------

@app.put("/api/me")
def update_me():
    """Change your own username, name and password. The first login must change all of it."""
    user = need_login(setup_ok=True)
    username, name = field("username").lower(), field("name", 60)
    password, first = password_field(), bool(user["must_change"])
    error = check_account(username, name, password if (password or first) else None)
    if error:
        return problem(error)
    if first and username == "admin":
        return problem("Pick a username other than admin.")
    if not first and not check_password_hash(user["pw"], password_field("current_password")):
        return problem("Your current password is wrong.")
    with database.connect() as db:
        if username_taken(db, username, user["id"]):
            return problem("That username is taken.")
        db.run("UPDATE users SET username = ?, name = ?, must_change = 0 WHERE id = ?", username, name, user["id"])
        if password:
            db.run("UPDATE users SET pw = ?, session_no = session_no + 1 WHERE id = ?",
                   generate_password_hash(password), user["id"])
        user = db.one("SELECT * FROM users WHERE id = ?", user["id"])
    session["no"] = user["session_no"]  # other devices are logged out, this one stays
    return jsonify(user=public_user(user))


# ---------- accounts ----------

@app.get("/api/users")
def list_users():
    need_login()
    with database.connect() as db:
        return jsonify(users=[public_user(u) for u in db.all("SELECT * FROM users ORDER BY is_main DESC, id")])


@app.post("/api/users")
def add_user():
    need_login()
    username, name, password = field("username").lower(), field("name", 60), password_field()
    error = check_account(username, name, password)
    if error:
        return problem(error)
    with database.connect() as db:
        if username_taken(db, username):
            return problem("That username is taken.")
        db.run("INSERT INTO users (username, name, pw) VALUES (?, ?, ?)",
               username, name, generate_password_hash(password))
    return jsonify(ok=True)


@app.delete("/api/users/<int:user_id>")
def delete_user(user_id):
    user = need_login()
    with database.connect() as db:
        target = db.one("SELECT * FROM users WHERE id = ?", user_id)
        if not target:
            return problem("That account is already gone.", 404)
        if target["is_main"]:
            return problem("The main account can't be deleted.")
        if target["id"] == user["id"]:
            return problem("You can't delete the account you're using.")
        db.run("DELETE FROM users WHERE id = ?", user_id)
    return jsonify(ok=True)


# ---------- songs ----------

@app.post("/api/songs")
def add_songs():
    user = need_login()
    body = request.get_json(silent=True) or {}
    video, playlist = youtube.parse_link(field("url", 2000))
    if not video and not playlist:
        return problem("That isn't a YouTube song or playlist link.")
    if video and playlist:
        if body.get("take") not in ("song", "playlist"):
            return jsonify(choose=True)
        playlist = playlist if body["take"] == "playlist" else None
    gone = 0
    try:
        if playlist:
            found, gone = youtube.fetch_playlist(playlist)
        else:
            found = [youtube.fetch_video(video)]
    except youtube.YouTubeError as e:
        return problem(str(e), 502)
    if playlist and not found:
        return problem("There are no songs to add in that playlist. Is it private?")

    added, duplicates = [], []
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with add_lock, database.connect() as db:
        index = SongIndex(db.all("SELECT * FROM songs ORDER BY id"))
        # Playlists are stored back to front so that "newest first" shows them in playlist order.
        for song in found:
            twin = index.find(song)
            same_video = song["video_id"] in index.videos
            if twin and (same_video or not body.get("force")):
                duplicates.append({"video_id": song["video_id"], "title": song["title"], "artist": song["artist"],
                                   "same_video": same_video,
                                   "existing": {"title": twin["title"], "artist": twin["artist"]}})
                continue
            index.add(song)
            added.append(song)
        for song in reversed(added):
            db.run("INSERT INTO songs (video_id, title, artist, duration, added_by, added_at) "
                   "VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (video_id) DO NOTHING",
                   song["video_id"], song["title"], song["artist"], song["duration"], user["name"], now)
    if added:
        zip_job.outdated()
    return jsonify(added=added, duplicates=duplicates, unavailable=gone, playlist=bool(playlist))


@app.put("/api/songs/<int:song_id>")
def edit_song(song_id):
    need_login()
    title, artist = field("title", 300), field("artist", 200)
    if not title or not artist:
        return problem("Fill in both the song and the artist.")
    with database.connect() as db:
        db.run("UPDATE songs SET title = ?, artist = ? WHERE id = ?", title, artist, song_id)
    zip_job.outdated()
    return jsonify(ok=True)


@app.delete("/api/songs/<int:song_id>")
def delete_song(song_id):
    need_login()
    with database.connect() as db:
        song = db.one("SELECT video_id FROM songs WHERE id = ?", song_id)
        db.run("DELETE FROM songs WHERE id = ?", song_id)
    if song:
        zip_job.forget(song["video_id"])
        zip_job.outdated()
    return jsonify(ok=True)


# ---------- zip ----------

@app.post("/api/zip")
def start_zip():
    need_login()
    with database.connect() as db:
        songs = db.all("SELECT * FROM songs ORDER BY id")
    if not songs:
        return problem("The list is empty, there's nothing to download yet.")
    zip_job.start(songs)
    return jsonify(zip_job.state)


@app.get("/api/zip")
def zip_status():
    need_login()
    return jsonify(zip_job.state)


@app.delete("/api/zip")
def cancel_zip():
    need_login()
    zip_job.stop = True
    return jsonify(ok=True)


@app.get("/api/zip/file")
def zip_file():
    need_login()
    path = zip_job.zips / zip_job.state.get("file", "none")
    if zip_job.state["status"] != "ready" or not path.exists():
        return problem("The zip isn't there any more. Build it again.", 404)
    return send_file(path, as_attachment=True, download_name="Holy Grail of Music.zip")


if __name__ == "__main__":
    if sys.argv[1:] == ["reset-admin"]:
        database.reset_admin()
        print("The main account is back to admin / admin. Log in now and change it.")
        sys.exit()
    from waitress import serve

    host, port = os.environ.get("HOST", "127.0.0.1"), int(os.environ.get("PORT", "8000"))
    print(f"Holy Grail of Music is running: http://localhost:{port}", flush=True)
    serve(app, host=host, port=port, threads=12, ident=None, trusted_proxy="*", trusted_proxy_count=1,
          trusted_proxy_headers={"x-forwarded-for", "x-forwarded-proto"}, clear_untrusted_proxy_headers=True)
