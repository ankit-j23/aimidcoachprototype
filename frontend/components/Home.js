"use client";
import { useCallback, useEffect, useState } from "react";
import { getAgents, getCode, getConfig, getHealth, getPersonas } from "../lib/api";
import { usePersisted } from "../lib/hooks";
import Gate from "./Gate";
import Session from "./Session";
import Settings from "./Settings";

const FALLBACK_PERSONA = { id: "meera", name: "Meera", gender: "female" };

export default function Home() {
  const [agents, setAgents] = useState([]);
  const [personas, setPersonas] = useState([]);
  const [voiceAvailable, setVoiceAvailable] = useState(false);
  const [error, setError] = useState("");
  const [activeId, setActiveId] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [chats, setChats] = usePersisted("mindcoach-chats-v1", {});
  const [settings, setSettings] = usePersisted("mindcoach-settings-v1", { personaId: "meera" });

  const [locked, setLocked] = useState(null); // null = checking, true = needs code, false = open

  useEffect(() => {
    getConfig()
      .then((c) => setLocked(c.requiresCode && !getCode()))
      .catch(() => { setLocked(false); setError("Can't reach the backend. If it's hosted on a free plan it may be waking up — retry in ~30 seconds."); });
  }, []);

  useEffect(() => {
    if (locked !== false) return;
    Promise.all([getAgents(), getPersonas()])
      .then(([a, p]) => { setAgents(a); setPersonas(p); setError(""); })
      .catch(() => setError("Can't reach the backend. If it's hosted on a free plan it may be waking up — retry in ~30 seconds."));
    getHealth().then((h) => setVoiceAvailable(!!h.voice)).catch(() => {});
  }, [locked]);

  const agent = agents.find((a) => a.id === activeId);
  const persona = personas.find((p) => p.id === settings.personaId) || personas[0] || FALLBACK_PERSONA;
  const setMessages = useCallback(
    (fn) => setChats((c) => ({ ...c, [activeId]: fn(c[activeId] || []) })),
    [activeId, setChats]
  );

  if (locked === null) return <div className="home"><div className="logo">🧠</div></div>;
  if (locked) return <Gate onUnlock={() => setLocked(false)} />;

  return (
    <div className="home">
      <button className="icon-btn corner" onClick={() => setShowSettings(true)} aria-label="Settings">⚙️</button>
      <div className="hero">
        <div className="logo">🧠</div>
        <h1>MindCoach</h1>
        <p className="lead">Who would you like to talk to today?</p>
      </div>

      {error && <div className="error center">{error}</div>}
      <div className="grid">
        {agents.map((a, i) => (
          <button key={a.id} className="tile" style={{ "--c": a.color, "--i": i }} onClick={() => setActiveId(a.id)}>
            <span className="tile-icon">{a.emoji}</span>
            <b>{a.name}</b>
            <span className="muted small">{a.tagline}</span>
            {(chats[a.id]?.length || 0) > 0 && <span className="badge">Continue</span>}
          </button>
        ))}
      </div>

      <p className="foot muted small">
        AI coaching, not therapy or medical advice. In a crisis, contact Tele-MANAS 14416, emergency services (112), or a local crisis line.
      </p>

      {agent && (
        <Session
          key={agent.id}
          agent={agent}
          messages={chats[agent.id] || []}
          setMessages={setMessages}
          persona={persona}
          voiceAvailable={voiceAvailable}
          onClose={() => setActiveId(null)}
          onOpenSettings={() => setShowSettings(true)}
        />
      )}
      {showSettings && <Settings personas={personas} settings={settings} setSettings={setSettings} onClose={() => setShowSettings(false)} />}
    </div>
  );
}
