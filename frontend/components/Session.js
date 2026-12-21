"use client";
import { useEffect, useState } from "react";
import TextChat from "./TextChat";
import VoiceCall from "./VoiceCall";

export default function Session({ agent, messages, setMessages, persona, voiceAvailable, onClose, onOpenSettings }) {
  const [tab, setTab] = useState("text");

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="session" style={{ "--c": agent.color }}>
      <header>
        <button className="icon-btn" onClick={onClose} aria-label="Back">←</button>
        <span className="emoji">{agent.emoji}</span>
        <div className="titles"><b>{agent.name}</b><span className="muted small">{agent.tagline}</span></div>
        <div className="tabs">
          <button className={tab === "text" ? "on" : ""} onClick={() => setTab("text")}>💬 Text</button>
          <button className={tab === "voice" ? "on" : ""} onClick={() => setTab("voice")}>🎙️ Voice</button>
        </div>
        <button className="icon-btn" onClick={onOpenSettings} aria-label="Settings">⚙️</button>
        {tab === "text" && messages.length > 0 && (
          <button className="link" onClick={() => confirm("Clear this conversation?") && setMessages(() => [])}>Clear</button>
        )}
      </header>
      {tab === "text" ? (
        <TextChat agent={agent} messages={messages} setMessages={setMessages} personaId={persona.id} />
      ) : (
        <VoiceCall agent={agent} persona={persona} messages={messages} setMessages={setMessages} voiceAvailable={voiceAvailable} />
      )}
    </div>
  );
}
