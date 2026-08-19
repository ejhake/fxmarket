# FX Positioning Desk

Live-data build: EUR/USD, GBP/USD, USD/JPY, USD/CAD, AUD/USD, USD/PHP, plus a
computed **DXY** (US Dollar Index) read. React + Recharts frontend, two
Netlify Functions as the backend (so the browser never has to fight CORS or
expose an API key).

## 1. Get a free data API key

This uses **Twelve Data** (https://twelvedata.com) — free tier, no credit
card, ~800 requests/day, 8/min.

1. Sign up at twelvedata.com and copy your API key from the dashboard.
2. That's it for now — you'll paste it into Netlify in step 3.

Free-tier data is delayed roughly 1–15 minutes and updates here every 5
minutes (`POLL_MS` in `src/App.jsx`) to stay inside the daily credit budget —
each poll costs about 8 credits (6 watched pairs + 2 extra legs used only to
compute DXY). If you upgrade your Twelve Data plan you can lower `POLL_MS`
for faster refreshes.

## 2. Run it locally (optional)

```bash
npm install
npm install -g netlify-cli   # only needed once, gives you the functions locally too
TWELVE_DATA_API_KEY=your_key_here netlify dev
```

`netlify dev` runs the Vite frontend and the two functions together on
http://localhost:8888. Running `npm run dev` alone will start the frontend
but the `/.netlify/functions/*` calls will 404 — you need `netlify dev` (or
a deployed site) for those to resolve.

## 3. Deploy to Netlify

**Option A — drag and drop:**
1. Run `npm run build` locally to confirm it builds (already verified once).
2. Zip this whole folder (or connect it as a git repo) and deploy via
   https://app.netlify.com/drop, or `New site from Git` if it's in a repo.
3. In Netlify: **Site settings → Environment variables** → add
   `TWELVE_DATA_API_KEY` with your key. Redeploy.

**Option B — Netlify CLI:**
```bash
netlify init      # links this folder to a Netlify site
netlify env:set TWELVE_DATA_API_KEY your_key_here
netlify deploy --prod
```

Netlify auto-detects `netlify.toml`, builds with `npm run build`, publishes
`dist/`, and deploys `netlify/functions/*.js` as serverless functions
automatically — no extra config needed beyond the env var.

## What's real vs. illustrative

- **Real:** prices, the SMA/RSI/Fibonacci/support-resistance math, the
  chart's timestamps and zoomed y-axis, and the computed DXY basket.
- **Illustrative:** the "positioning bias" cards and plain-English notes are
  a simple rules-based blend of trend + RSI + a one-line news tilt — not a
  predictive model, and not investment advice.
- **News panel** is a static, general narrative per pair (written once, not
  pulled live) — wiring it to a live news/headlines API would be a
  reasonable next step if you want that too.
