// Speech-to-text with failover: groq (whisper-large-v3, ~0.3s) -> gemini -> local Python whisper.
// STT_CHAIN="groq,gemini,whisper" to change order.
import { GoogleGenAI } from "@google/genai";

const env = process.env;
const VOICE_SERVICE_URL = env.VOICE_SERVICE_URL || "http://127.0.0.1:5000";
const gemini = env.GEMINI_API_KEY ? new GoogleGenAI({ apiKey: env.GEMINI_API_KEY }) : null;

const HINGLISH_HINT =
  "Hinglish conversation. Haan, main thoda stressed hoon about my job, mujhe samajh nahi aa raha ki kya karoon. Okay, let's talk.";
const EXT = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "mp4", "audio/wav": "wav", "audio/x-wav": "wav" };

// Whisper hallucinates these on near-silence.
const HALLUCINATIONS = /^(thanks? for watching[.!]*|thank you[.!]*|you[.!]*|bye[.!]*|\.+|subtitles? by .*)$/i;

async function groq(audio, type) {
  const form = new FormData();
  form.append("file", new Blob([audio], { type }), `speech.${EXT[type] ?? "webm"}`);
  form.append("model", env.GROQ_STT_MODEL || "whisper-large-v3");
  form.append("temperature", "0");
  form.append("prompt", HINGLISH_HINT);
  const r = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.GROQ_API_KEY}` },
    body: form,
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`groq stt ${r.status}: ${(await r.text()).slice(0, 120)}`);
  return (await r.json()).text ?? "";
}

async function geminiStt(audio, type) {
  const r = await gemini.models.generateContent({
    model: env.GEMINI_STT_MODEL || "gemini-2.5-flash",
    contents: [
      {
        role: "user",
        parts: [
          { inlineData: { mimeType: type, data: audio.toString("base64") } },
          {
            text:
              "Transcribe this speech exactly as spoken. The speaker is Indian and may use English, Hindi, or a Hinglish mix. " +
              "Write English words in English and Hindi words in Roman script (Hinglish), never Devanagari. " +
              "Do not translate, summarize, or add anything. If there is no intelligible speech, output nothing.",
          },
        ],
      },
    ],
    config: { thinkingConfig: { thinkingBudget: 0 }, temperature: 0 },
  });
  return r.text ?? "";
}

async function whisperLocal(audio, type) {
  const form = new FormData();
  form.append("audio", new Blob([audio], { type }), "speech");
  const r = await fetch(`${VOICE_SERVICE_URL}/stt`, { method: "POST", body: form, headers: { "x-voice-secret": env.VOICE_SECRET || "" }, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`local whisper ${r.status}`);
  return (await r.json()).text ?? "";
}

const ENGINES = {
  groq: { run: groq, ready: () => !!env.GROQ_API_KEY },
  gemini: { run: geminiStt, ready: () => !!gemini },
  whisper: { run: whisperLocal, ready: () => true },
};

export const sttOrder = (env.STT_CHAIN || "groq,gemini,whisper")
  .split(",")
  .map((s) => s.trim())
  .filter((n) => ENGINES[n]?.ready());

export async function transcribe(audio, type) {
  const errors = [];
  for (const name of sttOrder) {
    try {
      const t = Date.now();
      const text = (await ENGINES[name].run(audio, type)).trim();
      console.log(`[stt:${name}] ${Date.now() - t}ms ->`, JSON.stringify(text));
      return { text: HALLUCINATIONS.test(text) ? "" : text, engine: name };
    } catch (err) {
      errors.push(`${name}: ${String(err.message).slice(0, 100)}`);
      console.warn(`[stt:${name}] failed: ${err.message?.slice(0, 160)}`);
    }
  }
  throw new Error(errors.join(" | "));
}
