// GET /.netlify/functions/timeseries?symbol=EUR/USD&interval=5min&outputsize=60
// Also accepts a comma-separated symbol list (used once to seed DXY's basket history).
// Requires env var TWELVE_DATA_API_KEY.

function toEpoch(datetimeStr) {
  // Twelve Data returns "YYYY-MM-DD HH:MM:SS" (exchange-local); treat as UTC-ish for charting purposes
  return new Date(datetimeStr.replace(" ", "T")).getTime();
}

exports.handler = async function (event) {
  const apiKey = process.env.TWELVE_DATA_API_KEY;
  if (!apiKey) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: "Missing TWELVE_DATA_API_KEY environment variable in Netlify site settings." }),
    };
  }

  const { symbol, interval = "5min", outputsize = "60" } = event.queryStringParameters || {};
  if (!symbol) return { statusCode: 400, body: JSON.stringify({ error: "symbol query param is required" }) };

  const symbols = symbol.split(",").map((s) => s.trim());

  try {
    const results = await Promise.all(
      symbols.map((s) =>
        fetch(
          `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(s)}&interval=${interval}&outputsize=${outputsize}&apikey=${apiKey}`
        ).then((r) => r.json())
      )
    );

    for (const r of results) {
      if (r.status === "error") {
        return { statusCode: 502, body: JSON.stringify({ error: r.message || "Upstream data provider error" }) };
      }
    }

    if (symbols.length === 1) {
      const values = (results[0].values || [])
        .slice()
        .reverse()
        .map((v) => ({ time: toEpoch(v.datetime), close: parseFloat(v.close) }));
      return {
        statusCode: 200,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: symbols[0], values }),
      };
    }

    // multi-symbol path: used to build the DXY basket history, combined by matching bar index
    const seriesArrays = results.map((json) => (json.values || []).slice().reverse());
    const len = Math.min(...seriesArrays.map((s) => s.length));
    const combined = [];
    for (let i = 0; i < len; i++) {
      const point = { time: toEpoch(seriesArrays[0][i].datetime) };
      symbols.forEach((s, idx) => {
        point[s] = parseFloat(seriesArrays[idx][i].close);
      });
      combined.push(point);
    }
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbols, values: combined }),
    };
  } catch (err) {
    return { statusCode: 502, body: JSON.stringify({ error: String(err) }) };
  }
};
