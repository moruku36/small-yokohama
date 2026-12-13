const MAX_EVENT_BYTES = 2048;

const ALLOWED_EVENTS = new Set([
  "map_open",
  "quiz_zoom_out",
  "quiz_next",
  "quiz_share",
  "explore_tap",
]);

const ALLOWED_QUIZ_SLUGS = new Set([
  "none",
  "circle-walk",
  "red-brick",
  "osanbashi",
  "yokohama-stadium",
  "nippon-maru",
  "hikawa-maru",
  "hammerhead",
]);
const ALLOWED_TARGET_KINDS = new Set([
  "landmark",
  "poi",
  "feature",
  "vehicle",
  "train",
  "portcall",
  "plane",
  "aircabin",
  "ridealong",
]);

const SID_RE = /^[a-zA-Z0-9_-]{6,32}$/;
const TAG_RE = /^[a-zA-Z0-9_-]{1,48}$/;

function cleanTag(val, fallback) {
  if (typeof val !== "string") return fallback;
  const trimmed = val.trim();
  return TAG_RE.test(trimmed) ? trimmed : fallback;
}

function parseAndValidateEvent(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const event = typeof raw.event === "string" ? raw.event.trim() : "";
  if (!ALLOWED_EVENTS.has(event)) {
    return null;
  }
  const sid = typeof raw.sid === "string" ? raw.sid.trim() : "";
  if (!SID_RE.test(sid)) {
    return null;
  }

  const quizRaw = typeof raw.quiz === "string" ? raw.quiz.trim().toLowerCase() : "none";
  const quiz = ALLOWED_QUIZ_SLUGS.has(quizRaw) ? quizRaw : "none";
  const src = cleanTag(raw.src, "direct");
  const post = cleanTag(raw.post, "default");
  const lang = raw.lang === "ja" ? "ja" : "en";
  const vp = raw.vp === "mobile" ? "mobile" : "desktop";

  const out = { event, sid, quiz, src, post, lang, vp };
  if (event === "explore_tap") {
    const tk = typeof raw.targetKind === "string" ? raw.targetKind.trim() : "";
    if (!ALLOWED_TARGET_KINDS.has(tk)) {
      return null;
    }
    out.targetKind = tk;
    out.firstExplore = Boolean(raw.firstExplore);
  }
  return out;
}

async function readRequestPayload(req) {
  if (req && req.body !== undefined && req.body !== null) {
    if (typeof req.body === "string") {
      if (Buffer.byteLength(req.body, "utf8") > MAX_EVENT_BYTES) {
        return { tooLarge: true, parsed: null };
      }
      return { tooLarge: false, parsed: JSON.parse(req.body) };
    }
    if (Buffer.isBuffer(req.body)) {
      if (req.body.length > MAX_EVENT_BYTES) {
        return { tooLarge: true, parsed: null };
      }
      return { tooLarge: false, parsed: JSON.parse(req.body.toString("utf8")) };
    }
    if (typeof req.body === "object") {
      const len = Buffer.byteLength(JSON.stringify(req.body), "utf8");
      if (len > MAX_EVENT_BYTES) {
        return { tooLarge: true, parsed: null };
      }
      return { tooLarge: false, parsed: req.body };
    }
  }

  if (req && typeof req[Symbol.asyncIterator] === "function") {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > MAX_EVENT_BYTES) {
        return { tooLarge: true, parsed: null };
      }
      chunks.push(buf);
    }
    const text = Buffer.concat(chunks).toString("utf8").trim();
    if (!text) return { tooLarge: false, parsed: null };
    return { tooLarge: false, parsed: JSON.parse(text) };
  }

  return { tooLarge: false, parsed: null };
}

async function handler(req, res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");

  if (!req || req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.statusCode = 405;
    res.end(JSON.stringify({ error: "Method Not Allowed" }));
    return;
  }

  let bodyResult;
  try {
    bodyResult = await readRequestPayload(req);
  } catch {
    res.statusCode = 400;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "Invalid JSON" }));
    return;
  }

  if (bodyResult.tooLarge) {
    res.statusCode = 413;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "Payload Too Large" }));
    return;
  }

  const clean = parseAndValidateEvent(bodyResult.parsed);
  if (!clean) {
    res.statusCode = 400;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "Invalid event payload" }));
    return;
  }

  console.log(JSON.stringify({ tag: "sy_evt", ts: new Date().toISOString(), ...clean }));
  res.statusCode = 204;
  res.end("");
}

handler.parseAndValidateEvent = parseAndValidateEvent;
handler.MAX_EVENT_BYTES = MAX_EVENT_BYTES;
module.exports = handler;
