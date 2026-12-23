// The repository is the database: JSON files on their own branch, read and written through GitHub's API.
import { DATA_BRANCH, REPO } from "./config.js";

const API = `https://api.github.com/repos/${REPO}`;

function toBase64(text) {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}
const fromBase64 = (text) => new TextDecoder().decode(Uint8Array.from(atob(text.replace(/\s/g, "")), (c) => c.charCodeAt(0)));

async function request(path, token, options = {}) {
  try {
    return await fetch(API + path, {
      cache: "no-store", ...options,
      headers: { Accept: "application/vnd.github+json", ...(token && { Authorization: `Bearer ${token}` }) },
    });
  } catch {
    throw new Error("Can't reach GitHub. Check your connection and try again.");
  }
}

/** -> { data, sha }. Works without a token too, since the repository is public. */
export async function read(file, token) {
  let response = await request(`/contents/${file}?ref=${DATA_BRANCH}`, token);
  if (response.status === 401 && token) response = await request(`/contents/${file}?ref=${DATA_BRANCH}`); // expired key
  if (response.ok) {
    let body = await response.json();
    const { sha } = body;
    if (body.encoding !== "base64") body = await (await request(`/git/blobs/${sha}`, token)).json(); // file over 1 MB
    return { data: JSON.parse(fromBase64(body.content)), sha };
  }
  // Visitors get 60 API reads an hour. After that use GitHub's file server, which can be five minutes behind.
  const raw = await fetch(`https://raw.githubusercontent.com/${REPO}/${DATA_BRANCH}/${file}`).catch(() => null);
  if (!raw?.ok) throw new Error("GitHub didn't send the list. Try again in a moment.");
  return { data: await raw.json(), sha: null };
}

const oneItemPerLine = (list) => (list.length ? `[\n${list.map((x) => JSON.stringify(x)).join(",\n")}\n]\n` : "[]\n");

/**
 * Read the newest version, let `change(list)` return the new list, save it.
 * If someone else saved in between, GitHub refuses and we redo it on top of their version.
 * `change` returns null when there is nothing to save. -> the list as it is now
 */
export async function update(file, token, message, change) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const { data, sha } = await read(file, token);
    if (!sha) throw new Error("GitHub is busy. Try again in a moment.");
    const next = await change(data);
    if (!next) return data;
    const response = await request(`/contents/${file}`, token, {
      method: "PUT",
      body: JSON.stringify({ message: typeof message === "function" ? message() : message, branch: DATA_BRANCH, sha,
        content: toBase64(oneItemPerLine(next)) }),
    });
    if (response.ok) return next;
    if (response.status === 401) {
      throw new Error("GitHub no longer accepts the saved key. Log out and in again. If that doesn't help, it has expired and needs replacing in Settings.");
    }
    if (response.status === 409) {
      await new Promise((r) => setTimeout(r, 300 + 700 * attempt * Math.random()));
      continue;
    }
    if (response.status === 403 || response.status === 404) {
      throw new Error("The GitHub key can't change this repository. It needs access to Holy-grail-of-music with Contents set to Read and write.");
    }
    throw new Error(`GitHub couldn't save this (error ${response.status}). Try again in a moment.`);
  }
  throw new Error("Someone else keeps saving at the same time. Try again.");
}
