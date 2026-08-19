import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ComposedChart, Line, Area, XAxis, YAxis, CartesianGrid, Tooltip,
  ReferenceLine, ResponsiveContainer
} from "recharts";
import {
  TrendingUp, TrendingDown, Minus, AlertTriangle, Newspaper,
  Activity, Gauge, BookOpen, ArrowUpRight, ArrowDownRight, RefreshCw, WifiOff
} from "lucide-react";
import { sma, stddev, rsi, fibLevels, pivotLevels, nearestLevels, zoomedDomain } from "./indicators.js";

// How often the browser polls the quote function. Twelve Data's free tier is
// 800 credits/day, 8/min. Each poll costs ~8 credits (6 watched pairs + 2
// extra legs used only to compute DXY), so keep this modest by default.
const POLL_MS = 5 * 60 * 1000; // 5 minutes
const HISTORY_INTERVAL = "5min";
const HISTORY_SIZE = "80";

const PAIRS = [
  {
    id: "EURUSD", label: "EUR / USD", flag: "🇪🇺🇺🇸", decimals: 4,
    tdSymbol: "EUR/USD",
    narrative: "EUR/USD tends to move opposite a softening dollar narrative, even when eurozone growth itself stays lackluster.",
    news: [
      "Watch US labor and inflation prints — a run of weak data is usually read as raising the odds of Fed easing, which tends to lift EUR/USD.",
      "ECB commentary on whether policy is 'about right' matters more for direction than any single data point out of the eurozone.",
    ],
  },
  {
    id: "GBPUSD", label: "GBP / USD", flag: "🇬🇧🇺🇸", decimals: 4,
    tdSymbol: "GBP/USD",
    narrative: "Cable often rides the same broad-dollar wave as the euro, with sterling-specific news usually a secondary driver.",
    news: [
      "A hawkish repricing at the Fed, or a surprise dovish turn from the BoE, are the two events most likely to flip this pair's short-term trend.",
      "Cross-flows from EUR/GBP can also nudge GBP/USD even when there's no UK-specific headline.",
    ],
  },
  {
    id: "USDJPY", label: "USD / JPY", flag: "🇺🇸🇯🇵", decimals: 3,
    tdSymbol: "USD/JPY",
    narrative: "The US–Japan yield gap still favors the dollar, but this pair is sensitive to intervention risk once it pushes into territory Japanese authorities have defended before.",
    news: [
      "Japan's Ministry of Finance has a history of verbal (and occasionally actual) intervention when USD/JPY runs hard into multi-decade highs.",
      "Any signal that the Fed is closer to cutting than the BOJ is to hiking tends to cap further USD/JPY upside.",
    ],
  },
  {
    id: "USDCAD", label: "USD / CAD", flag: "🇺🇸🇨🇦", decimals: 4,
    tdSymbol: "USD/CAD",
    narrative: "The loonie sits at the intersection of broad-dollar direction and oil prices — it can decouple from other USD pairs when crude moves hard.",
    news: [
      "Oil-price swings tied to Middle East headlines are often a bigger near-term driver for USD/CAD than US data alone.",
      "Bank of Canada's tone on growth and inflation shapes the rate-differential leg of this pair.",
    ],
  },
  {
    id: "AUDUSD", label: "AUD / USD", flag: "🇦🇺🇺🇸", decimals: 4,
    tdSymbol: "AUD/USD",
    narrative: "AUD/USD is a high-beta read on both the dollar and China-linked commodity demand — it tends to amplify whatever the broad dollar is doing.",
    news: [
      "China demand headlines (especially industrial-metals-linked) move AUD more than most other majors.",
      "RBA policy tone matters, but the pair usually takes its bigger cue from risk appetite broadly.",
    ],
  },
  {
    id: "USDPHP", label: "USD / PHP", flag: "🇺🇸🇵🇭", decimals: 3,
    tdSymbol: "USD/PHP",
    narrative: "The peso often tracks the broad-dollar tape more than local drivers, with BSP generally comfortable letting it move within a managed range.",
    news: [
      "Remittance inflows around mid-month have historically capped USD/PHP upside — a seasonal pattern worth weighing against the broader dollar trend.",
      "A softer broad dollar (on Fed-cut repricing) is usually the main offsetting force against PHP-specific weakness.",
    ],
  },
  {
    id: "DXY", label: "US Dollar Index", flag: "💵", decimals: 2,
    tdSymbol: null, // computed server-side from a 6-currency basket
    narrative: "DXY is a weighted basket (mostly EUR, JPY, GBP) rather than a single pair — it's the cleanest single read on 'broad dollar strength' referenced across every pair above.",
    news: [
      "DXY here is computed live from EUR/USD, USD/JPY, GBP/USD, USD/CAD, USD/SEK and USD/CHF using the standard basket formula — not pulled from a licensed index feed.",
      "Because it's a basket, DXY can trend even on days when no single pair makes a dramatic move.",
    ],
  },
];

const TIMEFRAMES = ["Next Hour", "Next 4 Hours", "Next Day", "Next Week"];

function buildForecasts(pair, rsiVal, priceVsSma20, priceVsSma50) {
  const trendUp = priceVsSma20 > 0 && priceVsSma50 > 0;
  const trendDown = priceVsSma20 < 0 && priceVsSma50 < 0;
  const overbought = rsiVal >= 70;
  const oversold = rsiVal <= 30;

  const base = trendUp ? 1 : trendDown ? -1 : 0;
  const momentum = overbought ? -0.6 : oversold ? 0.6 : 0;

  return TIMEFRAMES.map((tf, i) => {
    const shortWeight = 1 - i / (TIMEFRAMES.length - 1);
    const score = base * (0.5 + 0.5 * (1 - shortWeight)) + momentum * shortWeight;
    let bias = "Neutral", Icon = Minus, color = "#8B93A1";
    if (score > 0.25) { bias = "Bullish"; Icon = TrendingUp; color = "#3DDC84"; }
    else if (score < -0.25) { bias = "Bearish"; Icon = TrendingDown; color = "#FF5C5C"; }
    const confidence = Math.min(92, Math.max(35, Math.round(50 + Math.abs(score) * 45)));

    let reason;
    if (i === 0) {
      reason = overbought
        ? "RSI is stretched into overbought territory — short-term pullback risk outweighs trend for the very next candles."
        : oversold
        ? "RSI is stretched into oversold territory — a short-term bounce is the higher-probability path."
        : "Price is tracking close to the 20-period average; next-hour direction leans on order-flow more than trend.";
    } else if (i === 1) {
      reason = trendUp
        ? "Price holding above both the 20- and 50-period averages keeps the intraday bias tilted higher."
        : trendDown
        ? "Price sitting below both moving averages keeps intraday pressure to the downside."
        : "Moving averages are converging — a range-bound next few hours is more likely than a clean breakout.";
    } else if (i === 2) {
      reason = pair.narrative;
    } else {
      reason = `Over a one-week horizon, the dominant driver is macro: ${pair.news[0].charAt(0).toLowerCase() + pair.news[0].slice(1)}`;
    }
    return { tf, bias, Icon, color, confidence, reason };
  });
}

function fmt(v, d) { return v == null || Number.isNaN(v) ? "—" : v.toFixed(d); }

function formatTick(t, spanMs) {
  const d = new Date(t);
  if (spanMs > 20 * 60 * 60 * 1000) {
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

export default function App() {
  const [activeId, setActiveId] = useState(PAIRS[0].id);
  const [quotes, setQuotes] = useState({});
  const [history, setHistory] = useState({}); // { [id]: [{time, close}] }
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [error, setError] = useState(null);
  const [lastFetch, setLastFetch] = useState(null);
  const [secondsToNext, setSecondsToNext] = useState(POLL_MS / 1000);
  const historyLoaded = useRef(new Set());

  const pair = PAIRS.find((p) => p.id === activeId);

  const fetchQuotes = useCallback(async () => {
    try {
      // only pay the extra DXY-basket credits when that tab is actually open
      const needsDxy = activeId === "DXY";
      const res = await fetch(`/.netlify/functions/quote${needsDxy ? "?dxy=true" : ""}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Quote fetch failed");
      // merge rather than replace, so DXY's last known value survives polls
      // taken while a different tab is open (and thus DXY wasn't requested)
      setQuotes((prev) => ({ ...prev, ...json.quotes }));
      setLastFetch(Date.now());
      setError(null);

      // append a live tick to whichever pair's history is already loaded
      setHistory((prev) => {
        const next = { ...prev };
        for (const p of PAIRS) {
          const q = json.quotes[p.id];
          if (q && next[p.id]) {
            const arr = next[p.id];
            const lastPoint = arr[arr.length - 1];
            if (!lastPoint || q.timestamp > lastPoint.time) {
              next[p.id] = [...arr, { time: q.timestamp, close: q.price }].slice(-200);
            }
          }
        }
        return next;
      });
    } catch (err) {
      setError(err.message || String(err));
    }
  }, [activeId]);

  const fetchHistoryFor = useCallback(async (p) => {
    if (historyLoaded.current.has(p.id)) return;
    historyLoaded.current.add(p.id);
    setLoadingHistory(true);
    try {
      let url;
      if (p.id === "DXY") {
        const basket = "EUR/USD,USD/JPY,GBP/USD,USD/CAD,USD/SEK,USD/CHF";
        url = `/.netlify/functions/timeseries?symbol=${encodeURIComponent(basket)}&interval=${HISTORY_INTERVAL}&outputsize=${HISTORY_SIZE}`;
      } else {
        url = `/.netlify/functions/timeseries?symbol=${encodeURIComponent(p.tdSymbol)}&interval=${HISTORY_INTERVAL}&outputsize=${HISTORY_SIZE}`;
      }
      const res = await fetch(url);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "History fetch failed");

      let values;
      if (p.id === "DXY") {
        values = json.values.map((v) => ({
          time: v.time,
          close:
            50.14348112 *
            Math.pow(v["EUR/USD"], -0.576) *
            Math.pow(v["USD/JPY"], 0.136) *
            Math.pow(v["GBP/USD"], -0.119) *
            Math.pow(v["USD/CAD"], 0.091) *
            Math.pow(v["USD/SEK"], 0.042) *
            Math.pow(v["USD/CHF"], 0.036),
        }));
      } else {
        values = json.values;
      }
      setHistory((prev) => ({ ...prev, [p.id]: values }));
      setError(null);
    } catch (err) {
      historyLoaded.current.delete(p.id);
      setError(err.message || String(err));
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  // initial load + pair-switch load
  useEffect(() => { fetchHistoryFor(pair); }, [pair, fetchHistoryFor]);
  useEffect(() => { fetchQuotes(); }, [fetchQuotes]);

  // poll loop
  useEffect(() => {
    const iv = setInterval(fetchQuotes, POLL_MS);
    return () => clearInterval(iv);
  }, [fetchQuotes]);

  // countdown display
  useEffect(() => {
    const iv = setInterval(() => {
      setSecondsToNext((s) => (s <= 1 ? POLL_MS / 1000 : s - 1));
    }, 1000);
    return () => clearInterval(iv);
  }, [lastFetch]);

  const raw = history[pair.id] || [];
  const closes = raw.map((r) => r.close);

  const sma20 = useMemo(() => sma(closes, 20), [closes]);
  const sma50arr = useMemo(() => sma(closes, Math.min(50, Math.max(2, Math.floor(closes.length / 1.2)))), [closes]);
  const std20 = useMemo(() => stddev(closes, 20), [closes]);
  const rsiArr = useMemo(() => rsi(closes, 14), [closes]);

  const data = raw.map((r, i) => {
    const s20 = sma20[i];
    const sd = std20[i];
    const upper = s20 != null && sd != null ? s20 + sd * 2 : null;
    const lower = s20 != null && sd != null ? s20 - sd * 2 : null;
    return {
      time: r.time,
      price: r.close,
      sma20: s20,
      sma50: sma50arr[i] ?? null,
      rsi: rsiArr[i],
      bandLower: lower,
      bandRange: upper != null && lower != null ? upper - lower : null,
    };
  });

  const spanMs = data.length > 1 ? data[data.length - 1].time - data[0].time : 0;
  // zoom to price + moving averages only — the trend band can be wider than
  // the actual price range and, if included, stretches the axis back out
  const yDomain = zoomedDomain(
    [
      data.map((d) => d.price),
      data.map((d) => d.sma20),
      data.map((d) => d.sma50),
    ],
    0.08
  );

  const swingSlice = closes.slice(-30);
  const swingHigh = swingSlice.length ? Math.max(...swingSlice) : null;
  const swingLow = swingSlice.length ? Math.min(...swingSlice) : null;
  const fibs = swingHigh != null ? fibLevels(swingHigh, swingLow) : [];

  const { highs, lows } = pivotLevels(closes, 3);
  const lastPrice = closes[closes.length - 1];
  const firstPrice = closes[0];
  const chgPct = lastPrice != null && firstPrice ? ((lastPrice - firstPrice) / firstPrice) * 100 : null;
  const { support, resistance } = lastPrice != null ? nearestLevels(lastPrice, highs, lows) : { support: [], resistance: [] };

  const lastSma20 = sma20[sma20.length - 1];
  const lastSma50 = sma50arr[sma50arr.length - 1];
  const lastRsi = rsiArr[rsiArr.length - 1];
  const hasRsi = lastRsi != null;
  const rsiState = !hasRsi ? "—" : lastRsi >= 70 ? "Overbought" : lastRsi <= 30 ? "Oversold" : "Neutral";
  const rsiColor = !hasRsi ? "#8B93A1" : lastRsi >= 70 ? "#FF5C5C" : lastRsi <= 30 ? "#3DDC84" : "#F0B429";

  const priceVsSma20 = lastPrice != null && lastSma20 != null ? lastPrice - lastSma20 : 0;
  const priceVsSma50 = lastPrice != null && lastSma50 != null ? lastPrice - lastSma50 : 0;
  const trendUp = priceVsSma20 > 0 && priceVsSma50 > 0;
  const trendDown = priceVsSma20 < 0 && priceVsSma50 < 0;

  const forecasts = lastPrice != null ? buildForecasts(pair, lastRsi ?? 50, priceVsSma20, priceVsSma50) : [];

  const nearestRes = resistance[0];
  const nearestSup = support[0];
  const distToRes = nearestRes && lastPrice ? ((nearestRes - lastPrice) / lastPrice) * 100 : null;
  const distToSup = nearestSup && lastPrice ? ((lastPrice - nearestSup) / lastPrice) * 100 : null;

  return (
    <div style={{
      minHeight: "100vh", background: "#0B0E14", color: "#E8EAED",
      fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      paddingBottom: 48,
    }}>
      {/* ---------- ticker tape ---------- */}
      <div style={{
        background: "#0F1420", borderBottom: "1px solid #1E2531",
        overflow: "hidden", whiteSpace: "nowrap", padding: "9px 0",
      }}>
        <div style={{
          display: "inline-flex", gap: 36, animation: "ticker 34s linear infinite",
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 13,
        }}>
          {[...PAIRS, ...PAIRS].map((p, idx) => {
            const q = quotes[p.id];
            const c = q?.changePercent;
            return (
              <span key={idx} style={{ color: "#8B93A1" }}>
                <span style={{ color: "#E8EAED", fontWeight: 600 }}>{p.label}</span>{" "}
                <span style={{ color: c == null ? "#8B93A1" : c >= 0 ? "#3DDC84" : "#FF5C5C" }}>
                  {q ? fmt(q.price, p.decimals) : "…"}
                  {c != null ? ` ${c >= 0 ? "▲" : "▼"} ${Math.abs(c).toFixed(2)}%` : ""}
                </span>
              </span>
            );
          })}
        </div>
        <style>{`@keyframes ticker { from { transform: translateX(0); } to { transform: translateX(-50%); } }
          @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.35; } }`}</style>
      </div>

      {/* ---------- header ---------- */}
      <div style={{ padding: "20px 24px 4px", display: "flex", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <div>
          <div style={{ fontSize: 12, letterSpacing: 2, color: "#F0B429", fontWeight: 700, textTransform: "uppercase" }}>
            FX Positioning Desk
          </div>
          <div style={{ fontSize: 26, fontWeight: 700, marginTop: 2 }}>Live data build</div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          {error ? (
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#FF5C5C" }}>
              <WifiOff size={14} /> {error}
            </div>
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#8B93A1" }}>
              <span style={{ width: 8, height: 8, borderRadius: 99, background: "#3DDC84", display: "inline-block", animation: "pulse 1.4s ease-in-out infinite" }} />
              live · next refresh in {Math.floor(secondsToNext / 60)}:{String(secondsToNext % 60).padStart(2, "0")}
            </div>
          )}
          <button
            onClick={fetchQuotes}
            style={{
              display: "flex", alignItems: "center", gap: 5, fontSize: 12, color: "#F0B429",
              background: "#1B222E", border: "1px solid #2A3241", borderRadius: 8, padding: "6px 10px", cursor: "pointer",
            }}
          >
            <RefreshCw size={12} /> Refresh now
          </button>
        </div>
      </div>

      {/* ---------- pair selector ---------- */}
      <div style={{ display: "flex", gap: 8, padding: "16px 24px 8px", flexWrap: "wrap" }}>
        {PAIRS.map((p) => (
          <button
            key={p.id}
            onClick={() => setActiveId(p.id)}
            style={{
              background: p.id === activeId ? "#1B222E" : "transparent",
              border: p.id === activeId ? "1px solid #F0B429" : "1px solid #1E2531",
              color: p.id === activeId ? "#F0B429" : "#8B93A1",
              borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 600,
              cursor: "pointer", display: "flex", alignItems: "center", gap: 6,
            }}
          >
            <span>{p.flag}</span> {p.label}
          </button>
        ))}
      </div>

      <div style={{ padding: "8px 24px", display: "grid", gridTemplateColumns: "2fr 1fr", gap: 16 }}>
        {/* ---------- left column ---------- */}
        <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
          <div style={{ background: "#131822", border: "1px solid #1E2531", borderRadius: 12, padding: 20 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 14, flexWrap: "wrap" }}>
              <div style={{ fontSize: 34, fontWeight: 700, fontFamily: "ui-monospace, monospace" }}>
                {lastPrice != null ? fmt(lastPrice, pair.decimals) : loadingHistory ? "loading…" : "—"}
              </div>
              {chgPct != null && (
                <div style={{
                  fontSize: 15, fontWeight: 600,
                  color: chgPct >= 0 ? "#3DDC84" : "#FF5C5C",
                  display: "flex", alignItems: "center", gap: 4,
                }}>
                  {chgPct >= 0 ? <TrendingUp size={16} /> : <TrendingDown size={16} />}
                  {chgPct >= 0 ? "+" : ""}{chgPct.toFixed(2)}% over loaded window
                </div>
              )}
              <div style={{ marginLeft: "auto", fontSize: 12, color: "#8B93A1" }}>{pair.label} · {pair.flag}</div>
            </div>

            <div style={{ height: 280, marginTop: 16 }}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={data} margin={{ top: 6, right: 8, left: -8, bottom: 0 }}>
                  <CartesianGrid stroke="#1E2531" vertical={false} />
                  <XAxis
                    dataKey="time"
                    type="number"
                    domain={["dataMin", "dataMax"]}
                    scale="time"
                    tick={{ fill: "#5B6472", fontSize: 10 }}
                    axisLine={{ stroke: "#1E2531" }}
                    tickLine={false}
                    tickFormatter={(t) => formatTick(t, spanMs)}
                    minTickGap={40}
                  />
                  <YAxis
                    domain={yDomain}
                    tick={{ fill: "#5B6472", fontSize: 10 }}
                    axisLine={{ stroke: "#1E2531" }}
                    tickLine={false}
                    tickFormatter={(v) => v.toFixed(pair.decimals)}
                    width={64}
                  />
                  <Tooltip
                    contentStyle={{ background: "#1B222E", border: "1px solid #2A3241", borderRadius: 8, fontSize: 12 }}
                    labelStyle={{ color: "#8B93A1" }}
                    labelFormatter={(t) => new Date(t).toLocaleString()}
                    formatter={(v, name) => [v == null ? "—" : Number(v).toFixed(pair.decimals), name]}
                  />

                  <Area type="monotone" dataKey="bandLower" stackId="band" stroke="none" fill="transparent" />
                  <Area type="monotone" dataKey="bandRange" stackId="band" stroke="none" fill="#5B9DFF" fillOpacity={0.1} name="Trend band" />

                  {fibs.map((f) => (
                    <ReferenceLine key={f.r} y={f.level} stroke={f.r === 0.5 ? "#F0B429" : "#2A3241"} strokeDasharray="3 3" strokeOpacity={0.5} />
                  ))}

                  {resistance.map((r, idx) => (
                    <ReferenceLine key={`res${idx}`} y={r} stroke="#FF5C5C" strokeWidth={idx === 0 ? 1.5 : 1} strokeOpacity={idx === 0 ? 0.85 : 0.4}
                      label={idx === 0 ? { value: "Resistance", position: "insideTopRight", fill: "#FF5C5C", fontSize: 10 } : undefined} />
                  ))}
                  {support.map((s, idx) => (
                    <ReferenceLine key={`sup${idx}`} y={s} stroke="#3DDC84" strokeWidth={idx === 0 ? 1.5 : 1} strokeOpacity={idx === 0 ? 0.85 : 0.4}
                      label={idx === 0 ? { value: "Support", position: "insideBottomRight", fill: "#3DDC84", fontSize: 10 } : undefined} />
                  ))}

                  <Line type="monotone" dataKey="price" stroke="#E8EAED" strokeWidth={1.75} dot={false} name="Price" isAnimationActive={false} connectNulls />
                  <Line type="monotone" dataKey="sma20" stroke="#F0B429" strokeWidth={1.5} dot={false} name="SMA 20" isAnimationActive={false} connectNulls />
                  <Line type="monotone" dataKey="sma50" stroke="#5B9DFF" strokeWidth={1.5} dot={false} name="SMA 50" isAnimationActive={false} connectNulls />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <div style={{ display: "flex", gap: 16, fontSize: 11, color: "#8B93A1", marginTop: 4, flexWrap: "wrap" }}>
              <Legend swatch="#E8EAED" label="Price" />
              <Legend swatch="#F0B429" label="SMA 20" />
              <Legend swatch="#5B9DFF" label="SMA 50" />
              <Legend swatch="#5B9DFF" label="Trend band (±2σ)" faint />
              <Legend swatch="#FF5C5C" label="Resistance" />
              <Legend swatch="#3DDC84" label="Support" />
              <Legend swatch="#2A3241" label="Fibonacci grid" dashed />
            </div>
            <div style={{ fontSize: 11, color: "#5B6472", marginTop: 6 }}>
              X-axis: real timestamps ({HISTORY_INTERVAL} bars). Y-axis: zoomed to the visible price range, not zero-based.
            </div>
          </div>

          {/* RSI panel */}
          <div style={{ background: "#131822", border: "1px solid #1E2531", borderRadius: 12, padding: 20 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
              <Gauge size={16} color="#F0B429" />
              <div style={{ fontSize: 13, fontWeight: 700, letterSpacing: 0.5 }}>RSI (14)</div>
              <div style={{
                marginLeft: "auto", fontSize: 12, fontWeight: 700, color: rsiColor,
                background: "#0F1420", padding: "3px 10px", borderRadius: 20, border: `1px solid ${rsiColor}44`,
              }}>
                {hasRsi ? `${lastRsi.toFixed(1)} · ${rsiState}` : "warming up…"}
              </div>
            </div>
            <div style={{ height: 110 }}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={data} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
                  <CartesianGrid stroke="#1E2531" vertical={false} />
                  <XAxis dataKey="time" type="number" domain={["dataMin", "dataMax"]} hide />
                  <YAxis domain={[0, 100]} tick={{ fill: "#5B6472", fontSize: 10 }} axisLine={{ stroke: "#1E2531" }} tickLine={false} width={30} />
                  <ReferenceLine y={70} stroke="#FF5C5C" strokeDasharray="3 3" strokeOpacity={0.6} />
                  <ReferenceLine y={30} stroke="#3DDC84" strokeDasharray="3 3" strokeOpacity={0.6} />
                  <Tooltip contentStyle={{ background: "#1B222E", border: "1px solid #2A3241", borderRadius: 8, fontSize: 12 }} labelFormatter={(t) => new Date(t).toLocaleString()} />
                  <Line type="monotone" dataKey="rsi" stroke="#F0B429" strokeWidth={1.75} dot={false} name="RSI" isAnimationActive={false} connectNulls />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Plain-English panel */}
          <div style={{ background: "#131822", border: "1px solid #1E2531", borderRadius: 12, padding: 20 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
              <BookOpen size={16} color="#F0B429" />
              <div style={{ fontSize: 13, fontWeight: 700 }}>In plain English</div>
            </div>

            <PlainRow
              icon={trendUp ? ArrowUpRight : trendDown ? ArrowDownRight : Minus}
              color={trendUp ? "#3DDC84" : trendDown ? "#FF5C5C" : "#F0B429"}
              title="Trend"
              text={
                lastPrice == null ? "Waiting on data…" :
                trendUp
                  ? "Price is above both its short- and medium-term averages — like a car that's been steadily accelerating. Most chart-followers would call this an uptrend, not a guarantee it continues."
                  : trendDown
                  ? "Price is below both its short- and medium-term averages — the equivalent of a steady downhill slide. Chart-followers would call this a downtrend."
                  : "The short- and medium-term averages are tangled together — price isn't clearly favoring either direction right now, which usually means chop rather than a trend."
              }
            />
            <PlainRow
              icon={Gauge}
              color={rsiColor}
              title="Momentum"
              text={
                !hasRsi ? "Needs a bit more history before RSI is meaningful." :
                rsiState === "Overbought"
                  ? "RSI is stretched high — imagine a rubber band pulled tight. It can still stretch further, but the odds of a pause or pullback go up the tighter it gets."
                  : rsiState === "Oversold"
                  ? "RSI is stretched low — the rubber band is pulled the other way. Moves like this often see at least a short bounce before any bigger decision gets made."
                  : "RSI is in the middle of its range — no strong 'too fast, too far' signal either way at the moment."
              }
            />
            <PlainRow
              icon={AlertTriangle}
              color="#F0B429"
              title="Key levels"
              text={
                nearestRes && nearestSup
                  ? `Price is sitting between a floor near ${fmt(nearestSup, pair.decimals)} (support) and a ceiling near ${fmt(nearestRes, pair.decimals)} (resistance) — about ${Math.abs(distToSup).toFixed(2)}% above the floor and ${Math.abs(distToRes).toFixed(2)}% below the ceiling. A clean break of either level, on volume, is what technically-minded traders watch for before treating the move as real rather than noise.`
                  : "Not enough recent swing history yet to mark a clear floor or ceiling — check back after more bars load in."
              }
            />
            <div style={{
              marginTop: 4, padding: "10px 12px", background: "#0F1420", borderRadius: 8,
              fontSize: 12, color: "#8B93A1", lineHeight: 1.5,
            }}>
              None of this says "buy" or "sell." It's a plain-language summary of what the chart is showing right now —
              what you do with that, if anything, depends on your own risk tolerance and plan.
            </div>
          </div>
        </div>

        {/* ---------- right column ---------- */}
        <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
          <div style={{ background: "#131822", border: "1px solid #1E2531", borderRadius: 12, padding: 20 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
              <Activity size={16} color="#F0B429" />
              <div style={{ fontSize: 13, fontWeight: 700 }}>Support &amp; resistance</div>
            </div>
            {lastPrice == null ? (
              <div style={{ fontSize: 12, color: "#8B93A1" }}>Loading history…</div>
            ) : (
              <>
                {resistance.slice().reverse().map((r, idx) => (
                  <LevelRow key={`r${idx}`} label={idx === resistance.length - 1 ? "Nearest resistance" : "Resistance"} value={fmt(r, pair.decimals)} color="#FF5C5C" />
                ))}
                <div style={{
                  display: "flex", justifyContent: "space-between", padding: "9px 0",
                  fontSize: 13, fontWeight: 700, fontFamily: "ui-monospace, monospace", color: "#F0B429",
                }}>
                  <span>Current</span><span>{fmt(lastPrice, pair.decimals)}</span>
                </div>
                {support.map((s, idx) => (
                  <LevelRow key={`s${idx}`} label={idx === 0 ? "Nearest support" : "Support"} value={fmt(s, pair.decimals)} color="#3DDC84" />
                ))}
              </>
            )}
          </div>

          <div style={{ background: "#131822", border: "1px solid #1E2531", borderRadius: 12, padding: 20 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
              <Activity size={16} color="#F0B429" />
              <div style={{ fontSize: 13, fontWeight: 700 }}>Fibonacci retracement (30-bar swing)</div>
            </div>
            {fibs.map((f) => (
              <div key={f.r} style={{
                display: "flex", justifyContent: "space-between", padding: "7px 0",
                borderBottom: "1px solid #1E2531", fontSize: 13,
                fontFamily: "ui-monospace, monospace",
              }}>
                <span style={{ color: f.r === 0.5 ? "#F0B429" : "#8B93A1" }}>{(f.r * 100).toFixed(1)}%</span>
                <span style={{ color: "#E8EAED" }}>{fmt(f.level, pair.decimals)}</span>
              </div>
            ))}
          </div>

          <div style={{ background: "#131822", border: "1px solid #1E2531", borderRadius: 12, padding: 20 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
              <Newspaper size={16} color="#F0B429" />
              <div style={{ fontSize: 13, fontWeight: 700 }}>What's moving it</div>
            </div>
            {pair.news.map((n, i) => (
              <div key={i} style={{ fontSize: 13, color: "#C4CAD3", lineHeight: 1.5, marginBottom: 10 }}>
                {n}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ---------- forecast cards ---------- */}
      <div style={{ padding: "8px 24px" }}>
        <div style={{ fontSize: 13, fontWeight: 700, margin: "12px 0 10px", color: "#8B93A1", letterSpacing: 0.5, textTransform: "uppercase" }}>
          Positioning bias by horizon
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12 }}>
          {forecasts.length === 0 ? (
            <div style={{ fontSize: 12, color: "#8B93A1", gridColumn: "1 / -1" }}>Waiting on enough history to compute a bias…</div>
          ) : forecasts.map((f) => (
            <div key={f.tf} style={{ background: "#131822", border: "1px solid #1E2531", borderRadius: 12, padding: 16 }}>
              <div style={{ fontSize: 12, color: "#8B93A1", fontWeight: 600, marginBottom: 8 }}>{f.tf}</div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
                <f.Icon size={18} color={f.color} />
                <span style={{ color: f.color, fontWeight: 700, fontSize: 15 }}>{f.bias}</span>
              </div>
              <div style={{ height: 5, background: "#1E2531", borderRadius: 4, overflow: "hidden", marginBottom: 10 }}>
                <div style={{ width: `${f.confidence}%`, height: "100%", background: f.color }} />
              </div>
              <div style={{ fontSize: 11, color: "#8B93A1", marginBottom: 6 }}>{f.confidence}% confidence (illustrative)</div>
              <div style={{ fontSize: 12.5, color: "#C4CAD3", lineHeight: 1.45 }}>{f.reason}</div>
            </div>
          ))}
        </div>
      </div>

      {/* ---------- disclaimer ---------- */}
      <div style={{
        margin: "24px 24px 0", padding: 16, borderRadius: 12,
        background: "#1B1610", border: "1px solid #4A3A16",
        display: "flex", gap: 10, fontSize: 12.5, color: "#D8C79A", lineHeight: 1.5,
      }}>
        <AlertTriangle size={18} color="#F0B429" style={{ flexShrink: 0, marginTop: 1 }} />
        <div>
          <strong>Data source:</strong> Twelve Data's free tier (delayed 1–15 minutes, refreshed here every{" "}
          {POLL_MS / 60000} minutes to stay inside the free credit budget). DXY is computed live from a 6-currency
          basket, not pulled from a licensed index feed. The positioning cards and plain-English notes are a
          rules-based illustration — trend + RSI + a news tilt — not investment advice or a signal to trade on. FX
          trading carries substantial risk of loss.
        </div>
      </div>
    </div>
  );
}

function Legend({ swatch, label, dashed, faint }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 5, opacity: faint ? 0.7 : 1 }}>
      <div style={{
        width: 12, height: dashed ? 0 : 2, borderTop: dashed ? `1px dashed ${swatch}` : `2px solid ${swatch}`,
      }} />
      {label}
    </div>
  );
}

function LevelRow({ label, value, color }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", fontSize: 12.5 }}>
      <span style={{ color: "#8B93A1" }}>
        <span style={{ display: "inline-block", width: 7, height: 7, borderRadius: 99, background: color, marginRight: 6 }} />
        {label}
      </span>
      <span style={{ fontFamily: "ui-monospace, monospace", color: "#E8EAED" }}>{value}</span>
    </div>
  );
}

function PlainRow({ icon: Icon, color, title, text }) {
  return (
    <div style={{ display: "flex", gap: 10, marginBottom: 12 }}>
      <div style={{
        width: 26, height: 26, borderRadius: 7, background: "#0F1420", border: `1px solid ${color}44`,
        display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
      }}>
        <Icon size={14} color={color} />
      </div>
      <div>
        <div style={{ fontSize: 12.5, fontWeight: 700, color: "#E8EAED", marginBottom: 2 }}>{title}</div>
        <div style={{ fontSize: 12.5, color: "#C4CAD3", lineHeight: 1.5 }}>{text}</div>
      </div>
    </div>
  );
}
