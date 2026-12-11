import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFullYokohamaCamera, type Landmark } from "@small-yokohama/core";
import { parseQuizAttribution } from "../data/analytics.js";
import {
  QUIZ_SPOTS,
  buildQuizShareUrl,
  findQuizSpot,
  getNextQuizSpot,
} from "../data/quizSpots.js";
import { createInitialViewerState } from "../state.js";
import { cameraViewToGeoView } from "../viewer/geoView.js";

function loadCommonJs<T>(relPath: string): T {
  const absPath = path.resolve(__dirname, relPath);
  const code = fs.readFileSync(absPath, "utf8");
  const mod = { exports: {} as T };
  const cjsRequire = createRequire(absPath);
  new Function("exports", "require", "module", "__filename", "__dirname", code)(
    mod.exports,
    cjsRequire,
    mod,
    absPath,
    path.dirname(absPath),
  );
  return mod.exports;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Yokohama quiz catalog, cropped assets, and initial framing", () => {
  const cam = createFullYokohamaCamera();
  const rawLandmarks = JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, "../../public/releases/full-yokohama-v1/landmarks.json"),
      "utf8",
    ),
  ) as { landmarks: Landmark[] };

  it("matches all 3 quiz spots to real landmarks and verified SNS/OGP image files", () => {
    expect(QUIZ_SPOTS.map((q) => q.slug)).toEqual(["circle-walk", "red-brick", "osanbashi"]);

    const snsFiles = [
      "q1-circle-walk.png",
      "q2-red-brick.png",
      "q3-osanbashi.png",
    ];
    for (let i = 0; i < QUIZ_SPOTS.length; i++) {
      const q = QUIZ_SPOTS[i]!;
      const lm = rawLandmarks.landmarks.find((l) => l.id === q.landmarkId);
      expect(lm, `Missing landmark ${q.landmarkId}`).toBeDefined();

      const ogFile = path.resolve(__dirname, "../../public", q.ogImagePath.replace(/^\/+/, ""));
      expect(fs.existsSync(ogFile), `Missing OGP image ${ogFile}`).toBe(true);
      expect(fs.statSync(ogFile).size).toBeGreaterThan(10_000);

      const snsFile = path.resolve(__dirname, "../../../docs/sns-quiz", snsFiles[i]!);
      expect(fs.existsSync(snsFile), `Missing SNS image ${snsFile}`).toBe(true);
      expect(fs.statSync(snsFile).size).toBeGreaterThan(20_000);
    }

    expect(getNextQuizSpot("circle-walk").slug).toBe("red-brick");
    expect(getNextQuizSpot("red-brick").slug).toBe("osanbashi");
    expect(getNextQuizSpot("osanbashi").slug).toBe("circle-walk");
    expect(findQuizSpot("unknown")).toBeNull();
    expect(
      buildQuizShareUrl("https://small-yokohama.vercel.app/", "circle-walk", {
        src: "x",
        post: "q1",
      }),
    ).toBe("https://small-yokohama.vercel.app/q/circle-walk?src=x&post=q1");
  });

  it("frames ?quiz=<slug> tightly at launch and ignores unknown quiz slugs", () => {
    const state = createInitialViewerState(cam, "?quiz=circle-walk&lang=ja", false);
    expect(state.activeQuizSlug).toBe("circle-walk");
    expect(state.lang).toBe("ja");
    const geo = cameraViewToGeoView(cam, state.cameraView);
    expect(Math.abs(geo.lat - 35.4531)).toBeLessThan(0.0005);
    expect(Math.abs(geo.lon - 139.6394)).toBeLessThan(0.0005);
    expect(Math.round(geo.metersAcross)).toBe(240);

    const unknown = createInitialViewerState(cam, "?quiz=does-not-exist", false);
    expect(unknown.activeQuizSlug).toBeNull();
  });

  it("parses attribution params safely", () => {
    expect(parseQuizAttribution("?quiz=red-brick&src=x&post=q2")).toEqual({
      quiz: "red-brick",
      src: "x",
      post: "q2",
    });
    expect(parseQuizAttribution("?quiz=bad&utm_source=line&utm_campaign=fall")).toEqual({
      quiz: "none",
      src: "line",
      post: "fall",
    });
    expect(parseQuizAttribution("?quiz=circle-walk&src=<script>&post=ok_1")).toEqual({
      quiz: "circle-walk",
      src: "direct",
      post: "ok_1",
    });
  });
});

describe("Serverless quiz OGP page, event collector, and stats aggregator", () => {
  it("serves per-spot OGP HTML without spoiling the answer and rejects invalid slugs or methods", async () => {
    const quizPage = loadCommonJs<{
      (req: unknown, res: unknown): Promise<void>;
      QUIZ_META: Record<
        string,
        { slug: string; ogImagePath: string; questionJa: string; answerJa: string }
      >;
    }>("../../../api/quiz-page.js");

    for (const q of QUIZ_SPOTS) {
      expect(quizPage.QUIZ_META[q.slug]?.ogImagePath).toBe(q.ogImagePath);
      expect(quizPage.QUIZ_META[q.slug]?.questionJa).toBe(q.questionJa);
    }

    const headers = new Map<string, string>();
    let body = "";
    const res = {
      statusCode: 0,
      setHeader(k: string, v: string) {
        headers.set(k.toLowerCase(), v);
      },
      end(s: string) {
        body = s;
      },
    };
    await quizPage({ method: "GET", url: "/q/circle-walk?src=x&post=q1" }, res);
    expect(res.statusCode).toBe(200);
    expect(headers.get("content-type")).toContain("text/html");
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(body).toContain("https://small-yokohama.vercel.app/quiz/og-circle-walk.jpg");
    expect(body).toContain("この丸い歩道橋、横浜のどこでしょう？");
    expect(body).not.toContain("新港サークルウォーク");
    expect(body).toContain('content="0;url=/?quiz=circle-walk&amp;lang=ja&amp;src=x&amp;post=q1"');
    expect(body).not.toMatch(/<script\b/i);

    headers.clear();
    body = "";
    await quizPage({ method: "GET", url: "/q/unknown" }, res);
    expect(res.statusCode).toBe(404);

    headers.clear();
    body = "";
    await quizPage({ method: "POST", url: "/q/circle-walk" }, res);
    expect(res.statusCode).toBe(405);
    expect(headers.get("allow")).toBe("GET, HEAD");
  });

  it("validates POST /api/event payloads cleanly and rejects malformed or oversized bodies", async () => {
    const eventHandler = loadCommonJs<{
      (req: unknown, res: unknown): Promise<void>;
      MAX_EVENT_BYTES: number;
    }>("../../../api/event.js");

    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const headers = new Map<string, string>();
    let body = "";
    const res = {
      statusCode: 0,
      setHeader(k: string, v: string) {
        headers.set(k.toLowerCase(), v);
      },
      end(s: string) {
        body = s;
      },
    };

    await eventHandler({ method: "GET" }, res);
    expect(res.statusCode).toBe(405);

    await eventHandler(
      {
        method: "POST",
        body: {
          event: "explore_tap",
          sid: "session_abc123",
          quiz: "circle-walk",
          src: "x",
          post: "q1",
          lang: "ja",
          vp: "mobile",
          targetKind: "vehicle",
          firstExplore: true,
        },
      },
      res,
    );
    expect(res.statusCode).toBe(204);
    expect(body).toBe("");
    expect(logSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(logSpy.mock.calls[0]![0])) as Record<string, unknown>;
    expect(logged).toMatchObject({
      tag: "sy_evt",
      event: "explore_tap",
      sid: "session_abc123",
      quiz: "circle-walk",
      src: "x",
      post: "q1",
      targetKind: "vehicle",
      firstExplore: true,
    });

    await eventHandler({ method: "POST", body: { event: "evil_event", sid: "session_abc123" } }, res);
    expect(res.statusCode).toBe(400);

    await eventHandler(
      { method: "POST", body: "x".repeat(eventHandler.MAX_EVENT_BYTES + 10) },
      res,
    );
    expect(res.statusCode).toBe(413);
  });

  it("aggregates unique opens and exploration tap rates accurately from Vercel log lines", async () => {
    const statsMod = await import("../../../tools/quiz-stats.mjs");

    const logLines = [
      JSON.stringify({
        message: JSON.stringify({
          tag: "sy_evt",
          event: "map_open",
          sid: "s100001",
          quiz: "circle-walk",
          src: "x",
          post: "q1",
        }),
      }),
      JSON.stringify({
        message: JSON.stringify({
          tag: "sy_evt",
          event: "quiz_zoom_out",
          sid: "s100001",
          quiz: "circle-walk",
          src: "x",
          post: "q1",
        }),
      }),
      JSON.stringify({
        message: JSON.stringify({
          tag: "sy_evt",
          event: "explore_tap",
          sid: "s100001",
          quiz: "circle-walk",
          src: "x",
          post: "q1",
          targetKind: "vehicle",
        }),
      }),
      JSON.stringify({
        message: JSON.stringify({
          tag: "sy_evt",
          event: "explore_tap",
          sid: "s100001",
          quiz: "circle-walk",
          src: "x",
          post: "q1",
          targetKind: "landmark",
        }),
      }),
      JSON.stringify({
        message: JSON.stringify({
          tag: "sy_evt",
          event: "map_open",
          sid: "s200002",
          quiz: "circle-walk",
          src: "x",
          post: "q1",
        }),
      }),
    ];

    const parsed = statsMod.extractSyEventsFromLogs(logLines);
    const summary = statsMod.aggregateQuizEvents(parsed);
    expect(summary).toEqual([
      {
        quiz: "circle-walk",
        src: "x",
        post: "q1",
        opens: 2,
        explored: 1,
        exploreRatePct: 50,
        zoomOuts: 1,
        nextQuizzes: 0,
        shares: 0,
        targets: { vehicle: 1, landmark: 1 },
      },
    ]);

    const deployScript = fs.readFileSync(
      path.resolve(__dirname, "../../../tools/prepare-vercel-deploy.mjs"),
      "utf8",
    );
    expect(deployScript).toContain('/q/:slug');
    expect(deployScript).toContain('/api/quiz-page?slug=:slug');
    expect(deployScript).toContain('/quiz/(.*)');
  });
});
