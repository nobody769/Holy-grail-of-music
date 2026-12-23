import pytest

from grail.matching import SongIndex, song_from_video
from grail.youtube import iso_seconds, parse_link


@pytest.mark.parametrize("raw, channel, title, artist", [
    ("Queen – Bohemian Rhapsody (Official Video Remastered)", "Queen Official", "Bohemian Rhapsody", "Queen"),
    ("Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)", "Rick Astley", "Never Gonna Give You Up", "Rick Astley"),
    ("Bohemian Rhapsody (Remastered 2011)", "Queen - Topic", "Bohemian Rhapsody", "Queen"),
    ("a-ha - Take On Me (Official Video) [Remastered in 4K]", "a-ha", "Take On Me", "a-ha"),
    ("Take On Me", "a-ha - Topic", "Take On Me", "a-ha"),
    ("Shake It Off", "TaylorSwiftVEVO", "Shake It Off", "Taylor Swift"),
    ("Nirvana - Smells Like Teen Spirit Official Music Video", "NirvanaVEVO", "Smells Like Teen Spirit", "Nirvana"),
    ("Live and Let Die (Remastered 2018)", "Paul McCartney - Topic", "Live and Let Die", "Paul McCartney"),
    ("Hallelujah - Leonard Cohen", "Leonard Cohen", "Hallelujah", "Leonard Cohen"),
    ("Queen - Radio Ga Ga (Live Aid 1985)", "Queen Official", "Radio Ga Ga (Live Aid 1985)", "Queen"),
    ("Terminaator - Juulikuu lumi", "Terminaator", "Juulikuu lumi", "Terminaator"),
    ("Кино - Группа крови", "Кино", "Группа крови", "Кино"),
    ("Blur - Song 2 (Official Music Video) [HD Upgrade]", "Blur", "Song 2", "Blur"),
    ("The Rolling Stones - (I Can't Get No) Satisfaction (Official Lyric Video)", "ABKCOVEVO", "(I Can't Get No) Satisfaction", "The Rolling Stones"),
    ("", "", "", "Unknown artist"),
])
def test_names(raw, channel, title, artist):
    assert song_from_video(raw, channel) == (title, artist)


def is_dup(a, b):
    def song(i, s):
        return {"video_id": f"v{i}", "title": s[0], "artist": s[1], "duration": s[2] if len(s) > 2 else None}
    forward = SongIndex([song(1, a)]).find(song(2, b)) is not None
    assert forward == (SongIndex([song(2, b)]).find(song(1, a)) is not None), "must work both ways"
    return forward


@pytest.mark.parametrize("a, b", [
    (("Bohemian Rhapsody", "Queen", 354), ("Bohemian Rhapsody", "Queen", 360)),
    (("Take On Me", "a-ha"), ("Take on me", "A-HA")),
    (("Highway to Hell", "AC/DC"), ("Highway To Hell", "ACDC")),
    (("Hey Jude", "The Beatles"), ("Hey Jude", "Beatles")),
    (("(I Can't Get No) Satisfaction", "The Rolling Stones"), ("Satisfaction", "Rolling Stones")),
    (("Umbrella (feat. JAY-Z)", "Rihanna"), ("Umbrella", "Rihanna ft. Jay-Z")),
    (("Under Pressure", "Queen & David Bowie"), ("Under Pressure", "David Bowie, Queen")),
    (("Smells Like Teen Spirit", "Nirvana"), ("Smell Like Teen Spirit", "Nirvana")),
    (("Bohemian Rhapsody", "Queen"), ("Queen Bohemian Rhapsody", "LyricsWorld")),
    (("Bohemian Rhapsody", "Queen"), ("Queen", "Bohemian Rhapsody")),
    (("Bohemian Rhapsody", "Queen", 355), ("Bohemian Rhapsody", "somefan99", 356)),
    (("Déjà Vu", "Beyoncé"), ("Deja Vu", "Beyonce")),
    (("Heroes - 2017 Remaster", "David Bowie"), ("Heroes", "David Bowie")),
    (("Creep (Acoustic)", "Radiohead"), ("Creep (Acoustic Version)", "Radiohead")),
])
def test_same_song(a, b):
    assert is_dup(a, b)


@pytest.mark.parametrize("a, b", [
    (("Another Brick in the Wall, Pt. 1", "Pink Floyd"), ("Another Brick in the Wall, Pt. 2", "Pink Floyd")),
    (("Another Brick in the Wall, Part I", "Pink Floyd"), ("Another Brick in the Wall, Part II", "Pink Floyd")),
    (("Creep", "Radiohead"), ("Creep (Acoustic)", "Radiohead")),
    (("Hallelujah", "Leonard Cohen", 278), ("Hallelujah", "Jeff Buckley", 414)),
    (("Radio Ga Ga", "Queen"), ("Radio Ga Ga (Live Aid 1985)", "Queen") ),
    (("Levels (Skrillex Remix)", "Avicii"), ("Levels", "Avicii")),
    (("Levels (Skrillex Remix)", "Avicii"), ("Levels (Cazzette Remix)", "Avicii")),
    (("Hello", "Adele"), ("Hello", "Lionel Richie")),
    (("I Want You", "Bob Dylan"), ("I Want You Back", "Bob Dylan")),
    (("Queen", "Janelle Monáe"), ("Bohemian Rhapsody", "Queen")),
    (("Live Forever", "Oasis"), ("Forever", "Oasis")),
])
def test_different_song(a, b):
    assert not is_dup(a, b)


@pytest.mark.parametrize("link, expected", [
    ("https://www.youtube.com/watch?v=dQw4w9WgXcQ", ("dQw4w9WgXcQ", None)),
    ("https://youtu.be/dQw4w9WgXcQ?si=abc&t=3", ("dQw4w9WgXcQ", None)),
    ("youtube.com/shorts/dQw4w9WgXcQ", ("dQw4w9WgXcQ", None)),
    ("https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDAMVMdQw4w9WgXcQ", ("dQw4w9WgXcQ", None)),
    ("https://www.youtube.com/playlist?list=PLabc_123-x", (None, "PLabc_123-x")),
    ("https://m.youtube.com/watch?v=dQw4w9WgXcQ&list=PLabc", ("dQw4w9WgXcQ", "PLabc")),
    ("https://evil.example/watch?v=dQw4w9WgXcQ", (None, None)),
    ("https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ", (None, None)),
    ("file:///etc/passwd", (None, None)),
    ("http://[bad", (None, None)),
    ("", (None, None)),
])
def test_links(link, expected):
    assert parse_link(link) == expected


def test_iso():
    assert iso_seconds("PT5M55S") == 355 and iso_seconds("PT1H") == 3600
