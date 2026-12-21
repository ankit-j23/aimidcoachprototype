"use client";
import { useEffect, useRef, useState } from "react";
import { getHealth, synthesize } from "../lib/api";
import { SpeechPlayer, unlockAudio } from "../lib/voice";

export default function Settings({ personas, settings, setSettings, onClose }) {
  const [playing, setPlaying] = useState(null);
  const audioRef = useRef(null);
  const [health, setHealth] = useState(null);
  useEffect(() => { getHealth().then(setHealth).catch(() => setHealth(false)); }, []);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); audioRef.current?.stop(); };
  }, [onClose]);

  async function preview(p) {
    unlockAudio();
    audioRef.current?.stop();
    setPlaying(p.id);
    const text = `Hi, main ${p.name} hoon. I'm here to listen, jab bhi aap baat karna chahein.`;
    const player = new SpeechPlayer({ persona: p });
    audioRef.current = player;
    player.enqueue(text, synthesize(text, p.id));
    await player.finished();
    setPlaying((cur) => (cur === p.id ? null : cur));
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head"><h2>Settings</h2><button className="icon-btn" onClick={onClose} aria-label="Close">✕</button></div>
        <h3>Voice companion</h3>
        <p className="muted small">Who you talk to in voice calls. Speaks English, or Hinglish if you do.</p>
        <div className="personas">
          {personas.map((p) => (
            <div key={p.id} className={`persona ${settings.personaId === p.id ? "selected" : ""}`}
              onClick={() => setSettings((s) => ({ ...s, personaId: p.id }))}>
              <div className="avatar">{p.gender === "female" ? "👩" : "👨"}</div>
              <b>{p.name}</b>
              <span className="muted small">{p.blurb}</span>
              <button className="ghost" onClick={(e) => { e.stopPropagation(); preview(p); }}>
                {playing === p.id ? "Playing…" : "▶ Preview"}
              </button>
            </div>
          ))}
        </div>
        <h3>System status</h3>
        {health === null && <p className="muted small">Checking…</p>}
        {health === false && <p className="error small">Backend unreachable.</p>}
        {health && (
          <ul className="status-list small">
            {health.llm.map((l, i) => (
              <li key={l.id}>
                <span className={`dot ${l.ok ? "ok" : "bad"}`} />
                <b>{i === 0 ? "Primary" : "Fallback"}</b> {l.provider} · {l.model}
                {!l.ok && <span className="muted"> — paused {l.retryInSec}s{l.lastError ? ` (${l.lastError})` : ""}</span>}
              </li>
            ))}
            <li><span className="dot ok" /> <b>Speech-to-text</b> {health.stt.join(" → ")}</li>
            <li><span className={`dot ${health.voice ? "ok" : "bad"}`} /> <b>Voice (TTS)</b> {health.voice ? "ready" : "service not running"}</li>
          </ul>
        )}
        <button className="danger" onClick={() => {
          if (confirm("Delete all saved conversations on this device?")) { localStorage.removeItem("mindcoach-chats-v1"); location.reload(); }
        }}>Delete all conversations</button>
      </div>
    </div>
  );
}
