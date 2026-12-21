export const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

const CODE_KEY = "mindcoach-code";
export const getCode = () => (typeof window === "undefined" ? "" : localStorage.getItem(CODE_KEY) || "");
export const setCode = (c) => localStorage.setItem(CODE_KEY, c);
const auth = () => ({ "x-access-code": getCode() });

/** A 401 means the access code is missing/wrong: forget it and show the code screen again. */
const check = (r) => {
  if (r.status === 401 && typeof window !== "undefined") {
    localStorage.removeItem(CODE_KEY);
    window.location.reload();
  }
  return r;
};

const json = (r) => {
  if (!r.ok) throw new Error(`Request failed (${r.status})`);
  return r.json();
};

export const getConfig = () => fetch(`${API}/api/config`).then(json);
export async function verifyCode(code) {
  const r = await fetch(`${API}/api/auth`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
  return r.ok;
}

export const getAgents = () => fetch(`${API}/api/agents`).then(json);
export const getPersonas = () => fetch(`${API}/api/personas`).then(json);
export const getHealth = () => fetch(`${API}/api/health`).then(json);

/** Streams the coach's reply. onText(delta, fullTextSoFar) fires per chunk. */
export async function streamChat({ agentId, messages, mode = "text", personaId, signal, onText }) {
  const res = await fetch(`${API}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth() },
    body: JSON.stringify({ agentId, messages: messages.filter((m) => m.content), mode, personaId }),
    signal,
  });
  check(res);
  if (!res.ok || !res.body) throw new Error("Chat request failed");
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let acc = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const delta = dec.decode(value, { stream: true });
    acc += delta;
    onText?.(delta, acc);
  }
  return acc;
}

export async function transcribe(blob, signal) {
  const res = await fetch(`${API}/api/voice/stt`, {
    method: "POST",
    headers: { "Content-Type": blob.type || "audio/webm", ...auth() },
    body: blob,
    signal,
  });
  return json(check(res));
}

export async function synthesize(text, personaId, signal) {
  const res = await fetch(`${API}/api/voice/tts`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth() },
    body: JSON.stringify({ text, personaId }),
    signal,
  });
  check(res);
  if (!res.ok) throw new Error("TTS failed");
  return res.blob();
}
