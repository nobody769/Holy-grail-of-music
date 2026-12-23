// Turning YouTube titles into song + artist, and spotting the same song behind different links.

// \b only understands English letters in JavaScript, so swap in one that knows õ, š and Cyrillic.
const W = "[\\p{L}\\p{N}_]";
const EDGE = `(?:(?<=${W})(?!${W})|(?<!${W})(?=${W}))`;
const re = (source, flags = "iu") => new RegExp(source.replaceAll("\\b", EDGE), flags);

// Bracketed text that says something about the upload, not about the song.
const JUNK = re("\\b(official|video|videoclip|clip|audio|lyrics?|letra|visuali[sz]er|hd|hq|uhd|4k|8k|1080p|720p|" +
  "explicit|clean|remaster(ed)?|mv|m/v|vevo|full song|high quality|stereo|mono|" +
  "radio edit|single version|album version|original version|original mix)\\b");
// Text that means it is a genuinely different recording.
const VERSION_WORDS = "\\b(live|remix|rmx|mix|bootleg|mashup|cover|acoustic|unplugged|instrumental|karaoke|sped up|speed up|" +
  "slowed|reverb|nightcore|demo|8d|piano|orchestral|orchestra|extended|reprise|a ?cappella)\\b";
const VERSION = re(VERSION_WORDS), VERSIONS = re(VERSION_WORDS, "giu");
const SAME_MIX = re("\\b(original mix|radio mix|single mix|album mix)\\b", "giu");
const BRACKETS = /\s*[(\[【]([^()\[\]【】]*)[)\]】]/gu;
const TAIL = re("[\\s\\-–—|,:]*\\b(official (music |lyrics? |hd |4k )?(video|audio|visuali[sz]er|clip)|music video|lyrics? video|" +
  "official|with lyrics|lyrics|hd|hq|4k|(\\d{4} )?remaster(ed)?( version)?( \\d{4})?)\\s*$");
const FEAT_SOURCE = "\\s*[(\\[]?\\b(?:feat\\.?|ft\\.?|featuring)\\s+([^()\\[\\]]+)[)\\]]?";
const FEAT = re(FEAT_SOURCE), FEATS = re(FEAT_SOURCE, "giu");
const DASH = /\s+[-–—―]\s+|\s*[–—]\s+/u;
const LOOSE_VERSION = re("\\b(?:live (?:at|from|in|on)\\b.*|sped up|slowed.*|nightcore|karaoke.*)$");
const ARTIST_SPLIT = re(",|;|&|\\band\\b|\\bfeat\\.?|\\bft\\.?|\\bfeaturing\\b|\\bwith\\b|\\bvs\\.?|\\s+x\\s+");
const ROMAN = { ii: "2", iii: "3", iv: "4", vi: "6", vii: "7", viii: "8" };

const squash = (s) => s.replace(/\s+/gu, " ").trim();

/** Drop "(Official Video)", "[HD]" and friends, keep "(Live at Wembley)" and "(feat. X)". */
export function cleanTitle(title) {
  let out = (title || "").replace(BRACKETS, (whole, text) => {
    if (FEAT.test(whole) || VERSION.test(text.replace(SAME_MIX, ""))) return whole;
    return JUNK.test(text) || !text.trim() ? "" : whole;
  });
  for (;;) {
    const shorter = out.replace(TAIL, "");
    if (shorter === out || !shorter.trim()) break;
    out = shorter;
  }
  return squash(out).replace(/^[\s\-–—|"“”]+|[\s\-–—|"“”]+$/gu, "") || (title || "").trim();
}

export function cleanChannel(channel) {
  let name = (channel || "").replace(/\s+-\s+Topic$/, "").trim();
  if (/VEVO$/i.test(name) && !name.includes(" ")) name = name.slice(0, -4).replace(/(?<=[a-z])(?=[A-Z])/g, " ");
  return squash(name.replace(re("\\s*\\b(official|vevo|channel|tv)\\b\\s*", "giu"), " ")) || (channel || "").trim();
}

/** Best guess at { title, artist } for a YouTube video. */
export function songFromVideo(rawTitle, channel) {
  const title = cleanTitle(rawTitle), uploader = cleanChannel(channel);
  if (/\s-\sTopic$/.test(channel || "")) return { title, artist: uploader };
  const dash = DASH.exec(title);
  if (dash) {
    const trim = (s) => s.replace(/^[\s"“”']+|[\s"“”']+$/gu, "");
    let left = trim(title.slice(0, dash.index)), right = trim(title.slice(dash.index + dash[0].length));
    if (left && right) {
      // "Song - Live": the dash is not artist/title
      if (VERSION.test(right) && !DASH.test(right) && !compact(right.replace(VERSIONS, ""))) return { title, artist: uploader };
      // "Song - Artist"
      if (compact(right) && compact(right) === compact(uploader) && compact(left) !== compact(uploader)) [left, right] = [right, left];
      return { title: right, artist: left };
    }
  }
  return { title, artist: uploader || "Unknown artist" };
}

/* ---------- same-song detection ---------- */

function words(text) {
  const plain = (text || "").toLowerCase().normalize("NFKD").replace(/\p{M}|['’`´]/gu, "").replaceAll("&", " and ");
  return (plain.match(/[\p{L}\p{N}]+/gu) || []).map((w) => ROMAN[w] || w);
}
const compact = (text) => words(text).join("");

function artistKeys(artist, title) {
  const text = [artist || "", ...[...(title || "").matchAll(FEATS)].map((m) => m[1])].join(" , ");
  const keys = new Set();
  for (const part of [...text.split(ARTIST_SPLIT), artist || ""]) {
    let w = words(part);
    if (w.length > 1 && w[0] === "the") w = w.slice(1);
    if (w.length) keys.add(w.join(""));
  }
  return keys;
}

/** "" for the normal recording, else a label such as "live" or "skrillexremix". */
function versionOf(title) {
  const chunks = [...title.matchAll(BRACKETS)].map((m) => m[1]);
  chunks.push(...title.replace(BRACKETS, "").split(DASH).slice(1));
  const loose = LOOSE_VERSION.exec(title);
  if (loose) chunks.push(loose[0]);
  const found = new Set();
  for (const chunk of chunks) {
    for (const m of chunk.replace(SAME_MIX, "").matchAll(VERSIONS)) {
      const word = m[1].toLowerCase().replaceAll(" ", "");
      // Remixes by different people are different; "live" is "live" wherever it was.
      found.add(["remix", "rmx", "mix", "bootleg"].includes(word) ? compact(chunk) : word);
    }
  }
  return [...found].sort().join("+");
}

/** Number of typos between two strings, giving up above `limit`. */
function typos(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    if (Math.min(...next) > limit) return limit + 1;
    row = next;
  }
  return row[b.length];
}

function fingerprint(song) {
  const title = cleanTitle(song.title).replace(FEATS, "");
  const version = versionOf(title);
  let plain = title.replace(BRACKETS, (whole, text) => (VERSION.test(text) ? "" : whole));
  if (version) plain = plain.split(DASH)[0].replace(LOOSE_VERSION, "");
  const full = compact(plain) || compact(title);
  const artists = [...artistKeys(song.artist, song.title)];
  return {
    song, version, full, artists,
    short: compact(plain.replace(BRACKETS, "")) || full,
    numbers: words(plain).filter((w) => /^\d+$/.test(w)).join(),
    artist: compact(song.artist),
    combined: artists.flatMap((a) => [a + full, full + a]),
  };
}

function sameSong(a, b) {
  if (a.version !== b.version || a.numbers !== b.numbers) return false;
  const titlesEqual = a.full === b.full || a.short === b.short;
  if (a.artists.some((x) => b.artists.includes(x))) {
    if (titlesEqual) return true;
    const length = Math.min(a.full.length, b.full.length), allowed = length >= 24 ? 2 : length >= 8 ? 1 : 0;
    return allowed > 0 && typos(a.full, b.full, allowed) <= allowed;
  }
  if (a.full === b.artist && a.artist === b.full) return true; // artist and title swapped
  // Re-uploads by a random channel: the artist is hidden in the title, or only the length gives it away.
  if (b.combined.includes(a.full) || a.combined.includes(b.full)) return true;
  return titlesEqual && !!a.song.duration && !!b.song.duration && Math.abs(a.song.duration - b.song.duration) <= 2;
}

/** All songs in the list; find() returns the one that is the same song, if any. */
export class SongIndex {
  constructor(songs) {
    this.videos = new Map();
    this.prints = [];
    songs.forEach((s) => this.add(s));
  }
  add(song) {
    this.videos.set(song.id, song);
    this.prints.push(fingerprint(song));
  }
  find(song) {
    if (this.videos.has(song.id)) return this.videos.get(song.id);
    const print = fingerprint(song);
    return this.prints.find((p) => sameSong(print, p))?.song || null;
  }
}
