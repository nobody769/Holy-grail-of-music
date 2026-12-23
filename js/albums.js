// Finds which album a song is from, using MusicBrainz, a free music database that needs no key.
import { artistKey, baseTitle, compact, versionOf } from "./matching.js";

const PAUSE = 1200; // MusicBrainz allows one question a second
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export class Busy extends Error {}

let last = 0;
async function ask(title, artist) {
  const clean = (s) => s.replace(/["\\]/g, " ").trim();
  const query = `recording:"${clean(title)}" AND artist:"${clean(artist)}" AND status:official`;
  for (let attempt = 0; attempt < 4; attempt++) {
    await wait(Math.max(0, last + PAUSE - Date.now()));
    let response = null;
    try {
      response = await fetch(`https://musicbrainz.org/ws/2/recording?${new URLSearchParams({ query, fmt: "json", limit: 100 })}`);
    } catch { /* offline, or refused for going too fast */ }
    last = Date.now();
    if (response?.ok) return (await response.json()).recordings || [];
    await wait(4000 * (attempt + 1));
  }
  throw new Busy("MusicBrainz isn't answering.");
}

/** 0 = same title, 1 = same title plus "(Part 2)" or similar, null = another song. */
function titleMatch(found, wanted) {
  if (compact(baseTitle(found)) === compact(wanted)) return 0;
  const rest = found.toLowerCase().startsWith(wanted.toLowerCase()) ? found.slice(wanted.length) : null;
  return rest && /^\s*([([,:–-]|part\b|pt\b|\d)/i.test(rest) ? 1 : null;
}

// Studio albums win over soundtracks, EPs and singles; live albums and compilations come last.
function rank(group, live) {
  const type = group["primary-type"], extra = group["secondary-types"] || [];
  if (type === "Album" && live && extra.includes("Live")) return 0;
  if (type === "Album" && !extra.length) return 1;
  if (type === "Album" && extra.every((x) => x === "Soundtrack")) return 2;
  if (type === "EP" && !extra.length) return 3;
  if (type === "Single") return 4;
  return type === "Album" || type === "EP" ? 5 : 9;
}

/** The best release for a song among MusicBrainz's answers. -> { title, artist, album, year } or null. album "" = single */
export function pick(recordings, title, artist) {
  const live = versionOf(title).includes("live"), wanted = baseTitle(title), options = [];
  for (const r of recordings) {
    const match = titleMatch(r.title || "", wanted);
    const credits = (r["artist-credit"] || []).flatMap((c) => [c.name, c.artist?.name]).filter(Boolean);
    const name = credits.find((c) => artistKey(c) === artistKey(artist));
    if (match === null || !name) continue;
    for (const release of r.releases || []) {
      const group = release["release-group"];
      if (!group || (release.status && release.status !== "Official")) continue;
      if ((release["artist-credit"] || []).some((c) => /^various artists$/i.test(c.name || c.artist?.name || ""))) continue;
      const order = rank(group, live);
      if (order < 9) options.push({ order, match, date: release.date || "9999", name, title: r.title, album: group.title || release.title });
    }
  }
  options.sort((a, b) => a.order - b.order || a.match - b.match || a.date.localeCompare(b.date));
  const best = options[0];
  if (!best) return null;
  return {
    // Take over MusicBrainz's spelling ("comfortably numb" -> "Comfortably Numb") but keep additions such as "(Live)".
    title: best.match === 0 && compact(best.title) === compact(title) ? best.title : title,
    artist: artistKey(best.name) === artistKey(artist) && compact(best.name) === compact(artist) ? best.name : artist,
    album: best.order === 4 ? "" : best.album,
    ...(best.date !== "9999" && { year: Number(best.date.slice(0, 4)) }),
  };
}

/**
 * Looks one song up. Uploaders often write "Song - Artist", or "Artist Song" without a dash, so when nothing is found
 * those readings are tried too, and only used when MusicBrainz knows them.
 */
export async function lookUp({ title, artist }, knownArtists = []) {
  if (versionOf(title).includes("cover")) return { title, artist, album: "" };
  const readings = [[title, artist], [artist, title]];
  for (const known of knownArtists) {
    if (title.toLowerCase().startsWith(known.toLowerCase() + " ")) readings.push([title.slice(known.length + 1).trim(), known]);
  }
  for (const [t, a] of readings) {
    const found = pick(await ask(baseTitle(t), a), t, a);
    if (found) return found;
  }
  return { title, artist, album: null }; // looked up, not found
}
