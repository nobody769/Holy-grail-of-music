import * as accounts from "./accounts.js";
import { Busy, lookUp, trackNumbers } from "./albums.js";
import { byAlbum, byOwnOrder, groupKey, move } from "./order.js";
import * as list from "./songs.js";
import { artistKey, compact } from "./matching.js";
import { Player } from "./player.js";
import { FilePlayer } from "./fileplayer.js";
import { loadFiles, matchFile, readTags, removeAllFiles, removeFile, saveFile } from "./files.js";
import { pickNext } from "./shuffle.js";
import { fetchVideo, findAlternative, findBlocked } from "./youtube.js";

const $ = (id) => document.getElementById(id);
let shownIds = [], songs = [], me = null, setupMode = false, fresh = new Set(), loadedAt = 0, searching = 0, ordering = false, dragging = false;

/* The login is remembered in this browser until you log out. */
const memory = {
  get() { try { return JSON.parse(localStorage.getItem("holy-grail")); } catch { return null; } },
  set(value) { try { value ? localStorage.setItem("holy-grail", JSON.stringify(value)) : localStorage.removeItem("holy-grail"); } catch { /* private window */ } },
};
function setMe(session) {
  me = session;
  memory.set(session);
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null));
  return node;
}

/* ---------- list ---------- */

function clock(s) {
  if (!s) return "?";
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

function total(s) {
  const minutes = Math.round(s / 60), h = Math.floor(minutes / 60), m = minutes % 60;
  return h ? `${h} h ${m} min` : `${m} min`;
}

/* Colours: one hue per artist, one shade of it per album, and only an outline for singles. */
const HUES = Array.from({ length: 16 }, (_, i) => 35 + i * 19.5); // skips the reds of the page itself
let colours = new Map(); // song id -> { bg, fg, line }

function assignColours() {
  const hues = new Map(), albums = new Map();
  let free = [...HUES];
  const gap = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
  for (const s of [...songs].reverse()) { // oldest first, so adding songs doesn't recolour the rest
    const key = artistKey(s.artist);
    if (!hues.has(key)) {
      if (!free.length) free = [...HUES];
      // The free hue that is furthest from the ones in use.
      const used = [...hues.values()], room = (hue) => Math.min(...used.map((u) => gap(u, hue)));
      const hue = used.length ? free.reduce((a, b) => (room(b) > room(a) ? b : a)) : HUES[8];
      free.splice(free.indexOf(hue), 1);
      hues.set(key, hue);
      albums.set(key, new Map());
    }
    if (s.album) albums.get(key).set(compact(s.album), s.year || 9999);
  }
  colours = new Map(songs.map((s) => {
    const key = artistKey(s.artist), hue = hues.get(key);
    const line = `oklch(.8 .11 ${hue})`;
    if (s.album === "") return [s.id, { bg: "transparent", fg: line, line }];
    const order = [...albums.get(key)].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([name]) => name);
    const i = s.album ? order.indexOf(compact(s.album)) : 0, n = s.album ? order.length : 1;
    // Neighbouring albums alternate between a dark and a light half, so they never look alike.
    const dark = i % 2 === 0, half = Math.max(1, Math.ceil(n / 2) - 1), t = n > 2 ? Math.floor(i / 2) / half : .6;
    const light = dark ? .34 + .19 * t : .68 + .19 * t;
    return [s.id, { bg: `oklch(${light.toFixed(3)} ${dark ? .085 : .105} ${hue})`, fg: dark ? `oklch(.97 .02 ${hue})` : `oklch(.2 .05 ${hue})`, line }];
  }));
}

function paint(node, song) {
  const c = colours.get(song.id);
  node.style.setProperty("--bg", c.bg);
  node.style.setProperty("--fg", c.fg);
  node.style.setProperty("--line", c.line);
  node.classList.toggle("single", song.album === "");
}

function icon(path) {
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  p.setAttribute("d", path);
  svg.append(p);
  return svg;
}

/* Which upload plays: the song's own, another one when YouTube blocks that here, or null when there is none. */
const blockedNow = new Set(); // found out while playing, for visitors who can't save it
let ownFiles = new Map(); // song id -> music file someone added on this device
const playId = (song) => (ownFiles.has(song.id) ? song.id : blockedNow.has(playedAs(song)) ? null : playedAs(song));
const playedAs = (song) => (song.blocked ? song.alt || null : song.id);
const onYouTube = (id) => `https://www.youtube.com/watch?v=${id}`;

/** grouped: the headings already say the artist and album. */
function spine(song, grouped) {
  const li = el("li", { className: "spine" },
    el(playId(song) ? "button" : "a", { className: "play", ...(playId(song)
      ? { type: "button", onclick: () => (song.id === current ? togglePlay() : start(song.id)) }
      : { href: onYouTube(song.id), target: "_blank", rel: "noopener" }) },
      el("img", { src: `https://i.ytimg.com/vi/${song.id}/mqdefault.jpg`, alt: "", loading: "lazy" })),
    el("div", { className: "names" },
      el("a", { href: `https://www.youtube.com/watch?v=${song.id}`, target: "_blank", rel: "noopener",
        textContent: song.title, title: `${song.title}, added by ${song.by}` }),
      grouped ? null : el("span", { className: "artist", textContent: song.artist },
        song.album != null ? el("span", { className: "album", textContent: song.album || "Single" }) : null),
      !playId(song) ? el("span", { className: "badge", textContent: "Only on YouTube", title: "YouTube doesn't let this one play on other websites" })
        : ownFiles.has(song.id) ? el("span", { className: "badge", textContent: "Your file", title: "Plays from your own file on this device, also with the screen off" })
        : song.blocked ? el("span", { className: "badge", textContent: "Other upload", title: "The original can't play here, so another upload of the same song plays instead" }) : null),
    el("span", { className: "length", textContent: clock(song.duration), title: song.duration ? "" : "Length unknown" }));
  li.dataset.id = song.id;
  paint(li, song);
  // 2 minutes or less = shortest spine, 7 minutes or more = full width.
  const share = Math.min(1, Math.max(0, ((song.duration || 0) - 120) / 300));
  li.style.setProperty("--w", `${64 + 36 * share}%`);
  if (fresh.has(song.id)) li.classList.add("new");
  if (me && ordering) {
    const grip = el("button", { type: "button", className: "grip", title: "Drag to move" }, icon("M5 8h14M5 12h14M5 16h14"));
    grip.setAttribute("aria-label", `Move ${song.title}. Use the up and down arrow keys, or drag.`);
    grip.onpointerdown = (e) => drag(e, li, song);
    grip.onkeydown = (e) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      nudge(li, song, e.key === "ArrowUp" ? -1 : 1);
    };
    li.append(el("div", { className: "icons" }, grip));
  } else if (me) {
    const edit = el("button", { type: "button", title: "Edit", onclick: () => openEdit(song) }, icon("M4 20l1-5L16 4l4 4L9 19z"));
    const remove = el("button", { type: "button", title: "Remove", onclick: () => removeSong(song) }, icon("M6 6l12 12M18 6L6 18"));
    edit.setAttribute("aria-label", `Edit ${song.title}`);
    remove.setAttribute("aria-label", `Remove ${song.title}`);
    li.append(el("div", { className: "icons" }, edit, remove));
  }
  return li;
}

const plain = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const albumYear = (song) => songs.find((s) => s.year && s.album && compact(s.album) === compact(song.album) && artistKey(s.artist) === artistKey(song.artist))?.year || 9999;

function withHeadings(shown) {
  const rows = [];
  let artist = null, album;
  for (const song of shown) {
    if (artistKey(song.artist) !== artist) {
      artist = artistKey(song.artist);
      album = undefined;
      rows.push(el("li", { className: "artist-head" }, el("h2", { textContent: song.artist })));
    }
    const key = groupKey(song);
    if (key !== album) {
      album = key;
      const year = song.album ? albumYear(song) : 9999;
      const name = song.album || (song.album === "" ? "Singles"
        : songs.some((s) => s.album === undefined && groupKey(s) === key) ? (me && !albumsPaused ? "Looking up the album" : me ? "Album not looked up yet, trying again soon" : "Album not looked up yet")
          : me ? "Album not found, add it with the pencil" : "Album not known");
      rows.push(el("li", { className: "album-head" }, el("h3", { textContent: name }), year < 9999 ? el("span", { textContent: year }) : null,
        ordering && song.album && songs.some((s) => s.place !== undefined && groupKey(s) === key)
          ? el("button", { type: "button", className: "link", textContent: "Use the album's order", onclick: () => resetOrder(song) }) : null));
    }
    rows.push(spine(song, true));
  }
  return rows;
}

const searched = (query) => songs.filter((s) => plain(query.trim()).split(/\s+/).every((w) => plain(`${s.title} ${s.artist}`).includes(w)));

function render() {
  if (dragging) return; // never redraw the list under someone's finger; dropping the song does it
  const query = $("search").value, sort = $("sort").value;
  let shown = searched(query);
  const by = (key) => (a, b) => a[key].localeCompare(b[key], undefined, { sensitivity: "base", numeric: true });
  if (sort === "title") shown.sort(by("title"));
  if (sort === "artist") shown = byAlbum(songs).filter((s) => shown.includes(s));
  if (sort === "own") shown = byOwnOrder(songs).filter((s) => shown.includes(s));
  if (sort === "length") shown.sort((a, b) => (b.duration || 0) - (a.duration || 0));
  const grabbed = document.activeElement?.closest(".grip")?.closest(".spine").dataset.id; // moving with the arrow keys
  shownIds = shown.map((s) => s.id);
  $("songs").replaceChildren(...(sort === "artist" ? withHeadings(shown) : shown.map((s) => spine(s, false))));
  showPlaying();
  if (grabbed) $("songs").querySelector(`[data-id="${CSS.escape(grabbed)}"] .grip`)?.focus();
  fresh.clear();

  const seconds = songs.reduce((n, s) => n + (s.duration || 0), 0);
  $("totals").textContent = songs.length
    ? `${songs.length} ${songs.length === 1 ? "song" : "songs"}, ${total(seconds)} of music${searching ? `. Finding albums, ${searching} to go` : ""}` : "";
  $("filters").hidden = !songs.length;
  $("zip").disabled = !songs.length;
  $("shuffle").disabled = !shown.length;
  $("order").hidden = !me;
  $("order").setAttribute("aria-pressed", ordering);
  $("order").textContent = ordering ? "Done" : "Change order";
  $("order-help").hidden = !ordering;
  $("order-help").textContent = sort === "own" ? "Drag songs by the lines on the right. Everyone sees this order when they sort by Our own order."
    : "Drag songs by the lines on the right to move them inside their album. To mix albums, sort by Our own order.";
  $("empty").hidden = shown.length > 0;
  $("empty").textContent = songs.length ? "No song or artist matches that search."
    : me ? "The list is empty. Paste a YouTube link above to add the first song."
      : "The list is empty. Log in to add the first song.";
}

function show(newSongs) {
  songs = newSongs;
  loadedAt = Date.now();
  assignColours();
  render();
  findAlbums();
  checkPlayback();
}
const loadSongs = async () => show(await list.load(me));

function showUser() {
  if (!me) ordering = false;
  $("open-login").hidden = !!me;
  $("logout").hidden = $("open-settings").hidden = $("tools").hidden = $("who").hidden = !me;
  $("who").textContent = me ? me.name : "";
  if (!me) $("report").hidden = true;
  render();
}

/* ---------- dialogs ---------- */

for (const b of document.querySelectorAll("[data-close]")) b.onclick = () => b.closest("dialog").close();
// Browsers let a second Escape close any dialog, so this one comes straight back until setup is done.
$("setup-dialog").addEventListener("cancel", (e) => e.preventDefault());
$("setup-dialog").addEventListener("close", () => { if (setupMode) $("setup-dialog").showModal(); });

function onSubmit(id, action) {
  $(id).addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target, button = form.querySelector("button.gold"), error = form.querySelector(".error");
    if (error) error.textContent = "";
    button.disabled = true;
    try {
      await action(Object.fromEntries(new FormData(form)), form);
    } catch (err) {
      if (error) error.textContent = err.message;
      else say(err.message);
    } finally {
      button.disabled = false;
    }
  });
}

/** A question with buttons; resolves to the chosen value, or null when dismissed. */
function ask(title, text, options) {
  const dialog = $("ask-dialog");
  $("ask-title").textContent = title;
  $("ask-text").textContent = text;
  return new Promise((resolve) => {
    let answer = null;
    $("ask-buttons").replaceChildren(...options.map(([label, value], i) =>
      el("button", { type: "button", className: i ? "plain" : "gold", textContent: label, onclick: () => { answer = value; dialog.close(); } })));
    dialog.onclose = () => resolve(answer);
    dialog.showModal();
  });
}

/* ---------- login and accounts ---------- */

$("open-login").onclick = () => { $("login").reset(); $("login").querySelector(".error").textContent = ""; $("login-dialog").showModal(); };

onSubmit("login", async ({ username, password }, form) => {
  const result = await accounts.login(username, password);
  if (!result) throw new Error("Wrong username or password.");
  form.reset();
  $("login-dialog").close();
  if (result === "setup") {
    setupMode = true;
    $("setup-dialog").showModal();
    return;
  }
  setMe(result);
  showUser();
  findAlbums();
  checkPlayback();
});

function logout() {
  setupMode = false;
  setMe(null);
  document.querySelectorAll("dialog[open]").forEach((d) => d.close());
  showUser();
}
$("logout").onclick = $("setup-logout").onclick = logout;

/** Look up one well-known video, so a bad YouTube key is caught while pasting it. */
const tryYoutubeKey = (key) => fetchVideo(key.trim(), "dQw4w9WgXcQ");

onSubmit("setup", async (data, form) => {
  if (data.password !== data.again) throw new Error("The two passwords aren't the same.");
  await tryYoutubeKey(data.youtube);
  setMe(await accounts.setup(data));
  setupMode = false;
  form.reset();
  $("setup-dialog").close();
  showUser();
});

async function loadUsers() {
  const users = await accounts.list(me);
  $("users").replaceChildren(...users.map((u) => el("li", {},
    el("span", { className: "who" }, el("b", { textContent: u.name }), ` ${u.username}${u.main ? ", main account" : ""}${u.id === me.id ? " (you)" : ""}`),
    u.main || u.id === me.id ? null : el("button", {
      type: "button", className: "plain", textContent: "Delete",
      onclick: async () => {
        if (!await ask(`Delete ${u.name}'s account?`,
          "They can no longer log in, and their songs stay in the list. If you don't trust them any more, also replace the GitHub key below and delete the old one on GitHub, because a skilled person could have kept a copy.",
          [["Delete account", true], ["Cancel", null]])) return;
        try {
          await accounts.remove(me, u.id);
          await loadUsers();
        } catch (e) {
          settingsError(e);
        }
      },
    }))));
}
const settingsError = (e) => { $("new-user").querySelector(".error").textContent = e.message; };

$("open-settings").onclick = () => {
  const form = $("my-account");
  for (const id of ["my-account", "new-user", "new-keys"]) $(id).reset();
  document.querySelectorAll("#settings-dialog .error").forEach((p) => { p.textContent = ""; });
  form.elements.name.value = me.name;
  form.elements.username.value = me.username;
  $("settings-dialog").showModal();
  loadUsers().catch(settingsError);
};

onSubmit("new-user", async (data, form) => {
  await accounts.add(me, data);
  form.reset();
  await loadUsers();
});

onSubmit("my-account", async (data) => {
  setMe(await accounts.change(me, data));
  $("settings-dialog").close();
  showUser();
  say("Your account was changed.");
});

onSubmit("new-keys", async (data) => {
  if (!data.github.trim() && !data.youtube.trim()) throw new Error("Paste at least one new key.");
  if (data.youtube.trim()) await tryYoutubeKey(data.youtube);
  setMe(await accounts.replaceKeys(me, data));
  $("settings-dialog").close();
  say("The keys were replaced for every account. Everyone else has to log out and in again.");
});

/* ---------- songs ---------- */

function say(text, items = []) {
  $("report").replaceChildren(el("p", { textContent: text }),
    el("button", { type: "button", className: "plain", textContent: "Hide", onclick: () => { $("report").hidden = true; } }));
  if (items.length) $("report").append(el("ul", {}, ...items));
  $("report").hidden = false;
}

const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function duplicateRow({ song, sameVideo, twin }) {
  const same = sameVideo ? "the same video is already in the list" : `already in the list as ${twin.title} by ${twin.artist}`;
  const button = sameVideo ? null : el("button", { type: "button", className: "quiet", textContent: "Add anyway" });
  const row = el("li", {}, el("span", { textContent: `${song.title} by ${song.artist}: ${same}` }), button);
  if (button) button.onclick = async () => {
    button.disabled = true;
    try {
      const result = await list.add(me, song.id, { force: true });
      fresh.add(song.id);
      button.replaceWith("Added");
      checkAgain();
      show(result.songs);
    } catch (e) {
      button.disabled = false;
      row.firstChild.textContent = e.message;
    }
  };
  return row;
}

onSubmit("add", async ({ url }, form) => {
  const button = $("add-button");
  button.textContent = "Adding…";
  $("report").hidden = true;
  try {
    let result = await list.add(me, url);
    if (result.choose) {
      const take = await ask("Song or playlist?", "This link is a song inside a playlist.",
        [["Add the whole playlist", "playlist"], ["Add only the song", "song"], ["Cancel", null]]);
      if (!take) return;
      result = await list.add(me, url, { take });
    }
    form.reset();
    result.added.forEach((s) => fresh.add(s.id));
    const { added, duplicates, unavailable, playlist } = result, parts = [];
    if (added.length === 1) parts.push(`Added ${added[0].title} by ${added[0].artist}.`);
    else if (added.length) parts.push(`Added ${count(added.length, "song")}.`);
    if (added.some((s) => !s.duration)) parts.push("YouTube didn't share the length.");
    if (duplicates.length) parts.push(playlist ? `Skipped ${count(duplicates.length, "duplicate")}.` : "You already have this song.");
    if (unavailable) parts.push(`${count(unavailable, "private or deleted video")} left out.`);
    say(parts.join(" "), duplicates.map(duplicateRow));
    if (added.length === 1) $("report").querySelector("p").append(" ", el("button", { type: "button", className: "link", textContent: "Show it in the list", onclick: () => reveal(added[0].id) }));
    $("search").value = "";
    checkAgain();
    show(result.songs);
  } finally {
    button.textContent = "Add";
  }
});

/* One album at a time: get its track list and put our songs in that order. */
async function findTracks() {
  const done = new Set();
  for (;;) {
    const song = me && songs.find((s) => s.album && s.track === undefined && !done.has(groupKey(s)));
    if (!song) return;
    const key = groupKey(song);
    done.add(key);
    searching = 1;
    $("totals").textContent = $("totals").textContent.replace(/\. (Finding|Sorting).*|$/, `. Sorting ${song.album}`);
    const numbers = await trackNumbers(songs.filter((s) => groupKey(s) === key));
    if (me) show(await list.saveTracks(me, numbers, key));
  }
}

/* Songs without album details are looked up in the background, for whoever is logged in. */
let albumsPaused = false, albumsTimer = null;
let askAgain = false; // also songs that weren't found earlier
function pauseAlbums(e) {
  if (!(e instanceof Busy)) console.warn(e);
  albumsPaused = true;
  clearTimeout(albumsTimer);
  albumsTimer = setTimeout(() => { albumsPaused = false; findAlbums(); }, 3 * 60_000);
}
/** Call before showing a list that a song was added to or removed from: everything unfinished gets another try. */
function checkAgain() {
  clearTimeout(albumsTimer);
  albumsPaused = playbackPaused = false;
  askAgain = true;
}

async function findAlbums() {
  if (searching || albumsPaused || !me) return;
  const seen = new Set(), open = (s) => (s.album === undefined || (askAgain && s.album === null)) && !seen.has(s.id), next = () => songs.find(open);
  let found = new Map();
  const save = async () => {
    if (!found.size) return;
    const batch = found;
    found = new Map();
    show(await list.saveAlbums(me, batch));
  };
  try {
    for (let song = next(); song && me; song = next()) {
      seen.add(song.id);
      searching = songs.filter(open).length + 1;
      $("totals").textContent = $("totals").textContent.replace(/\. (Finding|Sorting).*|$/, `. Finding albums, ${searching} to go`);
      const artists = [...new Set(songs.map((s) => s.artist))];
      const details = await lookUp(song, artists);
      if (details.album === null && song.album === null) continue; // still not found
      found.set(song.id, { before: { title: song.title, artist: song.artist }, ...details });
      if (found.size >= 15) await save();
    }
  } catch (e) {
    pauseAlbums(e);
  }
  try {
    if (me) await save();
    if (!albumsPaused) await findTracks();
  } catch (e) {
    pauseAlbums(e);
  }
  searching = 0;
  if (!albumsPaused) askAgain = false;
  render();
  if (next()) findAlbums(); // songs added while saving
}

/* Once a day, and for new songs, find out what YouTube won't play here and look for another upload of it. */
let checking = false, playbackPaused = false;
async function checkPlayback() {
  if (checking || playbackPaused || !me) return;
  checking = true;
  let changes = new Map();
  const apply = async () => {
    if (!changes.size || !me) return;
    const batch = changes;
    changes = new Map();
    show(await list.savePlayback(me, batch));
  };
  try {
    let checkedAt = 0;
    try { checkedAt = Number(localStorage.getItem("holy-grail-checked")); } catch { /* private window */ }
    if (Date.now() - checkedAt > 86_400_000 && songs.length) {
      const blocked = await findBlocked(me.keys.youtube, songs.flatMap((s) => (s.alt ? [s.id, s.alt] : [s.id])));
      for (const s of songs) {
        if (blocked.has(s.id) && !s.blocked) changes.set(s.id, { blocked: "status" });
        else if (!blocked.has(s.id) && s.blocked === "status") changes.set(s.id, null);
        else if (s.alt && blocked.has(s.alt)) changes.set(s.id, { blocked: s.blocked, skip: [...(s.skip || []), s.alt] });
      }
      await apply();
      try { localStorage.setItem("holy-grail-checked", Date.now()); } catch { /* private window */ }
    }
    for (const s of songs.filter((x) => x.blocked && x.alt === undefined)) {
      if (!me) break;
      changes.set(s.id, { blocked: s.blocked, ...(s.skip && { skip: s.skip }), alt: await findAlternative(me.keys.youtube, s, s.skip) });
    }
    await apply();
  } catch (e) {
    playbackPaused = true; // out of quota or offline: try again on the next visit
    console.warn(e);
    await apply().catch(() => {});
  }
  checking = false;
  if (!playbackPaused && songs.some((s) => s.blocked && s.alt === undefined)) checkPlayback();
}

const showAlbumField = () => { $("album-field").hidden = $("released").value !== "album"; };
$("released").onchange = showAlbumField;

let editing = null;
function openEdit(song) {
  editing = song;
  const form = $("edit");
  form.elements.title.value = song.title;
  form.elements.artist.value = song.artist;
  form.elements.album.value = song.album || "";
  form.elements.released.value = song.album ? "album" : song.album === "" ? "single" : "find";
  $("album-names").replaceChildren(...[...new Set(songs.map((s) => s.album).filter(Boolean))].sort().map((value) => el("option", { value })));
  showAlbumField();
  form.querySelector(".error").textContent = "";
  $("edit-dialog").showModal();
}
onSubmit("edit", async (data) => {
  albumsPaused = false;
  show(await list.edit(me, editing.id, data));
  $("edit-dialog").close();
});

async function removeSong(song) {
  if (!await ask("Remove this song?", `${song.title} by ${song.artist} will leave the list.`, [["Remove song", true], ["Cancel", null]])) return;
  try {
    const left = await list.remove(me, song);
    checkAgain();
    show(left);
    if (song.id === current) closePlayer();
    if (ownFiles.delete(song.id)) removeFile(song.id).catch(() => {});
  } catch (e) {
    say(e.message);
  }
}

/** Scrolls to a song and flashes it. */
function reveal(id) {
  $("search").value = "";
  render();
  const row = [...$("songs").querySelectorAll(".spine")].find((li) => li.dataset.id === id);
  if (!row) return;
  row.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  row.classList.add("flash");
}

$("search").oninput = render;
function setSort(value) {
  $("sort").value = value;
  try { localStorage.setItem("holy-grail-sort", value); } catch { /* private window */ }
}
$("sort").onchange = () => {
  setSort($("sort").value);
  if (!["artist", "own"].includes($("sort").value)) ordering = false;
  render();
};
try {
  const saved = localStorage.getItem("holy-grail-sort");
  if ([...$("sort").options].some((o) => o.value === saved)) $("sort").value = saved;
} catch { /* private window */ }

/* ---------- changing the order ---------- */

$("order").onclick = () => {
  ordering = !ordering;
  if (ordering && !["artist", "own"].includes($("sort").value)) setSort("own");
  render();
};

/** Rows a song can trade places with: its own album, or everything in "our own order". */
function siblings(song) {
  const rows = [...$("songs").querySelectorAll(".spine")];
  if ($("sort").value === "own") return rows;
  const key = groupKey(song);
  return rows.filter((row) => groupKey(songs.find((s) => s.id === row.dataset.id)) === key);
}

let moves = Promise.resolve(), unsaved = 0; // saved one after another
function place(song, rows, index) {
  const mode = $("sort").value === "own" ? "own" : "album";
  const where = { after: rows[index - 1]?.dataset.id ?? null, before: rows[index + 1]?.dataset.id ?? null };
  const next = move(songs, song.id, where, mode);
  if (!next) return render();
  // Show it at once, save in the background. What's playing in order continues in the new order.
  const following = queue.length === shownIds.length && queue.every((id, i) => id === shownIds[i]);
  songs = next;
  render();
  if (following) queue = shownIds;
  showPlaying();
  unsaved++;
  moves = moves.then(() => list.moveSong(me, song, where, mode)).then((saved) => {
    if (--unsaved === 0) show(saved); // with more moves waiting, the screen is already ahead of this
  }).catch(async (e) => {
    unsaved--;
    say(`The new order wasn't saved. ${e.message}`);
    await loadSongs().catch(() => {});
  });
}

function nudge(li, song, step) {
  const rows = siblings(song), from = rows.indexOf(li), to = from + step;
  if (to < 0 || to >= rows.length) return;
  rows.splice(from, 1);
  rows.splice(to, 0, li);
  place(song, rows, to);
}

function drag(e, li, song) {
  if (e.button || dragging) return;
  e.preventDefault();
  const grip = e.currentTarget, rows = siblings(song), from = rows.indexOf(li);
  if (rows.length < 2) return;
  dragging = true;
  // Where everything is on the page. Rows only slide aside while dragging; the list itself changes on dropping.
  const boxes = rows.map((row) => { const r = row.getBoundingClientRect(); return { top: r.top + scrollY, height: r.height }; });
  const mine = boxes[from], room = mine.height + 3, grab = e.clientY + scrollY - mine.top;
  let y = e.clientY, to = from, frame = 0;
  grip.setPointerCapture(e.pointerId);
  li.classList.add("dragged");
  rows.forEach((row) => row !== li && row.classList.add("aside"));

  const follow = () => {
    const top = y + scrollY - grab, bottom = top + mine.height, middle = (i) => boxes[i].top + boxes[i].height / 2;
    to = from;
    while (to < rows.length - 1 && bottom > middle(to + 1)) to++;
    if (to === from) while (to > 0 && top < middle(to - 1)) to--;
    rows.forEach((row, i) => {
      const shift = row === li ? top - mine.top : i > from && i <= to ? -room : i < from && i >= to ? room : 0;
      row.style.transform = shift ? `translateY(${shift}px)` : "";
    });
  };
  const scroll = () => {
    const edge = 90, speed = y < edge ? y - edge : y > innerHeight - edge ? y - innerHeight + edge : 0;
    if (speed) {
      scrollBy(0, speed / 6);
      follow();
    }
    frame = requestAnimationFrame(scroll);
  };
  const finish = (save) => {
    cancelAnimationFrame(frame);
    stop.abort();
    dragging = false;
    rows.splice(from, 1);
    rows.splice(to, 0, li);
    if (save && to !== from) place(song, rows, to);
    else render();
  };
  const stop = new AbortController(), { signal } = stop;
  addEventListener("pointermove", (m) => { if (m.pointerId === e.pointerId) { y = m.clientY; follow(); } }, { signal });
  addEventListener("pointerup", (u) => { if (u.pointerId === e.pointerId) finish(true); }, { signal });
  addEventListener("pointercancel", (u) => { if (u.pointerId === e.pointerId) finish(false); }, { signal });
  addEventListener("blur", () => finish(false), { signal });
  addEventListener("keydown", (k) => { if (k.key === "Escape") finish(false); }, { signal, capture: true });
  frame = requestAnimationFrame(scroll);
}

async function resetOrder(song) {
  try {
    await moves;
    show(await list.useAlbumOrder(me, song));
  } catch (e) {
    say(e.message);
  }
}

/* ---------- player ---------- */

const ICONS = { loud: "M4 9.5v5h3.5L12 19V5L7.5 9.5zM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11", quiet: "M4 9.5v5h3.5L12 19V5L7.5 9.5zM15.5 9a4.2 4.2 0 0 1 0 6", muted: "M4 9.5v5h3.5L12 19V5L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5", outside: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6", shuffle: "M3 6h3.5l11 12H21M3 18h3.5l3-3.3M14.5 9.3l3-3.3H21M18.5 3l3 3-3 3M18.5 15l3 3-3 3", play: "M7 4l13 8-13 8z", pause: "M8 5v14M16 5v14", previous: "M6 5v14M19 5l-10 7 10 7z", next: "M18 5v14M5 5l10 7-10 7z", close: "M6 6l12 12M18 6L6 18" };
let current = null, misses = 0, skipTimer = null, noteStays = false;
let queue = [];              // in order: the list as it looked when you pressed play
let scope = "";              // on shuffle: the search it was started with, "" = all songs
let trail = [], at = -1;     // what was played since the player opened, so "previous" works on shuffle too
let upcoming = null;         // the song shuffle has already drawn

/* What this browser has heard, oldest first. Shuffle uses it to leave recent songs alone, also after a restart. */
const heard = {
  ids: (() => { try { const x = JSON.parse(localStorage.getItem("holy-grail-heard")); return Array.isArray(x) ? x : []; } catch { return []; } })(),
  add(id) {
    if (this.ids.at(-1) === id) return;
    this.ids = [...this.ids, id].slice(-3000);
    try { localStorage.setItem("holy-grail-heard", JSON.stringify(this.ids)); } catch { /* private window */ }
  },
};
let shuffling = false;
try { shuffling = localStorage.getItem("holy-grail-shuffle") === "1"; } catch { /* private window */ }
function setShuffle(on) {
  shuffling = on;
  upcoming = null;
  try { localStorage.setItem("holy-grail-shuffle", on ? "1" : "0"); } catch { /* private window */ }
}

/** YouTube refused to play a song here: find another upload, save it for everyone and play it. -> true when it plays */
async function replaceUpload(song) {
  const refused = playedAs(song);
  blockedNow.add(refused);
  if (!me) {
    render();
    return false;
  }
  $("player-note").textContent = "YouTube won't play this upload here. Looking for another one.";
  $("player-note").hidden = false;
  const skip = [...(song.skip || []), ...(refused !== song.id ? [refused] : [])];
  try {
    const alt = skip.length < 4 ? await findAlternative(me.keys.youtube, song, skip) : null;
    show(await list.savePlayback(me, new Map([[song.id, { blocked: "error", ...(skip.length && { skip }), alt }]])));
    if (!alt || current !== song.id) return false;
    play(song.id);
    return true;
  } catch (e) {
    console.warn(e);
    render();
    return false;
  }
}

/* Where you are, saved every two seconds, so closing the tab or browser doesn't lose it. */
let position = 0, rememberedAt = 0, waiting = false; // waiting: restored, but not started yet
function remember() {
  rememberedAt = Date.now();
  try {
    if (!current) localStorage.removeItem("holy-grail-now");
    else {
      const from = Math.max(0, at - 100);
      localStorage.setItem("holy-grail-now", JSON.stringify({ current, position, queue, scope, upcoming, trail: trail.slice(from, at + 100), at: at - from }));
    }
  } catch { /* private window */ }
}
addEventListener("pagehide", () => { if (current) remember(); });
document.addEventListener("visibilitychange", () => { if (document.hidden && current) remember(); });

/** Puts the last song back in the player. Browsers don't allow sound before a click, so it waits for one. */
function restore() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem("holy-grail-now")); } catch { return; }
  if (current || !saved || !inList(saved.current)) return;
  ({ current, queue = [], scope = "", upcoming = null, trail = [saved.current], at = 0 } = saved);
  position = Number(saved.position) || 0;
  waiting = true;
  const poster = el("button", { type: "button", className: "poster", onclick: togglePlay },
    el("img", { src: `https://i.ytimg.com/vi/${current}/mqdefault.jpg`, alt: "" }), icon(ICONS.play),
    el("span", { textContent: position >= 1 ? `Continue at ${clock(Math.floor(position))}` : "Play" }));
  $("player-video").replaceChildren(poster);
  $("player").hidden = false;
  document.body.classList.add("has-player");
  showPlaying();
}

function togglePlay() {
  if (waiting) play(current, false, position);
  else player.toggle();
}

const events = {
  state(playing) {
    if (playing) {
      if (player === youtube && !youtube.fine) useExtension(false); // it would have answered by now
      misses = 0;
      $("player-note").hidden = !noteStays;
      heard.add(current);
    }
    showPlaying();
    remember();
  },
  time(seconds) {
    position = seconds;
    if (Date.now() - rememberedAt > 2000) remember();
  },
  volume: (volume, muted) => showVolume(volume, muted),
  fine: () => useExtension(true),
  ended: () => step(1),
  async error(code) {
    const song = songs.find((s) => s.id === current);
    if (code === "file") {
      ownFiles.delete(current); // until the next visit; it may just be a format this browser can't play
      render();
      if (!song || !usable(song)) return step(1);
      play(song.id, false, position);
      noteStays = true;
      $("player-note").textContent = "This browser can't play your file of this song, so it plays from YouTube.";
      $("player-note").hidden = false;
      return;
    }
    if (song && [100, 101, 150].includes(code)) {
      if (await replaceUpload(song)) return;
      if (current !== song.id) return;
    }
    const why = code === 101 || code === 150 ? "The owner only allows this one on YouTube." : code === 100 ? "This video was removed or is private." : "YouTube can't play this one here.";
    misses++;
    heard.add(current); // so shuffle doesn't try it again right away
    const goOn = misses < 5 && nextId(1);
    $("player-note").replaceChildren(why + (goOn ? " Playing the next song. " : " "),
      ...(song ? [el("a", { href: onYouTube(song.id), target: "_blank", rel: "noopener", textContent: "Open on YouTube" })] : []));
    $("player-note").hidden = false;
    clearTimeout(skipTimer);
    if (goOn) skipTimer = setTimeout(() => step(1, true), 4000);
  },
};
const youtube = new Player($("player-video"), events), filePlayer = new FilePlayer($("player-video"), () => ownFiles, events);
let player = youtube;
function usePlayer(next) {
  if (next === player) return;
  const { volume, muted } = player;
  player.close();
  player = next;
  player.setVolume(volume, muted);
  showVolume(volume, muted); // the slider reaches further down for own files
}

/* Buttons on the lock screen, for people's own files. YouTube's player brings its own. */
const lockScreen = navigator.mediaSession;
function updateLockScreen(song) {
  if (!lockScreen) return;
  const own = player === filePlayer && song;
  lockScreen.metadata = own ? new MediaMetadata({ title: song.title, artist: song.artist, album: song.album || "",
    artwork: [{ src: `https://i.ytimg.com/vi/${song.id}/mqdefault.jpg`, sizes: "320x180", type: "image/jpeg" }] }) : null;
  const actions = { play: () => { if (!player.playing) togglePlay(); }, pause: () => { if (player.playing) togglePlay(); },
    previoustrack: () => step(-1), nexttrack: () => step(1), seekto: (d) => filePlayer.seek(d.seekTime) };
  for (const [name, action] of Object.entries(actions)) {
    try { lockScreen.setActionHandler(name, own ? action : null); } catch { /* not on this browser */ }
  }
}

function play(id, keepNote = false, from = 0) {
  const song = songs.find((s) => s.id === id);
  if (!song || !playId(song)) return;
  clearTimeout(skipTimer);
  if (current && id !== current) heard.add(current); // skipping past a song counts too
  if (id !== current) upcoming = null;
  current = id;
  position = from;
  waiting = false;
  noteStays = false;
  if (!keepNote) $("player-note").hidden = true;
  $("player").hidden = false;
  document.body.classList.add("has-player");
  usePlayer(ownFiles.has(id) ? filePlayer : youtube);
  player.load(playId(song), `${song.title} by ${song.artist}`, from);
  updateLockScreen(song);
  showPlaying();
  remember();
}

/**
 * Someone picked this song. In order, the list on screen plays after it. On shuffle it goes on with all songs,
 * or with the search in `within` when the Shuffle button was used on search results.
 */
function start(id, within = "") {
  queue = shownIds;
  scope = within;
  trail = [...trail.slice(0, at + 1), id];
  at = trail.length - 1;
  play(id);
}

// With a phone's screen off only people's own files can start, so the others are passed over.
const phone = matchMedia("(hover: none) and (pointer: coarse)");
const usable = (song) => playId(song) && (ownFiles.has(song.id) || !(document.hidden && phone.matches && player === filePlayer));
const inList = (id) => songs.some((s) => s.id === id && usable(s));

function nextId(direction) {
  if (!shuffling) {
    for (let i = queue.indexOf(current) + direction; i >= 0 && i < queue.length; i += direction) {
      if (inList(queue[i])) return queue[i];
    }
    return null;
  }
  for (let i = at + direction; i >= 0 && i < trail.length; i += direction) {
    if (inList(trail[i])) return trail[i];
  }
  if (direction < 0) return null;
  if (!inList(upcoming)) {
    const past = heard.ids.at(-1) === current ? heard.ids : [...heard.ids, current];
    upcoming = pickNext(searched(scope).filter(usable), past)?.id || null;
  }
  return upcoming;
}

function step(direction, keepNote) {
  const id = nextId(direction);
  if (!id) return;
  const known = trail.indexOf(id, direction > 0 ? at + 1 : 0);
  if (shuffling && direction < 0) at = trail.lastIndexOf(id, at - 1);
  else if (shuffling && known > at) at = known;
  else {
    trail = [...trail.slice(0, at + 1), id];
    at = trail.length - 1;
  }
  play(id, keepNote);
}

function closePlayer() {
  clearTimeout(skipTimer);
  player.close();
  $("player-video").replaceChildren();
  current = null;
  updateLockScreen(null);
  waiting = false;
  remember();
  trail = [];
  at = -1;
  misses = 0;
  $("player").hidden = true;
  document.body.classList.remove("has-player");
  showPlaying();
}

function setIcon(button, name, label) {
  button.querySelector("svg")?.remove();
  button.append(icon(ICONS[name]));
  if (label) button.setAttribute("aria-label", button.title = label);
}

function showPlaying() {
  const song = songs.find((s) => s.id === current);
  if (song) {
    paint($("player"), song);
    $("player-title").textContent = song.title;
    $("player-artist").textContent = song.artist;
  }
  for (const li of $("songs").querySelectorAll(".spine")) {
    const mine = li.dataset.id === current, title = li.querySelector(".names a").textContent;
    if (li.querySelector("a.play")) {
      setIcon(li.querySelector(".play"), "outside", `Open ${title} on YouTube`);
      continue;
    }
    li.classList.toggle("current", mine);
    setIcon(li.querySelector(".play"), mine && player.playing ? "pause" : "play", `${mine && player.playing ? "Pause" : "Play"} ${title}`);
  }
  setIcon($("player-toggle"), player.playing ? "pause" : "play", player.playing ? "Pause" : "Play");
  $("player-shuffle").setAttribute("aria-pressed", shuffling);
  if (!current) return;
  const next = songs.find((s) => s.id === nextId(1));
  $("player-previous").disabled = !nextId(-1);
  $("player-next").disabled = !next;
  $("player-upcoming").textContent = next ? `Next: ${next.title} by ${next.artist}` : "This is the last song in the list";
}

for (const name of ["shuffle", "previous", "next", "close"]) setIcon($(`player-${name}`), name);
$("player-previous").onclick = () => step(-1);
$("player-next").onclick = () => step(1);
$("player-toggle").onclick = togglePlay;
$("player-close").onclick = closePlayer;

/*
 * Volume, remembered in this browser. Ears notice doublings, not steps: from 1 to 2 sounds like as big a change as from
 * 50 to 100. So every bit of the slider multiplies the volume, which leaves plenty of room for quiet music.
 */
const TOP = 1000, FIRST = 30; // FIRST = the quietest sound; only the very left is silence
// YouTube's quietest is 1. The Firefox extension and people's own files go far below that.
let extension = false;
try { extension = localStorage.getItem("holy-grail-extension") === "1"; } catch { /* private window */ }
const quietest = () => (player === filePlayer || extension ? 0.01 : 1);
const toVolume = (spot) => (spot <= 0 ? 0 : quietest() * (100 / quietest()) ** (Math.max(0, spot - FIRST) / (TOP - FIRST)));
const toSpot = (volume) => (volume <= 0 ? 0
  : Math.min(TOP, Math.max(FIRST, Math.round(FIRST + (TOP - FIRST) * Math.log(volume / quietest()) / Math.log(100 / quietest())))));

function showVolume(volume, muted, spot = toSpot(volume)) {
  const slider = $("player-volume"), at = muted ? 0 : spot;
  slider.value = at;
  slider.style.setProperty("--level", `${at / TOP * 100}%`);
  slider.setAttribute("aria-valuetext", `${Math.round(at / TOP * 100)}%`);
  setIcon($("player-mute"), at === 0 ? "muted" : at < TOP / 2 ? "quiet" : "loud", at === 0 ? "Turn sound on" : "Mute");
  try { localStorage.setItem("holy-grail-volume", JSON.stringify({ volume, muted })); } catch { /* private window */ }
}
function changeVolume(volume, muted, spot) {
  player.setVolume(volume, muted);
  showVolume(volume, muted, spot);
}
/** The extension answered (or is gone): the slider gets its longer (or shorter) range. */
function useExtension(there) {
  if (extension === there) return;
  extension = there;
  try { localStorage.setItem("holy-grail-extension", there ? "1" : "0"); } catch { /* private window */ }
  showVolume(player.volume, player.muted);
}
$("player-volume").oninput = (e) => changeVolume(toVolume(Number(e.target.value)), false, Number(e.target.value));
$("player-volume").addEventListener("wheel", (e) => {
  e.preventDefault();
  const spot = Math.min(TOP, Math.max(0, Number($("player-volume").value) - Math.sign(e.deltaY) * 20));
  changeVolume(toVolume(spot), false, spot);
}, { passive: false });
$("player-mute").onclick = () => {
  const silent = player.muted || player.volume === 0;
  changeVolume(silent && player.volume === 0 ? 10 : player.volume, !silent);
};
{
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem("holy-grail-volume")); } catch { /* private window */ }
  const volume = Number.isFinite(saved?.volume) ? Math.min(100, Math.max(0, saved.volume)) : 100;
  changeVolume(volume, saved?.muted === true);
  // iPhones and iPads only let their own buttons set the volume, so a slider would do nothing there.
  const probe = document.createElement("audio");
  probe.volume = 0.5;
  $("player-volume").hidden = probe.volume !== 0.5;
}
$("player-shuffle").onclick = () => {
  setShuffle(!shuffling);
  showPlaying();
  remember();
};
$("shuffle").prepend(icon(ICONS.shuffle));
$("shuffle").onclick = () => {
  setShuffle(true);
  const first = pickNext(searched($("search").value).filter(playId), current ? [...heard.ids, current] : heard.ids);
  if (first) start(first.id, $("search").value);
};

/* ---------- own files ---------- */

const megabytes = (n) => (n < 1e9 ? `${Math.max(1, Math.round(n / 1e6))} MB` : `${(n / 1e9).toFixed(1)} GB`);
function showFiles() {
  $("own-files").hidden = !phone.matches && !ownFiles.size;
  const here = songs.filter((s) => ownFiles.has(s.id));
  $("files-status").textContent = here.length
    ? `${here.length} of ${songs.length} songs play from your own files (${megabytes(here.reduce((n, s) => n + ownFiles.get(s.id).size, 0))}).` : "";
  $("files-clear").hidden = !ownFiles.size;
}
async function keepFile(song, file) {
  await saveFile(song.id, file);
  ownFiles.set(song.id, file);
}

$("own-files").onclick = () => { showFiles(); $("files-dialog").showModal(); };
$("files-pick").onclick = () => $("files-input").click();
$("files-input").onchange = async () => {
  const picked = [...$("files-input").files], list_ = $("files-unknown");
  $("files-input").value = "";
  if (!picked.length) return;
  $("files-pick").disabled = true;
  $("files-error").textContent = "";
  list_.replaceChildren();
  navigator.storage?.persist?.().catch(() => {}); // ask the browser not to clear them when space runs low
  try {
    for (const [i, file] of picked.entries()) {
      $("files-status").textContent = `Adding file ${i + 1} of ${picked.length}`;
      const song = matchFile(file.name, await readTags(file).catch(() => ({})), songs);
      if (song) await keepFile(song, file);
      else list_.append(unknownFile(file));
    }
  } catch (e) {
    $("files-error").textContent = e.message;
  }
  $("files-pick").disabled = false;
  render();
  showFiles();
};
function unknownFile(file) {
  const choice = el("select", { onchange: async () => {
    const song = songs.find((s) => s.id === choice.value);
    if (!song) return;
    try {
      await keepFile(song, file);
      row.remove();
      render();
    } catch (e) {
      $("files-error").textContent = e.message;
    }
    showFiles();
  } }, el("option", { value: "", textContent: "Which song is this?" }), ...byAlbum(songs).map((s) => el("option", { value: s.id, textContent: `${s.title} by ${s.artist}` })));
  choice.setAttribute("aria-label", `Song for ${file.name}`);
  const row = el("li", {}, el("span", { textContent: file.name }), choice);
  return row;
}
$("files-clear").onclick = async () => {
  if (!await ask("Remove your files from the site?", "The files on your device itself stay where they are.", [["Remove files", true], ["Cancel", null]])) return;
  await removeAllFiles().catch(() => {});
  if (player === filePlayer) closePlayer();
  ownFiles = new Map();
  render();
  showFiles();
};
phone.addEventListener("change", showFiles);

/* ---------- zip ---------- */

const site = new URL("./", location.href).href;
$("zip-command").textContent = `curl -LsSf https://astral.sh/uv/install.sh | sh; ~/.local/bin/uv run --refresh ${site}download_zip.py`;
$("zip").onclick = () => {
  $("zip-copy").textContent = "Copy command";
  $("zip-dialog").showModal();
};
$("zip-copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("zip-command").textContent);
    $("zip-copy").textContent = "Copied";
  } catch {
    getSelection().selectAllChildren($("zip-command"));
  }
};

/* ---------- start ---------- */

// Coming back to the tab shows what your friend added meanwhile.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && Date.now() - loadedAt > 60_000) loadSongs().catch(() => {});
});

me = memory.get();
showUser();
$("empty").hidden = true;
try {
  ownFiles = await loadFiles().catch(() => new Map());
  await loadSongs();
  showFiles();
  restore();
} catch (e) {
  $("empty").hidden = false;
  $("empty").textContent = e.message;
}
if (me) {
  try {
    const session = await accounts.stillValid(me);
    setMe(session);
    showUser();
  } catch { /* offline: keep the login, saving will tell what's wrong */ }
}
