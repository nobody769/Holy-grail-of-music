// The list itself.
import { read, update } from "./github.js";
import { SongIndex } from "./matching.js";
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
    for (const song of found) {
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

export function edit(me, id, { title, artist }) {
  title = title.trim();
  artist = artist.trim();
  if (!title || !artist) throw new Error("Fill in both the song and the artist.");
  return update(FILE, me.keys.github, `Edit ${title}`, (list) => list.map((s) => (s.id === id ? { ...s, title, artist } : s)));
}

export const remove = (me, song) =>
  update(FILE, me.keys.github, `Remove ${song.title}`, (list) => (list.some((s) => s.id === song.id) ? list.filter((s) => s.id !== song.id) : null));
