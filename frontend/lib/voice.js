// Browser-side voice helpers: microphone capture with silence detection,
// sequential audio playback, and sentence splitting for low-latency TTS.

export class Mic {
  async open() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    await this.ctx.resume();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.ctx.createMediaStreamSource(this.stream).connect(this.analyser);
    this.buf = new Float32Array(this.analyser.fftSize);
  }

  rms() {
    this.analyser.getFloatTimeDomainData(this.buf);
    let s = 0;
    for (let i = 0; i < this.buf.length; i++) s += this.buf[i] * this.buf[i];
    return Math.sqrt(s / this.buf.length);
  }

  /**
   * Records one utterance. Resolves with an audio Blob once the user stops talking,
   * or null if nobody spoke (timeout / cancelled / too short).
   */
  listen({ onLevel, silenceMs = 850, noSpeechMs = 12000, maxMs = 40000, minSpeechMs = 350 } = {}) {
    return new Promise((resolve) => {
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"].find((m) => MediaRecorder.isTypeSupported(m));
      const rec = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
      const chunks = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);

      const startedAt = performance.now();
      let floorSamples = [];
      let threshold = 0.02;
      let speechMs = 0;
      let lastVoice = 0;
      let lastTick = startedAt;
      let cancelled = false;

      const timer = setInterval(() => {
        const now = performance.now();
        const dt = now - lastTick;
        lastTick = now;
        const level = this.rms();
        onLevel?.(level);
        if (now - startedAt < 500) {
          floorSamples.push(level); // calibrate against room noise
          threshold = Math.max(0.02, (floorSamples.reduce((a, b) => a + b, 0) / floorSamples.length) * 2.5);
          return;
        }
        if (level > threshold) {
          speechMs += dt;
          lastVoice = now;
        }
        if (speechMs > 0 && now - lastVoice > silenceMs) stop();
        else if (speechMs === 0 && now - startedAt > noSpeechMs) stop();
        else if (now - startedAt > maxMs) stop();
      }, 50);

      const stop = () => {
        clearInterval(timer);
        this._finish = null;
        if (rec.state !== "inactive") rec.stop();
      };
      this._finish = stop;
      this._cancel = () => {
        cancelled = true;
        stop();
      };

      rec.onstop = () => {
        onLevel?.(0);
        if (cancelled || speechMs < minSpeechMs || !chunks.length) return resolve(null);
        resolve(new Blob(chunks, { type: rec.mimeType || "audio/webm" }));
      };
      rec.start(250);
    });
  }

  finish() { this._finish?.(); }   // stop listening now and send what we have
  cancel() { this._cancel?.(); }
  close() {
    this.cancel();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
  }
}

// ---------- playback ----------
let playCtx = null;
const getCtx = () => (playCtx ??= new (window.AudioContext || window.webkitAudioContext)());

/** Call synchronously inside a click handler: browsers only allow audio after a user gesture. */
export function unlockAudio() {
  getCtx().resume().catch(() => {});
  try { window.speechSynthesis?.getVoices(); } catch {}
}

/** Where the speech starts and ends inside a clip. The TTS pads each clip with ~1.2s of silence. */
function speechBounds(buffer) {
  const d = buffer.getChannelData(0);
  let a = 0;
  let b = d.length - 1;
  while (a < b && Math.abs(d[a]) < 0.008) a++;
  while (b > a && Math.abs(d[b]) < 0.008) b--;
  const start = Math.max(0, a / buffer.sampleRate - 0.04);
  const end = Math.min(buffer.duration, b / buffer.sampleRate + 0.1);
  return { start, length: end - start };
}

/** How long to breathe after a phrase, in ms. Varies with punctuation, plus a little randomness. */
export function pauseAfter(text) {
  const t = text.trim();
  const base = /(\.{2,}|…)$/.test(t) ? 620 : /[,;:—]$/.test(t) ? 130 : /[?!]$/.test(t) ? 340 : 420;
  return base * (0.85 + Math.random() * 0.3);
}

/** Last-resort voice: the browser's built-in speech synthesis. */
function browserSpeak(text, persona) {
  return new Promise((resolve) => {
    const synth = window.speechSynthesis;
    if (!synth) return resolve(false);
    const u = new SpeechSynthesisUtterance(text);
    const voices = synth.getVoices();
    const v = voices.find((x) => x.lang === "en-IN") || voices.find((x) => x.lang?.startsWith("en-IN")) || voices.find((x) => x.lang?.startsWith("hi")) || voices.find((x) => x.lang?.startsWith("en"));
    if (v) u.voice = v;
    u.lang = v?.lang || "en-IN";
    u.pitch = persona?.gender === "male" ? 0.85 : 1.1;
    u.onend = () => resolve(true);
    u.onerror = () => resolve(false);
    synth.speak(u);
  });
}

/** Plays speech chunks one after another, in order. Server audio is preferred; falls back to the browser voice. */
export class SpeechPlayer {
  constructor({ persona, onStart, onFallback } = {}) {
    this.persona = persona;
    this.onStart = onStart;
    this.onFallback = onFallback;
    this.chain = Promise.resolve();
    this.stopped = false;
    this.pause = 0; // owed before the next phrase
  }
  /** text is spoken from blobPromise (server TTS); if that fails, text is spoken by the browser. */
  enqueue(text, blobPromise) {
    blobPromise.catch(() => {});
    this.chain = this.chain.then(async () => {
      if (this.stopped) return;
      let ok = false;
      try {
        const blob = await blobPromise;
        if (this.stopped) return;
        const buffer = await getCtx().decodeAudioData(await blob.arrayBuffer());
        if (this.pause) await this._wait(this.pause);
        if (this.stopped) return;
        await this._play(buffer);
        ok = true;
      } catch {}
      if (!ok && !this.stopped) {
        this.onFallback?.();
        this.onStart?.();
        await browserSpeak(text, this.persona);
      }
      this.pause = pauseAfter(text);
    });
  }
  _wait(ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      this._finishCurrent = () => { clearTimeout(timer); resolve(); };
    });
  }
  async _play(buffer) {
    const ctx = getCtx();
    if (ctx.state !== "running") await ctx.resume();
    if (this.stopped) return;
    await new Promise((resolve) => {
      const { start, length } = speechBounds(buffer);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      src.onended = resolve;
      this._finishCurrent = () => { try { src.stop(); } catch {} resolve(); };
      src.start(0, start, length);
      this.onStart?.();
    });
  }
  finished() { return this.chain; }
  stop() {
    this.stopped = true;
    try { window.speechSynthesis?.cancel(); } catch {}
    this._finishCurrent?.();
  }
}

/**
 * Pulls speakable chunks out of a streaming buffer. Returns { sentences, rest }.
 * `first` lets the very first chunk break at a comma/clause so speech starts sooner.
 */
export function takeSentences(buffer, final = false, first = false) {
  const sentences = [];
  let rest = buffer;
  let minLen = first ? 10 : 8; // one sentence per clip, so the player controls the pauses
  const re = first ? /[.!?।…,;:—]+["')\]]*(\s+|$)|\n+/g : /[.!?।…]+["')\]]*(\s+|$)|\n+/g;
  for (;;) {
    re.lastIndex = 0;
    let cut = -1;
    let m;
    while ((m = re.exec(rest))) {
      const end = m.index + m[0].length;
      const complete = end < rest.length || final || /\s$/.test(m[0]);
      if (complete && end >= minLen) { cut = end; break; }
    }
    if (cut < 0) break;
    sentences.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut);
    minLen = 8;
  }
  if (final && rest.trim()) { sentences.push(rest.trim()); rest = ""; }
  return { sentences: sentences.filter(Boolean), rest };
}
