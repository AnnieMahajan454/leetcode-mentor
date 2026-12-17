// One entry point for every model call, so the UI doesn't care which model answers.
//   gemini: Gemini API with the user's free key (streaming, tool calling, structured output)
//   nano:   Chrome's on-device Gemini Nano (free, offline, private; no tools)
//   auto:   Gemini when a key is saved, otherwise on-device
import { streamChat, generateJson, DEFAULT_MODEL } from "./gemini.js";
import { nanoStreamChat, nanoGenerateJson } from "./nano.js";

export function resolveProvider(settings) {
  const p = settings.provider || "auto";
  if (p === "gemini" || p === "nano") return p;
  return settings.apiKey ? "gemini" : "nano";
}

export const providerLabel = (settings) =>
  resolveProvider(settings) === "nano" ? "On-device (Gemini Nano)" : settings.model || DEFAULT_MODEL;

// Whether a request needs the user to add an API key first.
export const needsKey = (settings) => resolveProvider(settings) === "gemini" && !settings.apiKey;

// Tools (reading past submissions) only exist on the Gemini API.
export const supportsTools = (settings) => resolveProvider(settings) === "gemini";

export function chat({ settings, system, history, onText, signal, tools, runTool, onProgress }) {
  if (resolveProvider(settings) === "nano") return nanoStreamChat({ system, history, onText, signal, onProgress });
  return streamChat({ apiKey: settings.apiKey, model: settings.model || DEFAULT_MODEL, system, history, onText, signal, tools, runTool });
}

export function json({ settings, system, prompt, schema, signal, onProgress }) {
  if (resolveProvider(settings) === "nano") return nanoGenerateJson({ system, prompt, schema, signal, onProgress });
  return generateJson({ apiKey: settings.apiKey, model: settings.model || DEFAULT_MODEL, system, prompt, schema, signal });
}
