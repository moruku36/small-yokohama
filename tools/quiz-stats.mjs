import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_PROJECT = "prj_wHg5KlhwvlNIB8pk0TRCYBy4OtSA";
const DEFAULT_SCOPE = "moruku36s-projects";

export function extractSyEventsFromLogs(lines) {
  const events = [];
  for (const rawLine of lines) {
    const line = typeof rawLine === "string" ? rawLine.trim() : "";
    if (!line || !line.includes("sy_evt")) continue;
    try {
      const obj = JSON.parse(line);
      if (obj && obj.tag === "sy_evt" && typeof obj.event === "string" && typeof obj.sid === "string") {
        events.push(obj);
        continue;
      }
      const msg = typeof obj?.message === "string" ? obj.message : typeof obj?.text === "string" ? obj.text : "";
      const idx = msg.indexOf("{");
      if (idx >= 0) {
        const inner = JSON.parse(msg.slice(idx));
        if (inner && inner.tag === "sy_evt" && typeof inner.event === "string" && typeof inner.sid === "string") {
          events.push(inner);
        }
      }
    } catch {
      const idx = line.indexOf('{"tag":"sy_evt"');
      if (idx >= 0) {
        try {
          const inner = JSON.parse(line.slice(idx));
          if (inner && inner.tag === "sy_evt" && typeof inner.event === "string" && typeof inner.sid === "string") {
            events.push(inner);
          }
        } catch {
          // ignore malformed fragment
        }
      }
    }
  }
  return events;
}

export function aggregateQuizEvents(events) {
  const buckets = new Map();

  const ensureBucket = (key, quiz, src, post) => {
    let b = buckets.get(key);
    if (!b) {
      b = {
        quiz,
        src,
        post,
        openSids: new Set(),
        exploreSids: new Set(),
        zoomOutSids: new Set(),
        nextSids: new Set(),
        shareSids: new Set(),
        targets: {},
      };
      buckets.set(key, b);
    }
    return b;
  };

  for (const evt of events) {
    if (!evt || typeof evt.sid !== "string" || typeof evt.event !== "string") continue;
    const quiz = evt.quiz || "none";
    const src = evt.src || "direct";
    const post = evt.post || "default";
    const key = `${quiz}|${src}|${post}`;
    const b = ensureBucket(key, quiz, src, post);

    if (evt.event === "map_open") b.openSids.add(evt.sid);
    else if (evt.event === "explore_tap") {
      b.exploreSids.add(evt.sid);
      if (evt.targetKind) {
        b.targets[evt.targetKind] = (b.targets[evt.targetKind] ?? 0) + 1;
      }
    } else if (evt.event === "quiz_zoom_out") b.zoomOutSids.add(evt.sid);
    else if (evt.event === "quiz_next") b.nextSids.add(evt.sid);
    else if (evt.event === "quiz_share") b.shareSids.add(evt.sid);
  }

  const rows = [];
  for (const b of buckets.values()) {
    const opens = b.openSids.size;
    const explored = b.exploreSids.size;
    rows.push({
      quiz: b.quiz,
      src: b.src,
      post: b.post,
      opens,
      explored,
      exploreRatePct: opens > 0 ? Math.round((explored / opens) * 1000) / 10 : 0,
      zoomOuts: b.zoomOutSids.size,
      nextQuizzes: b.nextSids.size,
      shares: b.shareSids.size,
      targets: b.targets,
    });
  }

  rows.sort((a, b) => b.opens - a.opens || a.quiz.localeCompare(b.quiz) || a.post.localeCompare(b.post));
  return rows;
}

function formatSummaryTable(rows) {
  if (rows.length === 0) {
    return "No quiz / exploration events (`sy_evt`) found in the requested window.";
  }
  const lines = [
    "| Quiz | Source | Post | Opens | Explored | Tap Rate | Zoom-out | Next Q | Share | Targets |",
    "|---|---|---|---:|---:|---:|---:|---:|---:|---|",
  ];
  for (const r of rows) {
    const targetSummary = Object.entries(r.targets)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${k}:${v}`)
      .join(", ");
    lines.push(
      `| ${r.quiz} | ${r.src} | ${r.post} | ${r.opens} | ${r.explored} | ${r.exploreRatePct}% | ${r.zoomOuts} | ${r.nextQuizzes} | ${r.shares} | ${targetSummary || "-"} |`,
    );
  }
  return lines.join("\n");
}

function main() {
  const args = process.argv.slice(2);
  let filePath = null;
  let since = "7d";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--file" && args[i + 1]) filePath = args[++i];
    else if (args[i] === "--since" && args[i + 1]) since = args[++i];
  }

  let rawText = "";
  if (filePath) {
    rawText = readFileSync(resolve(filePath), "utf8");
  } else {
    const npxBin = process.platform === "win32" ? "npx.cmd" : "npx";
    const res = spawnSync(
      npxBin,
      [
        "--yes",
        "vercel",
        "logs",
        "--project",
        DEFAULT_PROJECT,
        "--scope",
        DEFAULT_SCOPE,
        "--environment",
        "production",
        "--since",
        since,
        "--query",
        "sy_evt",
        "--limit",
        "500",
        "--json",
      ],
      { encoding: "utf8", shell: process.platform === "win32" },
    );
    if (res.status !== 0) {
      console.error(res.stderr || `Failed to query Vercel logs (exit ${res.status})`);
      process.exit(res.status ?? 1);
    }
    rawText = res.stdout || "";
  }

  const events = extractSyEventsFromLogs(rawText.split(/\r?\n/));
  const rows = aggregateQuizEvents(events);
  console.log(formatSummaryTable(rows));
}

const isEntry =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isEntry) {
  main();
}
