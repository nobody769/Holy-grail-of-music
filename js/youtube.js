// Reading links, and fetching names and lengths from the official YouTube Data API.
import { cleanChannel, songFromVideo } from "./matching.js";

const MAX_PLAYLIST = 2000;
const HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtu.be",
  "youtube-nocookie.com", "www.youtube-nocookie.com"]);

/** Any kind of YouTube link -> { video, playlist }, either may be null. */
export function parseLink(text) {
  text = (text || "").trim();
  if (/^[\w-]{11}$/.test(text)) return { video: text, playlist: null };
  let url;
  try {
    url = new URL(text.includes("://") ? text : `https://${text}`);
  } catch {
    return { video: null, playlist: null };
  }
  if (!HOSTS.has(url.hostname)) return { video: null, playlist: null };
  const parts = url.pathname.split("/").filter(Boolean);
  let video = url.searchParams.get("v"), playlist = url.searchParams.get("list");
  if (url.hostname.endsWith("youtu.be")) video = parts[0];
  else if (["shorts", "embed", "live", "v"].includes(parts[0]) && parts[1]) video = parts[1];
  if (!/^[\w-]{11}$/.test(video || "")) video = null;
  if (!/^[\w-]{2,80}$/.test(playlist || "")) playlist = null;
  if (video && playlist?.startsWith("RD")) playlist = null; // endless auto-generated mix: take just the song
  return { video, playlist };
}

export function isoSeconds(text) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(text || "");
  if (!m) return null;
  const [d, h, min, s] = m.slice(1).map((x) => Number(x || 0));
  return d * 86400 + h * 3600 + min * 60 + s || null;
}

async function call(key, resource, params) {
  let response;
  try {
    response = await fetch(`https://www.googleapis.com/youtube/v3/${resource}?${new URLSearchParams({ ...params, key })}`);
  } catch {
    throw new Error("Can't reach YouTube. Check your connection, or a blocker in the browser.");
  }
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  const why = JSON.stringify(data.error || "");
  if (why.includes("quotaExceeded")) throw new Error("Today's free YouTube lookups are used up. Try again tomorrow.");
  if (response.status === 404) throw new Error("This playlist doesn't exist or is private.");
  if (/API_KEY|keyInvalid|API key/.test(why)) throw new Error("YouTube doesn't accept the YouTube key. Check that you copied all of it.");
  if (/accessNotConfigured|SERVICE_DISABLED/.test(why)) throw new Error("The YouTube key works, but YouTube Data API v3 isn't enabled in its Google project yet.");
  throw new Error(`YouTube refused the request (error ${response.status}).`);
}

async function videos(key, ids) {
  const found = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const data = await call(key, "videos", { part: "snippet,contentDetails", id: ids.slice(i, i + 50).join(), maxResults: 50 });
    for (const v of data.items || []) {
      const { title, artist } = songFromVideo(v.snippet.title, v.snippet.channelTitle);
      found.set(v.id, { id: v.id, title, artist, duration: isoSeconds(v.contentDetails?.duration),
        uploader: cleanChannel(v.snippet.channelTitle) });
    }
  }
  return ids.filter((id) => found.has(id)).map((id) => found.get(id));
}

export async function fetchVideo(key, id) {
  const [song] = await videos(key, [id]);
  if (!song) throw new Error("This video doesn't exist or is private.");
  return song;
}

/** -> { songs, unavailable } */
export async function fetchPlaylist(key, playlistId) {
  const ids = new Set();
  let pageToken;
  do {
    const data = await call(key, "playlistItems",
      { part: "contentDetails", playlistId, maxResults: 50, ...(pageToken && { pageToken }) });
    for (const item of data.items || []) ids.add(item.contentDetails.videoId);
    pageToken = data.nextPageToken;
  } while (pageToken && ids.size < MAX_PLAYLIST);
  const songs = await videos(key, [...ids].slice(0, MAX_PLAYLIST));
  return { songs, unavailable: Math.min(ids.size, MAX_PLAYLIST) - songs.length };
}
