// The order of songs: albums in track order, plus the places people chose themselves.
//
// track: position on the album, disc * 1000 + number. null = not on the track list.
// place: replaces `track` for a song someone moved, so the others keep their automatic order.
// pos:   place in "our own order", which runs through the whole list.
import { artistKey, compact } from "./matching.js";

const kind = (s) => (s.album ? 0 : s.album === "" ? 1 : 2);
/** Songs with the same group stand under the same heading. */
export const groupKey = (s) => `${artistKey(s.artist)}|${kind(s)}|${s.album ? compact(s.album) : ""}`;

const byNumber = (a, b) => (a === b ? 0 : a - b); // Infinity - Infinity isn't 0
const byTitle = (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true });
const spot = (s) => s.place ?? s.track ?? Infinity;
const own = (s) => s.pos ?? Infinity;

/** Artists by name; under each, albums by year, then singles, then songs without a known album. */
export function byAlbum(songs) {
  const years = new Map();
  for (const s of songs) if (s.year && !years.has(groupKey(s))) years.set(groupKey(s), s.year);
  const year = (s) => (kind(s) === 0 ? years.get(groupKey(s)) || 9999 : 0);
  return [...songs].sort((a, b) => artistKey(a.artist).localeCompare(artistKey(b.artist)) || kind(a) - kind(b) || year(a) - year(b) ||
    groupKey(a).localeCompare(groupKey(b)) || byNumber(spot(a), spot(b)) || byTitle(a, b));
}

/** Songs nobody placed yet come last, in album order. */
export const byOwnOrder = (songs) => byAlbum(songs).sort((a, b) => byNumber(own(a), own(b)));

/**
 * Puts a song right after `after`, or when that's null, right before `before`.
 * mode "album" moves inside its album, "own" through the whole list. -> the changed list, or null if nothing moves
 */
export function move(songs, id, { after = null, before = null }, mode) {
  const song = songs.find((s) => s.id === id);
  if (!song) return null;
  const field = mode === "own" ? "pos" : "place", value = mode === "own" ? own : spot;
  const all = mode === "own" ? byOwnOrder(songs) : byAlbum(songs).filter((s) => groupKey(s) === groupKey(song));
  const rest = all.filter((s) => s.id !== id);
  const a = rest.findIndex((s) => s.id === after), b = rest.findIndex((s) => s.id === before);
  if (a < 0 && b < 0) return null;
  const to = a >= 0 ? a + 1 : b;
  if (all.indexOf(song) === to) return null;

  // Usually only the moved song changes: it gets a number between its new neighbours.
  const low = to > 0 ? value(rest[to - 1]) : value(rest[0]) - 1;
  const high = to < rest.length && value(rest[to]) < Infinity ? value(rest[to]) : low + 1;
  const middle = (low + high) / 2;
  if (Number.isFinite(middle) && low < middle && middle < high) return songs.map((s) => (s.id === id ? { ...s, [field]: middle } : s));
  // Neighbours without a number of their own: number them all.
  rest.splice(to, 0, song);
  const numbers = new Map(rest.map((s, i) => [s.id, 1001 + i]));
  return songs.map((s) => (numbers.has(s.id) ? { ...s, [field]: numbers.get(s.id) } : s));
}

/** Back to the album's own order. */
export const resetAlbum = (songs, key) => songs.map((s) => {
  if (groupKey(s) !== key || s.place === undefined) return s;
  const { place, ...rest } = s;
  return rest;
});
