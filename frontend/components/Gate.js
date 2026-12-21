"use client";
import { useState } from "react";
import { setCode, verifyCode } from "../lib/api";

export default function Gate({ onUnlock }) {
  const [code, setVal] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr("");
    try {
      if (await verifyCode(code.trim())) { setCode(code.trim()); onUnlock(); }
      else setErr("That code isn't right.");
    } catch { setErr("Can't reach the server. If it was asleep, wait a few seconds and try again."); }
    setBusy(false);
  }

  return (
    <div className="home">
      <form className="gate" onSubmit={submit}>
        <div className="logo">🧠</div>
        <h1>MindCoach</h1>
        <p className="muted">This prototype is invite-only. Enter your access code.</p>
        <input type="password" value={code} onChange={(e) => setVal(e.target.value)} placeholder="Access code" autoFocus />
        <button disabled={busy || !code.trim()}>{busy ? "Checking…" : "Continue"}</button>
        {err && <div className="error">{err}</div>}
      </form>
    </div>
  );
}
