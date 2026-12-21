// Multi-provider LLM layer with automatic failover.
//
// LLM_CHAIN="provider:model,provider:model,..." is tried in order. A provider that fails
// (rate limit, outage, slow first token) is put on a cooldown and the next one answers.
// Failover only happens before the first token, so the user never sees a half-answer swap.
import { GoogleGenAI } from "@google/genai";

const env = process.env;
const FIRST_TOKEN_MS = Number(env.LLM_FIRST_TOKEN_MS || 7000);

const DEFAULT_CHAIN = [
  "groq:openai/gpt-oss-120b",              // very fast, good quality
  "gemini:gemini-2.5-flash",               // strong Hinglish, slower
  "openrouter:google/gemma-4-31b-it:free", // free, often rate-limited
  "groq:qwen/qwen3.8-27b",
].join(",");

const gemini = env.GEMINI_API_KEY ? new GoogleGenAI({ apiKey: env.GEMINI_API_KEY }) : null;

const OPENAI_COMPAT = {
  groq: { url: "https://api.groq.com/openai/v1/chat/completions", key: env.GROQ_API_KEY, headers: {} },
  openrouter: {
    url: "https://openrouter.ai/api/v1/chat/completions",
    key: env.OPENROUTER_API_KEY,
    headers: { "HTTP-Referer": "http://localhost:3000", "X-Title": "MindCoach" },
  },
};

const configured = (p) => (p === "gemini" ? !!gemini : !!OPENAI_COMPAT[p]?.key);

export const chain = (env.LLM_CHAIN || DEFAULT_CHAIN)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)
  .map((id) => {
    const [provider, ...rest] = id.split(":");
    return { id, provider, model: rest.join(":") };
  })
  .filter((e) => configured(e.provider));

const cooldown = new Map(); // entry.id -> timestamp until which we skip it
const lastError = new Map();
const cooling = (e) => (cooldown.get(e.id) ?? 0) > Date.now();

function markFailure(entry, err) {
  const status = err?.status ?? 0;
  let ms = 30_000; // 5xx, timeouts, network
  if (status === 429) ms = Math.min(Math.max((err.retryAfter ?? 60) * 1000, 15_000), 300_000);
  else if ([400, 401, 403, 404].includes(status)) ms = 300_000; // config/model problem: back off for long
  cooldown.set(entry.id, Date.now() + ms);
  lastError.set(entry.id, `${status || "error"}: ${String(err?.message ?? err).slice(0, 140)}`);
  console.warn(`[llm] ${entry.id} failed (${lastError.get(entry.id)}); cooling ${Math.round(ms / 1000)}s`);
}

export function status() {
  return chain.map((e) => ({
    id: e.id,
    provider: e.provider,
    model: e.model,
    ok: !cooling(e),
    retryInSec: cooling(e) ? Math.ceil((cooldown.get(e.id) - Date.now()) / 1000) : 0,
    lastError: lastError.get(e.id) ?? null,
  }));
}

// ---------- OpenAI-compatible streaming (Groq, OpenRouter) ----------
async function* streamCompat(entry, { system, messages, maxTokens, temperature, signal }) {
  const cfg = OPENAI_COMPAT[entry.provider];
  const body = {
    model: entry.model,
    stream: true,
    max_tokens: maxTokens,
    temperature,
    messages: [{ role: "system", content: system }, ...messages],
  };
  if (entry.model.startsWith("openai/gpt-oss")) body.reasoning_effort = "low"; // latency
  const res = await fetch(cfg.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.key}`, "Content-Type": "application/json", ...cfg.headers },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const err = new Error((await res.text()).slice(0, 300));
    err.status = res.status;
    err.retryAfter = Number(res.headers.get("retry-after")) || undefined;
    throw err;
  }
  const dec = new TextDecoder();
  let buf = "";
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      let json;
      try { json = JSON.parse(data); } catch { continue; }
      if (json.error) {
        const err = new Error(JSON.stringify(json.error).slice(0, 300));
        err.status = json.error.code;
        throw err;
      }
      const delta = json.choices?.[0]?.delta?.content;
      if (delta) yield delta;
    }
  }
}

// ---------- Gemini ----------
async function* streamGemini(entry, { system, messages, maxTokens, temperature, signal }) {
  const stream = await gemini.models.generateContentStream({
    model: entry.model,
    contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
    config: { systemInstruction: system, temperature, maxOutputTokens: maxTokens, thinkingConfig: { thinkingBudget: 0 }, abortSignal: signal },
  });
  for await (const c of stream) if (c.text) yield c.text;
}

/**
 * Streams text deltas from the first healthy provider.
 * onProvider(entry) fires right before the first delta is yielded.
 */
export async function* streamLLM({ system, messages, maxTokens = 600, temperature = 0.8, signal, onProvider }) {
  let candidates = chain.filter((e) => !cooling(e));
  if (!candidates.length) candidates = chain; // everything cooling: try anyway
  if (!candidates.length) throw new Error("No LLM providers configured");

  const errors = [];
  for (const entry of candidates) {
    const ac = new AbortController();
    const forward = () => ac.abort();
    signal?.addEventListener("abort", forward);
    let got = false;
    const timer = setTimeout(() => {
      if (!got) {
        const e = new Error(`no first token in ${FIRST_TOKEN_MS}ms`);
        e.status = 504;
        ac.abort(e);
      }
    }, FIRST_TOKEN_MS);
    try {
      const impl = entry.provider === "gemini" ? streamGemini : streamCompat;
      for await (const delta of impl(entry, { system, messages, maxTokens, temperature, signal: ac.signal })) {
        if (!got) {
          got = true;
          clearTimeout(timer);
          onProvider?.(entry);
        }
        yield delta;
      }
      if (got) return;
      throw Object.assign(new Error("empty response"), { status: 502 });
    } catch (err) {
      if (signal?.aborted) return; // the user cancelled
      const e = ac.signal.reason instanceof Error ? ac.signal.reason : err;
      if (got) throw e; // already streaming: can't switch providers mid-answer
      markFailure(entry, e);
      errors.push(`${entry.id}: ${e.message?.slice(0, 80)}`);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", forward);
    }
  }
  throw new Error(`All LLM providers failed — ${errors.join(" | ")}`);
}
