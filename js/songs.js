// The list itself.
import { read, update } from "./github.js";
import { SongIndex, tidyNames } from "./matching.js";
import { groupKey, move, resetAlbum } from "./order.js";
import { fetchPlaylist, fetchVideo, parseLink } from "./youtube.js";

const FILE = "songs.json";

export const load = async (me) => (await read(FILE, me?.keys.github)).data;

/**
 * take: "song" or "playlist" when a link is both. force: add even if the song is already there.
 * -> { choose: true } or { songs, added, duplicates, unavailable, playlist }
 */
export async function add(me, url, { take, force } = {}) {
  let { video, playlist } = parseLink(url);
  if (!video && !playlist) throw new Error("That isn't a YouTube song or playlist link.");
  if (video && playlist) {
    if (!take) return { choose: true };
    if (take === "song") playlist = null;
  }
  const { songs: found, unavailable } = playlist ? await fetchPlaylist(me.keys.youtube, playlist)
    : { songs: [await fetchVideo(me.keys.youtube, video)], unavailable: 0 };
  if (!found.length) throw new Error("There are no songs to add in that playlist. Is it private?");

  let added, duplicates;
  const at = new Date().toISOString().slice(0, 19) + "Z";
  const message = () => (added.length === 1 ? `Add ${added[0].title} by ${added[0].artist}` : `Add ${added.length} songs`);
  const songs = await update(FILE, me.keys.github, message, (list) => {
    added = [];
    duplicates = [];
    const index = new SongIndex(list);
    for (const { uploader, ...song } of tidyNames(found, list)) {
      const twin = index.find(song), sameVideo = index.videos.has(song.id);
      if (twin && (sameVideo || !force)) {
        duplicates.push({ song, sameVideo, twin });
        continue;
      }
      index.add(song);
      added.push({ ...song, by: me.name, at });
    }
    return added.length ? [...added, ...list] : null; // newest first
  });
  return { songs, added, duplicates, unavailable, playlist: !!playlist };
}

/** released: "album", "single", or "find" to have it looked up again. */
export function edit(me, id, { title, artist, released, album }) {
  title = title.trim();
  artist = artist.trim();
  if (!title || !artist) throw new Error("Fill in both the song and the artist.");
  album = album.trim();
  if (released === "album" && !album) throw new Error("Fill in the album.");
  return update(FILE, me.keys.github, `Edit ${title}`, (list) => list.map((s) => {
    if (s.id !== id) return s;
    const { album: oldAlbum, year, track, place, ...rest } = s, changed = { ...rest, title, artist };
    if (released === "find") return changed;
    const name = released === "album" ? album : "";
    if (name === oldAlbum && artist === s.artist) {
      if (place !== undefined) changed.place = place;
      if (track !== undefined && title === s.title) changed.track = track; // else it's looked up again
    }
    const sameYear = name === oldAlbum ? year : name && list.find((x) => x.album === name && x.artist === artist)?.year;
    return { ...changed, album: name, ...(sameYear && { year: sameYear }) };
  }));
}

/**
 * What to do with songs YouTube won't play here. changes: Map of id -> { blocked, alt, skip } or null to clear.
 * blocked: "status" = YouTube says so, "error" = found out while playing. alt: upload to play instead, null = none found.
 */
export const savePlayback = (me, changes) =>
  update(FILE, me.keys.github, "Update what can be played on the site", (list) => {
    if (!list.some((s) => changes.has(s.id))) return null;
    return list.map((s) => {
      if (!changes.has(s.id)) return s;
      const { blocked, alt, skip, ...rest } = s;
      return { ...rest, ...changes.get(s.id) };
    });
  });

/** details: Map of id -> { before, title, artist, album, year }. Skips songs that were changed or filled in meanwhile. */
export const saveAlbums = (me, details) =>
  update(FILE, me.keys.github, `Add album ${details.size === 1 ? "name" : "names"}`, (list) => {
    let changed = false;
    const next = list.map((s) => {
      const d = details.get(s.id);
      if (!d || s.album !== undefined || s.title !== d.before.title || s.artist !== d.before.artist) return s;
      changed = true;
      return { ...s, title: d.title, artist: d.artist, album: d.album, ...(d.year && { year: d.year }) };
    });
    return changed ? next : null;
  });

/** numbers: Map of id -> track number or null. key: the album they were looked up for. */
export const saveTracks = (me, numbers, key) =>
  update(FILE, me.keys.github, "Add track numbers", (list) => {
    const fits = (s) => numbers.has(s.id) && groupKey(s) === key && s.track !== numbers.get(s.id);
    return list.some(fits) ? list.map((s) => (fits(s) ? { ...s, track: numbers.get(s.id) } : s)) : null;
  });

export const moveSong = (me, song, where, mode) =>
  update(FILE, me.keys.github, `Move ${song.title}`, (list) => move(list, song.id, where, mode));

export const useAlbumOrder = (me, song) =>
  update(FILE, me.keys.github, `Reset the order of ${song.album || "singles"}`, (list) => resetAlbum(list, groupKey(song)));

export const remove = (me, song) =>
  update(FILE, me.keys.github, `Remove ${song.title}`, (list) => (list.some((s) => s.id === song.id) ? list.filter((s) => s.id !== song.id) : null));
