# Deploy: Vercel (frontend) + Render (backend + voice)

## 0. Before you start
- Rotate any API keys that were ever pasted into chats/screenshots; use the new ones below.
- Make two random strings (run twice): `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`
  - `VOICE_SECRET` (backend <-> voice service)
  - `ACCESS_CODE` (the invite code you give to testers; pick something memorable instead if you like)

## 1. Push to GitHub
```
cd "D:\Desktop\My Garage\psychology-app"
git init
git add .
git status          # confirm .env is NOT listed
git commit -m "MindCoach prototype"
git branch -M main
git remote add origin https://github.com/<you>/mindcoach.git   # create an empty PRIVATE repo first
git push -u origin main
```

## 2. Render: backend + voice (Blueprint)
Render dashboard -> New -> Blueprint -> pick the repo. It reads `render.yaml` and creates
`mindcoach-api` and `mindcoach-voice`. Fill the prompted variables:

| Variable | Service | Value |
|---|---|---|
| GROQ_API_KEY / GEMINI_API_KEY / OPENROUTER_API_KEY | api | your keys |
| VOICE_SECRET | api **and** voice | the same random string |
| ACCESS_CODE | api | your invite code |
| VOICE_SERVICE_URL | api | `https://mindcoach-voice.onrender.com` (copy the exact URL Render shows for the voice service) |
| FRONTEND_ORIGIN | api | placeholder for now, e.g. `https://placeholder.vercel.app` |

Wait for both to show "Live". Check `https://mindcoach-api.onrender.com/api/config` returns `{"requiresCode":true}`
and `https://mindcoach-voice.onrender.com/health` returns `{"ok":true,...}`.

## 3. Vercel: frontend
New Project -> import the repo -> **Root Directory: `frontend`** -> add env var
`NEXT_PUBLIC_API_URL` = `https://mindcoach-api.onrender.com` (your real API URL, no trailing slash) -> Deploy.

## 4. Connect them
Render -> mindcoach-api -> Environment -> set `FRONTEND_ORIGIN` to your Vercel URL
(e.g. `https://mindcoach.vercel.app`; add `,https://*.vercel.app` to allow preview URLs). It redeploys itself.

## 5. Test
Open the Vercel URL -> enter the access code -> chat -> Voice tab -> allow the mic.
Settings -> System status should show providers green.

## Notes
- Free Render services sleep after ~15 min idle (first request takes 30-60 s). Open the site a minute before a demo.
- If you change `NEXT_PUBLIC_API_URL` you must redeploy the frontend (it is baked in at build time).
- Server voice (edge-tts) is an unofficial Microsoft endpoint; if Render's IPs get blocked the app falls back to the browser voice.
