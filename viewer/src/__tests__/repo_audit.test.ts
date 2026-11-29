import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFullYokohamaCamera } from "@small-yokohama/core";
import { fetchLiveJson, LIVE_REQUEST_TIMEOUT_MS } from "../data/liveFetch.js";
import { classifyPlaneMesh, resolvePlanesForFrame } from "../data/planeFeed.js";
import { releaseAssetUrl, releaseLocationFromPointer } from "../data/releaseAsset.js";
import { SurfaceIdTiles } from "../data/surfaceIdTiles.js";
import { AmbientTrafficSimulator, type AmbientTrafficBundle } from "../data/trafficFeed.js";
import { fetchYokohamaWeather } from "../data/weatherFeed.js";
import { resolveLiveEndpoint } from "../state.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("release asset versioning", () => {
  const pointer = { releaseId: "full-yokohama-v1", manifestPath: "", updatedAt: "" };

  it("stamps deployed files with the content hash and leaves local builds alone", () => {
    const deployed = releaseLocationFromPointer({ ...pointer, assetVersion: "abc123" });
    expect(releaseAssetUrl(deployed, "depth/tile_0_0.png")).toBe(
      "./releases/full-yokohama-v1/depth/tile_0_0.png?v=abc123",
    );
    const local = releaseLocationFromPointer(pointer);
    expect(releaseAssetUrl(local, "camera.json")).toBe("./releases/full-yokohama-v1/camera.json");
  });

  it("only lets hashed release URLs be cached forever", () => {
    const script = readFileSync(
      resolve(__dirname, "../../../tools/prepare-vercel-deploy.mjs"),
      "utf8",
    );
    const releaseRule = script.slice(script.indexOf('source: "/releases/full-yokohama-v1/(.*)"'));
    expect(releaseRule.slice(0, 200)).toContain('has: [{ type: "query", key: "v" }]');
  });
});

describe("live requests", () => {
  it("gives up on a feed that never answers", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, { signal }: RequestInit) =>
          new Promise((_, reject) =>
            signal!.addEventListener("abort", () => reject(signal!.reason), { once: true }),
          ),
      ),
    );
    const result = fetchLiveJson("/api/buses");
    await vi.advanceTimersByTimeAsync(LIVE_REQUEST_TIMEOUT_MS);
    await expect(result).resolves.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("asks Open-Meteo directly when the weather function reports its source is down", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ ok: false, weatherCode: 0, tempC: null }))
      .mockResolvedValueOnce(
        Response.json({ current: { temperature_2m: 2, weather_code: 73, precipitation: 0.4 } }),
      );
    vi.stubGlobal("fetch", fetch);
    // snow is neither rain nor a clear sky
    await expect(fetchYokohamaWeather()).resolves.toMatchObject({
      tempC: 2,
      rainIntensity: 0,
      labelEn: "snowing",
    });
  });

  it("keeps the server and browser weather wording in step", async () => {
    // Vercel runs api/ as CommonJS, while this package is ESM
    const mod = { exports: {} as (req: unknown, res: unknown) => Promise<void> };
    const source = readFileSync(resolve(__dirname, "../../../api/weather.js"), "utf8");
    new Function("module", "require", source)(mod, createRequire(import.meta.url));
    const handler = mod.exports;
    for (const code of [0, 2, 45, 61, 65, 73, 86, 95]) {
      const current = { temperature_2m: 10, weather_code: code, precipitation: code === 73 ? 1 : 0, wind_speed_10m: 4 };
      vi.stubGlobal("fetch", vi.fn(async () => Response.json({ current })));
      let body = "";
      await handler({}, { setHeader() {}, end: (text: string) => (body = text) });
      const server = JSON.parse(body);
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) =>
          url === "/api/weather" ? new Response(null, { status: 404 }) : Response.json({ current }),
        ),
      );
      const browser = (await fetchYokohamaWeather())!;
      const pick = ({ condition, labelJa, labelEn, rainIntensity }: typeof browser) => ({
        condition,
        labelJa,
        labelEn,
        rainIntensity,
      });
      expect(pick(server)).toEqual(pick(browser));
    }
  });

  it("does not let a shared link point the public site at another host", () => {
    const site = "https://small-yokohama.vercel.app/";
    expect(resolveLiveEndpoint(null, site)).toBe("/api/buses");
    expect(resolveLiveEndpoint("https://evil.example/x.json", site)).toBe("/api/buses");
    expect(resolveLiveEndpoint("//evil.example/x.json", site)).toBe("/api/buses");
    expect(resolveLiveEndpoint("javascript:alert(1)", site)).toBe("/api/buses");
    expect(resolveLiveEndpoint("http://127.0.0.1:8787/snapshot.json", site)).toBe("/api/buses");
    expect(resolveLiveEndpoint("/snapshot.json", site)).toBe(`${site}snapshot.json`);
    expect(
      resolveLiveEndpoint("http://127.0.0.1:8787/snapshot.json", "http://localhost:5173/"),
    ).toBe("http://127.0.0.1:8787/snapshot.json");
  });
});

describe("ambient traffic", () => {
  it("does not replay a long absence car by car", () => {
    const bundle: AmbientTrafficBundle = {
      schemaVersion: "2.0.0",
      edges: [
        {
          oneway: true, lanes: 1, hwRank: 3, elevM: 2, speedMps: 10, totalDistM: 400,
          minPx: 0, maxPx: 10, minPy: 0, maxPy: 10, entryBearing: 90, exitBearing: 90,
          cars: 1, endSig: [0, 0, 0, 0], next: [0],
          pts: [139.63, 35.45, 0, 139.6344, 35.45, 400],
        },
      ],
    };
    const sim = new AmbientTrafficSimulator(bundle);
    const step = vi.spyOn(sim as unknown as { stepSingle: () => void }, "stepSingle");
    sim.advanceTo(1);
    step.mockClear();
    sim.advanceTo(3601);
    expect(step.mock.calls.length).toBeLessThanOrEqual(21);
    step.mockClear();
    sim.advanceTo(3601.016);
    expect(step).toHaveBeenCalledTimes(1);
  });
});

describe("aircraft", () => {
  it("flies scheduled aircraft at the speed on their card", () => {
    // averaged over many short steps, skipping the jump where a leg starts again
    const t0 = Date.parse("2026-11-29T03:00:00Z");
    for (let i = 0; i < 3; i++) {
      const speeds: number[] = [];
      for (let s = 0; s < 120; s++) {
        const a = resolvePlanesForFrame(null, s, t0 + s * 1000)[i]!;
        const b = resolvePlanesForFrame(null, s + 1, t0 + (s + 1) * 1000)[i]!;
        const kt =
          Math.hypot((b.lon - a.lon) * 90700, (b.lat - a.lat) * 111320) / 0.514444;
        if (kt < 1000) speeds.push(kt / a.groundSpeedKt);
      }
      const mean = speeds.reduce((x, y) => x + y, 0) / speeds.length;
      expect(mean).toBeGreaterThan(0.95);
      expect(mean).toBeLessThan(1.05);
    }
  });

  it("tells helicopters from jets with similar type codes", () => {
    for (const t of ["MD90", "H25B", "B789", "A321", "E75L"]) {
      expect(classifyPlaneMesh(t)).not.toBe("heli");
    }
    for (const t of ["EC35", "AS50", "A109", "A139", "H145", "EXPL", "B429", "S76", "UH60"]) {
      expect(classifyPlaneMesh(t)).toBe("heli");
    }
  });
});

describe("building lookup tiles", () => {
  const camera = createFullYokohamaCamera();
  const { tileSizePx, scale = 1, cols } = camera.dataTileGrid;
  const centre = (col: number) => ((col + 0.5) * tileSizePx) / scale;
  const tile = (id: number) => {
    const rgba = new Uint8ClampedArray(tileSizePx * tileSizePx * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba.set([(id >> 16) & 255, (id >> 8) & 255, id & 255, 255], i);
    }
    return { width: tileSizePx, height: tileSizePx, rgba };
  };

  it("decodes a tile once on demand, keeps only a few, and ignores points off the map", async () => {
    const load = vi.fn(async (col: number) => tile(1000 + col));
    const tiles = new SurfaceIdTiles(camera, load);
    expect(tiles.idAt(centre(0), 10)).toBeNull();
    expect(tiles.isReady(centre(0), 10)).toBe(false);
    await Promise.all([tiles.ensure(centre(0), 10), tiles.ensure(centre(0), 10)]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(tiles.idAt(centre(0), 10)).toBe(1000);
    for (let col = 1; col < Math.min(cols, 8); col++) await tiles.ensure(centre(col), 10);
    expect(tiles.isReady(centre(0), 10)).toBe(false);
    expect(tiles.isReady(-5, 10)).toBe(true);
    expect(tiles.idAt(-5, 10)).toBeNull();
  });

  it("retries a tile that failed to load", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const load = vi
      .fn(async () => tile(7))
      .mockRejectedValueOnce(new Error("offline"));
    const tiles = new SurfaceIdTiles(camera, load);
    await tiles.ensure(centre(0), 10);
    expect(tiles.idAt(centre(0), 10)).toBeNull();
    await tiles.ensure(centre(0), 10);
    expect(tiles.idAt(centre(0), 10)).toBe(7);
  });
});
