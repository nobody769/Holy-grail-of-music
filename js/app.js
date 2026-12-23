import * as accounts from "./accounts.js";
import * as list from "./songs.js";
import { Player } from "./player.js";
import { fetchVideo } from "./youtube.js";

const $ = (id) => document.getElementById(id);
let shownIds = [], songs = [], me = null, setupMode = false, fresh = new Set(), loadedAt = 0;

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

function colour(artist) {
  let h = 2166136261;
  for (const c of artist.toLowerCase()) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return "c" + ((h ^ (h >>> 13)) >>> 0) % 10;
}

function icon(path) {
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  p.setAttribute("d", path);
  svg.append(p);
  return svg;
}

function spine(song) {
  const li = el("li", { className: `spine ${colour(song.artist)}` },
    el("button", { type: "button", className: "play", onclick: () => (song.id === current ? player.toggle() : play(song.id, shownIds)) },
      el("img", { src: `https://i.ytimg.com/vi/${song.id}/mqdefault.jpg`, alt: "", loading: "lazy" })),
    el("div", { className: "names" },
      el("a", { href: `https://www.youtube.com/watch?v=${song.id}`, target: "_blank", rel: "noopener",
        textContent: song.title, title: `${song.title}, added by ${song.by}` }),
      el("span", { className: "artist", textContent: song.artist })),
    el("span", { className: "length", textContent: clock(song.duration), title: song.duration ? "" : "Length unknown" }));
  li.dataset.id = song.id;
  // 2 minutes or less = shortest spine, 7 minutes or more = full width.
  const share = Math.min(1, Math.max(0, ((song.duration || 0) - 120) / 300));
  li.style.setProperty("--w", `${64 + 36 * share}%`);
  if (fresh.has(song.id)) li.classList.add("new");
  if (me) {
    const edit = el("button", { type: "button", title: "Edit", onclick: () => openEdit(song) }, icon("M4 20l1-5L16 4l4 4L9 19z"));
    const remove = el("button", { type: "button", title: "Remove", onclick: () => removeSong(song) }, icon("M6 6l12 12M18 6L6 18"));
    edit.setAttribute("aria-label", `Edit ${song.title}`);
    remove.setAttribute("aria-label", `Remove ${song.title}`);
    li.append(el("div", { className: "icons" }, edit, remove));
  }
  return li;
}

const plain = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function render() {
  const query = plain($("search").value.trim()), sort = $("sort").value;
  const shown = songs.filter((s) => query.split(/\s+/).every((w) => plain(`${s.title} ${s.artist}`).includes(w)));
  const by = (key) => (a, b) => a[key].localeCompare(b[key], undefined, { sensitivity: "base", numeric: true });
  if (sort === "title") shown.sort(by("title"));
  if (sort === "artist") shown.sort((a, b) => by("artist")(a, b) || by("title")(a, b));
  if (sort === "length") shown.sort((a, b) => (b.duration || 0) - (a.duration || 0));
  shownIds = shown.map((s) => s.id);
  $("songs").replaceChildren(...shown.map(spine));
  showPlaying();
  fresh.clear();

  const seconds = songs.reduce((n, s) => n + (s.duration || 0), 0);
  $("totals").textContent = songs.length
    ? `${songs.length} ${songs.length === 1 ? "song" : "songs"}, ${total(seconds)} of music` : "";
  $("filters").hidden = !songs.length;
  $("zip").disabled = !songs.length;
  $("empty").hidden = shown.length > 0;
  $("empty").textContent = songs.length ? "No song or artist matches that search."
    : me ? "The list is empty. Paste a YouTube link above to add the first song."
      : "The list is empty. Log in to add the first song.";
}

function show(newSongs) {
  songs = newSongs;
  loadedAt = Date.now();
  render();
}
const loadSongs = async () => show(await list.load(me));

function showUser() {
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
    $("search").value = "";
    $("sort").value = "new";
    show(result.songs);
  } finally {
    button.textContent = "Add";
  }
});

let editing = null;
function openEdit(song) {
  editing = song;
  const form = $("edit");
  form.elements.title.value = song.title;
  form.elements.artist.value = song.artist;
  form.querySelector(".error").textContent = "";
  $("edit-dialog").showModal();
}
onSubmit("edit", async (data) => {
  show(await list.edit(me, editing.id, data));
  $("edit-dialog").close();
});

async function removeSong(song) {
  if (!await ask("Remove this song?", `${song.title} by ${song.artist} will leave the list.`, [["Remove song", true], ["Cancel", null]])) return;
  try {
    show(await list.remove(me, song));
    if (song.id === current) closePlayer();
  } catch (e) {
    say(e.message);
  }
}

$("search").oninput = $("sort").onchange = render;

/* ---------- player ---------- */

const ICONS = { play: "M7 4l13 8-13 8z", pause: "M8 5v14M16 5v14", previous: "M6 5v14M19 5l-10 7 10 7z", next: "M18 5v14M5 5l10 7-10 7z", close: "M6 6l12 12M18 6L6 18" };
let current = null, queue = [], misses = 0, skipTimer = null;

const player = new Player($("player-video"), {
  state(playing) {
    if (playing) {
      misses = 0;
      $("player-note").hidden = true;
    }
    showPlaying();
  },
  ended: () => step(1),
  error(code) {
    const song = songs.find((s) => s.id === current);
    const why = code === 101 || code === 150 ? "The owner only allows this one on YouTube." : code === 100 ? "This video was removed or is private." : "YouTube can't play this one here.";
    misses++;
    const goOn = misses < 5 && nextId(1);
    $("player-note").replaceChildren(why + (goOn ? " Playing the next song. " : " "),
      ...(song ? [el("a", { href: `https://www.youtube.com/watch?v=${song.id}`, target: "_blank", rel: "noopener", textContent: "Open on YouTube" })] : []));
    $("player-note").hidden = false;
    clearTimeout(skipTimer);
    if (goOn) skipTimer = setTimeout(() => step(1, true), 4000);
  },
});

/** Plays a song; the songs around it in the list, as sorted and searched right now, become the queue. */
function play(id, ids = queue, keepNote = false) {
  const song = songs.find((s) => s.id === id);
  if (!song) return;
  clearTimeout(skipTimer);
  current = id;
  queue = ids;
  $("player").className = colour(song.artist);
  $("player-title").textContent = song.title;
  $("player-artist").textContent = song.artist;
  if (!keepNote) $("player-note").hidden = true;
  $("player").hidden = false;
  document.body.classList.add("has-player");
  player.load(id, `${song.title} by ${song.artist}`);
  showPlaying();
}

/** The nearest song in that direction that is still in the list. */
function nextId(direction) {
  for (let i = queue.indexOf(current) + direction; i >= 0 && i < queue.length; i += direction) {
    if (songs.some((s) => s.id === queue[i])) return queue[i];
  }
  return null;
}
function step(direction, keepNote) {
  const id = nextId(direction);
  if (id) play(id, queue, keepNote);
}

function closePlayer() {
  clearTimeout(skipTimer);
  player.close();
  current = null;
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
  for (const li of $("songs").children) {
    const mine = li.dataset.id === current, title = li.querySelector("a").textContent;
    li.classList.toggle("current", mine);
    setIcon(li.querySelector(".play"), mine && player.playing ? "pause" : "play", `${mine && player.playing ? "Pause" : "Play"} ${title}`);
  }
  setIcon($("player-toggle"), player.playing ? "pause" : "play", player.playing ? "Pause" : "Play");
  $("player-previous").disabled = !nextId(-1);
  $("player-next").disabled = !nextId(1);
}

for (const name of ["previous", "next", "close"]) setIcon($(`player-${name}`), name);
$("player-previous").onclick = () => step(-1);
$("player-next").onclick = () => step(1);
$("player-toggle").onclick = () => player.toggle();
$("player-close").onclick = closePlayer;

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
  await loadSongs();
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
