import * as store from "./store.js";
import * as gemini from "./gemini.js";
import { writeScript, writeMetadata, basicMeta, distribute, STYLES } from "./script.js";
import { addFiles } from "./pages.js";
import { makePanels } from "./panels.js";
import * as audio from "./audio.js";
import { renderVideo, mixAudio, captionLines, pickCodecs, SIZES, FPS } from "./video.js";
import { makeThumbnails } from "./thumbnail.js";
import { srt, chapterLines, youtubePackage, uploadText, zipAll } from "./export.js";
import { Cancelled, toBase64 } from "./util.js";

const $ = (id) => document.getElementById(id);
const OUTRO = "देखने के लिए धन्यवाद। अगला चैप्टर मिस न हो, इसलिए चैनल को सब्सक्राइब करें।";
const OPTION_IDS = ["series", "chapter", "kind", "style", "format", "pace", "captions", "outro", "narrator"];
const PACE = { normal: "natural pace", brisk: "brisk, quick pace", slow: "slow, unhurried pace" };
const SAMPLE = {
  en: "Hello friends, today's story takes a turn that nobody saw coming. Our hero is standing at a point where there is no way back. The city is silent, the night is cold, and something is waiting behind the old gate. So let us begin without wasting any more time.",
  hi: "नमस्ते दोस्तों, आज की कहानी में कुछ ऐसा होने वाला है जिसकी किसी ने उम्मीद भी नहीं की थी। हमारा हीरो एक ऐसे मोड़ पर खड़ा है, जहाँ से वापस लौटना नामुमकिन है। शहर खामोश है और पुराने दरवाज़े के पीछे कोई इंतज़ार कर रहा है। तो चलिए, बिना देर किए शुरू करते हैं।",
  roman: "Namaste doston, aaj ki kahani mein kuch aisa hone wala hai jiski kisi ne ummeed bhi nahi ki thi. Hamara hero ek aise mod par khada hai, jahan se wapas lautna namumkin hai. Shehar khamosh hai aur purane darwaze ke peeche koi intezaar kar raha hai. To chaliye, bina der kiye shuru karte hain.",
  bn: "বন্ধুরা, আজকের গল্পে এমন কিছু ঘটতে চলেছে যা কেউ কল্পনাও করেনি। আমাদের নায়ক এমন এক জায়গায় দাঁড়িয়ে আছে, যেখান থেকে ফিরে যাওয়ার আর কোনো পথ নেই। শহর নিস্তব্ধ, আর পুরনো দরজার ওপাশে কেউ অপেক্ষা করছে। চলুন, দেরি না করে শুরু করা যাক।",
};
// Google checks these word for word.
const CONSENT = {
  "en-US": "I am the owner of this voice and I consent to Google using this voice to create a synthetic voice model.",
  "hi-IN": "मैं इस आवाज का मालिक हूं और मैं सिंथेटिक आवाज मॉडल बनाने के लिए Google को इस आवाज का उपयोग करने की सहमति देता हूं",
  "bn-IN": "আমি এই ভয়েসের মালিক এবং আমি একটি সিন্থেটিক ভয়েস মডেল তৈরি করতে এই ভয়েস ব্যবহার করে Google-এর সাথে সম্মতি দিচ্ছি।",
};

let project = { pages: [], panels: [], panelsKind: "", script: null };
let job = null; // {cancelled}
let music = null;
let outputs = [];
const recordings = { sample: null, consent: null };
let recorder = null;
let thumbUrls = [];

const key = () => localStorage.getItem("recapKey") || "";
const voiceId = () => localStorage.getItem("recapVoice") || "";

function say(id, text = "", bad = false) {
  $(id).textContent = text;
  $(id).classList.toggle("bad", bad);
}

let saveTimer;
function persist(now = false) {
  clearTimeout(saveTimer);
  const run = () => store.set("project", project);
  if (now) return run();
  saveTimer = setTimeout(run, 400);
}

function options() {
  return Object.fromEntries(OPTION_IDS.map((id) => [id, $(id).type === "checkbox" ? $(id).checked : $(id).value.trim()]));
}

function saveOptions() {
  localStorage.setItem("recapOptions", JSON.stringify(options()));
}

function restoreOptions() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem("recapOptions")) || {}; } catch { /* first visit */ }
  if (!saved.format && matchMedia("(max-width: 820px)").matches) saved.format = "landscape720";
  for (const id of OPTION_IDS) {
    if (saved[id] === undefined) continue;
    if ($(id).type === "checkbox") $(id).checked = saved[id];
    else $(id).value = saved[id];
  }
}

// ---------- interface ----------
function lock() {
  const busy = !!job;
  for (const id of ["make", "renderBtn", "rewrite", "pasteBtn", "pageInput", "newProject", "preview", "createVoice", "voiceDelete"])
    $(id).disabled = busy;
  for (const b of $("sheet").querySelectorAll("button")) b.disabled = busy || b.dataset.edge === "1";
}

function progress(fraction, message) {
  $("progressText").textContent = message;
  $("progressBar").style.width = `${Math.round(Math.min(1, fraction) * 100)}%`;
}

async function runJob(msgId, fn) {
  if (job) return;
  const current = (job = { cancelled: false });
  say(msgId);
  lock();
  $("progress").hidden = false;
  progress(0, "Starting…");
  $("progress").scrollIntoView({ behavior: "smooth", block: "nearest" });
  let wake;
  try { wake = await navigator.wakeLock?.request("screen"); } catch { /* not essential */ }
  try {
    await fn(() => current.cancelled);
  } catch (e) {
    if (e instanceof Cancelled) say(msgId, "Stopped. Finished parts are kept.");
    else {
      console.error(e);
      let text = e.message || "Something went wrong. Please try again.";
      if (e.status === 429) text = "Your free Google limit for today is used up. Everything made so far is saved: " +
        "press the button again tomorrow and it continues. (" + e.message.slice(0, 160) + ")";
      say(msgId, text, true);
    }
  } finally {
    wake?.release().catch(() => {});
    job = null;
    $("progress").hidden = true;
    lock();
  }
}

const pageCount = () => `${project.pages.length} page${project.pages.length === 1 ? "" : "s"}`;

function drawSheet() {
  thumbUrls.forEach(URL.revokeObjectURL);
  thumbUrls = [];
  $("sheet").replaceChildren(...project.pages.map((page, i) => {
    const li = document.createElement("li");
    const img = document.createElement("img");
    thumbUrls.push((img.src = URL.createObjectURL(page.thumb)));
    img.alt = `Page ${i + 1}: ${page.name}`;
    const bar = document.createElement("div");
    for (const [label, name, act] of [["◀", "Move earlier", -1], ["✕", "Remove", 0], ["▶", "Move later", 1]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.setAttribute("aria-label", `${name}, page ${i + 1}`);
      b.dataset.edge = (act === -1 && i === 0) || (act === 1 && i === project.pages.length - 1) ? "1" : "0";
      b.disabled = !!job || b.dataset.edge === "1";
      b.onclick = () => {
        if (act === 0) project.pages.splice(i, 1);
        else [project.pages[i], project.pages[i + act]] = [project.pages[i + act], project.pages[i]];
        pagesChanged();
      };
      bar.append(b);
    }
    li.append(img, bar);
    return li;
  }));
}

function clearOutputs() {
  outputs.forEach(URL.revokeObjectURL);
  outputs = [];
  $("results").hidden = true;
  $("video").removeAttribute("src");
}

function pagesChanged() {
  Object.assign(project, { panels: [], script: null });
  clearOutputs();
  drawSheet();
  drawScript();
  persist();
}

function drawScript() {
  const s = project.script;
  $("editor").hidden = !s;
  $("scenes").replaceChildren();
  if (!s) return;
  say("note", s.note || "");
  project.panels.forEach((panel, i) => {
    const li = document.createElement("li");
    const img = document.createElement("img");
    img.src = URL.createObjectURL(panel.thumb);
    img.onload = () => URL.revokeObjectURL(img.src);
    img.alt = `Panel ${i + 1}`;
    const text = document.createElement("textarea");
    text.lang = "hi";
    text.value = s.narration[i];
    text.setAttribute("aria-label", `Narration for panel ${i + 1}`);
    text.oninput = () => { s.narration[i] = text.value; persist(); };
    li.append(img, text);
    $("scenes").append(li);
  });
  $("eTitle").value = s.title;
  $("eThumb").value = s.meta.thumbnail_text || "";
  $("eDesc").value = s.meta.description || "";
  $("eTags").value = (s.meta.tags || []).join(", ");
  $("eOutro").value = s.outro;
}

// ---------- the work ----------
function needKey() {
  if (key()) return false;
  showKey(true);
  $("key").focus();
  return true;
}

function narratorVoice() {
  if ($("narrator").value !== "mine") return $("narrator").value;
  if (voiceId()) return voiceId();
  throw new Error("Create your voice in step 2 first, or choose a Google voice.");
}

const styleText = (o) => `${(STYLES[o.style] || STYLES.dramatic).speak}, ${PACE[o.pace] || PACE.normal}, reading Hindi naturally`;

async function prepareScript(cancelled, rewrite) {
  const o = options();
  if (!project.panels.length || project.panelsKind !== o.kind) {
    const panels = await makePanels(project.pages, o.kind, (f, m) => {
      if (cancelled()) throw new Cancelled();
      progress(f * 0.15, m);
    });
    if (!panels.length) throw new Error("No artwork was found on those pages.");
    Object.assign(project, { panels, panelsKind: o.kind, script: null });
    await persist(true);
  }
  if (project.script?.complete && !rewrite) return;

  const script = {
    narration: project.panels.map(() => ""), drama: project.panels.map(() => 0),
    meta: basicMeta(o), outro: OUTRO, note: "", complete: false,
  };
  script.title = script.meta.title_options[0];
  const hooks = {
    cancelled,
    progress: (f, m) => progress(0.15 + f * 0.25, m),
    onWait: (m) => ($("progressText").textContent = m),
  };
  try {
    const skipped = await writeScript(project.panels, o, key(), script, hooks);
    if (skipped) script.note = `Google's filter skipped ${skipped} panel(s). Add narration to show them.`;
    progress(0.4, "Writing the title, description and tags");
    try {
      const meta = await writeMetadata(script.narration, o, key(), hooks);
      for (const [k, v] of Object.entries(meta)) if (v?.length) script.meta[k] = v;
      script.title = script.meta.title_options[0];
    } catch (e) {
      if (e instanceof Cancelled) throw e;
      script.note += " The title and description are basic because Google stopped. You can edit them below.";
    }
    script.complete = true;
  } catch (e) {
    if (script.narration.some(Boolean)) { // keep what was written
      script.note = "The script is only partly written. Finish it below, or press “Write the script again” later.";
      script.complete = true;
      project.script = script;
      await persist(true);
      drawScript();
    }
    throw e;
  }
  project.script = script;
  await persist(true);
  drawScript();
}

async function narrate(cancelled, lines, voice, style) {
  const chunks = audio.planChunks(lines);
  const parts = [];
  for (const [n, chunk] of chunks.entries()) {
    if (cancelled()) throw new Cancelled();
    progress(0.42 + (n / chunks.length) * 0.28, `Recording the Hindi voice, part ${n + 1} of ${chunks.length}`);
    const text = chunk.map((i) => lines[i]).join("\n\n");
    const cacheKey = await gemini.speechKey(voice, style, text);
    let bytes = await store.get(cacheKey);
    if (!bytes) {
      bytes = await gemini.speak(key(), text, voice, style, { cancelled, onWait: (m) => ($("progressText").textContent = m) });
      await store.set(cacheKey, bytes);
    }
    const { samples, rate } = audio.pcmFromBytes(bytes);
    const clean = audio.trimSilence(samples, rate);
    if (!clean.length) throw new Error("Google returned a silent recording. Please try again.");
    parts.push({ chunk, samples: clean, rate });
  }
  return parts;
}

// Joins the recordings and works out when each panel and caption should appear.
function timeline(parts, lines, panelOfLine, hasEnd) {
  const rate = parts[0].rate;
  const gap = Math.round(rate * 0.25);
  const total = parts.reduce((s, p) => s + p.samples.length + gap, 0) + rate * 6;
  const narration = new Float32Array(total);
  const shots = [], cues = [];
  const [W, H] = SIZES[$("format").value];
  let at = 0;
  for (const part of parts) {
    const texts = part.chunk.map((i) => lines[i]);
    const starts = audio.alignTexts(part.samples, rate, texts);
    narration.set(part.samples, at);
    const offset = at / rate;
    part.chunk.forEach((lineIndex, j) => {
      const from = starts[j], to = starts[j + 1] ?? part.samples.length / rate;
      const isEnd = hasEnd && lineIndex === lines.length - 1;
      shots.push({ start: offset + from, panel: panelOfLine[lineIndex], endCard: isEnd });
      const piece = part.samples.subarray(Math.floor(from * rate), Math.ceil(to * rate));
      const [a, b] = audio.speechBounds(piece, rate) || [0, to - from];
      cues.push(...captionLines(lines[lineIndex], offset + from + a, offset + from + b, W > H ? 52 : 30));
    });
    at += part.samples.length + gap;
  }
  let end = at / rate;
  if (hasEnd) end = Math.max(end, shots.at(-1).start + 6); // YouTube end screens need 5 seconds or more
  shots.forEach((s, i) => (s.end = shots[i + 1]?.start ?? end));
  shots[0].start = 0;
  return { narration: narration.subarray(0, Math.ceil(end * rate)), rate, shots, cues, duration: Math.ceil(end * FPS) / FPS };
}

function rankPanels() {
  const s = project.script;
  const used = project.panels.map((_, i) => i).filter((i) => s.narration[i].trim());
  const shape = (p) => 1 - Math.min(Math.abs(p.w / p.h - 1.1), 1.5) / 1.5;
  return used.sort((a, b) => s.drama[b] - s.drama[a] || shape(project.panels[b]) - shape(project.panels[a]));
}

async function produce(cancelled) {
  const o = options(), s = project.script;
  const voice = narratorVoice();
  const panelOfLine = [], lines = [];
  s.narration.forEach((t, i) => { if (t.trim()) { lines.push(t.trim()); panelOfLine.push(i); } });
  if (!lines.length) throw new Error("The script is empty. Write at least one line.");
  const ranked = rankPanels();
  const hasEnd = o.outro && !!s.outro.trim();
  if (hasEnd) { lines.push(s.outro.trim()); panelOfLine.push(ranked[0]); }
  clearOutputs();

  const parts = await narrate(cancelled, lines, voice, styleText(o));
  const line = timeline(parts, lines, panelOfLine, hasEnd);
  progress(0.7, "Preparing the sound");
  const sound = await mixAudio(line.narration, line.rate, music, line.duration);
  const shots = line.shots.map((shot) => ({ ...shot, blob: project.panels[shot.panel].blob }));
  const { blob } = await renderVideo({
    shots, cues: line.cues, audio: sound, format: o.format, captions: o.captions, cancelled,
    onProgress: (f, m) => progress(0.72 + f * 0.24, m),
  });

  progress(0.97, "Making thumbnails and upload text");
  const thumbs = await makeThumbnails(project.panels, ranked, s.meta.thumbnail_text, o.chapter);
  const times = shots.filter((x) => !x.endCard).map((x) => [x.panel, x.start]);
  const pkg = youtubePackage(s.meta, s.title, chapterLines(s.meta.chapters, times, line.duration), o.series);
  const captionsFile = srt(line.cues), info = uploadText(pkg);
  const zip = await zipAll([["video.mp4", blob], ["captions.srt", captionsFile], ["youtube_upload.txt", info],
    ...thumbs.map((t, i) => [`thumbnail_${i + 1}.jpg`, t])]);
  showResults(pkg, blob, thumbs, zip);
}

function showResults(pkg, video, thumbs, zip) {
  const url = (b) => { const u = URL.createObjectURL(b); outputs.push(u); return u; };
  const videoUrl = url(video);
  $("video").src = videoUrl;
  Object.assign($("mp4"), { href: videoUrl, download: "recap-video.mp4" });
  Object.assign($("zip"), { href: url(zip), download: "youtube-package.zip" });
  $("thumbs").replaceChildren(...thumbs.map((t, i) => {
    const a = document.createElement("a");
    const img = document.createElement("img");
    a.href = img.src = url(t);
    a.download = `thumbnail_${i + 1}.jpg`;
    img.alt = `Thumbnail choice ${i + 1}`;
    a.append(img);
    return a;
  }));
  $("outTitle").textContent = pkg.title;
  $("otherTitles").replaceChildren(...pkg.titleOptions.filter((t) => t !== pkg.title).map((t) => {
    const li = document.createElement("li");
    li.textContent = t;
    return li;
  }));
  $("outDesc").textContent = pkg.description;
  $("outTags").textContent = pkg.tags;
  $("results").hidden = false;
  $("results").scrollIntoView({ behavior: "smooth" });
}

function checkReady() {
  if (!project.pages.length) throw new Error("Add your chapter pages first.");
  narratorVoice();
}

function make(rewrite = false) {
  if (needKey()) return say("goMsg", "Add your Google key at the top first.", true);
  saveOptions();
  runJob("goMsg", async (cancelled) => {
    const review = $("review").checked || rewrite;
    if (!project.pages.length) throw new Error("Add your chapter pages first.");
    if (!review) checkReady();
    await pickCodecs(...SIZES[$("format").value]);
    await prepareScript(cancelled, rewrite);
    if (review) {
      say("goMsg", "The script is ready below. Check it, then press “Make video from this script”.");
      setTimeout(() => $("editor").scrollIntoView({ behavior: "smooth" }), 50);
    } else await produce(cancelled);
  });
}

// ---------- voice ----------
function syncVoice() {
  $("ownVoice").hidden = $("narrator").value !== "mine";
  $("voiceReady").hidden = !voiceId();
  $("voiceSetup").hidden = !!voiceId();
  $("preview").hidden = $("narrator").value === "mine" && !voiceId();
  $("player").hidden = true;
}

async function takeClip(which, blob) {
  const msg = `${which}Msg`;
  try {
    let x = await audio.decodeFile(blob).catch(() => { throw new Error("That file couldn't be read as audio."); });
    x = audio.trimSilence(x, audio.RATE, 0.3);
    const seconds = x.length / audio.RATE;
    const need = which === "sample" ? 10 : 2;
    if (seconds < need) throw new Error(`Only ${seconds.toFixed(1)}s of speech. Google needs at least ${need} seconds.`);
    x = audio.normalise(x.subarray(0, audio.RATE * 30));
    recordings[which] = new Blob([audio.wavBytes(x)], { type: "audio/wav" });
    say(msg, `Got it: ${Math.min(seconds, 30).toFixed(0)} seconds.`);
  } catch (e) {
    recordings[which] = null;
    say(msg, e.message, true);
  }
}

async function record(which, button) {
  if (recorder) return recorder.rec.stop();
  const msg = `${which}Msg`;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true } });
  } catch {
    return say(msg, "The microphone is blocked. Allow it in your browser, or use Upload audio.", true);
  }
  const chunks = [], rec = new MediaRecorder(stream), label = button.textContent;
  let seconds = 0;
  const tick = setInterval(() => {
    button.textContent = `Stop (${++seconds}s)`;
    if (seconds >= 30) rec.stop();
  }, 1000);
  rec.ondataavailable = (e) => chunks.push(e.data);
  rec.onstop = () => {
    clearInterval(tick);
    stream.getTracks().forEach((t) => t.stop());
    recorder = null;
    button.classList.remove("live");
    button.textContent = label;
    takeClip(which, new Blob(chunks, { type: rec.mimeType }));
  };
  rec.start();
  recorder = { rec, button };
  button.classList.add("live");
  button.textContent = "Stop (0s)";
  say(msg, "Recording… read the text, then press Stop.");
}

async function createMyVoice() {
  if (needKey()) return say("voiceMsg", "Add your Google key at the top first.", true);
  if (!recordings.sample || !recordings.consent) return say("voiceMsg", "Record both A and B first.", true);
  $("createVoice").disabled = true;
  say("voiceMsg", "Creating your voice. This can take a minute…");
  try {
    const id = await gemini.createVoice(key(), await toBase64(recordings.sample), await toBase64(recordings.consent));
    localStorage.setItem("recapVoice", id);
    recordings.sample = recordings.consent = null;
    say("voiceMsg", "Done. Press “Hear it in Hindi” to check.");
    say("sampleMsg"); say("consentMsg");
    syncVoice();
  } catch (e) {
    say("voiceMsg", e.message, true);
  }
  $("createVoice").disabled = false;
}

async function preview() {
  if (needKey()) return say("voiceMsg", "Add your Google key at the top first.", true);
  $("preview").disabled = true;
  say("voiceMsg", "Making a short sample…");
  try {
    const voice = narratorVoice(), style = styleText(options());
    const text = "नमस्ते दोस्तों! आपकी वीडियो में आवाज़ कुछ इस तरह सुनाई देगी।";
    const cacheKey = await gemini.speechKey(voice, style, text);
    let bytes = await store.get(cacheKey);
    if (!bytes) {
      bytes = await gemini.speak(key(), text, voice, style);
      await store.set(cacheKey, bytes);
    }
    const { samples, rate } = audio.pcmFromBytes(bytes);
    $("player").src = URL.createObjectURL(new Blob([audio.wavBytes(samples, rate)], { type: "audio/wav" }));
    $("player").hidden = false;
    $("player").play().catch(() => {});
    say("voiceMsg");
  } catch (e) {
    say("voiceMsg", e.message, true);
  }
  $("preview").disabled = false;
}

// ---------- wiring ----------
function showKey(show) {
  $("keyPanel").hidden = !show;
  $("keyToggle").setAttribute("aria-expanded", String(show));
}
const keyLabel = () => ($("keyToggle").textContent = key() ? "Google key ✓" : "Google key");

$("keyToggle").onclick = () => showKey($("keyPanel").hidden);
$("keyForm").onsubmit = async (e) => {
  e.preventDefault();
  const value = $("key").value.trim();
  if (!value) return say("keyMsg", "Paste a key first.", true);
  say("keyMsg", "Checking…");
  try {
    await gemini.checkKey(value);
    localStorage.setItem("recapKey", value);
    $("key").value = "";
    say("keyMsg", "Key saved in this browser.");
    keyLabel();
  } catch (err) { say("keyMsg", err.message, true); }
};
$("keyRemove").onclick = () => { localStorage.removeItem("recapKey"); say("keyMsg", "Key removed."); keyLabel(); };

async function upload(files) {
  if (!files.length || job) return;
  job = { cancelled: false };
  lock();
  try {
    await addFiles(files, project.pages, (m) => say("pageMsg", m));
    say("pageMsg", `${pageCount()} added.`);
  } catch (e) {
    say("pageMsg", e.message, true);
  }
  job = null;
  pagesChanged();
  lock();
  $("pageInput").value = "";
}
$("pageInput").onchange = (e) => upload(e.target.files);
const drop = $("drop");
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
drop.ondragleave = () => drop.classList.remove("over");
drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); upload(e.dataTransfer.files); };
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());

$("narrator").onchange = () => { syncVoice(); saveOptions(); };
for (const id of OPTION_IDS.filter((x) => x !== "narrator")) $(id).addEventListener("change", saveOptions);
$("sampleLang").onchange = () => ($("sampleText").textContent = SAMPLE[$("sampleLang").value]);
$("consentLang").onchange = () => ($("consentText").textContent = CONSENT[$("consentLang").value]);
$("recSample").onclick = () => record("sample", $("recSample"));
$("recConsent").onclick = () => record("consent", $("recConsent"));
$("upSample").onchange = (e) => { if (e.target.files[0]) takeClip("sample", e.target.files[0]); e.target.value = ""; };
$("upConsent").onchange = (e) => { if (e.target.files[0]) takeClip("consent", e.target.files[0]); e.target.value = ""; };
$("createVoice").onclick = createMyVoice;
$("voiceDelete").onclick = async () => {
  if (!confirm("Delete your voice from Google and from this browser?")) return;
  try { if (key()) await gemini.deleteVoice(key(), voiceId()); }
  catch (e) { if (e.status !== 404) return say("voiceMsg", `Google couldn't delete it: ${e.message}`, true); }
  localStorage.removeItem("recapVoice");
  say("voiceMsg", "Voice deleted.");
  syncVoice();
};
$("preview").onclick = preview;
$("musicInput").onchange = (e) => (music = e.target.files[0] || null);

$("make").onclick = () => {
  if (project.script && !project.script.complete) project.script = null;
  make();
};
$("rewrite").onclick = () => confirm("Replace the current script with a new one?") && make(true);
$("renderBtn").onclick = () => {
  if (needKey()) return say("renderMsg", "Add your Google key at the top first.", true);
  saveOptions();
  runJob("renderMsg", async (cancelled) => {
    checkReady();
    await pickCodecs(...SIZES[$("format").value]);
    await produce(cancelled);
  });
};
$("stop").onclick = () => { if (job) { job.cancelled = true; $("progressText").textContent = "Stopping…"; } };

$("eTitle").oninput = () => { project.script.title = $("eTitle").value; persist(); };
$("eThumb").oninput = () => { project.script.meta.thumbnail_text = $("eThumb").value; persist(); };
$("eDesc").oninput = () => { project.script.meta.description = $("eDesc").value; persist(); };
$("eTags").oninput = () => { project.script.meta.tags = $("eTags").value.split(",").map((t) => t.trim()).filter(Boolean); persist(); };
$("eOutro").oninput = () => { project.script.outro = $("eOutro").value; persist(); };
$("pasteBtn").onclick = () => {
  if (!$("paste").value.trim()) return;
  project.script.narration = distribute($("paste").value, project.panels.length);
  persist();
  drawScript();
  say("note", "Script spread across the panels. Check it, then make the video.");
};

$("newProject").onclick = async () => {
  if (project.pages.length && !confirm("Clear this chapter and start a new one? Your voice and key are kept.")) return;
  project = { pages: [], panels: [], panelsKind: "", script: null };
  await persist(true);
  await store.clearAudio();
  $("series").value = $("chapter").value = "";
  saveOptions();
  for (const id of ["pageMsg", "goMsg", "renderMsg", "voiceMsg"]) say(id);
  clearOutputs();
  drawSheet();
  drawScript();
};

document.querySelectorAll("[data-copy]").forEach((b) => {
  const label = b.textContent;
  b.onclick = async () => {
    try { await navigator.clipboard.writeText($(b.dataset.copy).textContent); b.textContent = "Copied"; }
    catch { b.textContent = "Select the text and copy"; }
    setTimeout(() => (b.textContent = label), 1600);
  };
});
window.addEventListener("beforeunload", (e) => { if (job) e.preventDefault(); });

restoreOptions();
$("sampleText").textContent = SAMPLE.en;
$("consentText").textContent = CONSENT["en-US"];
keyLabel();
showKey(!key());
syncVoice();
const saved = await store.get("project");
if (saved?.pages) project = saved;
drawSheet();
drawScript();
if (project.pages.length) say("pageMsg", `${pageCount()} from last time, ready to use.`);
document.documentElement.dataset.ready = "1";
