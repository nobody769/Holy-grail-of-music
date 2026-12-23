import assert from "node:assert/strict";
import test from "node:test";
import { pickNext } from "../js/shuffle.js";

// Repeatable randomness
const dice = (seed) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const library = Array.from({ length: 37 }, (_, i) => ({ id: "s" + i, artist: i < 25 ? "Pink Floyd" : "Artist " + (i % 6), album: "Album " + (i % 9) }));

function listen(songs, times, seed = 1) {
  const history = [], random = dice(seed);
  for (let i = 0; i < times; i++) history.push(pickNext(songs, history, random).id);
  return history;
}

test("no song returns soon, and all get their share", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const history = listen(library, 3700, seed), last = new Map(), plays = new Map();
    history.forEach((id, i) => {
      if (last.has(id)) assert.ok(i - last.get(id) > 22, "at least 22 other songs in between");
      last.set(id, i);
      plays.set(id, (plays.get(id) || 0) + 1);
    });
    assert.equal(plays.size, 37);
    assert.ok(Math.min(...plays.values()) > 85 && Math.max(...plays.values()) < 115, [...plays.values()].join());
  }
});

test("new songs come up soon, and the order isn't predictable", () => {
  const history = listen(library, 300), fresh = { id: "new", artist: "Someone", album: null };
  const after = [...history], random = dice(9);
  for (let i = 0; i < 25; i++) after.push(pickNext([...library, fresh], after, random).id);
  assert.ok(after.slice(300).includes("new"));
  assert.notDeepEqual(listen(library, 20, 1), listen(library, 20, 2));
});

test("the same album rarely plays twice in a row", () => {
  const history = listen(library, 4000), album = new Map(library.map((s) => [s.id, s.artist + s.album]));
  const repeats = history.filter((id, i) => i && album.get(id) === album.get(history[i - 1])).length;
  assert.ok(repeats / 4000 < 0.03, String(repeats));
});

test("tiny lists", () => {
  assert.equal(pickNext([], []), null);
  assert.equal(pickNext([library[0]], ["s0"]).id, "s0");
  assert.deepEqual(new Set(listen(library.slice(0, 2), 4).slice(0, 2)).size, 2);
  assert.equal(pickNext(library.slice(0, 2), ["s1", "s0"]).id, "s1");
});
