# Ocean Cleanup — Team Co-op Backend

WebSocket server for Ocean Cleanup 4-player team co-op. Implements the full
contract in the game's `TEAM_BACKEND_API.md`: teams of max 4 (slots 0–3 =
colours), 5-char join codes, host-only kick/start/end, ready checks,
team chat (rate-limited), shared mission progress (sum per player, capped at
goal; `%` missions use max), reconnect by stable `clientId`.

## Run locally

```
npm install
npm start        # listens on PORT (default 8080), health check at /health
```

## Deploy on Render

Blueprint is included (`render.yaml`). One-click:

https://render.com/deploy?repo=https://github.com/akhilboss118-an/ocean-cleanup-team

Service name `ocean-cleanup-team` → public URL
`https://ocean-cleanup-team.onrender.com` (WebSocket: `wss://ocean-cleanup-team.onrender.com`).
Then set the game frontend `js/team-config.js`:

```js
MODE: 'live',
SERVER_URL: 'wss://ocean-cleanup-team.onrender.com',
```

Free instances sleep when idle; first connection after sleep can take ~50 s
(the game UI shows a "waking server" hint).
