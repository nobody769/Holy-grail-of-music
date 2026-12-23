"use strict";
const $ = (id) => document.getElementById(id);
let songs = [], me = null, fresh = new Set(), zipTimer = null;

async function api(method, path, body) {
  let response;
  try {
    response = await fetch("/api" + path, {
      method,
      headers: { "X-Grail": "1", ...(body && { "Content-Type": "application/json" }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error("Can't reach the site. Check your connection and try again.");
  }
  const data = await response.json().catch(() => null);
  if (response.ok && data) return data;
  if (response.status === 401 && me) {
    me = null;
    document.querySelectorAll("dialog[open]").forEach((d) => d.close());
    showUser();
  }
  throw new Error(data?.error || "The site didn't answer properly. Try again in a moment.");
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
    el("img", { src: `https://i.ytimg.com/vi/${song.video_id}/mqdefault.jpg`, alt: "", loading: "lazy" }),
    el("div", { className: "names" },
      el("a", { href: `https://www.youtube.com/watch?v=${song.video_id}`, target: "_blank", rel: "noopener",
        textContent: song.title, title: `${song.title}, added by ${song.added_by}` }),
      el("span", { className: "artist", textContent: song.artist })),
    el("span", { className: "length", textContent: clock(song.duration), title: song.duration ? "" : "Length unknown" }));
  // 2 minutes or less = shortest spine, 7 minutes or more = full width.
  const share = Math.min(1, Math.max(0, ((song.duration || 0) - 120) / 300));
  li.style.setProperty("--w", `${64 + 36 * share}%`);
  if (fresh.has(song.video_id)) li.classList.add("new");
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
  $("songs").replaceChildren(...shown.map(spine));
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

async function loadSongs() {
  songs = (await api("GET", "/songs")).songs;
  render();
  if (me && !me.must_change) checkZip();
}

function showUser() {
  const inside = me && !me.must_change;
  $("open-login").hidden = !!me;
  $("logout").hidden = !me;
  $("open-settings").hidden = $("tools").hidden = $("who").hidden = !inside;
  $("who").textContent = inside ? me.name : "";
  if (!inside) $("report").hidden = true;
  if (me?.must_change && !$("setup-dialog").open) $("setup-dialog").showModal();
  render();
}

/* ---------- dialogs ---------- */

for (const b of document.querySelectorAll("[data-close]")) b.onclick = () => b.closest("dialog").close();
// Browsers let a second Escape close any dialog, so this one comes straight back until setup is done.
$("setup-dialog").addEventListener("cancel", (e) => e.preventDefault());
$("setup-dialog").addEventListener("close", () => { if (me?.must_change) $("setup-dialog").showModal(); });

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

onSubmit("login", async (data, form) => {
  me = (await api("POST", "/login", data)).user;
  form.reset();
  $("login-dialog").close();
  showUser();
  if (!me.must_change) checkZip();
});

async function logout() {
  await api("POST", "/logout").catch(() => {});
  me = null;
  clearTimeout(zipTimer);
  document.querySelectorAll("dialog[open]").forEach((d) => d.close());
  showUser();
}
$("logout").onclick = $("setup-logout").onclick = logout;

onSubmit("setup", async (data, form) => {
  if (data.password !== data.again) throw new Error("The two passwords aren't the same.");
  me = (await api("PUT", "/me", data)).user;
  form.reset();
  $("setup-dialog").close();
  showUser();
});

async function loadUsers() {
  const { users } = await api("GET", "/users");
  $("users").replaceChildren(...users.map((u) => el("li", {},
    el("span", { className: "who" }, el("b", { textContent: u.name }), ` ${u.username}${u.is_main ? ", main account" : ""}${u.id === me.id ? " (you)" : ""}`),
    u.is_main || u.id === me.id ? null : el("button", {
      type: "button", className: "plain", textContent: "Delete",
      onclick: async () => {
        if (!await ask(`Delete ${u.name}'s account?`, "They can no longer log in. Songs they added stay in the list.", [["Delete account", true], ["Cancel", null]])) return;
        await api("DELETE", `/users/${u.id}`).catch((e) => { $("new-user").querySelector(".error").textContent = e.message; });
        loadUsers().catch(() => {});
      },
    }))));
}

$("open-settings").onclick = async () => {
  const form = $("my-account");
  form.reset();
  $("new-user").reset();
  document.querySelectorAll("#settings-dialog .error").forEach((p) => { p.textContent = ""; });
  form.elements.name.value = me.name;
  form.elements.username.value = me.username;
  $("settings-dialog").showModal();
  loadUsers().catch((e) => { $("new-user").querySelector(".error").textContent = e.message; });
};

onSubmit("new-user", async (data, form) => {
  await api("POST", "/users", data);
  form.reset();
  await loadUsers();
});

onSubmit("my-account", async (data) => {
  me = (await api("PUT", "/me", data)).user;
  $("settings-dialog").close();
  showUser();
  say("Your account was changed.");
});

/* ---------- songs ---------- */

function say(text, items = []) {
  $("report").replaceChildren(el("p", { textContent: text }),
    el("button", { type: "button", className: "plain", textContent: "Hide", onclick: () => { $("report").hidden = true; } }));
  if (items.length) $("report").append(el("ul", {}, ...items));
  $("report").hidden = false;
}

const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function duplicateRow(d) {
  const same = d.same_video ? "the same video is already in the list"
    : `already in the list as ${d.existing.title} by ${d.existing.artist}`;
  const button = d.same_video ? null : el("button", { type: "button", className: "quiet", textContent: "Add anyway" });
  const row = el("li", {}, el("span", { textContent: `${d.title} by ${d.artist}: ${same}` }), button);
  if (button) button.onclick = async () => {
    button.disabled = true;
    try {
      await api("POST", "/songs", { url: d.video_id, force: true });
      fresh.add(d.video_id);
      button.replaceWith("Added");
      await loadSongs();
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
    let result = await api("POST", "/songs", { url });
    if (result.choose) {
      const take = await ask("Song or playlist?", "This link is a song inside a playlist.",
        [["Add the whole playlist", "playlist"], ["Add only the song", "song"], ["Cancel", null]]);
      if (!take) return;
      result = await api("POST", "/songs", { url, take });
    }
    form.reset();
    result.added.forEach((s) => fresh.add(s.video_id));
    const { added, duplicates, unavailable, playlist } = result, parts = [];
    if (added.length === 1) parts.push(`Added ${added[0].title} by ${added[0].artist}.`);
    else if (added.length) parts.push(`Added ${count(added.length, "song")}.`);
    if (added.some((s) => !s.duration)) parts.push("YouTube didn't share the length.");
    if (duplicates.length) parts.push(playlist ? `Skipped ${count(duplicates.length, "duplicate")}.` : "You already have this song.");
    if (unavailable) parts.push(`${count(unavailable, "private or deleted video")} left out.`);
    say(parts.join(" "), duplicates.map(duplicateRow));
    $("search").value = "";
    $("sort").value = "new";
    await loadSongs();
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
  await api("PUT", `/songs/${editing.id}`, data);
  $("edit-dialog").close();
  await loadSongs();
});

async function removeSong(song) {
  if (!await ask("Remove this song?", `${song.title} by ${song.artist} will leave the list.`, [["Remove song", true], ["Cancel", null]])) return;
  try {
    await api("DELETE", `/songs/${song.id}`);
    await loadSongs();
  } catch (e) {
    say(e.message);
  }
}

$("search").oninput = $("sort").onchange = render;

/* ---------- zip ---------- */

$("zip").onclick = async () => {
  try {
    const state = await api("GET", "/zip");
    showZip(state.status === "idle" || state.status === "failed" ? await api("POST", "/zip") : state);
    $("zip-dialog").showModal();
  } catch (e) {
    say(e.message);
  }
};
$("zip-again").onclick = () => api("POST", "/zip").then(showZip, (e) => { $("zip-text").textContent = e.message; });
$("zip-cancel").onclick = async () => {
  await api("DELETE", "/zip").catch(() => {});
  $("zip-dialog").close();
};

function checkZip() {
  clearTimeout(zipTimer);
  api("GET", "/zip").then(showZip, () => { if (me) zipTimer = setTimeout(checkZip, 5000); });
}

function showZip(state) {
  clearTimeout(zipTimer);
  const running = state.status === "running", ready = state.status === "ready", failed = state.failed || [];
  $("zip").textContent = running ? `Downloading ${state.done + 1} of ${state.total}` : ready ? "Zip is ready" : "Download all as zip";
  $("zip-bar").hidden = $("zip-cancel").hidden = !running;
  $("zip-bar").max = state.total || 1;
  $("zip-bar").value = state.done || 0;
  $("zip-save").hidden = !ready;
  $("zip-again").hidden = !ready && state.status !== "failed";
  $("zip-again").className = ready ? "plain" : "gold";
  $("zip-command").hidden = !state.blocked;
  $("zip-command").textContent = `python download_zip.py ${location.origin}`;
  $("zip-save").textContent = `Save zip (${Math.max(1, Math.round((state.size || 0) / 1e6))} MB)`;
  $("zip-failed").replaceChildren(...failed.map((f) => el("li", { textContent: `${f.title} by ${f.artist}: ${f.reason}` })));
  $("zip-text").textContent =
    running ? `Song ${Math.min(state.done + 1, state.total)} of ${state.total}: ${state.current}. You can close this window, it keeps going.`
      : ready ? `${count(state.total - failed.length, "song")} packed.${failed.length ? ` ${count(failed.length, "song")} couldn't be downloaded:` : ""}`
        : state.blocked ? "YouTube is blocking downloads from this server. Build the zip on your own computer instead: get the project from GitHub and run this in its folder."
          : state.error || "";
  if (running) zipTimer = setTimeout(checkZip, 1500);
}

/* ---------- start ---------- */

(async () => {
  try {
    me = (await api("GET", "/me")).user;
    showUser();
    await loadSongs();
  } catch (e) {
    $("empty").hidden = false;
    $("empty").textContent = e.message;
  }
})();
