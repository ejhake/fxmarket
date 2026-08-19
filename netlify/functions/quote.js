// GET /.netlify/functions/quote
// Returns the latest quote for every watched pair, plus a computed DXY reading.
// Requires env var TWELVE_DATA_API_KEY (free key from https://twelvedata.com).
 
const WATCHED = [
  { id: "EURUSD", symbol: "EUR/USD" },
  { id: "GBPUSD", symbol: "GBP/USD" },
  { id: "USDJPY", symbol: "USD/JPY" },
  { id: "USDCAD", symbol: "USD/CAD" },
  { id: "AUDUSD", symbol: "AUD/USD" },
  { id: "USDPHP", symbol: "USD/PHP" },
];
 
// extra legs needed only to compute the DXY basket, not shown as their own tile
const DXY_EXTRA = [
  { id: "USDSEK", symbol: "USD/SEK" },
  { id: "USDCHF", symbol: "USD/CHF" },
];
 
function computeDXY(p) {
  return (
    50.14348112 *
    Math.pow(p.EURUSD, -0.576) *
    Math.pow(p.USDJPY, 0.136) *
    Math.pow(p.GBPUSD, -0.119) *
    Math.pow(p.USDCAD, 0.091) *
    Math.pow(p.USDSEK, 0.042) *
    Math.pow(p.USDCHF, 0.036)
  );
}
 
export async function handler(event) {
  const apiKey = process.env.TWELVE_DATA_API_KEY;
  if (!apiKey) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: "Missing TWELVE_DATA_API_KEY environment variable in Netlify site settings." }),
    };
  }
 
  // only pull the two extra DXY-basket legs (and pay their credits) when the
  // frontend is actually showing the DXY tab
  const includeDxy = event?.queryStringParameters?.dxy === "true";
  const ALL = includeDxy ? [...WATCHED, ...DXY_EXTRA] : WATCHED;
 
  const symbolParam = ALL.map((p) => p.symbol).join(",");
  const url = `https://api.twelvedata.com/quote?symbol=${encodeURIComponent(symbolParam)}&apikey=${apiKey}`;
 
  try {
    const res = await fetch(url);
    const json = await res.json();
 
    if (json.status === "error" || json.code >= 400) {
      return { statusCode: 502, body: JSON.stringify({ error: json.message || "Upstream data provider error" }) };
    }
 
    // Twelve Data returns { "EUR/USD": {...}, "USD/JPY": {...}, ... } when >1 symbol requested
    const quotes = {};
    for (const p of ALL) {
      const q = json[p.symbol];
      if (q && q.close) {
        quotes[p.id] = {
          price: parseFloat(q.close),
          changePercent: q.percent_change != null ? parseFloat(q.percent_change) : null,
          timestamp: q.timestamp ? q.timestamp * 1000 : Date.now(),
        };
      }
    }
 
    const legs = ["EURUSD", "USDJPY", "GBPUSD", "USDCAD", "USDSEK", "USDCHF"];
    if (legs.every((k) => quotes[k])) {
      const dxy = computeDXY({
        EURUSD: quotes.EURUSD.price,
        USDJPY: quotes.USDJPY.price,
        GBPUSD: quotes.GBPUSD.price,
        USDCAD: quotes.USDCAD.price,
        USDSEK: quotes.USDSEK.price,
        USDCHF: quotes.USDCHF.price,
      });
      quotes.DXY = { price: dxy, changePercent: null, timestamp: Date.now(), computed: true };
    }
 
    // only return the watched tiles + DXY (drop the SEK/CHF helper legs)
    const output = {};
    for (const p of WATCHED) if (quotes[p.id]) output[p.id] = quotes[p.id];
    if (quotes.DXY) output.DXY = quotes.DXY;
 
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      body: JSON.stringify({ quotes: output, fetchedAt: Date.now() }),
    };
  } catch (err) {
    return { statusCode: 502, body: JSON.stringify({ error: String(err) }) };
  }
}
 
