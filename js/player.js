// Plays songs in an embedded YouTube player.
//
// YouTube's usual script would run inside this page, where the saved login is. So instead of loading it, this talks to
// the player's frame with messages, which is what that script does underneath.
const HOST = "https://www.youtube-nocookie.com";
const ENDED = 0, PLAYING = 1, BUFFERING = 3;

export class Player {
  /** on.state(playing), on.time(seconds), on.volume(0-100, muted), on.fine(), on.ended(), on.error(code) */
  constructor(box, on) {
    this.box = box;
    this.on = on;
    this.frame = null;
    this.volume = 100;
    this.muted = false;
    this.volumeSetAt = 0;
    this.fine = false; // is the Firefox extension there? It can play softer than YouTube's 1
    addEventListener("message", (e) => this.#receive(e));
  }

  load(videoId, title, from = 0) {
    from = Math.floor(from);
    this.started = false;
    this.playing = false;
    if (this.frame && this.ready) {
      this.frame.title = title;
      this.#command("loadVideoById", videoId, from);
      return;
    }
    this.close();
    const frame = document.createElement("iframe");
    frame.src = `${HOST}/embed/${videoId}?${new URLSearchParams({ autoplay: 1, enablejsapi: 1, playsinline: 1, rel: 0, origin: location.origin, ...(from && { start: from }) })}`;
    frame.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    frame.referrerPolicy = "strict-origin-when-cross-origin"; // YouTube refuses to play without it
    frame.title = title;
    this.frame = frame;
    this.ready = false;
    // The player only starts reporting once it has been greeted, so greet until it answers.
    this.greeting = setInterval(() => this.#send({ event: "listening", id: 1, channel: "widget" }), 250);
    this.box.replaceChildren(frame);
  }

  setVolume(volume, muted) {
    this.volume = volume;
    this.muted = muted;
    this.volumeSetAt = Date.now();
    // YouTube only takes whole numbers from 1. The extension, if there is one, turns that down further to the exact volume.
    const whole = this.#whole();
    this.#send({ holyGrail: "volume", factor: whole ? volume / whole : 1 });
    this.#command("setVolume", whole);
    this.#command(muted ? "mute" : "unMute");
  }

  #whole() {
    return this.volume <= 0 ? 0 : Math.max(1, Math.ceil(this.volume - 1e-6));
  }

  toggle() {
    this.#command(this.playing ? "pauseVideo" : "playVideo");
  }

  close() {
    clearInterval(this.greeting);
    this.frame?.remove();
    this.frame = null;
    this.ready = this.playing = this.started = false;
  }

  #send(message) {
    this.frame?.contentWindow?.postMessage(JSON.stringify(message), HOST);
  }
  #command(func, ...args) {
    this.#send({ event: "command", func, args, id: 1, channel: "widget" });
  }

  #receive(e) {
    if (e.origin !== HOST || !this.frame || e.source !== this.frame.contentWindow) return;
    let data;
    try { data = JSON.parse(e.data); } catch { return; }
    if (data?.holyGrail === "ready") {
      if (!this.fine) {
        this.fine = true;
        this.on.fine();
      }
      return;
    }
    if (!this.ready) {
      this.ready = true;
      clearInterval(this.greeting);
      this.#command("addEventListener", "onStateChange");
      this.#command("addEventListener", "onError");
      this.setVolume(this.volume, this.muted);
    }
    // Someone used the volume inside YouTube's own player. Reports right after a change of ours are still the old value.
    const { volume, muted } = data.info || {};
    if (Date.now() - this.volumeSetAt > 1500 && (typeof volume === "number" || typeof muted === "boolean")) {
      const own = volume === undefined || volume === this.#whole() ? this.volume : volume;
      if (own !== this.volume || (muted ?? this.muted) !== this.muted) {
        this.volume = own;
        this.muted = muted ?? this.muted;
        this.on.volume(this.volume, this.muted);
      }
    }
    if (data.event === "onError") this.on.error(Number(data.info));
    if (data.event === "onStateChange") this.#state(Number(data.info));
    else if (data.info && typeof data.info.playerState === "number") this.#state(data.info.playerState);
    // Until the new song has started, the time still belongs to the previous one.
    if (this.started && typeof data.info?.currentTime === "number") this.on.time(data.info.currentTime);
  }

  #state(state) {
    if (state === PLAYING && !this.started) {
      this.started = true;
      this.setVolume(this.volume, this.muted); // YouTube may start with a volume of its own
    }
    const playing = state === PLAYING || (state === BUFFERING && this.playing);
    if (playing !== this.playing) {
      this.playing = playing;
      this.on.state(playing);
    }
    // The end is reported more than once; only the first one after actually playing counts.
    if (state === ENDED && this.started) {
      this.started = false;
      this.on.ended();
    }
  }
}
