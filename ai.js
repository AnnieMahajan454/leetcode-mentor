// One entry point for every model call, so the UI doesn't care which model answers.
//   gemini: Gemini API with the user's free key (streaming, tool calling, structured output)
//   custom: your own OpenAI-compatible API (server/ in this repo, llama.cpp or Ollama) running an open model
//   nano:   Chrome's on-device Gemini Nano (free, offline, private; no tools)
//   auto:   Gemini when a key is saved, else your own API when one is set, else on-device
import { streamChat, generateJson, DEFAULT_MODEL } from "./gemini.js";
import { nanoStreamChat, nanoGenerateJson } from "./nano.js";
import { openaiStreamChat, openaiGenerateJson } from "./openai.js";

export function resolveProvider(settings) {
  const p = settings.provider || "auto";
  if (p === "gemini" || p === "nano" || p === "custom") return p;
  if (settings.apiKey) return "gemini";
  return settings.customUrl ? "custom" : "nano";
}

export const providerLabel = (settings) => {
  const p = resolveProvider(settings);
  if (p === "nano") return "On-device (Gemini Nano)";
  if (p === "custom") return `Your API (${settings.customUrl || "no URL"})`;
  return settings.model || DEFAULT_MODEL;
};

// Whether a request needs the user to finish setup first.
export const needsKey = (settings) => {
  const p = resolveProvider(settings);
  return (p === "gemini" && !settings.apiKey) || (p === "custom" && !settings.customUrl);
};

// Tools (reading past submissions) need function calling: Gemini, or your own API with a tool-capable model.
export const supportsTools = (settings) => ["gemini", "custom"].includes(resolveProvider(settings));

export function chat({ settings, system, history, onText, signal, tools, runTool, onProgress }) {
  const p = resolveProvider(settings);
  if (p === "nano") return nanoStreamChat({ system, history, onText, signal, onProgress });
  if (p === "custom") return openaiStreamChat({ baseUrl: settings.customUrl, apiKey: settings.customKey, system, history, onText, signal, tools, runTool });
  return streamChat({ apiKey: settings.apiKey, model: settings.model || DEFAULT_MODEL, system, history, onText, signal, tools, runTool });
}

export function json({ settings, system, prompt, schema, signal, onProgress }) {
  const p = resolveProvider(settings);
  if (p === "nano") return nanoGenerateJson({ system, prompt, schema, signal, onProgress });
  if (p === "custom") return openaiGenerateJson({ baseUrl: settings.customUrl, apiKey: settings.customKey, system, prompt, schema, signal });
  return generateJson({ apiKey: settings.apiKey, model: settings.model || DEFAULT_MODEL, system, prompt, schema, signal });
}
