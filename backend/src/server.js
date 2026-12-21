import crypto from "node:crypto";
import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import { agents, publicAgents, getAgent } from "./agents.js";
import { publicPersonas, getPersona, delivery } from "./personas.js";
import { streamLLM, status as llmStatus, chain } from "./llm.js";
import { transcribe, sttOrder } from "./stt.js";

const {
  PORT = 4000,
  FRONTEND_ORIGIN = "http://localhost:3000",
  VOICE_SERVICE_URL = "http://127.0.0.1:5000",
  ACCESS_CODE = "",   // optional: if set, visitors must enter it before chatting (protects your API quota)
  VOICE_SECRET = "",  // optional: shared secret between this backend and the voice service
} = process.env;

if (!chain.length) {
  console.error("No LLM provider configured. Set GROQ_API_KEY, GEMINI_API_KEY or OPENROUTER_API_KEY in backend/.env");
  process.exit(1);
}

const app = express();
app.set("trust proxy", 1); // behind Render's proxy: use the real client IP for rate limits

// FRONTEND_ORIGIN: comma-separated; supports wildcards like https://*.vercel.app
const allowed = FRONTEND_ORIGIN.split(",").map((s) => s.trim()).filter(Boolean).map((o) =>
  o.includes("*") ? new RegExp("^" + o.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^.]+") + "$") : o
);
app.use(
  cors({
    origin: (origin, cb) => cb(null, !origin || allowed.some((a) => (a instanceof RegExp ? a.test(origin) : a === origin))),
    exposedHeaders: ["X-LLM-Provider"],
  })
);
app.use(express.json({ limit: "100kb" }));

const limiter = (max) => rateLimit({ windowMs: 60_000, limit: max, standardHeaders: true, legacyHeaders: false, message: { error: "Too many requests, slow down a little." } });

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const gate = (req, res, next) => {
  if (!ACCESS_CODE || safeEqual(req.get("x-access-code") ?? "", ACCESS_CODE)) return next();
  res.status(401).json({ error: "Access code required" });
};

app.get("/api/config", (_req, res) => res.json({ requiresCode: !!ACCESS_CODE }));
app.post("/api/auth", limiter(10), (req, res) =>
  safeEqual(req.body?.code ?? "", ACCESS_CODE) || !ACCESS_CODE ? res.json({ ok: true }) : res.status(401).json({ error: "Wrong code" })
);

app.get("/api/agents", (_req, res) => res.json(publicAgents));
app.get("/api/personas", (_req, res) => res.json(publicPersonas));

app.get("/api/health", async (_req, res) => {
  let voice = false;
  try {
    const r = await fetch(`${VOICE_SERVICE_URL}/health`, { signal: AbortSignal.timeout(1500) });
    voice = r.ok && (await r.json()).ok;
  } catch {}
  res.json({ ok: true, voice, llm: llmStatus(), stt: sttOrder });
});

function voiceInstructions(persona) {
  const hinglishForm = persona.gender === "female" ? "female forms (e.g. samajh sakti hoon, sun rahi hoon)" : "male forms (e.g. samajh sakta hoon, sun raha hoon)";
  return `
VOICE CALL MODE: the user is talking to you on a live voice call and your words will be spoken aloud.
- Your name is ${persona.name} (${persona.gender}). Reply in the SAME language as the user's latest message: English if they spoke English; natural Roman-script Hinglish only if they spoke Hindi/Hinglish. Do not switch to Hinglish when they speak English. When you do speak Hinglish, use ${hinglishForm} for yourself.
- Sound like a close, caring Indian friend on the phone, not a counsellor reading a script. 2-3 short sentences, under about 35 words. At most one question.
- React to what they actually said first, in a few words, then continue. Vary how you open; never start two replies the same way.
- Use small spoken touches where they fit, at most one or two per reply. In Hinglish: "hmm...", "achha", "haan", "arre", "dekho", "na". In English: "hmm...", "right", "you know", "I see".
- Write for the ear: short sentences, commas where you would breathe, and "..." for a gentle pause before something tender. Don't overuse "...".
- When something is painful, slow down and stay with it. Don't offer tips or exercises until they have shared more or asked for help.
- The speech recogniser often writes Hindi in Devanagari. That is still casual Hinglish: ALWAYS reply in Roman script with everyday words and common English words mixed in, never formal Hindi.
- You don't know the user's gender. Say "aap" and avoid gendered verbs for them (say "aapko kaisa lag raha hai", not "aap kar sakti hain").
- Avoid stock counsellor lines like "that sounds tough", "I hear you", "yeh bahut dukh ki baat hai", "Would you like to share".
Tone examples (copy the feel, not the words):
  User in English: "I messed up my presentation." -> "Oh no... and you'd worked so hard on it, right? What happened in there?"
  User in Hinglish: "Kal exam hai, bahut tension hai." -> "Arre haan, exam se ek din pehle toh dimaag shaant hi nahi hota, na? Sabse zyada tension kis cheez ki hai?"
- Plain spoken text only: no markdown, lists, asterisks, emojis, or stage directions. Write numbers the way you'd say them.
- If the transcript looks garbled or unclear, gently ask them to repeat instead of guessing.`;
}

// POST /api/chat { agentId, messages, mode?: "text"|"voice", personaId? }  -> streamed plain text
app.post("/api/chat", gate, limiter(30), async (req, res) => {
  const { agentId, messages, mode = "text", personaId } = req.body ?? {};
  const agent = getAgent(agentId);
  if (!agent) return res.status(400).json({ error: "Unknown agent" });
  if (!Array.isArray(messages) || !messages.length) return res.status(400).json({ error: "messages required" });

  const history = messages
    .slice(-30)
    .filter((m) => String(m.content ?? "").trim())
    .map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content).slice(0, 4000) }));
  if (!history.length || history.at(-1).role !== "user") return res.status(400).json({ error: "last message must be from user" });

  const system = mode === "voice" ? agent.systemInstruction + voiceInstructions(getPersona(personaId)) : agent.systemInstruction;

  const ac = new AbortController();
  res.on("close", () => ac.abort());
  let started = false;
  try {
    const stream = streamLLM({
      system,
      messages: history,
      maxTokens: mode === "voice" ? 400 : 1500,
      signal: ac.signal,
      onProvider: (entry) => {
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("X-Accel-Buffering", "no");
        res.setHeader("X-LLM-Provider", entry.id);
      },
    });
    for await (const delta of stream) {
      started = true;
      res.write(delta);
    }
    if (!started && !ac.signal.aborted) throw new Error("empty response");
    res.end();
  } catch (err) {
    if (ac.signal.aborted) return;
    console.error("[chat] error:", err?.message ?? err);
    if (!res.headersSent) res.status(502).json({ error: "All AI providers are busy right now. Please try again in a moment." });
    else {
      res.write("\n\n[Sorry, something went wrong. Please try again.]");
      res.end();
    }
  }
});

// POST /api/voice/stt  (raw audio body) -> { text, engine }
app.post("/api/voice/stt", gate, limiter(30), express.raw({ type: () => true, limit: "15mb" }), async (req, res) => {
  if (!req.body?.length) return res.status(400).json({ error: "audio required" });
  const type = (req.headers["content-type"] || "audio/webm").split(";")[0];
  try {
    res.json(await transcribe(req.body, type));
  } catch (err) {
    console.error("[stt] all engines failed:", err.message);
    res.status(502).json({ error: "Speech recognition unavailable" });
  }
});

// POST /api/voice/tts { text, personaId } -> audio/mpeg
app.post("/api/voice/tts", gate, limiter(90), async (req, res) => {
  const { text, personaId } = req.body ?? {};
  if (!text || typeof text !== "string") return res.status(400).json({ error: "text required" });
  try {
    const r = await fetch(`${VOICE_SERVICE_URL}/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-voice-secret": VOICE_SECRET },
      body: JSON.stringify({ text: text.slice(0, 1500), voice: getPersona(personaId).voice, ...delivery(text) }),
      signal: AbortSignal.timeout(30000),
    });
    if (!r.ok) throw new Error(`tts ${r.status}: ${(await r.text()).slice(0, 150)}`);
    res.setHeader("Content-Type", "audio/mpeg");
    res.send(Buffer.from(await r.arrayBuffer()));
  } catch (err) {
    console.error("[tts] error:", err.message);
    res.status(502).json({ error: "Voice synthesis unavailable" });
  }
});

app.listen(PORT, () =>
  console.log(`Backend on http://localhost:${PORT} | LLM chain: ${chain.map((c) => c.id).join(" → ")} | STT: ${sttOrder.join(" → ")} | ${agents.length} agents`)
);
