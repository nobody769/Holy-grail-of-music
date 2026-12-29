// Finds which album a song is from, using MusicBrainz, a free music database that needs no key.
import { artistKey, baseTitle, compact, typos, versionOf } from "./matching.js";

const PAUSE = 1200; // MusicBrainz allows one question a second
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export class Busy extends Error {}

let last = 0;
const quoted = (s) => `"${s.replace(/["\\]/g, " ").trim()}"`;
async function ask(what, params) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await wait(Math.max(0, last + PAUSE - Date.now()));
    let response = null;
    try {
      response = await fetch(`https://musicbrainz.org/ws/2/${what}?${new URLSearchParams({ fmt: "json", ...params })}`,
        { signal: AbortSignal.timeout(20_000) }); // without a limit, one lost answer would hold up every other song
    } catch { /* offline, too slow, or refused for going too fast */ }
    last = Date.now();
    if (response?.ok) return response.json();
    if ([400, 404].includes(response?.status)) return {};
    await wait(4000 * (attempt + 1));
  }
  throw new Busy("MusicBrainz isn't answering.");
}

const recordings = async (title, artist) =>
  (await ask("recording", { query: `recording:${quoted(title)} AND artist:${quoted(artist)} AND status:official`, limit: 100 })).recordings || [];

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
export function pick(found, title, artist) {
  const live = versionOf(title).includes("live"), wanted = baseTitle(title), options = [];
  for (const r of found) {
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
    const found = pick(await recordings(baseTitle(t), a), t, a);
    if (found) return found;
  }
  return { title, artist, album: null }; // looked up, not found
}

/* ---------- track order ---------- */

/** Which track is this song? When several fit, such as "Another Brick in the Wall", the closest in length. -> number or null */
function trackOf(song, tracks) {
  const wanted = baseTitle(song.title), key = compact(wanted), slack = key.length >= 24 ? 2 : key.length >= 8 ? 1 : 0;
  const levels = [[], [], []]; // same title, same title plus "(Part 2)", a typo away
  for (const t of tracks) {
    const match = titleMatch(t.title, wanted);
    if (match !== null) levels[match].push(t);
    else if (slack && typos(compact(baseTitle(t.title)), key, slack) <= slack) levels[2].push(t);
  }
  const fits = levels.find((l) => l.length) || [];
  const apart = (t) => (song.duration && t.length ? Math.abs(t.length / 1000 - song.duration) : 1e6);
  return fits.sort((a, b) => apart(a) - apart(b))[0]?.number ?? null;
}

const tracksOf = (release) => (release.media || []).flatMap((disc, d) => (disc.tracks || []).map((t, i) => ({
  number: (disc.position || d + 1) * 1000 + (t.position || i + 1), title: t.title || t.recording?.title || "", length: t.length || t.recording?.length })));

/**
 * The track numbers of songs that are on the same album. Goes by the original release; songs that aren't on it are looked
 * for on the longest edition and come after the rest. -> Map of id -> number, or null when it's on neither
 */
export async function trackNumbers(songs) {
  const { album, artist } = songs[0], numbers = new Map(songs.map((s) => [s.id, null]));
  const query = `release:${quoted(album)} AND artist:${quoted(artist)} AND status:official`;
  const releases = ((await ask("release", { query, limit: 100 })).releases || []).filter((r) =>
    [r.title, r["release-group"]?.title].some((t) => t && compact(t) === compact(album)) &&
    (r["artist-credit"] || []).some((c) => [c.name, c.artist?.name].some((n) => n && artistKey(n) === artistKey(artist))));
  if (!releases.length) return numbers;
  const date = (r) => r.date || "9999", size = (r) => r["track-count"] || 0;
  const first = [...releases].sort((a, b) => date(a).localeCompare(date(b)) || size(b) - size(a))[0];
  const longest = [...releases].sort((a, b) => size(b) - size(a) || date(a).localeCompare(date(b)))[0];
  for (const [release, extra] of first === longest ? [[first, 0]] : [[first, 0], [longest, 100_000]]) {
    const missing = songs.filter((s) => numbers.get(s.id) === null);
    if (!missing.length) break;
    const tracks = tracksOf(await ask(`release/${release.id}`, { inc: "recordings" }));
    for (const s of missing) {
      const number = trackOf(s, tracks);
      if (number !== null) numbers.set(s.id, number + extra);
    }
  }
  return numbers;
}
