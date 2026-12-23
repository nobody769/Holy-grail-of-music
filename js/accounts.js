// Accounts without a server.
//
// Saving needs two keys: one for GitHub, one for YouTube. accounts.json is public, so it only holds them encrypted.
// Every account has its own key pair. The two keys are sealed with the public half; the private half is locked with
// the account's password. So only a correct password opens them, and new keys can be handed to every account
// without knowing anyone's password.
import { read, update } from "./github.js";

const FILE = "accounts.json";
const ROUNDS = 1_000_000; // makes every password guess slow
const RSA = { name: "RSA-OAEP", hash: "SHA-256" };
export const MIN_PASSWORD = 12;

const b64 = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)));
const bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
export const tidy = (username) => (username || "").trim().toLowerCase();

async function passwordKey(password, salt, rounds) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, base,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function seal(publicKey, keys) {
  const key = await crypto.subtle.importKey("spki", bytes(publicKey), RSA, false, ["encrypt"]);
  return b64(await crypto.subtle.encrypt(RSA, key, new TextEncoder().encode(JSON.stringify([keys.github, keys.youtube]))));
}

/** The password part and the sealed keys of an account. */
export async function lock(password, keys, rounds = ROUNDS) {
  const pair = await crypto.subtle.generateKey({ ...RSA, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["encrypt", "decrypt"]);
  const salt = random(16), iv = random(12);
  const locked = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await passwordKey(password, salt, rounds),
    await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const publicKey = b64(await crypto.subtle.exportKey("spki", pair.publicKey));
  return { rounds, salt: b64(salt), iv: b64(iv), private: b64(locked), public: publicKey, keys: await seal(publicKey, keys) };
}

/** -> { github, youtube }, or null when the password is wrong. */
export async function unlock(account, password) {
  try {
    const pkcs8 = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(account.iv) },
      await passwordKey(password, bytes(account.salt), account.rounds), bytes(account.private));
    const key = await crypto.subtle.importKey("pkcs8", pkcs8, RSA, false, ["decrypt"]);
    const [github, youtube] = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(RSA, key, bytes(account.keys))));
    return { github, youtube };
  } catch {
    return null;
  }
}

function check(username, name, password) {
  if (!username || /\s/.test(username)) throw new Error("The username can't be empty or contain spaces.");
  if (!name) throw new Error("Fill in a name.");
  if (password !== null && password.length < MIN_PASSWORD) throw new Error(`The password must be at least ${MIN_PASSWORD} characters.`);
  if (password && password.toLowerCase().includes(username)) throw new Error("The password can't contain the username.");
}

function checkGithubKey(key) {
  if (!/^github_pat_\w{20,240}$/.test(key)) throw new Error("The GitHub key should start with github_pat_. Copy all of it.");
}

const publicInfo = ({ id, username, name, main }) => ({ id, username, name, main: !!main });
// Changes whenever the password or the keys do, so remembered logins with old ones end.
const stamp = (account) => account.salt + account.keys.slice(0, 16);
const session = (account, keys) => ({ ...publicInfo(account), stamp: stamp(account), keys });
const taken = (list, username, id) => list.some((a) => a.username === username && a.id !== id);

export const list = async (me) => (await read(FILE, me.keys.github)).data.map(publicInfo);

/** -> a session, "setup" for the very first admin/admin login, or null when it's wrong. */
export async function login(username, password) {
  const accounts = (await read(FILE)).data;
  username = tidy(username);
  if (!accounts.length) return username === "admin" && password === "admin" ? "setup" : null;
  const account = accounts.find((a) => a.username === username);
  const keys = account && await unlock(account, password);
  return keys ? session(account, keys) : null;
}

/** Is a remembered login still valid? Not after deleting the account, a new password or new keys. */
export async function stillValid(me) {
  const account = (await read(FILE, me.keys.github)).data.find((a) => a.id === me.id);
  return account && stamp(account) === me.stamp ? session(account, me.keys) : null;
}

/** First login: replaces admin/admin with a real main account. */
export async function setup({ username, name, password, github, youtube }) {
  username = tidy(username);
  name = name.trim();
  check(username, name, password);
  if (username === "admin") throw new Error("Pick a username other than admin.");
  const keys = { github: github.trim(), youtube: youtube.trim() };
  checkGithubKey(keys.github);
  const account = { id: crypto.randomUUID(), username, name, main: true, ...await lock(password, keys) };
  await update(FILE, keys.github, "Set up the main account", (accounts) => {
    if (accounts.length) throw new Error("The main account already exists. Reload the page and log in.");
    return [account];
  });
  return session(account, keys);
}

export async function add(me, { username, name, password }) {
  username = tidy(username);
  name = name.trim();
  check(username, name, password);
  const account = { id: crypto.randomUUID(), username, name, ...await lock(password, me.keys) };
  await update(FILE, me.keys.github, "Add an account", (accounts) => {
    if (taken(accounts, username)) throw new Error("That username is taken.");
    return [...accounts, account];
  });
}

export async function remove(me, id) {
  await update(FILE, me.keys.github, "Delete an account", (accounts) => {
    const target = accounts.find((a) => a.id === id);
    if (!target) return null;
    if (target.main) throw new Error("The main account can't be deleted.");
    if (id === me.id) throw new Error("You can't delete the account you're using.");
    return accounts.filter((a) => a.id !== id);
  });
}

/** Change your own name, username and, if given, password. -> the new session */
export async function change(me, { username, name, password, current }) {
  username = tidy(username);
  name = name.trim();
  check(username, name, password || null);
  const mine = (await read(FILE, me.keys.github)).data.find((a) => a.id === me.id);
  const keys = mine && await unlock(mine, current);
  if (!keys) throw new Error("Your current password is wrong.");
  const fresh = password ? await lock(password, keys) : {};
  let result;
  await update(FILE, keys.github, "Change an account", (accounts) => {
    if (taken(accounts, username, me.id)) throw new Error("That username is taken.");
    return accounts.map((a) => (a.id === me.id ? (result = { ...a, username, name, ...fresh }) : a));
  });
  if (!result) throw new Error("This account was deleted.");
  return session(result, keys);
}

/** New GitHub and/or YouTube key, handed to every account. Uses the new GitHub key, as the old one may be dead. */
export async function replaceKeys(me, { github, youtube }) {
  const keys = { github: github.trim() || me.keys.github, youtube: youtube.trim() || me.keys.youtube };
  checkGithubKey(keys.github);
  const saved = await update(FILE, keys.github, "Replace the keys", (accounts) =>
    Promise.all(accounts.map(async (a) => ({ ...a, keys: await seal(a.public, keys) }))));
  return session(saved.find((a) => a.id === me.id), keys);
}
