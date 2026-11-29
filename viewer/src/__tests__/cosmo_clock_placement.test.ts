import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createFullYokohamaCamera, wgs84ToLocal } from "@small-yokohama/core";
import { COSMO_CLOCK_ORIGIN } from "../data/cosmoClock.js";

describe("Cosmo Clock 21 placement", () => {
  it("keeps its whole base clear of every road", () => {
    const cam = createFullYokohamaCamera();
    const net = JSON.parse(
      readFileSync(resolve(__dirname, "../../../data/yokohama-osm-network.json"), "utf8"),
    ) as { nodes: Record<string, [number, number]>; roadWays: Array<{ nodes: number[] }> };
    const o = wgs84ToLocal(cam, COSMO_CLOCK_ORIGIN.lon, COSMO_CLOCK_ORIGIN.lat, 0);
    const heading = (COSMO_CLOCK_ORIGIN.faceNormalAzimuthDeg * Math.PI) / 180;
    const [halfW, halfD] = COSMO_CLOCK_ORIGIN.baseHalfM;
    let nearestM = Infinity;
    for (const way of net.roadWays) {
      for (let i = 0; i + 1 < way.nodes.length; i++) {
        const a = net.nodes[String(way.nodes[i])];
        const b = net.nodes[String(way.nodes[i + 1])];
        if (!a || !b || Math.hypot(a[0] - COSMO_CLOCK_ORIGIN.lon, a[1] - COSMO_CLOCK_ORIGIN.lat) > 0.01) continue;
        const p = wgs84ToLocal(cam, a[0], a[1], 0);
        const q = wgs84ToLocal(cam, b[0], b[1], 0);
        for (let t = 0; t <= 50; t++) {
          const e = p[0] + ((q[0] - p[0]) * t) / 50 - o[0];
          const n = p[1] + ((q[1] - p[1]) * t) / 50 - o[1];
          const x = e * Math.cos(heading) - n * Math.sin(heading);
          const y = e * Math.sin(heading) + n * Math.cos(heading);
          nearestM = Math.min(
            nearestM,
            Math.hypot(Math.max(0, Math.abs(x) - halfW), Math.max(0, Math.abs(y) - halfD)),
          );
        }
      }
    }
    // half of Kokusai Odori's two lanes plus its sidewalk
    expect(nearestM).toBeGreaterThan(8.5);
  });

  it("faces the camera side and keeps the wheel's plane square to its face", () => {
    const { faceNormalAzimuthDeg, planeAzimuthDeg } = COSMO_CLOCK_ORIGIN;
    expect(Math.abs(faceNormalAzimuthDeg - 45)).toBeLessThan(45); // the camera looks from the north-east
    expect((planeAzimuthDeg + 90) % 360).toBe(faceNormalAzimuthDeg);
  });
});
