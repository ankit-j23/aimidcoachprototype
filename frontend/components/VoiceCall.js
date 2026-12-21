"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { streamChat, synthesize, transcribe } from "../lib/api";
import { Mic, SpeechPlayer, takeSentences, unlockAudio } from "../lib/voice";

const STATUS = {
  idle: "Tap to start the call",
  connecting: "Connecting…",
  listening: "Listening… speak naturally",
  thinking: "Thinking…",
  speaking: "Speaking — tap to interrupt",
};

export default function VoiceCall({ agent, persona, messages, setMessages, voiceAvailable }) {
  const [state, setState] = useState("idle");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const orbRef = useRef(null);
  const endRef = useRef(null);

  const activeRef = useRef(false);
  const micRef = useRef(null);
  const turnRef = useRef(null);     // AbortController of the current turn
  const playerRef = useRef(null);
  const stateRef = useRef("idle");
  const personaRef = useRef(persona);
  personaRef.current = persona;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const go = (s) => { stateRef.current = s; setState(s); };
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  const onLevel = useCallback((lvl) => {
    orbRef.current?.style.setProperty("--lvl", Math.min(1, lvl * 7).toFixed(2));
  }, []);

  function newPlayer() {
    const player = new SpeechPlayer({
      persona: personaRef.current,
      onStart: () => go("speaking"),
      onFallback: () => setNotice("Server voice unavailable — using your browser's built-in voice."),
    });
    playerRef.current = player;
    return player;
  }

  /** Speak a fixed line (used for the greeting). */
  async function speak(text) {
    const player = newPlayer();
    player.enqueue(text, synthesize(text, personaRef.current.id));
    await player.finished();
  }

  async function handleTurn(blob) {
    const ac = new AbortController();
    turnRef.current = ac;
    go("thinking");

    let transcript = "";
    try {
      const r = await transcribe(blob, ac.signal);
      transcript = (r.text || "").trim();
    } catch (e) {
      if (e.name !== "AbortError") setError("Couldn't understand the audio — is the voice service running?");
      return;
    }
    if (transcript.length < 2 || ac.signal.aborted) return;
    setError("");

    const history = [...messagesRef.current, { role: "user", content: transcript }];
    setMessages(() => [...history, { role: "assistant", content: "" }]);

    const player = newPlayer();
    const pid = personaRef.current.id;
    let buf = "";
    let first = true;
    const queue = (sentences) =>
      sentences.forEach((s) => {
        first = false;
        player.enqueue(s, synthesize(s, pid, ac.signal));
      });

    try {
      await streamChat({
        agentId: agent.id, messages: history, mode: "voice", personaId: pid, signal: ac.signal,
        onText: (delta, acc) => {
          buf += delta;
          const { sentences, rest } = takeSentences(buf, false, first);
          buf = rest;
          queue(sentences);
          setMessages((m) => [...m.slice(0, -1), { role: "assistant", content: acc }]);
        },
      });
      queue(takeSentences(buf, true).sentences);
      await player.finished();
    } catch (e) {
      if (e.name !== "AbortError") setError("Something went wrong. Let's try again.");
    } finally {
      player.stop();
      setMessages((m) => (m.at(-1)?.role === "assistant" && !m.at(-1).content ? m.slice(0, -1) : m));
    }
  }

  async function callLoop() {
    const mic = micRef.current;
    while (activeRef.current) {
      go("listening");
      const blob = await mic.listen({ onLevel });
      if (!activeRef.current) break;
      if (blob) await handleTurn(blob);
    }
    go("idle");
  }

  async function startCall() {
    unlockAudio(); // must run synchronously in the click handler
    setError(""); setNotice("");
    go("connecting");
    try {
      const mic = new Mic();
      await mic.open();
      micRef.current = mic;
    } catch {
      setError("Microphone access was blocked. Allow it in your browser's address bar and try again.");
      go("idle");
      return;
    }
    activeRef.current = true;
    if (messagesRef.current.length === 0) {
      try {
        await speak(`Hi, I'm ${persona.name}, your ${agent.name}. What's on your mind today?`);
      } catch {}
    }
    callLoop();
  }

  function endCall() {
    activeRef.current = false;
    turnRef.current?.abort();
    playerRef.current?.stop();
    micRef.current?.close();
    micRef.current = null;
    onLevel(0);
    go("idle");
  }

  useEffect(() => () => {
    activeRef.current = false;
    turnRef.current?.abort();
    playerRef.current?.stop();
    micRef.current?.close();
  }, []);

  function onOrb() {
    const s = stateRef.current;
    if (s === "idle") startCall();
    else if (s === "listening") micRef.current?.finish();           // done talking, send now
    else if (s === "thinking" || s === "speaking") {                // interrupt
      turnRef.current?.abort();
      playerRef.current?.stop();
    }
  }

  const live = state !== "idle";
  const recent = messages.slice(-4);

  if (!voiceAvailable) {
    return (
      <div className="voice">
        <div className="voice-empty">
          <div style={{ fontSize: 40 }}>🔇</div>
          <p>The voice service isn't running.</p>
          <p className="muted small">Start it with <code>npm run dev:voice</code> (or see the README), then reload this page.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="voice">
      <div className="voice-top muted small">
        {persona.gender === "female" ? "👩" : "👨"} You're talking with <b>{persona.name}</b> · English or Hinglish
      </div>

      <div className="stage">
        <button ref={orbRef} className={`orb ${state}`} onClick={onOrb} disabled={state === "connecting"} aria-label="Voice control">
          <span className="ring r1" /><span className="ring r2" /><span className="ring r3" />
          <span className="core">{agent.emoji}</span>
        </button>
        <div className="status">{STATUS[state]}</div>
        {error && <div className="error center">{error}</div>}
        {notice && <div className="notice center">{notice}</div>}
        {live ? (
          <button className="end" onClick={endCall}>End call</button>
        ) : (
          <button className="start" onClick={startCall}>🎙️ Start call</button>
        )}
      </div>

      <div className="captions">
        {recent.map((m, i) => (
          <div key={messages.length - recent.length + i} className={`cap ${m.role === "user" ? "me" : "bot"}`}>
            <span className="who">{m.role === "user" ? "You" : persona.name}</span>
            {m.content || "…"}
          </div>
        ))}
        <div ref={endRef} />
      </div>
    </div>
  );
}
