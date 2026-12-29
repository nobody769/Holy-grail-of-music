import assert from "node:assert/strict";
import { openAsBlob } from "node:fs";
import test from "node:test";
import { matchFile, readTags } from "../js/files.js";

test("reads title and artist from mp3, flac, ogg and m4a", async () => {
  for (const name of ["v23.mp3", "v24.mp3", "a.flac", "a.ogg", "a.m4a"]) {
    const tags = await readTags(await openAsBlob(new URL(`files/${name}`, import.meta.url)));
    assert.deepEqual({ ...tags }, { title: "Öö Laul", artist: "Ännä Õ" }, name);
  }
  assert.deepEqual(await readTags(new Blob(["nothing"])), {});
  assert.deepEqual(await readTags(new Blob([])), {});
});

test("finds the song a file belongs to", () => {
  const S = (id, title, artist) => ({ id, title, artist, duration: 200 });
  const songs = [S("1", "Time", "Pink Floyd"), S("2", "Hello", "Adele"), S("3", "Hello", "Lionel Richie"), S("4", "Another Brick in the Wall", "Pink Floyd"), S("5", "99 Luftballons", "Nena"), S("6", "Sorrow (New Edition)", "Pink Floyd")];
  const id = (name, tags = {}) => matchFile(name, tags, songs)?.id ?? null;
  assert.equal(id("x.mp3", { title: "Time (2011 Remaster)", artist: "Pink Floyd" }), "1");
  assert.equal(id("Pink Floyd - Time.mp3"), "1");
  assert.equal(id("04 Time.mp3"), "1");
  assert.equal(id("04. Pink_Floyd - Time.flac"), "1");
  assert.equal(id("Pink Floyd - The Dark Side of the Moon - 04 Time.flac"), "1");
  assert.equal(id("Hello.mp3"), null, "two songs are called that");
  assert.equal(id("Hello.mp3", { title: "Hello", artist: "Adele" }), "2");
  assert.equal(id("Time.mp3", { title: "Time", artist: "Hans Zimmer" }), null);
  assert.equal(id("99 Luftballons.mp3"), "5");
  assert.equal(id("Sorrow.mp3"), "6");
  assert.equal(id("IMG_2041.m4a"), null);
});
