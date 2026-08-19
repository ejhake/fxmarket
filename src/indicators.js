export function sma(arr, period) {
  return arr.map((_, i) => {
    if (i < period - 1) return null;
    const slice = arr.slice(i - period + 1, i + 1);
    return slice.reduce((a, b) => a + b, 0) / period;
  });
}

export function stddev(arr, period) {
  return arr.map((_, i) => {
    if (i < period - 1) return null;
    const slice = arr.slice(i - period + 1, i + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / period;
    const variance = slice.reduce((a, b) => a + (b - mean) ** 2, 0) / period;
    return Math.sqrt(variance);
  });
}

export function rsi(arr, period = 14) {
  const out = new Array(arr.length).fill(null);
  let gains = 0, losses = 0;
  for (let i = 1; i < arr.length; i++) {
    const diff = arr[i] - arr[i - 1];
    const gain = Math.max(diff, 0);
    const loss = Math.max(-diff, 0);
    if (i <= period) {
      gains += gain; losses += loss;
      if (i === period) {
        const rs = losses === 0 ? 100 : gains / period / (losses / period);
        out[i] = 100 - 100 / (1 + rs);
      }
    } else {
      gains = (gains * (period - 1) + gain) / period;
      losses = (losses * (period - 1) + loss) / period;
      const rs = losses === 0 ? 100 : gains / losses;
      out[i] = 100 - 100 / (1 + rs);
    }
  }
  return out;
}

export function fibLevels(high, low) {
  const diff = high - low;
  const ratios = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
  return ratios.map((r) => ({ r, level: high - diff * r }));
}

// local-extrema pivot detection for support / resistance
export function pivotLevels(arr, window = 3) {
  const highs = [], lows = [];
  for (let i = window; i < arr.length - window; i++) {
    const slice = arr.slice(i - window, i + window + 1);
    if (arr[i] === Math.max(...slice)) highs.push(arr[i]);
    if (arr[i] === Math.min(...slice)) lows.push(arr[i]);
  }
  return { highs, lows };
}

export function nearestLevels(current, highs, lows) {
  const resistanceCandidates = [...new Set(highs.map((v) => Math.round(v * 100000) / 100000))]
    .filter((v) => v > current).sort((a, b) => a - b);
  const supportCandidates = [...new Set(lows.map((v) => Math.round(v * 100000) / 100000))]
    .filter((v) => v < current).sort((a, b) => b - a);
  return {
    resistance: resistanceCandidates.slice(0, 2),
    support: supportCandidates.slice(0, 2),
  };
}

// Official ICE-style DXY basket formula
export function computeDXY({ EURUSD, USDJPY, GBPUSD, USDCAD, USDSEK, USDCHF }) {
  return (
    50.14348112 *
    Math.pow(EURUSD, -0.576) *
    Math.pow(USDJPY, 0.136) *
    Math.pow(GBPUSD, -0.119) *
    Math.pow(USDCAD, 0.091) *
    Math.pow(USDSEK, 0.042) *
    Math.pow(USDCHF, 0.036)
  );
}

// zoomed y-axis domain with padding, across one or more numeric series
export function zoomedDomain(seriesArrays, paddingRatio = 0.12) {
  const vals = seriesArrays.flat().filter((v) => v != null && !Number.isNaN(v));
  if (vals.length === 0) return [0, 1];
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const range = max - min;
  const pad = range > 0 ? range * paddingRatio : Math.max(min * 0.0008, 0.0001);
  return [min - pad, max + pad];
}
