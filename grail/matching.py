"""Turning YouTube titles into song + artist, and spotting the same song behind different links."""
import re
import unicodedata
from difflib import SequenceMatcher

# Bracketed text that says something about the upload, not about the song.
JUNK = re.compile(
    r"\b(official|video|videoclip|clip|audio|lyrics?|letra|visuali[sz]er|hd|hq|uhd|4k|8k|1080p|720p|"
    r"explicit|clean|remaster(ed)?|mv|m/v|vevo|full song|with lyrics|high quality|stereo|mono|"
    r"radio edit|single version|album version|original version|original mix)\b", re.I)
# Text that means it is a genuinely different recording.
VERSION = re.compile(
    r"\b(live|remix|rmx|mix|bootleg|mashup|cover|acoustic|unplugged|instrumental|karaoke|sped up|speed up|"
    r"slowed|reverb|nightcore|demo|8d|piano|orchestral|orchestra|extended|reprise|a ?cappella)\b", re.I)
SAME_MIX = re.compile(r"\b(original mix|radio mix|single mix|album mix)\b", re.I)
BRACKETS = re.compile(r"\s*[(\[【]([^()\[\]【】]*)[)\]】]")
TAIL = re.compile(
    r"[\s\-–—|,:]*\b(official (music |lyrics? |hd |4k )?(video|audio|visuali[sz]er|clip)|music video|lyrics? video|"
    r"official|with lyrics|lyrics|hd|hq|4k|(\d{4} )?remaster(ed)?( version)?( \d{4})?)\s*$", re.I)
FEAT = re.compile(r"\s*[(\[]?\b(?:feat\.?|ft\.?|featuring)\s+([^()\[\]]+)[)\]]?", re.I)
DASH = re.compile(r"\s+[-–—―]\s+|\s*[–—]\s+")
ROMAN = {"ii": "2", "iii": "3", "iv": "4", "vi": "6", "vii": "7", "viii": "8"}


def clean_title(title):
    """Drop '(Official Video)', '[HD]' and friends, keep '(Live at Wembley)' and '(feat. X)'."""
    def keep(m):
        text = m.group(1)
        real_version = VERSION.search(SAME_MIX.sub("", text))
        if FEAT.search(m.group(0)) or real_version:
            return m.group(0)
        return "" if JUNK.search(text) or not text.strip() else m.group(0)

    out = BRACKETS.sub(keep, title or "")
    while True:
        shorter = TAIL.sub("", out)
        if shorter == out or not shorter.strip():
            break
        out = shorter
    return re.sub(r"\s+", " ", out).strip(" -–—|\"“”") or (title or "").strip()


def clean_channel(channel):
    name = re.sub(r"\s+-\s+Topic$", "", channel or "").strip()
    if re.search(r"VEVO$", name, re.I) and " " not in name:
        name = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", name[:-4])
    name = re.sub(r"\s*\b(official|vevo|channel|tv)\b\s*", " ", name, flags=re.I)
    return re.sub(r"\s+", " ", name).strip() or (channel or "").strip()


def song_from_video(raw_title, channel, track=None, artist=None):
    """Best guess at (title, artist) for a YouTube video."""
    if track and artist:
        return clean_title(track), artist.strip()
    if re.search(r"\s-\sTopic$", channel or ""):
        return clean_title(raw_title), clean_channel(channel)
    title, uploader = clean_title(raw_title), clean_channel(channel)
    parts = DASH.split(title, maxsplit=1)
    if len(parts) == 2 and all(p.strip() for p in parts):
        left, right = (p.strip(" \"“”'") for p in parts)
        if VERSION.search(right) and compact(left) and not DASH.search(right) and \
                not compact(VERSION.sub("", right)):
            return title, uploader  # "Song - Live": the dash is not artist/title
        if compact(right) and compact(right) == compact(uploader) != compact(left):
            left, right = right, left  # "Song - Artist"
        return right, left
    return title, uploader or "Unknown artist"


# ---------- same-song detection ----------

def words(text):
    text = unicodedata.normalize("NFKD", (text or "").casefold())
    text = "".join(c for c in text if not unicodedata.combining(c))
    text = re.sub(r"['’`´]", "", text).replace("&", " and ")
    return [ROMAN.get(w, w) for w in re.findall(r"[^\W_]+", text)]


def compact(text):
    return "".join(words(text))


def artist_keys(artist, title=""):
    text = " , ".join([artist or ""] + FEAT.findall(title or ""))
    parts = re.split(r",|;|&|\band\b|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b|\bvs\.?|\s+x\s+", text, flags=re.I)
    keys = set()
    for part in parts + [artist or ""]:
        w = words(part)
        if len(w) > 1 and w[0] == "the":
            w = w[1:]
        if w:
            keys.add("".join(w))
    return keys


def version_of(title):
    """'' for the normal recording, else a label such as 'live' or 'aviciiremix'."""
    chunks = BRACKETS.findall(title) + DASH.split(BRACKETS.sub("", title))[1:]
    chunks += re.findall(r"\b(?:live (?:at|from|in|on)\b.*|sped up|slowed.*|nightcore|karaoke.*)$", title, re.I)
    found = set()
    for chunk in chunks:
        for m in VERSION.finditer(SAME_MIX.sub("", chunk)):
            word = m.group(1).lower().replace(" ", "")
            # Remixes by different people are different; 'live' is 'live' wherever it was.
            found.add(compact(chunk) if word in ("remix", "rmx", "mix", "bootleg") else word)
    return "+".join(sorted(found))


class Fingerprint:
    def __init__(self, song):
        self.song = song
        title = FEAT.sub("", clean_title(song["title"]))
        self.version = version_of(title)
        def drop(m):
            return "" if VERSION.search(m.group(1)) else m.group(0)
        plain = BRACKETS.sub(drop, title)
        if self.version:
            head = DASH.split(plain)[0]
            plain = re.sub(r"\s+(live (at|from|in|on)\b.*|sped up|slowed.*|nightcore|karaoke.*)$", "", head, flags=re.I)
        self.full = compact(plain) or compact(title)
        self.short = compact(BRACKETS.sub("", plain)) or self.full
        self.numbers = [w for w in words(plain) if w.isdigit()]
        self.artists = artist_keys(song["artist"], song["title"])
        self.artist = compact(song["artist"])
        self.duration = song.get("duration")

    def same_song(self, other):
        if self.version != other.version or self.numbers != other.numbers:
            return False
        titles_equal = self.full == other.full or self.short == other.short
        if self.artists & other.artists:
            if titles_equal:
                return True
            if min(len(self.full), len(other.full)) >= 8:
                m = SequenceMatcher(None, self.full, other.full)
                return m.real_quick_ratio() >= .92 and m.quick_ratio() >= .92 and m.ratio() >= .92
            return False
        if self.full == other.artist and self.artist == other.full:
            return True  # artist and title swapped
        # Re-uploads by a random channel: the artist is hidden in the title, or only the length gives it away.
        if self.full in other.combined() or other.full in self.combined():
            return True
        return titles_equal and bool(self.duration and other.duration) and abs(self.duration - other.duration) <= 2

    def combined(self):
        return {a + self.full for a in self.artists} | {self.full + a for a in self.artists}


class SongIndex:
    """All songs already in the list; find() returns the one that is the same song, if any."""

    def __init__(self, songs):
        self.videos, self.prints = {}, []
        for s in songs:
            self.add(s)

    def add(self, song):
        self.videos[song["video_id"]] = song
        self.prints.append(Fingerprint(song))

    def find(self, song):
        if song["video_id"] in self.videos:
            return self.videos[song["video_id"]]
        fp = Fingerprint(song)
        return next((p.song for p in self.prints if fp.same_song(p)), None)
