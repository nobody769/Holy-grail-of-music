// Shuffle that feels fair: random, but songs you heard lately have to wait their turn.
import { artistKey, compact } from "./matching.js";

/**
 * history: ids of songs heard, oldest first. The last one is what's playing now.
 * 1. The most recently heard 60% of the songs can't come up at all.
 * 2. The rest are drawn at random, with better odds the longer ago (or the less often) you heard them.
 * 3. The same artist, and even more the same album, twice in a row is less likely.
 */
export function pickNext(songs, history, random = Math.random) {
  if (songs.length < 2) return songs[0] || null;
  const byId = new Map(songs.map((s) => [s.id, s]));
  const heard = history.filter((id) => byId.has(id)), plays = new Map(), order = [];
  for (const id of heard) plays.set(id, (plays.get(id) || 0) + 1);
  for (const id of new Set([...heard].reverse())) order.push(id); // latest first
  const n = songs.length, resting = new Set(order.slice(0, Math.max(1, Math.floor(n * 0.6))));
  const last = byId.get(order[0]), fewest = Math.min(...songs.map((s) => plays.get(s.id) || 0));

  const options = songs.filter((s) => !resting.has(s.id)).map((song) => {
    const place = order.indexOf(song.id), wait = place < 0 ? 2 : (place + 1) / n; // never heard counts as longest ago
    let odds = wait * wait / (1 + Math.min(2, (plays.get(song.id) || 0) - fewest));
    if (last && artistKey(song.artist) === artistKey(last.artist)) {
      odds *= song.album && last.album && compact(song.album) === compact(last.album) ? 0.15 : 0.4;
    }
    return { song, odds };
  });
  let point = random() * options.reduce((sum, o) => sum + o.odds, 0);
  return (options.find((o) => (point -= o.odds) < 0) || options.at(-1)).song;
}
