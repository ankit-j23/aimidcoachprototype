"use client";
import { useEffect, useRef, useState } from "react";
import { streamChat } from "../lib/api";
import Markdown from "./Markdown";

export default function TextChat({ agent, messages, setMessages, personaId }) {
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endRef = useRef(null);
  const abortRef = useRef(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);
  useEffect(() => () => abortRef.current?.abort(), []);

  async function send(e) {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    const history = [...messages, { role: "user", content: text }];
    setMessages(() => [...history, { role: "assistant", content: "" }]);
    setInput(""); setError(""); setBusy(true);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      await streamChat({
        agentId: agent.id, messages: history, mode: "text", personaId, signal: ac.signal,
        onText: (_d, acc) => setMessages((m) => [...m.slice(0, -1), { role: "assistant", content: acc }]),
      });
    } catch (err) {
      if (err.name !== "AbortError") setError("Something went wrong. Please try again.");
    } finally {
      setMessages((m) => (m.at(-1)?.role === "assistant" && !m.at(-1).content ? m.slice(0, -1) : m));
      setBusy(false);
    }
  }

  return (
    <>
      <div className="messages">
        <div className="bubble bot">{agent.greeting}</div>
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role === "user" ? "me" : "bot"}`}>
            {m.content ? (m.role === "user" ? m.content : <Markdown text={m.content} />) : <span className="dots"><i /><i /><i /></span>}
          </div>
        ))}
        {error && <div className="error">{error}</div>}
        <div ref={endRef} />
      </div>
      <form onSubmit={send} className="composer">
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={`Message ${agent.name}…`} autoFocus />
        <button disabled={busy || !input.trim()}>Send</button>
      </form>
    </>
  );
}
