// Runs inside YouTube's embedded player and does nothing until Holy Grail of Music asks for a volume.
// YouTube keeps setting its own volume; the sound that comes out is that volume times `factor`.
(() => {
  "use strict";
  const SITE = "https://nobody769.github.io";
  const real = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "volume");
  const wanted = new WeakMap(); // what YouTube believes the volume of a video is
  const known = new Set();
  let factor = 1, installed = false;

  const asked = (media) => wanted.get(media) ?? real.get.call(media);
  function apply(media) {
    if (!wanted.has(media)) wanted.set(media, real.get.call(media));
    known.add(media);
    real.set.call(media, wanted.get(media) * factor);
  }

  function install() {
    installed = true;
    Object.defineProperty(HTMLMediaElement.prototype, "volume", {
      ...real,
      get() { return asked(this); },
      set(value) {
        if (!(value >= 0 && value <= 1)) return real.set.call(this, value); // let the browser complain as usual
        wanted.set(this, Number(value));
        apply(this);
      },
    });
    // Videos whose volume was never set
    for (const event of ["loadstart", "play"]) addEventListener(event, (e) => { if (e.target instanceof HTMLMediaElement) apply(e.target); }, true);
  }

  addEventListener("message", (e) => {
    if (e.origin !== SITE || e.source !== parent) return;
    let message;
    try { message = JSON.parse(e.data); } catch { return; }
    if (message?.holyGrail !== "volume" || !(message.factor >= 0 && message.factor <= 1)) return;
    if (!installed) install();
    factor = message.factor;
    for (const media of new Set([...known, ...document.querySelectorAll("video, audio")])) apply(media);
    parent.postMessage(JSON.stringify({ holyGrail: "ready" }), SITE);
  });
})();
