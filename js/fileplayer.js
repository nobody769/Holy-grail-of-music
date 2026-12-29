// Plays people's own music files. Unlike YouTube's player, this keeps going when a phone's screen turns off.
// Same methods and events as Player in player.js.
export class FilePlayer {
  #address = null;
  #loaded = 0; // events of a song that was replaced or closed don't count

  constructor(box, files, on) {
    this.box = box;
    this.files = files;
    this.on = on;
    this.playing = false;
    this.volume = 100;
    this.muted = false;
    this.audio = new Audio();
    this.audio.preload = "auto";
    const state = (playing) => {
      if (!this.#loaded || playing === this.playing) return;
      this.playing = playing;
      on.state(playing);
    };
    this.audio.addEventListener("playing", () => state(true));
    this.audio.addEventListener("pause", () => { if (!this.audio.ended) state(false); });
    this.audio.addEventListener("timeupdate", () => { if (this.#loaded && !this.audio.seeking) on.time(this.audio.currentTime); });
    this.audio.addEventListener("ended", () => { if (this.#loaded) { this.playing = false; on.ended(); if (!this.playing) on.state(false); } });
    this.audio.addEventListener("error", () => { if (this.#loaded) on.error("file"); });
  }

  load(id, title, from = 0) {
    this.#release();
    this.#address = URL.createObjectURL(this.files().get(id));
    this.#loaded++;
    // One and the same element for every song: phones only let an element that already played go on by itself.
    this.audio.src = this.#address;
    if (from > 0) this.audio.addEventListener("loadedmetadata", () => { this.audio.currentTime = from; }, { once: true });
    this.#start();
    const picture = document.createElement("img");
    picture.src = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
    picture.alt = "";
    picture.className = "cover";
    this.box.replaceChildren(picture);
  }

  toggle() {
    if (this.audio.paused) this.#start();
    else this.audio.pause();
  }
  seek(seconds) {
    this.audio.currentTime = Math.min(Math.max(0, seconds), this.audio.duration || 0);
  }
  setVolume(volume, muted) {
    this.volume = volume;
    this.muted = muted;
    this.audio.volume = volume / 100;
    this.audio.muted = muted;
  }

  close() {
    this.#loaded = 0;
    this.playing = false;
    this.audio.pause();
    this.#release();
    this.audio.removeAttribute("src");
    this.audio.load();
  }

  #start() {
    const turn = this.#loaded;
    this.audio.play().catch((e) => {
      if (turn === this.#loaded && e.name === "NotAllowedError") this.on.state(false); // needs a tap first
    });
  }
  #release() {
    if (this.#address) URL.revokeObjectURL(this.#address);
    this.#address = null;
  }
}
