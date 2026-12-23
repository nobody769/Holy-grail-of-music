import assert from "node:assert/strict";
import test from "node:test";
import { SongIndex, songFromVideo } from "../js/matching.js";
import { isoSeconds, parseLink } from "../js/youtube.js";

test("names", () => {
  for (const [raw, channel, title, artist] of [
    ["Queen – Bohemian Rhapsody (Official Video Remastered)", "Queen Official", "Bohemian Rhapsody", "Queen"],
    ["Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)", "Rick Astley", "Never Gonna Give You Up", "Rick Astley"],
    ["Bohemian Rhapsody (Remastered 2011)", "Queen - Topic", "Bohemian Rhapsody", "Queen"],
    ["a-ha - Take On Me (Official Video) [Remastered in 4K]", "a-ha", "Take On Me", "a-ha"],
    ["Take On Me", "a-ha - Topic", "Take On Me", "a-ha"],
    ["Shake It Off", "TaylorSwiftVEVO", "Shake It Off", "Taylor Swift"],
    ["Nirvana - Smells Like Teen Spirit Official Music Video", "NirvanaVEVO", "Smells Like Teen Spirit", "Nirvana"],
    ["Live and Let Die (Remastered 2018)", "Paul McCartney - Topic", "Live and Let Die", "Paul McCartney"],
    ["Hallelujah - Leonard Cohen", "Leonard Cohen", "Hallelujah", "Leonard Cohen"],
    ["Hallelujah - Live", "Leonard Cohen", "Hallelujah - Live", "Leonard Cohen"],
    ["Queen - Radio Ga Ga (Live Aid 1985)", "Queen Official", "Radio Ga Ga (Live Aid 1985)", "Queen"],
    ["Terminaator - Juulikuu lumi", "Terminaator", "Juulikuu lumi", "Terminaator"],
    ["Öö - Sõjavägi HD", "Öö", "Sõjavägi", "Öö"],
    ["Кино - Группа крови", "Кино", "Группа крови", "Кино"],
    ["Blur - Song 2 (Official Music Video) [HD Upgrade]", "Blur", "Song 2", "Blur"],
    ["The Rolling Stones - (I Can't Get No) Satisfaction (Official Lyric Video)", "ABKCOVEVO", "(I Can't Get No) Satisfaction", "The Rolling Stones"],
    ["", "", "", "Unknown artist"],
  ]) assert.deepEqual(songFromVideo(raw, channel), { title, artist });
});

function isDuplicate(a, b) {
  const song = (id, [title, artist, duration]) => ({ id, title, artist, duration });
  const forward = !!new SongIndex([song("1", a)]).find(song("2", b));
  assert.equal(forward, !!new SongIndex([song("2", b)]).find(song("1", a)), "must work both ways");
  return forward;
}

test("same song", () => {
  for (const [a, b] of [
    [["Bohemian Rhapsody", "Queen", 354], ["Bohemian Rhapsody", "Queen", 360]],
    [["Take On Me", "a-ha"], ["Take on me", "A-HA"]],
    [["Highway to Hell", "AC/DC"], ["Highway To Hell", "ACDC"]],
    [["Hey Jude", "The Beatles"], ["Hey Jude", "Beatles"]],
    [["(I Can't Get No) Satisfaction", "The Rolling Stones"], ["Satisfaction", "Rolling Stones"]],
    [["Umbrella (feat. JAY-Z)", "Rihanna"], ["Umbrella", "Rihanna ft. Jay-Z"]],
    [["Under Pressure", "Queen & David Bowie"], ["Under Pressure", "David Bowie, Queen"]],
    [["Smells Like Teen Spirit", "Nirvana"], ["Smell Like Teen Spirit", "Nirvana"]],
    [["Bohemian Rhapsody", "Queen"], ["Queen Bohemian Rhapsody", "LyricsWorld"]],
    [["Bohemian Rhapsody", "Queen"], ["Queen", "Bohemian Rhapsody"]],
    [["Bohemian Rhapsody", "Queen", 355], ["Bohemian Rhapsody", "somefan99", 356]],
    [["Déjà Vu", "Beyoncé"], ["Deja Vu", "Beyonce"]],
    [["Heroes - 2017 Remaster", "David Bowie"], ["Heroes", "David Bowie"]],
    [["Creep (Acoustic)", "Radiohead"], ["Creep (Acoustic Version)", "Radiohead"]],
  ]) assert.ok(isDuplicate(a, b), `${a} = ${b}`);
});

test("different songs", () => {
  for (const [a, b] of [
    [["Another Brick in the Wall, Pt. 1", "Pink Floyd"], ["Another Brick in the Wall, Pt. 2", "Pink Floyd"]],
    [["Another Brick in the Wall, Part I", "Pink Floyd"], ["Another Brick in the Wall, Part II", "Pink Floyd"]],
    [["Creep", "Radiohead"], ["Creep (Acoustic)", "Radiohead"]],
    [["Hallelujah", "Leonard Cohen", 278], ["Hallelujah", "Jeff Buckley", 414]],
    [["Radio Ga Ga", "Queen"], ["Radio Ga Ga (Live Aid 1985)", "Queen"]],
    [["Levels (Skrillex Remix)", "Avicii"], ["Levels", "Avicii"]],
    [["Levels (Skrillex Remix)", "Avicii"], ["Levels (Cazzette Remix)", "Avicii"]],
    [["Hello", "Adele"], ["Hello", "Lionel Richie"]],
    [["I Want You", "Bob Dylan"], ["I Want You Back", "Bob Dylan"]],
    [["Queen", "Janelle Monáe"], ["Bohemian Rhapsody", "Queen"]],
    [["Live Forever", "Oasis"], ["Forever", "Oasis"]],
  ]) assert.ok(!isDuplicate(a, b), `${a} ≠ ${b}`);
});

test("links", () => {
  for (const [link, video, playlist] of [
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ", null],
    ["https://youtu.be/dQw4w9WgXcQ?si=abc&t=3", "dQw4w9WgXcQ", null],
    ["youtube.com/shorts/dQw4w9WgXcQ", "dQw4w9WgXcQ", null],
    ["https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDAMVMdQw4w9WgXcQ", "dQw4w9WgXcQ", null],
    ["https://www.youtube.com/playlist?list=PLabc_123-x", null, "PLabc_123-x"],
    ["https://m.youtube.com/watch?v=dQw4w9WgXcQ&list=PLabc", "dQw4w9WgXcQ", "PLabc"],
    ["https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ", null, null],
    ["http://[bad", null, null], ["", null, null],
  ]) assert.deepEqual(parseLink(link), { video, playlist }, link);
  assert.equal(isoSeconds("PT5M55S"), 355);
  assert.equal(isoSeconds("P0D"), null); // live streams
});

test("a big playlist against a big list stays quick", () => {
  const make = (n, tag) => Array.from({ length: n }, (_, i) => ({ id: tag + i, title: `${tag} number ${i} of a song`, artist: `Artist ${i % 300}`, duration: 200 }));
  const index = new SongIndex(make(3000, "old")), start = Date.now();
  for (const s of make(1000, "new")) index.find(s);
  assert.ok(Date.now() - start < 5000, `${Date.now() - start} ms`);
});
