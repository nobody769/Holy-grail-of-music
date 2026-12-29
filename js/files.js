// People's own music files. They're kept in this browser only and are never uploaded.
import { artistKey, baseTitle, compact, SongIndex } from "./matching.js";

/* ---------- storage ---------- */

let opened;
function database() {
  opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("holy-grail", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opened;
}
async function store(mode, work) {
  const transaction = (await database()).transaction("files", mode);
  return new Promise((resolve, reject) => {
    const request = work(transaction.objectStore("files"));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

/** -> Map of song id -> file */
export async function loadFiles() {
  const [ids, files] = [await store("readonly", (s) => s.getAllKeys()), await store("readonly", (s) => s.getAll())];
  return new Map(ids.map((id, i) => [id, files[i]]));
}
export async function saveFile(id, file) {
  try {
    await store("readwrite", (s) => s.put(file, id));
  } catch (e) {
    throw new Error(e?.name === "QuotaExceededError" ? "This device has no room left for more songs." : "The browser couldn't keep this file. Private windows often don't allow it.");
  }
}
export const removeFile = (id) => store("readwrite", (s) => s.delete(id));
export const removeAllFiles = () => store("readwrite", (s) => s.clear());

/* ---------- which song is this file? ---------- */

const text = (bytes, encoding) => new TextDecoder(encoding).decode(bytes).replace(/\0+$/, "").split("\0")[0].trim();
const ascii = (bytes, from, length) => String.fromCharCode(...bytes.subarray(from, from + length));

function id3(bytes) {
  const version = bytes[3], tags = {}, old = version === 2, head = old ? 6 : 10;
  const size7 = (i) => (bytes[i] << 21) | (bytes[i + 1] << 14) | (bytes[i + 2] << 7) | bytes[i + 3];
  const end = Math.min(bytes.length, 10 + size7(6));
  for (let i = 10; i + head < end;) {
    const name = ascii(bytes, i, old ? 3 : 4);
    if (!/^[A-Z0-9]+$/.test(name)) break;
    const size = old ? (bytes[i + 3] << 16) | (bytes[i + 4] << 8) | bytes[i + 5]
      : version === 4 ? size7(i + 4) : ((bytes[i + 4] << 24) | (bytes[i + 5] << 16) | (bytes[i + 6] << 8) | bytes[i + 7]) >>> 0;
    const key = { TIT2: "title", TT2: "title", TPE1: "artist", TP1: "artist" }[name];
    if (key && size > 1 && i + head + size <= bytes.length) {
      const body = bytes.subarray(i + head + 1, i + head + size), kind = bytes[i + head];
      const encoding = kind === 3 ? "utf-8" : kind === 2 ? "utf-16be" : kind === 1 ? (body[0] === 0xfe ? "utf-16be" : "utf-16le") : "windows-1252";
      tags[key] = text(body, encoding).replace(/^\ufeff/, "");
    }
    i += head + size;
  }
  return tags;
}

function vorbis(bytes) { // flac, ogg, opus: "TITLE=…" with its length in front
  const tags = {}, view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const all = new TextDecoder("latin1").decode(bytes);
  for (const [key, pattern] of [["title", /TITLE=/gi], ["artist", /ARTIST=/gi]]) {
    for (const m of all.matchAll(pattern)) {
      if (m.index < 4) continue;
      const length = view.getUint32(m.index - 4, true); // "ALBUMARTIST=" doesn't have its length right there
      if (length > m[0].length && length < 1000 && m.index + length <= bytes.length) {
        tags[key] ??= text(bytes.subarray(m.index + m[0].length, m.index + length), "utf-8");
      }
    }
  }
  return tags;
}

function mp4(bytes) { // m4a: a box called "©nam" holding a box called "data"
  const tags = {}, view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 4; i + 20 < bytes.length; i++) {
    if (bytes[i] !== 0xa9) continue;
    const key = { nam: "title", ART: "artist" }[ascii(bytes, i + 1, 3)];
    if (!key || ascii(bytes, i + 8, 4) !== "data") continue;
    const size = view.getUint32(i + 4);
    if (size > 16 && i + 4 + size <= bytes.length) tags[key] ??= text(bytes.subarray(i + 20, i + 4 + size), "utf-8");
  }
  return tags;
}

/** -> { title, artist }, each possibly missing */
export async function readTags(file) {
  const piece = async (from, to) => new Uint8Array(await file.slice(from, to).arrayBuffer());
  const start = await piece(0, 512 * 1024);
  if (ascii(start, 0, 3) === "ID3") return id3(start);
  if (["fLaC", "OggS"].includes(ascii(start, 0, 4))) return vorbis(start);
  if (ascii(start, 4, 4) === "ftyp") {
    const tags = mp4(start);
    return tags.title ? tags : mp4(await piece(Math.max(0, file.size - 4 * 1024 * 1024), file.size)); // often at the end
  }
  return {};
}

/** Finds the song in the list that a file belongs to, by its tags and else by its name. -> song or null */
export function matchFile(name, tags, songs) {
  const index = new SongIndex(songs), tries = [];
  if (tags.title && tags.artist) tries.push([tags.title, tags.artist]);
  const plain = name.replace(/\.\w{2,5}$/, "").replaceAll("_", " ");
  const parts = plain.split(/\s+[-–—]\s+/).map((p) => p.replace(/^\(?\d{1,3}(?:[-.]\d{1,2})?[.)\s-]+(?=\S)/, "").trim()).filter((p) => p && !/^\d+$/.test(p));
  if (parts.length > 1) tries.push([parts.at(-1), parts[0]]);
  for (const [title, artist] of tries) {
    const found = index.find({ id: "", title, artist });
    if (found) return found;
  }
  // Only a title, such as "04 Time.mp3": fine as long as one song fits, and the artist, if known, doesn't disagree.
  const artist = tags.artist || (parts.length > 1 ? parts[0] : "");
  for (const name of tags.title ? [tags.title] : [plain, parts.at(-1) || ""]) { // "99 Luftballons" isn't track 99
    const title = compact(baseTitle(name));
    const fits = songs.filter((s) => title && compact(baseTitle(s.title)) === title && (!artist || artistKey(s.artist) === artistKey(artist)));
    if (fits.length === 1) return fits[0];
  }
  return null;
}
