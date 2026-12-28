// The whole site minus the page, against a pretend GitHub and YouTube.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import * as accounts from "../js/accounts.js";
import * as list from "../js/songs.js";
import { findAlternative, findBlocked } from "../js/youtube.js";

const KEY = "github_pat_" + "a".repeat(82), KEY2 = "github_pat_" + "b".repeat(82), YT = "AIza" + "x".repeat(35);
const ADMIN = { username: "Robin", name: "Robin", password: "correct horse 1", github: KEY, youtube: YT };
let files, goodKey, apiReads, beforeSave;

const VIDEOS = {
  aaaaaaaaaaa: ["Queen - Bohemian Rhapsody (Official Video)", "Queen Official", "PT5M59S"],
  bbbbbbbbbbb: ["Bohemian Rhapsody", "Queen - Topic", "PT5M55S"],
  ccccccccccc: ["a-ha - Take On Me", "a-ha", "PT3M45S"],
  ddddddddddd: ["Queen - Bohemian Rhapsody (Live Aid)", "Queen", "PT5M59S"],
  eeeeeeeeeee: ["Queen - Bohemian Rhapsody (Lyrics)", "fan", "PT5M58S"],
  fffffffffff: ["Queen - Bohemian Rhapsody", "fan 2", "PT5M59S", "blocked"],
  hhhhhhhhhhh: ["Queen - Bohemian Rhapsody (Official Video)", "Queen", "PT5M59S", "blocked"],
};
const reply = (status, body) => new Response(JSON.stringify(body), { status });

globalThis.fetch = async (address, { method = "GET", headers = {}, body } = {}) => {
  const url = new URL(address), file = url.pathname.split("/").pop(), token = headers.Authorization?.slice(7);
  if (url.host === "raw.githubusercontent.com") return new Response(files[file].text);
  if (url.host === "www.googleapis.com") {
    if (url.searchParams.get("key") !== YT) return reply(400, { error: { message: "API key not valid." } });
    if (file === "search") return reply(200, { items: ["ddddddddddd", "eeeeeeeeeee", "fffffffffff", "aaaaaaaaaaa"].map((videoId) => ({ id: { videoId } })) });
    if (file === "playlistItems") {
      const second = url.searchParams.get("pageToken");
      const ids = second ? ["ccccccccccc"] : ["aaaaaaaaaaa", "bbbbbbbbbbb", "ggggggggggg"];
      return reply(200, { items: ids.map((videoId) => ({ contentDetails: { videoId } })), ...(!second && { nextPageToken: "2" }) });
    }
    return reply(200, { items: url.searchParams.get("id").split(",").filter((id) => VIDEOS[id]).map((id) => ({
      id, snippet: { title: VIDEOS[id][0], channelTitle: VIDEOS[id][1] }, contentDetails: { duration: VIDEOS[id][2] }, status: { embeddable: !VIDEOS[id][3] } })) });
  }
  if (token && token !== goodKey) return reply(401, {});
  if (!token && apiReads-- <= 0) return reply(403, {});
  if (method === "PUT") {
    assert.equal(token, goodKey);
    if (beforeSave) { const run = beforeSave; beforeSave = null; await run(); }
    const { sha, content, branch } = JSON.parse(body);
    assert.equal(branch, "data");
    if (sha !== files[file].sha) return reply(409, {});
    files[file] = { text: Buffer.from(content, "base64").toString(), sha: String(Math.random()) };
    return reply(200, {});
  }
  // GitHub wraps base64 in lines
  return reply(200, { encoding: "base64", sha: files[file].sha, content: Buffer.from(files[file].text).toString("base64").replace(/.{60}/g, "$&\n") });
};

beforeEach(() => {
  files = { "songs.json": { text: "[]\n", sha: "1" }, "accounts.json": { text: "[]\n", sha: "1" } };
  goodKey = KEY; apiReads = 60; beforeSave = null;
});

test("first login is admin/admin, once", async () => {
  assert.equal(await accounts.login("admin", "nope"), null);
  assert.equal(await accounts.login("admin", "admin"), "setup");
  for (const bad of [{ username: "admin" }, { username: "" }, { password: "short" }, { name: " " }, { github: "ghp_classic" }, { password: "robin-robin-robin" }]) {
    await assert.rejects(accounts.setup({ ...ADMIN, ...bad }), undefined, JSON.stringify(bad));
  }
  const me = await accounts.setup(ADMIN);
  assert.equal(me.username, "robin");
  assert.equal(await accounts.login("admin", "admin"), null);
  assert.equal(await accounts.login("robin", "wrong password"), null);
  assert.deepEqual(await accounts.login("ROBIN", ADMIN.password), me);
  await assert.rejects(accounts.setup({ ...ADMIN, username: "thief" }), /already exists/);
});

test("nothing secret is readable in the public file", async () => {
  await accounts.setup(ADMIN);
  for (const secret of [KEY, YT, ADMIN.password]) assert.ok(!files["accounts.json"].text.includes(secret));
});

test("a wrong GitHub key can't set anything up", async () => {
  await assert.rejects(accounts.setup({ ...ADMIN, github: KEY2 }), /no longer accepts/);
  assert.equal(files["accounts.json"].text, "[]\n");
});

test("accounts: add, delete, change password, replace keys", async () => {
  let me = await accounts.setup(ADMIN);
  const mart = { username: "mart", name: "Märt", password: "another one 22" };
  await accounts.add(me, mart);
  await assert.rejects(accounts.add(me, mart), /taken/);
  let friend = await accounts.login("mart", mart.password);
  assert.equal(friend.name, "Märt");
  await assert.rejects(accounts.remove(friend, me.id), /main account/);
  await assert.rejects(accounts.remove(friend, friend.id), /using/);

  await assert.rejects(accounts.change(friend, { ...mart, password: "brand new pass", current: "nope" }), /current password/);
  const changed = await accounts.change(friend, { ...mart, password: "brand new pass", current: mart.password });
  assert.equal(await accounts.stillValid(friend), null);
  friend = changed;
  assert.ok(await accounts.stillValid(friend));
  assert.equal(await accounts.login("mart", mart.password), null);

  // The key expired: a new one reaches every account, with their old passwords.
  goodKey = KEY2;
  await assert.rejects(list.add(me, "https://youtu.be/aaaaaaaaaaa"), /no longer accepts/);
  me = await accounts.replaceKeys(me, { github: KEY2, youtube: "" });
  assert.ok(await accounts.stillValid(me));
  assert.equal(await accounts.stillValid(friend), null);
  friend = await accounts.login("mart", "brand new pass");
  assert.deepEqual(friend.keys, { github: KEY2, youtube: YT });

  await accounts.remove(me, friend.id);
  assert.equal(await accounts.login("mart", "brand new pass"), null);
  assert.equal(await accounts.stillValid(friend), null);
});

test("songs: add, duplicates, playlists, edit, remove", async () => {
  const me = await accounts.setup(ADMIN);
  await assert.rejects(list.add(me, "https://example.com"), /isn't a YouTube/);
  await assert.rejects(list.add(me, "https://youtu.be/ggggggggggg"), /doesn't exist/);
  let r = await list.add(me, "https://youtu.be/aaaaaaaaaaa");
  assert.equal(r.songs[0].title, "Bohemian Rhapsody");
  assert.equal(r.songs[0].by, "Robin");
  r = await list.add(me, "https://www.youtube.com/watch?v=aaaaaaaaaaa", { force: true });
  assert.ok(r.duplicates[0].sameVideo && r.songs.length === 1);

  const link = "https://www.youtube.com/watch?v=aaaaaaaaaaa&list=PLx";
  assert.deepEqual(await list.add(me, link), { choose: true });
  r = await list.add(me, link, { take: "playlist" });
  assert.deepEqual(r.added.map((s) => s.title), ["Take On Me"]);
  assert.equal(r.duplicates.length, 2);
  assert.equal(r.unavailable, 1);
  r = await list.add(me, "bbbbbbbbbbb", { force: true });
  assert.equal(r.songs.length, 3);

  let songs = await list.edit(me, "ccccccccccc", { title: "Öö", artist: "a-ha", released: "album", album: "Hunting High and Low" });
  assert.equal(songs.find((s) => s.id === "ccccccccccc").album, "Hunting High and Low");
  assert.ok(!files["songs.json"].text.includes("uploader"));
  const before = { title: "Bohemian Rhapsody", artist: "Queen" };
  songs = await list.saveAlbums(me, new Map([["aaaaaaaaaaa", { before, ...before, album: "A Night at the Opera", year: 1975 }], ["ccccccccccc", { before, ...before, album: "wrong" }]]));
  assert.deepEqual(songs.map((s) => s.album).sort(), ["A Night at the Opera", "Hunting High and Low", undefined]);
  songs = await list.edit(me, "aaaaaaaaaaa", { ...before, released: "single", album: "" });
  assert.deepEqual([songs.find((s) => s.id === "aaaaaaaaaaa").album, songs.find((s) => s.id === "aaaaaaaaaaa").year], ["", undefined]);
  assert.deepEqual(await list.load(null), songs);
  songs = await list.remove(me, songs[0]);
  assert.equal(songs.length, 2);
});

test("two people saving at the same moment both succeed", async () => {
  const me = await accounts.setup(ADMIN);
  beforeSave = () => list.add(me, "https://youtu.be/ccccccccccc");
  const r = await list.add(me, "https://youtu.be/aaaaaaaaaaa");
  assert.deepEqual(r.songs.map((s) => s.id), ["aaaaaaaaaaa", "ccccccccccc"]);
});

test("visitors still see the list after GitHub's hourly limit", async () => {
  apiReads = 0;
  assert.deepEqual(await list.load(null), []);
});

test("songs that can't play here get another upload of the same song", async () => {
  const me = await accounts.setup(ADMIN);
  const { songs: [song] } = await list.add(me, "https://youtu.be/hhhhhhhhhhh");
  assert.equal(song.blocked, "status");
  assert.deepEqual([...await findBlocked(YT, ["aaaaaaaaaaa", "hhhhhhhhhhh", "ggggggggggg"])], ["hhhhhhhhhhh", "ggggggggggg"]);
  // Not the live version, not another blocked one, and the closest in length.
  assert.equal(await findAlternative(YT, song), "aaaaaaaaaaa");
  assert.equal(await findAlternative(YT, song, ["aaaaaaaaaaa"]), "eeeeeeeeeee");
  assert.equal(await findAlternative(YT, song, ["aaaaaaaaaaa", "eeeeeeeeeee"]), null);
  let songs = await list.savePlayback(me, new Map([[song.id, { blocked: "status", alt: "aaaaaaaaaaa" }]]));
  assert.equal(songs[0].alt, "aaaaaaaaaaa");
  songs = await list.savePlayback(me, new Map([[song.id, null]]));
  assert.ok(!("blocked" in songs[0]) && !("alt" in songs[0]) && songs[0].title === "Bohemian Rhapsody");
});

test("track numbers, moving songs and going back to the album's order are saved", async () => {
  const me = await accounts.setup(ADMIN);
  await list.add(me, "https://youtu.be/aaaaaaaaaaa");
  let songs = (await list.add(me, "https://youtu.be/ccccccccccc")).songs;
  const [first, second] = songs, album = { artist: "Queen", released: "album", album: "Hits" };
  await list.edit(me, first.id, { title: "One", ...album });
  songs = await list.edit(me, second.id, { title: "Two", ...album });
  const key = "queen|0|hits", song = (id) => songs.find((s) => s.id === id);
  songs = await list.saveTracks(me, new Map([[first.id, 1001], [second.id, 1002]]), key);
  songs = await list.moveSong(me, song(first.id), { after: second.id }, "album");
  assert.ok(song(first.id).place > 1002);
  songs = await list.edit(me, first.id, { title: "One!", ...album });
  assert.ok(song(first.id).place && !("track" in song(first.id)), "a new title is looked up again, but stays where it was put");
  songs = await list.useAlbumOrder(me, song(first.id));
  assert.ok(!("place" in song(first.id)));
  songs = await list.edit(me, second.id, { title: "Two", ...album, album: "Other" });
  assert.ok(!("track" in song(second.id)));
});
