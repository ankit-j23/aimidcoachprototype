# MindCoach (prototype)

AI wellbeing coaches you can chat or talk to. English, or natural Hinglish if you speak it.

```
frontend/       Next.js UI                      :3000
backend/        Node/Express + Gemini           :4000   (chat, personas, proxies voice)
voice-service/  Python FastAPI                  :5000   (faster-whisper STT + edge-tts TTS)
```

## Run
1. `backend/.env` — copy `.env.example` and add at least one key (Groq recommended: free + fastest).
2. `npm install && npm run setup` (once; Windows paths)
3. `npm run dev` — starts all three. Open http://localhost:3000

The voice service only does text-to-speech by default, so it starts instantly. Local Whisper (used only as a last-resort STT fallback) downloads ~460 MB on first use.

## AI providers (automatic failover)
- **Chat** — `LLM_CHAIN` in `backend/.env`, tried in order: Groq `gpt-oss-120b` (~0.3 s to first word) → Gemini 2.5 Flash → OpenRouter free Gemma → Groq Qwen. If a provider errors, is rate-limited or is slow (>7 s to first token) it is paused for a while and the next one answers. Settings → System status shows what is healthy.
- **Speech-to-text** — `STT_CHAIN`: Groq `whisper-large-v3` (~0.3 s) → Gemini → local Python faster-whisper.
- **Text-to-speech** — Python `edge-tts` (Indian-English neural voices). If it fails, the browser's built-in voice speaks instead.
- OpenRouter free keys can expire and its free models are often rate-limited upstream, so it is only a late fallback.

## Voice
- Meera = `en-IN-NeerjaNeural`, Arjun = `en-IN-PrabhatNeural` (edit `backend/src/personas.js`). Needs internet.
- The reply is spoken sentence by sentence while the model is still writing. Tap the orb to interrupt or send early.
- Mic needs `localhost` or HTTPS.

## Notes
Chats are stored in the browser (localStorage). No auth or rate limiting yet.
