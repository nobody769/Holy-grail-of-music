"""Reading links, and fetching names and lengths from YouTube."""
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request

from .matching import song_from_video

API_KEY = os.environ.get("YOUTUBE_API_KEY", "").strip()
MAX_PLAYLIST = 2000
HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be",
         "www.youtu.be", "youtube-nocookie.com", "www.youtube-nocookie.com"}
VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
LIST_ID = re.compile(r"[A-Za-z0-9_-]{2,80}")


class YouTubeError(Exception):
    """Message is safe to show to people."""


def parse_link(text):
    """Any kind of YouTube link -> (video_id or None, playlist_id or None)."""
    text = (text or "").strip()
    if VIDEO_ID.fullmatch(text):
        return text, None
    if "://" not in text:
        text = "https://" + text
    try:
        url = urllib.parse.urlsplit(text)
        host = (url.hostname or "").lower()
    except ValueError:
        return None, None
    if host not in HOSTS:
        return None, None
    query = urllib.parse.parse_qs(url.query)
    parts = [p for p in url.path.split("/") if p]
    video = None
    if host.endswith("youtu.be"):
        video = parts[0] if parts else None
    elif parts and parts[0] in ("shorts", "embed", "live", "v") and len(parts) > 1:
        video = parts[1]
    else:
        video = query.get("v", [None])[0]
    playlist = query.get("list", [None])[0]
    if not (video and VIDEO_ID.fullmatch(video)):
        video = None
    if not (playlist and LIST_ID.fullmatch(playlist)):
        playlist = None
    if playlist and video and playlist.startswith("RD"):
        playlist = None  # endless auto-generated mix: take just the song
    return video, playlist


def _song(video_id, title, channel, duration, track=None, artist=None):
    title, artist = song_from_video(title, channel, track, artist)
    return {"video_id": video_id, "title": title[:300], "artist": artist[:200],
            "duration": int(duration) if duration else None}


def ydl_options(**extra):
    return {"quiet": True, "no_warnings": True, "noprogress": True, "socket_timeout": 20, "retries": 3,
            "cachedir": False, "color": "never", **extra}


def explain(error):
    text = str(error)
    low = text.lower()
    if "not a bot" in low or "http error 429" in low:
        return "YouTube is blocking this server (it asks to confirm it's not a bot)."
    if "private" in low:
        return "This video is private."
    if "unavailable" in low or "removed" in low or "terminated" in low or "does not exist" in low:
        return "This video or playlist doesn't exist or isn't available."
    if "confirm your age" in low or "age-restricted" in low:
        return "This video is age-restricted, so YouTube won't share it without an account."
    return "Couldn't get this from YouTube. Try again in a moment."


def _get_json(url):
    with urllib.request.urlopen(url, timeout=20) as r:
        return json.load(r)


# ---------- official YouTube Data API (used when YOUTUBE_API_KEY is set) ----------

def _api(resource, **params):
    params["key"] = API_KEY
    try:
        return _get_json(f"https://www.googleapis.com/youtube/v3/{resource}?" + urllib.parse.urlencode(params))
    except urllib.error.HTTPError as e:
        if e.code == 404:
            raise YouTubeError("This playlist doesn't exist or is private.") from None
        raise YouTubeError(f"The YouTube API refused the request (error {e.code}). "
                           "Check YOUTUBE_API_KEY and its daily quota.") from None
    except OSError:
        raise YouTubeError("Couldn't reach YouTube. Try again in a moment.") from None


def iso_seconds(text):
    m = re.fullmatch(r"P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?", text or "")
    if not m:
        return None
    d, h, mi, s = (int(x or 0) for x in m.groups())
    return d * 86400 + h * 3600 + mi * 60 + s


def _api_videos(ids):
    songs = {}
    for i in range(0, len(ids), 50):
        for v in _api("videos", part="snippet,contentDetails", id=",".join(ids[i:i + 50]), maxResults=50)["items"]:
            songs[v["id"]] = _song(v["id"], v["snippet"]["title"], v["snippet"]["channelTitle"],
                                   iso_seconds(v["contentDetails"].get("duration")))
    return [songs[i] for i in ids if i in songs]


def _api_playlist(playlist_id):
    ids, page = [], None
    while len(ids) < MAX_PLAYLIST:
        extra = {"pageToken": page} if page else {}
        data = _api("playlistItems", part="contentDetails", playlistId=playlist_id, maxResults=50, **extra)
        ids += [i["contentDetails"]["videoId"] for i in data["items"]]
        page = data.get("nextPageToken")
        if not page:
            break
    unique = list(dict.fromkeys(ids[:MAX_PLAYLIST]))
    songs = _api_videos(unique)
    return songs, len(unique) - len(songs)


# ---------- public functions ----------

def fetch_video(video_id):
    if API_KEY:
        found = _api_videos([video_id])
        if not found:
            raise YouTubeError("This video doesn't exist or is private.")
        return found[0]
    import yt_dlp
    url = f"https://www.youtube.com/watch?v={video_id}"
    try:
        with yt_dlp.YoutubeDL(ydl_options(noplaylist=True, skip_download=True, ignore_no_formats_error=True)) as ydl:
            info = ydl.extract_info(url, download=False, process=False)
        if info.get("title"):
            artists = info.get("artists") or ([info["artist"]] if info.get("artist") else [])
            return _song(video_id, info["title"], info.get("channel") or info.get("uploader"),
                         info.get("duration"), info.get("track"), ", ".join(artists))
        error = "unavailable"
    except yt_dlp.utils.YoutubeDLError as e:
        error = e
    # Blocked or broken: YouTube's embed info still gives the name and channel, just not the length.
    try:
        info = _get_json("https://www.youtube.com/oembed?" + urllib.parse.urlencode({"url": url, "format": "json"}))
        return _song(video_id, info["title"], info["author_name"], None)
    except (OSError, ValueError, KeyError):
        raise YouTubeError(explain(error)) from None


def fetch_playlist(playlist_id):
    """-> (songs, number of private/deleted entries)"""
    if API_KEY:
        return _api_playlist(playlist_id)
    import yt_dlp
    try:
        with yt_dlp.YoutubeDL(ydl_options(extract_flat="in_playlist", skip_download=True,
                                          playlistend=MAX_PLAYLIST)) as ydl:
            info = ydl.extract_info(f"https://www.youtube.com/playlist?list={playlist_id}", download=False)
    except yt_dlp.utils.YoutubeDLError as e:
        raise YouTubeError(explain(e)) from None
    songs, gone, seen = [], 0, set()
    for e in (info or {}).get("entries") or []:
        if not e or not e.get("title") or e["title"] in ("[Private video]", "[Deleted video]"):
            gone += 1
        elif e["id"] not in seen:
            seen.add(e["id"])
            songs.append(_song(e["id"], e["title"], e.get("channel") or e.get("uploader"), e.get("duration")))
    return songs, gone
