// Cuts pages into panels in reading order.
// manga: gutter cuts, rows top to bottom, columns right to left.
// webtoon (manhwa/manhua): the chapter is one long strip, cut at blank bands.
import { makeCanvas, canvasBlob } from "./util.js";

const MAX_PANELS = 400;

function pixels(bmp, sy, sh, width, height) {
  const c = makeCanvas(width, height);
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(bmp, 0, sy, bmp.width, sh, 0, 0, c.width, c.height);
  const rgba = g.getImageData(0, 0, c.width, c.height).data;
  const gray = new Uint8Array(c.width * c.height);
  for (let i = 0, j = 0; j < gray.length; i += 4, j++) gray[j] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
  return { gray, rgba, w: c.width, h: c.height };
}

export async function detectKind(pages) {
  const sample = pages.filter((_, i) => i % Math.max(1, Math.floor(pages.length / 8)) === 0);
  let tall = 0, colour = 0;
  for (const p of sample) {
    tall += p.height / p.width > 2.2;
    const bmp = await createImageBitmap(p.blob);
    const { rgba } = pixels(bmp, 0, bmp.height, 120, Math.max(1, Math.round((120 * bmp.height) / bmp.width)));
    let sum = 0;
    for (let i = 0; i < rgba.length; i += 4)
      sum += Math.max(rgba[i], rgba[i + 1], rgba[i + 2]) - Math.min(rgba[i], rgba[i + 1], rgba[i + 2]);
    colour += sum / (rgba.length / 4) > 18;
    bmp.close();
  }
  return tall || colour > sample.length / 2 ? "webtoon" : "manga";
}

function trim(img, [x0, y0, x1, y1]) {
  const { gray, w } = img;
  const edge = [];
  for (let x = x0; x < x1; x += 3) edge.push(gray[y0 * w + x], gray[(y1 - 1) * w + x]);
  for (let y = y0; y < y1; y += 3) edge.push(gray[y * w + x0], gray[y * w + x1 - 1]);
  edge.sort((a, b) => a - b);
  const bg = edge[edge.length >> 1];
  const rows = new Uint32Array(y1 - y0), cols = new Uint32Array(x1 - x0);
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++)
      if (Math.abs(gray[y * w + x] - bg) > 28) { rows[y - y0]++; cols[x - x0]++; }
  const first = (a, min) => a.findIndex((v) => v > min);
  const last = (a, min) => a.length - 1 - [...a].reverse().findIndex((v) => v > min);
  const rMin = (x1 - x0) * 0.004, cMin = (y1 - y0) * 0.004;
  if (first(rows, rMin) < 0 || first(cols, cMin) < 0) return null;
  return [x0 + Math.max(first(cols, cMin) - 4, 0), y0 + Math.max(first(rows, rMin) - 4, 0),
    x0 + Math.min(last(cols, cMin) + 5, x1 - x0), y0 + Math.min(last(rows, rMin) + 5, y1 - y0)];
}

function runs(mask) {
  const out = [];
  for (let i = 0, from = -1; i <= mask.length; i++) {
    if (i < mask.length && mask[i]) { if (from < 0) from = i; }
    else if (from >= 0) { out.push([from, i]); from = -1; }
  }
  return out;
}

function cut(img, box, out, depth = 0) {
  box = trim(img, box);
  if (!box) return;
  const [x0, y0, x1, y1] = box;
  const { gray, w, h } = img;
  if (depth < 5) {
    for (const horizontal of [true, false]) {
      const length = horizontal ? y1 - y0 : x1 - x0;
      const across = horizontal ? x1 - x0 : y1 - y0;
      const full = horizontal ? h : w;
      const blank = new Uint8Array(length);
      for (let i = 0; i < length; i++) {
        let white = 0, black = 0;
        for (let j = 0; j < across; j++) {
          const v = horizontal ? gray[(y0 + i) * w + x0 + j] : gray[(y0 + j) * w + x0 + i];
          white += v > 232;
          black += v < 22;
        }
        blank[i] = white > across * 0.992 || black > across * 0.992;
      }
      const minGap = Math.max(4, Math.floor(0.006 * full)), minSide = Math.floor(0.09 * full);
      const cuts = [0];
      for (const [s, e] of runs(blank)) {
        const mid = (s + e) >> 1;
        if (e - s >= minGap && mid - cuts.at(-1) >= minSide && length - mid >= minSide) cuts.push(mid);
      }
      if (cuts.length > 1) {
        cuts.push(length);
        const parts = cuts.slice(0, -1).map((s, i) => [s, cuts[i + 1]]);
        if (!horizontal) parts.reverse(); // manga reads right to left
        for (const [s, e] of parts)
          cut(img, horizontal ? [x0, y0 + s, x1, y0 + e] : [x0 + s, y0, x0 + e, y1], out, depth + 1);
        return;
      }
    }
  }
  out.push(box);
}

// Panel rectangles [x0, y0, x1, y1] as fractions of the page.
export function mangaBoxes(bmp) {
  const scale = Math.min(1, 900 / bmp.width);
  const img = pixels(bmp, 0, bmp.height, Math.round(bmp.width * scale), Math.round(bmp.height * scale));
  const { w, h } = img;
  const boxes = [];
  cut(img, [0, 0, w, h], boxes);
  const area = (b) => (b[2] - b[0]) * (b[3] - b[1]);
  let keep = boxes.filter((b) => area(b) > 0.025 * w * h && Math.min(b[2] - b[0], b[3] - b[1]) > 0.08 * Math.min(w, h));
  const total = boxes.reduce((s, b) => s + area(b), 0) || 1;
  if (!keep.length || keep.length > 12 || keep.reduce((s, b) => s + area(b), 0) / total < 0.85) {
    const whole = trim(img, [0, 0, w, h]); // unusual layout: show the whole page
    keep = whole ? [whole] : [];
  }
  return keep.map(([a, b, c, d]) => [a / w, b / h, c / w, d / h]);
}

async function panelFrom(canvas) {
  const t = makeCanvas(Math.min(260, canvas.width), Math.min(260, canvas.width) * (canvas.height / canvas.width));
  t.getContext("2d").drawImage(canvas, 0, 0, t.width, t.height);
  return { w: canvas.width, h: canvas.height, blob: await canvasBlob(canvas, 0.92), thumb: await canvasBlob(t, 0.82) };
}

async function webtoonPanels(pages, onStep) {
  const widths = pages.map((p) => p.width).sort((a, b) => a - b);
  const width = Math.min(widths[widths.length >> 1], 1200);
  const heights = pages.map((p) => Math.max(1, Math.round((p.height * width) / p.width)));
  const offsets = [0];
  for (const h of heights) offsets.push(offsets.at(-1) + h);

  const blank = new Uint8Array(offsets.at(-1));
  const probe = Math.min(width, 600);
  for (let n = 0; n < pages.length; n++) {
    onStep(n / pages.length, `Cutting page ${n + 1} of ${pages.length}`);
    const bmp = await createImageBitmap(pages[n].blob);
    const { gray } = pixels(bmp, 0, bmp.height, probe, heights[n]);
    bmp.close();
    const m = Math.floor(probe * 0.02), count = probe - 2 * m;
    const sample = new Array(31);
    for (let y = 0; y < heights[n]; y++) {
      const at = y * probe + m;
      for (let i = 0; i < 31; i++) sample[i] = gray[at + Math.floor((i * (count - 1)) / 30)];
      sample.sort((a, b) => a - b);
      const med = sample[15];
      let same = 0;
      for (let x = 0; x < count; x++) same += Math.abs(gray[at + x] - med) < 12;
      blank[offsets[n] + y] = same > count * 0.996;
    }
  }

  const segments = [];
  for (const [s, e] of runs(blank.map((b) => !b))) {
    if (segments.length && s - segments.at(-1)[1] < width * 0.025) segments.at(-1)[1] = e;
    else segments.push([s, e]);
  }
  // A lone speech bubble in a gutter belongs with the art next to it.
  const small = (seg) => seg[1] - seg[0] < width * 0.22;
  const merged = [];
  for (const seg of segments) {
    if (merged.length && small(merged.at(-1)) && seg[0] - merged.at(-1)[1] < width * 0.9) merged.at(-1)[1] = seg[1];
    else merged.push([...seg]);
  }
  if (merged.length > 1 && small(merged.at(-1)) && merged.at(-1)[0] - merged.at(-2)[1] < width * 0.9) {
    const last = merged.pop();
    merged.at(-1)[1] = last[1];
  }
  const final = [];
  for (let [s, e] of merged) {
    if (e - s < width * 0.06) continue;
    while (e - s > width * 3.2) { // endless art: cut into screen-sized pieces
      final.push([s, s + Math.floor(width * 1.8)]);
      s += Math.floor(width * 1.8);
    }
    final.push([s, e]);
  }

  const panels = [];
  let cached = null;
  for (const [s, e] of final.slice(0, MAX_PANELS)) {
    const c = makeCanvas(width, e - s);
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    for (let i = 0; i < pages.length; i++) {
      if (offsets[i + 1] <= s || offsets[i] >= e) continue;
      if (cached?.i !== i) { cached?.bmp.close(); cached = { i, bmp: await createImageBitmap(pages[i].blob) }; }
      g.drawImage(cached.bmp, 0, offsets[i] - s, width, heights[i]);
    }
    panels.push(await panelFrom(c));
  }
  cached?.bmp.close();
  return panels;
}

export async function makePanels(pages, kind, onStep = () => {}) {
  if (kind !== "manga" && kind !== "webtoon") kind = await detectKind(pages);
  if (kind === "webtoon") return webtoonPanels(pages, onStep);
  const panels = [];
  for (let n = 0; n < pages.length && panels.length < MAX_PANELS; n++) {
    onStep(n / pages.length, `Cutting page ${n + 1} of ${pages.length}`);
    const bmp = await createImageBitmap(pages[n].blob);
    for (const [a, b, c, d] of mangaBoxes(bmp)) {
      const canvas = makeCanvas((c - a) * bmp.width, (d - b) * bmp.height);
      canvas.getContext("2d").drawImage(bmp, a * bmp.width, b * bmp.height, canvas.width, canvas.height,
        0, 0, canvas.width, canvas.height);
      panels.push(await panelFrom(canvas));
    }
    bmp.close();
  }
  return panels.slice(0, MAX_PANELS);
}
