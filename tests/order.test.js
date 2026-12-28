import assert from "node:assert/strict";
import test from "node:test";
import { trackNumbers } from "../js/albums.js";
import { byAlbum, byOwnOrder, groupKey, move, resetAlbum } from "../js/order.js";

const S = (id, album, track, more) => ({ id, title: id, artist: "Pink Floyd", album, ...(track !== undefined && { track }), year: 1979, ...more });
const ids = (songs) => songs.map((s) => s.id).join(" ");
const wall = [S("hey", "The Wall", 2001), S("mother", "The Wall", 1006), S("odd", "The Wall", null), S("brick", "The Wall", 1005),
  S("dogs", "Animals", 1002, { year: 1977 }), S("emily", "", undefined, { year: 1967 }), S("kinks", "Face", 1001, { artist: "The Kinks", year: 1966 })];

test("albums play in track order, both discs, unknown tracks last", () => {
  assert.equal(ids(byAlbum(wall)), "kinks dogs brick mother hey odd emily");
});

test("moving one song leaves the others automatic", () => {
  let next = move(wall, "hey", { after: null, before: "brick" }, "album");
  assert.equal(ids(byAlbum(next)), "kinks dogs hey brick mother odd emily");
  assert.equal(next.filter((s) => s.place !== undefined).length, 1);
  next = move(next, "brick", { after: "mother" }, "album");
  assert.equal(ids(byAlbum(next)), "kinks dogs hey mother brick odd emily");
  // A song added later still lands on its own track
  assert.equal(ids(byAlbum([...next, S("young", "The Wall", 1009)])), "kinks dogs hey mother brick young odd emily");
  assert.equal(ids(byAlbum(resetAlbum(next, groupKey(wall[0])))), ids(byAlbum(wall)));
});

test("moving next to a song without a number, to the same place, or out of the album", () => {
  assert.equal(ids(byAlbum(move(wall, "odd", { before: "brick" }, "album"))), "kinks dogs odd brick mother hey emily");
  assert.equal(ids(byAlbum(move(wall, "brick", { after: "odd" }, "album"))), "kinks dogs mother hey odd brick emily");
  assert.equal(move(wall, "mother", { after: "brick" }, "album"), null);
  assert.equal(move(wall, "mother", { after: "dogs" }, "album"), null);
  assert.equal(move(wall, "gone", { after: "dogs" }, "album"), null);
});

test("our own order runs through everything", () => {
  let next = move(wall, "emily", { before: "kinks" }, "own");
  assert.equal(ids(byOwnOrder(next)), "emily kinks dogs brick mother hey odd");
  assert.equal(ids(byAlbum(next)), ids(byAlbum(wall)));
  next = move(next, "hey", { after: "emily" }, "own");
  assert.equal(ids(byOwnOrder([S("new", "Animals", 1001), ...next])), "emily hey kinks dogs brick mother odd new");
  // Any number of moves between the same two songs
  let random = 7;
  let order = byOwnOrder(next).map((s) => s.id);
  for (let i = 0; i < 400; i++) {
    random = (random * 16807) % 2147483647;
    const id = order[order.length - 1 - (random % 3)], rest = order.filter((x) => x !== id);
    next = move(next, id, { after: rest[0] }, "own") || next;
    order = [rest[0], id, ...rest.slice(1)];
    assert.equal(ids(byOwnOrder(next)), order.join(" "));
  }
});

test("track numbers from MusicBrainz", async () => {
  const credit = [{ name: "Pink Floyd" }], asked = [];
  const T = (title, length) => ({ title, length: length * 1000 });
  const answers = {
    release: { releases: [
      { id: "tribute", title: "The Wall", date: "1970", "artist-credit": [{ name: "Someone" }] },
      { id: "deluxe", title: "The Wall", date: "2012", "track-count": 60, "artist-credit": credit },
      { id: "first", title: "The Wall", date: "1979-11-30", "track-count": 26, "artist-credit": credit }] },
    "release/first": { media: [{ position: 1, tracks: [T("Another Brick in the Wall, Part 1", 191), T("Another Brick in the Wall, Part 2", 239), T("Mother", 333)].map((t, i) => ({ ...t, position: i + 3 })) },
      { position: 2, tracks: [{ ...T("Comfortably Numb", 383), position: 6 }] }] },
    "release/deluxe": { media: [{ position: 5, tracks: [{ ...T("The Doctor", 180), position: 2 }] }] },
  };
  globalThis.fetch = async (url) => {
    const what = new URL(url).pathname.replace("/ws/2/", "");
    asked.push(what);
    return new Response(JSON.stringify(answers[what] || {}));
  };
  const songs = [["a", "another brick in the wall", 230], ["b", "Comfotably Numb", 543], ["c", "Mother (Live)", 300], ["d", "The Doctor", 180], ["e", "Dogs", 1026]]
    .map(([id, title, duration]) => ({ id, title, duration, album: "The Wall", artist: "Pink Floyd" }));
  assert.deepEqual([...await trackNumbers(songs)], [["a", 1004], ["b", 2006], ["c", 1005], ["d", 105002], ["e", null]]);
  assert.deepEqual(asked, ["release", "release/first", "release/deluxe"]);
});
