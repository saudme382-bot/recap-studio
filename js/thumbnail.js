// Three 1280x720 thumbnail choices with Hindi text.
import { makeCanvas, canvasBlob } from "./util.js";
import { backdrop } from "./video.js";

const W = 1280, H = 720, INK = "#0e0d12";
const LOOKS = [["#ffd828", "#d62424"], ["#ff5c4a", "#14141a"], ["#5cd6ff", "#d62424"]];
const FONT = '"NotoDeva", "NotoSans", sans-serif';

function wrap(g, words, width) {
  const lines = [""];
  for (const word of words) {
    const trial = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
    if (lines.at(-1) && g.measureText(trial).width > width) lines.push(word);
    else lines[lines.length - 1] = trial;
  }
  return lines;
}

function fit(g, text, width, height) {
  const words = text.split(/\s+/).filter(Boolean);
  for (let size = 170; size > 40; size -= 6) {
    g.font = `900 ${size}px ${FONT}`;
    const lines = wrap(g, words, width);
    if (lines.length <= 3 && lines.length * size * 1.25 <= height && lines.every((l) => g.measureText(l).width <= width))
      return { size, lines };
  }
  g.font = `900 46px ${FONT}`;
  return { size: 46, lines: wrap(g, words, width).slice(0, 3) };
}

function cover(g, img, x, w) {
  const scale = Math.max(w / img.width, H / img.height);
  const dw = img.width * scale, dh = img.height * scale;
  g.save();
  g.beginPath();
  g.rect(x, 0, w, H);
  g.clip();
  g.drawImage(img, x + (w - dw) / 2, (H - dh) * 0.3, dw, dh);
  g.restore();
}

async function one(panel, text, badge, look) {
  const [accent, badgeColour] = LOOKS[look];
  const img = await createImageBitmap(panel.blob);
  const c = makeCanvas(W, H), g = c.getContext("2d");
  backdrop(g, img, W, H, 0.55);
  g.filter = "contrast(1.18) saturate(1.35)"; // ignored by browsers without canvas filters
  cover(g, img, W - 800, 800);
  g.filter = "none";
  const shade = g.createLinearGradient(460, 0, 860, 0);
  shade.addColorStop(0, "rgba(14,13,18,0.94)");
  shade.addColorStop(1, "rgba(14,13,18,0)");
  g.fillStyle = shade;
  g.fillRect(0, 0, 860, H);

  const { size, lines } = fit(g, text || "पूरी कहानी", 660, badge ? 480 : 580);
  g.textBaseline = "middle";
  g.lineJoin = "round";
  g.lineWidth = Math.max(8, size / 8);
  g.strokeStyle = INK;
  let y = (H - size * 1.25 * lines.length) / 2 + size * 0.65 + (badge ? 44 : 0);
  lines.forEach((line, i) => {
    g.strokeText(line, 52, y);
    g.fillStyle = i === lines.length - 1 ? accent : "#fff";
    g.fillText(line, 52, y);
    y += size * 1.25;
  });
  if (badge) {
    g.font = `800 46px ${FONT}`;
    const bw = g.measureText(badge).width + 44;
    g.fillStyle = badgeColour;
    g.fillRect(48, 40, bw, 86);
    g.lineWidth = 5;
    g.strokeStyle = "#fff";
    g.strokeRect(48, 40, bw, 86);
    g.fillStyle = "#fff";
    g.fillText(badge, 70, 86);
  }
  g.lineWidth = 14;
  g.strokeStyle = accent;
  g.strokeRect(7, 7, W - 14, H - 14);
  img.close();
  return canvasBlob(c, 0.9);
}

export async function makeThumbnails(panels, ranked, text, chapter) {
  await document.fonts.load(`900 100px NotoDeva`, "अ");
  const badge = chapter ? `चैप्टर ${chapter}` : "";
  const out = [];
  for (let i = 0; i < 3; i++) out.push(await one(panels[ranked[i % ranked.length]], text, badge, i));
  return out;
}
