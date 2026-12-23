import assert from "node:assert/strict";
import test from "node:test";
import { pick } from "../js/albums.js";
import { artistKey, baseTitle, songFromVideo, tidyNames } from "../js/matching.js";

test("messy uploader names become one artist", () => {
  const S = (title, artist, uploader = "someone") => ({ title, artist, uploader });
  const got = tidyNames([S("Time", "Pink Floyd"), S("Dogs", "PINK FLOYD"), S("High Hopes", "♫ Pink Floyd"), S("Mother", "(6)THE WALL: Pink Floyd"),
    S("Pink Floyd", "Keep Talking"), S("Creep", "Radiohead"), S("Pink Floyd", "Some Band", "Some Band"), S("Dreadlock Holiday", "10cc")]);
  assert.deepEqual(got.map((s) => `${s.artist}: ${s.title}`), ["Pink Floyd: Time", "Pink Floyd: Dogs", "Pink Floyd: High Hopes", "Pink Floyd: Mother",
    "Pink Floyd: Keep Talking", "Radiohead: Creep", "Some Band: Pink Floyd", "10cc: Dreadlock Holiday"]);
  assert.equal(tidyNames([S("Dogs", "PINK FLOYD")], [S("Time", "Pink Floyd")])[0].artist, "Pink Floyd");
  assert.deepEqual(songFromVideo("Hey You - Pink Floyd Cover (Different Solo)", "Melk Braga"), { title: "Hey You (Pink Floyd Cover) (Different Solo)", artist: "Melk Braga" });
  assert.deepEqual(songFromVideo("Money - Pink Floyd +HQ", "x"), { title: "Pink Floyd", artist: "Money" });
  assert.equal(artistKey("The Beatles"), artistKey("beatles"));
  assert.equal(baseTitle("Sorrow (New Edition)"), "Sorrow");
  assert.equal(baseTitle("(I Can't Get No) Satisfaction"), "(I Can't Get No) Satisfaction");
});

const release = (title, date, type, extra, credit) => ({ title, date, status: "Official", "release-group": { "primary-type": type, ...(extra && { "secondary-types": extra }) }, ...(credit && { "artist-credit": [{ name: credit }] }) });
const recording = (title, ...releases) => ({ title, "artist-credit": [{ name: "Pink Floyd", artist: { name: "Pink Floyd" } }], releases });

test("the studio album wins, else single", () => {
  const found = [
    recording("Money", release("Money", "1973-05", "Single"), release("A Collection", "1981", "Album", ["Compilation"]), release("The Dark Side of the Moon", "2011", "Album"), release("The Dark Side of the Moon", "1973-03-01", "Album")),
    recording("Money", release("Pulse", "1995", "Album", ["Live"])),
    recording("Money Talks", release("Other", "1950", "Album")),
  ];
  assert.deepEqual(pick(found, "money", "PINK FLOYD"), { title: "Money", artist: "Pink Floyd", album: "The Dark Side of the Moon", year: 1973 });
  assert.equal(pick(found, "Money (Live)", "Pink Floyd").album, "Pulse");
  assert.equal(pick(found, "Money", "Madonna"), null);
  assert.deepEqual(pick([recording("See Emily Play", release("See Emily Play", "1967-06-16", "Single"), release("Relics", "1971", "Album", ["Compilation"]), release("60s Hits", "1960", "Album", null, "Various Artists"))], "See Emily Play", "Pink Floyd"),
    { title: "See Emily Play", artist: "Pink Floyd", album: "", year: 1967 });
  assert.equal(pick([recording("Another Brick in the Wall, Part 2", release("The Wall", "1979", "Album"))], "another brick in the wall", "pink floyd").album, "The Wall");
});
