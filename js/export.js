// Captions, description with chapter times, and the download-everything ZIP.
function stamp(t) {
  const ms = Math.round(t * 1000);
  const two = (n) => String(n).padStart(2, "0");
  return `${two(Math.floor(ms / 3600000))}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, "0")}`;
}

export const srt = (cues) => cues.map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}\n`).join("\n");

function clock(t) {
  t = Math.floor(t);
  const s = String(t % 60).padStart(2, "0");
  return t >= 3600 ? `${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, "0")}:${s}` : `${Math.floor(t / 60)}:${s}`;
}

// YouTube needs the first time at 0:00, three or more entries, each at least 10 seconds long.
export function chapterLines(chapters, panelTimes, duration) {
  const marks = [];
  for (const c of chapters || []) {
    const hit = panelTimes.find(([panel]) => panel >= c.panel - 1);
    if (hit && String(c.title || "").trim()) marks.push([hit[1], String(c.title).trim()]);
  }
  marks.sort((a, b) => a[0] - b[0]);
  const kept = [];
  for (const [t, title] of marks) {
    if (!kept.length) kept.push([0, title]);
    else if (t - kept.at(-1)[0] >= 10 && duration - t >= 10) kept.push([t, title]);
  }
  return kept.length >= 3 ? kept.map(([t, title]) => `${clock(t)} ${title}`) : [];
}

const plain = (s) => String(s || "").replace(/[<>]/g, "").trim();

export function youtubePackage(meta, title, chapters, series) {
  const hashtags = (meta.hashtags || []).slice(0, 5).map((h) => String(h).replace(/[^\p{L}\p{M}\p{N}_]/gu, "")).filter(Boolean);
  const parts = [plain(meta.description)];
  if (chapters.length) parts.push(`चैप्टर\n${chapters.join("\n")}`);
  if (series) parts.push(`${plain(series)} के सभी अधिकार उसके लेखक और प्रकाशक के पास हैं। कृपया आधिकारिक रिलीज़ को सपोर्ट करें।`);
  if (hashtags.length) parts.push(hashtags.map((h) => `#${h}`).join(" "));
  const tags = [];
  let used = 0;
  for (const raw of meta.tags || []) {
    const t = plain(raw).replace(/,/g, " ");
    if (t && used + t.length + 3 <= 480) { tags.push(t); used += t.length + 3; }
  }
  return {
    title: [...plain(title)].slice(0, 100).join(""),
    titleOptions: (meta.title_options || []).map(plain).filter(Boolean),
    description: parts.filter(Boolean).join("\n\n").slice(0, 4900),
    tags: tags.join(", "),
  };
}

export const uploadText = (p) =>
  `TITLE\n${p.title}\n\nOTHER TITLE IDEAS\n${p.titleOptions.filter((t) => t !== p.title).map((t) => `  - ${t}`).join("\n")}\n\n` +
  `DESCRIPTION\n${p.description}\n\nTAGS\n${p.tags}\n\nCAPTIONS\nUpload captions.srt under Subtitles in YouTube Studio (language: Hindi).\n`;

export async function zipAll(files) {
  const zip = new window.JSZip();
  for (const [name, data] of files) zip.file(name, data, { compression: /\.(mp4|jpg)$/.test(name) ? "STORE" : "DEFLATE" });
  return zip.generateAsync({ type: "blob" });
}
