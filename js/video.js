// Draws the video frame by frame and encodes an MP4 inside the browser.
import { Output, Mp4OutputFormat, BufferTarget, CanvasSource, AudioBufferSource, canEncodeVideo, canEncodeAudio }
  from "../vendor/mediabunny.min.mjs";
import { makeCanvas, Cancelled } from "./util.js";

export const FPS = 24;
export const SIZES = { landscape: [1920, 1080], landscape720: [1280, 720], shorts: [1080, 1920] };
const FADE = 7;
const FONT = '"NotoDeva", "NotoSans", sans-serif';

export function captionLines(text, start, end, maxChars) {
  const lines = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + word.length + 1 > maxChars) { lines.push(line); line = word; }
    else line = line ? `${line} ${word}` : word;
    if (/[।.!?]$/.test(word) && line.length > maxChars * 0.4) { lines.push(line); line = ""; }
  }
  if (line) lines.push(line);
  const total = lines.reduce((s, l) => s + l.length, 0) || 1;
  let t = start;
  return lines.map((l) => {
    const d = ((end - start) * l.length) / total;
    return { start: t, end: (t += d), text: l };
  });
}

// Soft, dark copy of the art. Shrinking and growing blurs it in every browser.
export function backdrop(ctx, img, W, H, dim) {
  const small = makeCanvas(W / 30, H / 30);
  const s = small.getContext("2d");
  const scale = Math.max(small.width / img.width, small.height / img.height);
  s.imageSmoothingQuality = "high";
  s.drawImage(img, (small.width - img.width * scale) / 2, (small.height - img.height * scale) / 2,
    img.width * scale, img.height * scale);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(small, -W * 0.03, -H * 0.03, W * 1.06, H * 1.06);
  ctx.fillStyle = `rgba(8,8,12,${dim})`;
  ctx.fillRect(0, 0, W, H);
}

function panelScene(img, index, W, H, captions) {
  const wide = W > H;
  const bg = makeCanvas(W, H);
  backdrop(bg.getContext("2d"), img, W, H, 0.55);
  const boxW = W * 0.94;
  const boxH = H * (captions ? (wide ? 0.8 : 0.66) : 0.93);
  const cy = H * (captions ? (wide ? 0.43 : 0.42) : 0.5);
  const tall = (img.width / img.height) * boxH < W * (wide ? 0.3 : 0.55);
  const fit = tall ? Math.min(W * (wide ? 0.46 : 0.92), img.width * 2.2) / img.width
    : Math.min(boxW / img.width, boxH / img.height) / 1.06;
  const edge = Math.max(3, Math.round(Math.min(W, H) * 0.005));
  return (ctx, t) => {
    const ease = t * t * (3 - 2 * t);
    let s = fit, x, y;
    if (tall) { // scroll from the top of the panel to the bottom
      const h = img.height * s;
      const travel = Math.max(0, h - boxH);
      x = (W - img.width * s) / 2;
      y = travel ? cy - boxH / 2 - travel * Math.min(1, Math.max(0, (t - 0.08) / 0.84)) : cy - h / 2;
    } else {
      s = fit * (1 + 0.06 * (index % 2 ? 1 - ease : ease));
      x = (W - img.width * s) / 2 + (0.5 - ease) * W * 0.008 * (index % 4 < 2 ? 1 : -1);
      y = cy - (img.height * s) / 2;
    }
    ctx.drawImage(bg, 0, 0);
    ctx.fillStyle = "#f8f8f6";
    ctx.fillRect(x - edge, y - edge, img.width * s + edge * 2, img.height * s + edge * 2);
    ctx.drawImage(img, x, y, img.width * s, img.height * s);
  };
}

function endScene(img, W, H) {
  const card = makeCanvas(W, H);
  const g = card.getContext("2d");
  backdrop(g, img, W, H, 0.7);
  const unit = Math.min(W, H);
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = "#fff";
  g.font = `900 ${unit * 0.085}px ${FONT}`;
  g.fillText("देखने के लिए धन्यवाद", W / 2, H * 0.43);
  g.fillStyle = "#ffd638";
  g.font = `700 ${unit * 0.046}px ${FONT}`;
  g.fillText("अगले चैप्टर के लिए सब्सक्राइब करें", W / 2, H * 0.57);
  return (ctx) => ctx.drawImage(card, 0, 0);
}

function drawCaption(ctx, text, W, H) {
  let size = Math.round(Math.min(W, H) * 0.05);
  ctx.font = `700 ${size}px ${FONT}`;
  while (ctx.measureText(text).width > W * 0.92 && size > 16) ctx.font = `700 ${(size -= 2)}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  const y = H * (W > H ? 0.915 : 0.79);
  ctx.lineWidth = size * 0.24;
  ctx.strokeStyle = "#0a0a0e";
  ctx.strokeText(text, W / 2, y);
  ctx.fillStyle = "#fff";
  ctx.fillText(text, W / 2, y);
}

export async function pickCodecs(W, H) {
  if (!("VideoEncoder" in window) || !("AudioEncoder" in window))
    throw new Error("This browser can't make videos. Open the site in a recent Chrome or Edge.");
  const video = [];
  for (const c of ["avc", "vp9", "av1"]) if (await canEncodeVideo(c, { width: W, height: H, bitrate: 4e6 })) { video.push(c); break; }
  const audio = [];
  for (const c of ["aac", "opus"]) if (await canEncodeAudio(c, { numberOfChannels: 2, sampleRate: 48000, bitrate: 160000 })) { audio.push(c); break; }
  if (!video.length || !audio.length) throw new Error("This device can't encode video at this size. Try 720p, or Chrome on a computer.");
  return { video: video[0], audio: audio[0] };
}

// 48 kHz stereo narration, optional quiet music, evened out to YouTube-friendly loudness.
export async function mixAudio(narration, rate, music, duration) {
  const out = new OfflineAudioContext(2, Math.ceil(duration * 48000), 48000);
  const voice = out.createBuffer(1, Math.max(1, narration.length), rate);
  voice.copyToChannel(narration, 0);
  let sum = 0, n = 0;
  for (const v of narration) if (Math.abs(v) > 0.01) { sum += v * v; n++; }
  const loud = out.createGain();
  loud.gain.value = n ? Math.min(6, 0.17 / Math.sqrt(sum / n)) : 1;
  const limit = out.createDynamicsCompressor();
  Object.assign(limit.threshold, { value: -4 });
  Object.assign(limit.knee, { value: 2 });
  Object.assign(limit.ratio, { value: 12 });
  Object.assign(limit.attack, { value: 0.003 });
  Object.assign(limit.release, { value: 0.15 });
  const v = out.createBufferSource();
  v.buffer = voice;
  v.connect(loud).connect(limit).connect(out.destination);
  v.start();
  if (music) {
    const m = out.createBufferSource();
    m.buffer = await out.decodeAudioData(await music.arrayBuffer());
    m.loop = true;
    const quiet = out.createGain();
    quiet.gain.value = 0.09;
    m.connect(quiet).connect(out.destination);
    m.start();
  }
  return out.startRendering();
}

function slice(buffer, from, to) {
  const part = new AudioBuffer({ length: to - from, numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
  for (let c = 0; c < buffer.numberOfChannels; c++) part.copyToChannel(buffer.getChannelData(c).subarray(from, to), c);
  return part;
}

// shots: [{blob, start, end, endCard}], cues: [{start, end, text}]; times in seconds.
export async function renderVideo({ shots, cues, audio, format, captions, onProgress, cancelled }) {
  const [W, H] = SIZES[format] || SIZES.landscape;
  const codecs = await pickCodecs(W, H);
  await Promise.all([document.fonts.load(`700 40px NotoDeva`, "अ"), document.fonts.load(`900 40px NotoDeva`, "अ")]);
  const canvas = makeCanvas(W, H), base = makeCanvas(W, H), previous = makeCanvas(W, H);
  const ctx = canvas.getContext("2d", { alpha: false }), b = base.getContext("2d", { alpha: false });

  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const video = new CanvasSource(canvas, { codec: codecs.video, bitrate: W * H > 1e6 ? 5e6 : 2.8e6 });
  const sound = new AudioBufferSource({ codec: codecs.audio, bitrate: 160000 });
  output.addVideoTrack(video, { frameRate: FPS });
  output.addAudioTrack(sound);
  await output.start();

  const total = Math.ceil(shots.at(-1).end * FPS);
  let shot = -1, draw = null, firstFrame = 0, cue = 0, fed = 0;
  try {
    for (let n = 0; n < total; n++) {
      const t = n / FPS;
      while (shot < shots.length - 1 && (shot < 0 || t >= shots[shot].end)) {
        if (shot >= 0) previous.getContext("2d").drawImage(base, 0, 0);
        const s = shots[++shot];
        const img = await createImageBitmap(s.blob);
        draw = s.endCard ? endScene(img, W, H) : panelScene(img, shot, W, H, captions);
        firstFrame = n;
      }
      const s = shots[shot];
      draw(b, Math.min(1, Math.max(0, (t - s.start) / Math.max(0.1, s.end - s.start))));
      ctx.drawImage(base, 0, 0);
      if (shot > 0 && n - firstFrame < FADE) {
        ctx.globalAlpha = 1 - (n - firstFrame + 1) / (FADE + 1);
        ctx.drawImage(previous, 0, 0);
        ctx.globalAlpha = 1;
      }
      while (cue < cues.length && cues[cue].end <= t) cue++;
      if (captions && !s.endCard && cue < cues.length && cues[cue].start <= t) drawCaption(ctx, cues[cue].text, W, H);

      while (fed < audio.length && fed / audio.sampleRate <= t + 1) {
        const to = Math.min(audio.length, fed + audio.sampleRate);
        await sound.add(slice(audio, fed, to));
        fed = to;
      }
      await video.add(t, 1 / FPS);
      if (n % 24 === 0) {
        if (cancelled()) throw new Cancelled();
        onProgress(n / total, `Making the video ${Math.floor((n * 100) / total)}%`);
      }
    }
    while (fed < audio.length) {
      const to = Math.min(audio.length, fed + audio.sampleRate);
      await sound.add(slice(audio, fed, to));
      fed = to;
    }
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  }
  return { blob: new Blob([output.target.buffer], { type: "video/mp4" }), codecs };
}
