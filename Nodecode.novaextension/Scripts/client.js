"use strict";

const DEFAULT_API_BASE = "https://api.nodecode.ai/v1";
const DEFAULT_MODEL = "nodecode-cyber-v1";
const DEFAULT_CLI_PATH = "nodecode";
const DEFAULT_TEMPERATURE = 0.2;
const DEFAULT_MAX_TOKENS = 2048;
const MAX_CONTEXT_CHARS = 60000;

const SYSTEM_PROMPTS = {
  ask: "You are Cyber v1, a concise, accurate coding and security assistant. Answer the user's question directly using the supplied code context. Use clean Markdown.",
  security: "You are Cyber v1, a security engineer performing a focused code security audit. List concrete vulnerabilities, unsafe patterns, and exact remediations with minimal filler. If no security issue is present, say so briefly.",
  fix: "You are Cyber v1, a senior software engineer. Identify bugs or defects in the supplied code and provide a clean, minimal fix with a short explanation."
};

function isLoopbackHost(host) {
  const lower = String(host || "").toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "[::1]" || lower === "::1";
}

function normalizeApiBaseUrl(raw) {
  const value = String(raw || DEFAULT_API_BASE).trim().replace(/\/+$/, "");
  const match = value.match(/^(https?):\/\/([^\/:?#]+)(?::(\d+))?(\/[^?#]*)?$/i);
  if (!match) {
    throw new Error("Invalid API base URL. Expected an https:// URL such as https://api.nodecode.ai/v1.");
  }
  const scheme = match[1].toLowerCase();
  const host = match[2];
  if (scheme !== "https" && !isLoopbackHost(host)) {
    throw new Error("Remote Cyber v1 API base URL must use https:// (plain http:// is allowed only for localhost/127.0.0.1).");
  }
  return value;
}

function redactSecrets(text, extraSecret) {
  let out = String(text == null ? "" : text);
  if (extraSecret && String(extraSecret).length >= 6) {
    out = out.split(String(extraSecret)).join("[REDACTED]");
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9._\-+/=]{8,}/gi, "Bearer [REDACTED]");
  out = out.replace(/\b(?:nc|sk|pk)_[A-Za-z0-9_\-]{8,}\b/g, "[REDACTED]");
  out = out.replace(/\bsk-[A-Za-z0-9_\-]{12,}\b/g, "[REDACTED]");
  return out;
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, n));
}

function truncateContext(code, maxChars) {
  const limit = maxChars || MAX_CONTEXT_CHARS;
  const text = String(code || "");
  if (text.length <= limit) {
    return { text: text, truncated: false };
  }
  return {
    text: text.slice(0, limit) + "\n\n[... truncated to " + limit + " characters ...]",
    truncated: true
  };
}

function buildChatMessages(opts) {
  const mode = opts.mode && SYSTEM_PROMPTS[opts.mode] ? opts.mode : "ask";
  const systemPrompt = SYSTEM_PROMPTS[mode];
  const fileLabel = opts.filePath ? String(opts.filePath) : "untitled";
  const syntax = opts.syntax ? String(opts.syntax) : "";
  const scopeLabel = opts.isSelection ? "Selected code" : "Active file";
  const trimmed = truncateContext(opts.code || "", opts.maxContextChars);

  const userParts = [];
  if (opts.instruction && String(opts.instruction).trim()) {
    userParts.push(String(opts.instruction).trim());
  } else if (mode === "security") {
    userParts.push("Review this code for security vulnerabilities, injection risks, secret leaks, and logic bugs.");
  } else if (mode === "fix") {
    userParts.push("Identify bugs or edge-case defects in this code and suggest a clean fix.");
  }
  userParts.push(scopeLabel + " (`" + fileLabel + "`):");
  userParts.push("```" + syntax + "\n" + trimmed.text + "\n```");

  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: userParts.join("\n\n") }
  ];
}

function buildCliArgs(opts) {
  const args = [];
  const profile = opts && opts.profile ? String(opts.profile).trim() : "";
  const model = opts && opts.model ? String(opts.model).trim() : "";
  const filePath = opts && opts.filePath ? String(opts.filePath).trim() : "";
  const prompt = opts && opts.prompt ? String(opts.prompt).trim() : "";

  if (profile) {
    args.push("-p", profile);
  }
  if (opts && opts.continueSession) {
    args.push("--continue");
    return args;
  }
  if (opts && opts.versionOnly) {
    args.push("--version");
    return args;
  }
  if (model) {
    args.push("--model", model);
  }
  if (filePath) {
    args.push("@" + filePath);
  }
  if (prompt) {
    args.push("--", prompt);
  }
  return args;
}

function extractChoiceText(payload) {
  if (!payload || !Array.isArray(payload.choices) || payload.choices.length === 0) {
    throw new Error("Cyber v1 returned an empty response with no choices.");
  }
  const first = payload.choices[0];
  const content = first && first.message ? first.message.content : first && first.text;
  if (typeof content === "string" && content.trim().length > 0) {
    return content.trim();
  }
  if (Array.isArray(content)) {
    const joined = content
      .map(function (part) {
        return typeof part === "string" ? part : (part && part.text ? String(part.text) : "");
      })
      .join("")
      .trim();
    if (joined.length > 0) {
      return joined;
    }
  }
  throw new Error("Cyber v1 returned a choice without text content.");
}

async function parseJsonSafe(response) {
  const raw = await response.text();
  try {
    return { raw: raw, json: JSON.parse(raw) };
  } catch (_err) {
    return { raw: raw, json: null };
  }
}

async function requestModels(opts) {
  const fetchFn = opts.fetchFn || globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw new Error("Fetch API is unavailable in this runtime.");
  }
  const baseUrl = normalizeApiBaseUrl(opts.apiBaseUrl);
  const apiKey = opts.apiKey ? String(opts.apiKey).trim() : "";
  const headers = { Accept: "application/json" };
  if (apiKey) {
    headers.Authorization = "Bearer " + apiKey;
  }
  const started = Date.now();
  let response;
  try {
    response = await fetchFn(baseUrl + "/models", { method: "GET", headers: headers });
  } catch (err) {
    throw new Error("Connection failed: " + redactSecrets(err && err.message ? err.message : err, apiKey));
  }
  const elapsedMs = Date.now() - started;
  const parsed = await parseJsonSafe(response);
  if (!response.ok) {
    const detail = parsed.json && parsed.json.error && parsed.json.error.message
      ? parsed.json.error.message
      : parsed.raw.slice(0, 200);
    throw new Error("HTTP " + response.status + ": " + redactSecrets(detail || response.statusText || "Request failed", apiKey));
  }
  const data = parsed.json && Array.isArray(parsed.json.data) ? parsed.json.data : [];
  const models = data.map(function (m) { return m && m.id ? String(m.id) : ""; }).filter(Boolean);
  return { status: response.status, elapsedMs: elapsedMs, models: models };
}

async function requestChatCompletion(opts) {
  const fetchFn = opts.fetchFn || globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw new Error("Fetch API is unavailable in this runtime.");
  }
  const apiKey = opts.apiKey ? String(opts.apiKey).trim() : "";
  if (!apiKey) {
    throw new Error("No Cyber v1 API key configured. Run 'Set Cyber v1 API Key' or export NODECODE_API_KEY.");
  }
  const baseUrl = normalizeApiBaseUrl(opts.apiBaseUrl);
  const model = String(opts.model || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const temperature = clampNumber(opts.temperature, 0.0, 2.0, DEFAULT_TEMPERATURE);
  const maxTokens = Math.round(clampNumber(opts.maxTokens, 64, 32768, DEFAULT_MAX_TOKENS));

  const body = JSON.stringify({
    model: model,
    messages: opts.messages,
    temperature: temperature,
    max_tokens: maxTokens,
    stream: false
  });

  let response;
  try {
    response = await fetchFn(baseUrl + "/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: "Bearer " + apiKey
      },
      body: body
    });
  } catch (err) {
    throw new Error("Request failed: " + redactSecrets(err && err.message ? err.message : err, apiKey));
  }

  const parsed = await parseJsonSafe(response);
  if (!response.ok) {
    const detail = parsed.json && parsed.json.error && parsed.json.error.message
      ? parsed.json.error.message
      : parsed.raw.slice(0, 240);
    throw new Error("HTTP " + response.status + ": " + redactSecrets(detail || response.statusText || "API error", apiKey));
  }
  if (!parsed.json) {
    throw new Error("Cyber v1 returned non-JSON output.");
  }
  return {
    text: extractChoiceText(parsed.json),
    model: parsed.json.model || model,
    usage: parsed.json.usage || null
  };
}

module.exports = {
  DEFAULT_API_BASE: DEFAULT_API_BASE,
  DEFAULT_MODEL: DEFAULT_MODEL,
  DEFAULT_CLI_PATH: DEFAULT_CLI_PATH,
  DEFAULT_TEMPERATURE: DEFAULT_TEMPERATURE,
  DEFAULT_MAX_TOKENS: DEFAULT_MAX_TOKENS,
  SYSTEM_PROMPTS: SYSTEM_PROMPTS,
  normalizeApiBaseUrl: normalizeApiBaseUrl,
  redactSecrets: redactSecrets,
  clampNumber: clampNumber,
  truncateContext: truncateContext,
  buildChatMessages: buildChatMessages,
  buildCliArgs: buildCliArgs,
  extractChoiceText: extractChoiceText,
  requestModels: requestModels,
  requestChatCompletion: requestChatCompletion
};
