import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { classify } from "./mock-ai.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));
const MODEL_TIMEOUT_MS = 300;
const TOPICS = new Set(["delivery", "pricing", "other"]);

function json(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(body));
}

function manualReview() {
  return { status: "manual_review", topic: null, draft: null };
}

function parseText(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  if (typeof data.text !== "string" || data.text.trim() === "") return null;

  return data.text;
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);

  return Buffer.concat(chunks).toString("utf8");
}

async function classifyWithLimit(text) {
  const signal = AbortSignal.timeout(MODEL_TIMEOUT_MS);
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ ok: false }), MODEL_TIMEOUT_MS);
  });
  const pending = classify(text, { signal }).then(
    (value) => ({ ok: true, value }),
    () => ({ ok: false }),
  );
  try {
    const outcome = await Promise.race([pending, timeout]);
    if (!outcome.ok) throw new Error("model_failed");

    return outcome.value;
  } finally {
    clearTimeout(timer);
  }
}

function toReady(raw) {
  let result;
  try {
    result = JSON.parse(raw);
  } catch {
    return manualReview();
  }
  const topic = result?.topic;
  const draft = result?.draft;
  if (!TOPICS.has(topic) || typeof draft !== "string" || draft.trim() === "") {
    return manualReview();
  }

  return { status: "ready", topic, draft };
}

async function handleTriage(request, response) {
  const text = parseText(await readBody(request));
  if (text === null) return json(response, 400, { status: "invalid_input" });
  try {
    return json(response, 200, toReady(await classifyWithLimit(text)));
  } catch {
    return json(response, 200, manualReview());
  }
}

export function createApp() {
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
      return;
    }
    if (request.method !== "POST" || request.url !== "/api/triage") {
      return json(response, 404, { status: "not_found" });
    }
    try {
      await handleTriage(request, response);
    } catch {
      json(response, 500, { status: "server_error" });
    }
  });
}

const entry = process.argv[1];
const isMain =
  Boolean(entry) && import.meta.url === pathToFileURL(path.resolve(entry)).href;

if (isMain) {
  createApp().listen(Number(process.env.PORT || 3000), "127.0.0.1");
}
