# Football Dashboard — Self-Hosted

Your Football Analysis & AI Prediction dashboard as a standalone website you can
open in any regular browser, including your phone. Because it runs on its own
HTTPS address, the browser can grant **camera and microphone** permission, so
the Nuance Labs analyst can genuinely see and hear you.

Features: professional dark analytics UI · fixtures of the day · tap **any**
match (any league) for an immediate AI prediction on the dashboard card ·
form, injuries, head-to-head, standings · floating **Talk with AI** button ·
hero avatar space with Nuance Labs face-to-face conversation (Sam / Sonia /
Mira), with the selected match and prediction passed to the persona.

Zero dependencies — just Node.js 20 or newer. No build step, no `npm install`.

## Your keys (keep them secret)

The server reads two environment variables. They stay **server-side only** and
are never sent to the browser (the browser only receives a short-lived Nuance
session token). Never hardcode them, commit them, or paste them into chat.

| Variable | Where to get it |
|---|---|
| `API_FOOTBALL_KEY` | https://dashboard.api-football.com — your direct api-sports.io key |
| `NUANCE_API_KEY` | https://platform.nuancelabs.ai — starts with `nk_` |
| `API_FOOTBALL_DAILY_BUDGET` | Optional. Default `90`, to stay under the Free plan's 100 requests/day. Responses are cached server-side. |
| `PORT` | Optional locally; hosts set this automatically. |
| `DASHBOARD_PASSWORD` | Optional but recommended. If set, the whole site asks for a password (any username + this password) before anyone can use your quota/credits. Add it in Render → Environment alongside the two keys. |

Without keys the app still starts: fixtures are clearly-labelled demo data and
Talk with AI explains what to configure.

## Option A — Render (easiest, free tier, HTTPS included)

1. Unzip this package and push the folder to a GitHub repository
   (make sure `.env` is **not** in it — `.gitignore` already excludes it).
2. Go to https://render.com → **New → Web Service** → connect the repo.
   Render reads `render.yaml` automatically (Node runtime, start command
   `node server.mjs`). If asked manually: Build Command `true`,
   Start Command `node server.mjs`.
3. In **Environment**, add `API_FOOTBALL_KEY` and `NUANCE_API_KEY` with your
   real keys, plus `DASHBOARD_PASSWORD` with a password of your choice
   (recommended — otherwise anyone with the link spends your quota).
4. Deploy. Render gives you an `https://…onrender.com` link — open it on your
   phone, tap **Talk with AI → Start**, and allow camera + microphone.

## Option B — Railway

1. https://railway.app → **New Project → Deploy from GitHub repo** (or
   `railway up` from this folder with the Railway CLI).
2. **Variables** tab: add `API_FOOTBALL_KEY` and `NUANCE_API_KEY`.
3. **Settings → Networking → Generate Domain** for your public HTTPS link.
   Start command is picked up from `package.json` (`npm start`).

## Option C — Your own VPS / Docker

```bash
docker build -t football-dashboard .
docker run -d --restart unless-stopped -p 3000:3000 \
  -e API_FOOTBALL_KEY=your_key -e NUANCE_API_KEY=nk_your_key \
  football-dashboard
```

Then put a reverse proxy with HTTPS in front (e.g. Caddy:
`yourdomain.com { reverse_proxy localhost:3000 }` — Caddy gets the
certificate automatically).

> **Vercel note:** this is a long-running Node server, so it fits Render,
> Railway, Fly.io or a VPS best. Vercel's serverless model would need the API
> routes split into functions — possible, but not what this package is.

## ⚠️ HTTPS is required for camera & microphone

Browsers only allow camera/mic on **secure pages**: an `https://` address, or
`http://localhost` while developing. A plain `http://` public link (or a raw
IP address) will always show the camera as blocked — that is a browser rule,
not a bug. Render/Railway domains and Caddy above all provide HTTPS.

## Run locally

```bash
cp .env.example .env   # then edit .env and put your real keys in
node --env-file=.env server.mjs
# open http://localhost:3000
```

On your phone on the same Wi-Fi, `http://<your-computer-ip>:3000` will show
the dashboard, but camera/mic will be blocked (not HTTPS) — use the deployed
HTTPS link for Talk with AI.

## Security notes

- Anyone who can open your public link can start Nuance conversations and use
  API-Football quota on your keys, so set `DASHBOARD_PASSWORD` (above) and
  only share it with people you want using it. Built-in rate limits also cap
  each visitor (6 Talk-with-AI conversations/hour, limited match lookups,
  today-only fixtures, the six leagues in the dropdown) so one person or
  script cannot drain your daily quota.
- API-Football calls are cached (fixtures 15 min, standings/predictions/
  injuries 6 h, head-to-head 24 h) and capped by `API_FOOTBALL_DAILY_BUDGET`.
  The budget counter resets when the server restarts.
- Predictions are informed estimates, never certain, and not betting advice.
