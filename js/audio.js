// Recording clean-up, reading Google's audio, and matching narration to panels.
export const RATE = 24000;

export function wavBytes(samples, rate = RATE) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const tag = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  tag(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); tag(8, "WAVE");
  tag(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  tag(36, "data"); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++)
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return new Uint8Array(view.buffer);
}

export async function decodeFile(blob, rate = RATE) {
  const ctx = new OfflineAudioContext(1, 1, rate);
  const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
  const out = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const data = buf.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += data[i] / buf.numberOfChannels;
  }
  return out;
}

// Google returns WAV by default, or headerless 16-bit PCM.
export function pcmFromBytes(bytes) {
  let start = 0, length = bytes.length, rate = RATE;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length > 44 && tag(0) === "RIFF") {
    for (let at = 12; at + 8 <= bytes.length; ) {
      const size = view.getUint32(at + 4, true);
      if (tag(at) === "fmt ") rate = view.getUint32(at + 12, true);
      if (tag(at) === "data") { start = at + 8; length = Math.min(size, bytes.length - start); break; }
      at += 8 + size + (size & 1);
    }
  }
  const samples = new Float32Array(Math.floor(length / 2));
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(start + i * 2, true) / 32768;
  return { samples, rate };
}

const HOP = 0.02;
function envelope(x, rate) {
  const hop = Math.round(rate * HOP);
  const env = new Float32Array(Math.floor(x.length / hop));
  for (let i = 0; i < env.length; i++) {
    let sum = 0;
    for (let j = i * hop; j < (i + 1) * hop; j++) sum += x[j] * x[j];
    env[i] = Math.sqrt(sum / hop);
  }
  const sorted = Float32Array.from(env).sort();
  return { env, threshold: Math.max(0.006, (sorted[Math.floor(sorted.length * 0.95)] || 0) * 0.06) };
}

export function speechBounds(x, rate = RATE) {
  const { env, threshold } = envelope(x, rate);
  let a = 0, b = env.length - 1;
  while (a < env.length && env[a] <= threshold) a++;
  while (b > a && env[b] <= threshold) b--;
  return a >= env.length ? null : [a * HOP, (b + 1) * HOP];
}

export function trimSilence(x, rate = RATE, margin = 0.15) {
  const bounds = speechBounds(x, rate);
  if (!bounds) return x.subarray(0, 0);
  return x.subarray(Math.max(0, Math.floor((bounds[0] - margin) * rate)), Math.ceil((bounds[1] + margin) * rate));
}

export function normalise(x, peak = 0.9) {
  let max = 0;
  for (const v of x) max = Math.max(max, Math.abs(v));
  const gain = max ? peak / max : 1;
  return Float32Array.from(x, (v) => v * gain);
}

// Start times of each text inside one recording, snapped to the narrator's pauses.
export function alignTexts(x, rate, texts) {
  const duration = x.length / rate;
  const { env, threshold } = envelope(x, rate);
  const bounds = speechBounds(x, rate) || [0, duration];
  const pauses = [];
  for (let i = 0, from = -1; i <= env.length; i++) {
    const quiet = i < env.length && env[i] <= threshold;
    if (quiet && from < 0) from = i;
    if (!quiet && from >= 0) {
      const a = from * HOP, b = i * HOP;
      if (b - a >= 0.14 && a > bounds[0] && b < bounds[1]) pauses.push({ mid: (a + b) / 2, len: b - a });
      from = -1;
    }
  }
  const weights = texts.map((t) => t.replace(/\s/g, "").length + 6);
  const starts = [0];
  let previous = bounds[0];
  for (let i = 0; i < texts.length - 1; i++) {
    const rest = weights.slice(i).reduce((s, w) => s + w, 0);
    const guess = previous + ((bounds[1] - previous) * weights[i]) / rest;
    const window = Math.max(1.5, (guess - previous) * 0.35);
    let best = null, bestScore = -Infinity;
    for (const p of pauses) {
      if (p.mid <= previous + 0.3 || Math.abs(p.mid - guess) > window) continue;
      const score = Math.min(p.len, 1.2) * 2 - Math.abs(p.mid - guess) / window;
      if (score > bestScore) { best = p; bestScore = score; }
    }
    previous = best ? best.mid : Math.min(Math.max(guess, previous + 0.3), bounds[1]);
    starts.push(previous);
  }
  return starts;
}

// Groups consecutive lines so a whole chapter needs only a few of the day's voice requests.
export function planChunks(texts, limit = 1100) {
  const chunks = [];
  let size = 0;
  texts.forEach((t, i) => {
    if (!chunks.length || size + t.length > limit) { chunks.push([]); size = 0; }
    chunks.at(-1).push(i);
    size += t.length;
  });
  return chunks;
}
