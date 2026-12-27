// All calls go straight from this browser to Google, with the visitor's own key.
import { sleep, sha256, fromBase64, Cancelled } from "./util.js";

const API = "https://generativelanguage.googleapis.com/v1beta";
export const TEXT_MODELS = ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
export const VOICE_MODELS = ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"];

export class GeminiError extends Error {
  constructor(message, extra = {}) {
    super(message);
    Object.assign(this, extra);
  }
}
export class Blocked extends GeminiError {}

async function request(path, key, { method = "POST", body } = {}) {
  let res;
  try {
    res = await fetch(`${API}/${path}`, {
      method,
      headers: { "x-goog-api-key": key, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new GeminiError("Couldn't reach Google. Check your internet connection.", { status: 0 });
  }
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { /* non-JSON error page */ }
  if (res.ok) return data;
  const message = data.error?.message || `Google returned error ${res.status}.`;
  const details = data.error?.details || [];
  const daily = details.some((d) => (d.violations || []).some((v) => /PerDay/i.test(v.quotaId || "")));
  const delay = details.map((d) => parseFloat(d.retryDelay)).find((n) => n > 0);
  throw new GeminiError(message, { status: res.status, daily, delay });
}

const badKey = (e) => e.status === 401 || /API key/i.test(e.message);

export async function checkKey(key) {
  try {
    await request("models?pageSize=1", key, { method: "GET" });
  } catch (e) {
    if (e.status === 0) throw e;
    throw new GeminiError("Google didn't accept that key. Copy it again from aistudio.google.com/apikey.");
  }
}

// Tries each model in turn; waits out per-minute limits; gives up on a model when its day is used up.
async function withModels(models, attempt, { onWait, cancelled }) {
  let last;
  for (const model of models) {
    for (let tries = 0; tries < 5; tries++) {
      if (cancelled?.()) throw new Cancelled();
      try {
        return await attempt(model);
      } catch (e) {
        if (!(e instanceof GeminiError) || e instanceof Blocked || badKey(e)) throw e;
        last = e;
        if (e.status === 429) {
          if (e.daily || tries >= 3) break;
          const wait = Math.min(Math.ceil(e.delay || 20 * (tries + 1)), 65);
          for (let s = wait; s > 0; s--) {
            if (cancelled?.()) throw new Cancelled();
            onWait?.(`Google's free speed limit: continuing in ${s}s`);
            await sleep(1000);
          }
        } else if (e.status >= 500 || e.status === 0 || e.retry) {
          if (tries >= 2) break;
          await sleep(3000 * (tries + 1));
        } else break; // this model refused the request; try the next
      }
    }
  }
  throw last;
}

function readJson(data) {
  if (data.promptFeedback?.blockReason) throw new Blocked("blocked");
  const cand = data.candidates?.[0] || {};
  const text = (cand.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("").trim();
  if (!text) {
    if (["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "RECITATION"].includes(cand.finishReason))
      throw new Blocked(cand.finishReason);
    throw new GeminiError("Google sent an empty reply.", { retry: true });
  }
  try {
    return JSON.parse(text.replace(/^```(?:json)?|```$/g, "").trim());
  } catch {
    throw new GeminiError("Google sent a reply that couldn't be read.", { retry: true });
  }
}

export function askJson(parts, schema, key, hooks = {}) {
  return withModels(TEXT_MODELS, async (model) => {
    const send = (generationConfig) =>
      request(`models/${model}:generateContent`, key, { body: { contents: [{ role: "user", parts }], generationConfig } });
    try {
      return readJson(await send({ responseFormat: { text: { mimeType: "APPLICATION_JSON", schema } } }));
    } catch (e) {
      if (e.status !== 400 || badKey(e)) throw e;
      return readJson(await send({ responseMimeType: "application/json", responseJsonSchema: schema }));
    }
  }, hooks);
}

export async function createVoice(key, sourceWav, consentWav) {
  const audio = (data) => ({ mime_type: "audio/wav", data });
  let out;
  try {
    out = await request("voices", key, { body: { store: true, voice: {
      model: VOICE_MODELS[0], type: "replicated", display_name: "Recap Studio voice",
      replicated: { source_audio: audio(sourceWav), consent_audio: audio(consentWav) } } } });
  } catch (e) {
    if (e.status === 0 || badKey(e)) throw e;
    throw new GeminiError(`Google didn't create the voice: ${e.message} Record both clips again in a quiet room. ` +
      "If it keeps failing, your account or country may not allow voice copying yet; pick a Google narrator instead.");
  }
  const id = out.id || out.voice?.id || out.name?.replace(/^voices\//, "");
  if (!id) throw new GeminiError("Google didn't return a voice. Please try again.");
  return id;
}

export const deleteVoice = (key, id) => request(`voices/${encodeURIComponent(id)}`, key, { method: "DELETE" });

// Returns raw audio bytes (WAV or headerless PCM) for the text, spoken by `voice`.
export function speak(key, text, voice, style, hooks = {}) {
  return withModels(VOICE_MODELS, async (model) => {
    const send = (voiceConfig) => request(`models/${model}:generateContent`, key, { body: {
      contents: [{ role: "user", parts: [{ text, speech_metadata: { style } }] }],
      generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig } } } });
    let data;
    try {
      data = await send({ voice });
    } catch (e) {
      if (e.status !== 400 || badKey(e) || voice.startsWith("voice_")) throw e;
      data = await send({ prebuiltVoiceConfig: { voiceName: voice } });
    }
    const part = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData);
    if (!part) throw new GeminiError("Google sent no sound for part of the script.", { retry: true });
    return fromBase64(part.inlineData.data);
  }, hooks);
}

export const speechKey = async (voice, style, text) => `tts:${await sha256(JSON.stringify([voice, style, text]))}`;
