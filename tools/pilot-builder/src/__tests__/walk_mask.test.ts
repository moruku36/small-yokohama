import { describe, expect, it } from "vitest";
import { resizeRgbaArea } from "../png.js";

type Reject = (px: number, py: number, deck?: boolean) => string;
interface WalkMaskModule {
  carriagewayWidthM(highway: string, lanes: number, widthTag: number, oneway: boolean): number;
  buildWalkMask(p: Record<string, unknown>): { reject: Reject };
}
// plain .mjs tool without type declarations: load it untyped
const modPath: string = "../../../pedestrian-walk-mask.mjs";
const { buildWalkMask, carriagewayWidthM } = (await import(modPath)) as WalkMaskModule;

// A 400x400 px top-down test camera: 0.5 m/px, data grid at half resolution (1 m cells).
// "lon/lat" are plain metres east/north of the centre, so streets encode metres x 1e6.
const cam = { imageWidthPx: 400, imageHeightPx: 400, metersPerPixel: 0.5, dataTileGrid: { scale: 0.5 } };
const toPx = (x: number, y: number) => ({ px: 200 + x / 0.5, py: 200 - y / 0.5 });
const enc = (pts: number[][]) => pts.flatMap(([x, y]) => [Math.round(x! * 1e6), Math.round(y! * 1e6)]);
const GROUND = 2;
const BUILDING = 4;

function mask({
  carriageways = [] as number[][],
  walkways = [] as number[][][],
  buildingBelowY = -Infinity,
  lumaAt = null as ((px: number, py: number) => number) | null,
} = {}) {
  return buildWalkMask({
    cam,
    wgs84ToLocal: (lon: number, lat: number, z: number) => [lon, lat, z],
    localToImage: (loc: number[]) => toPx(loc[0]!, loc[1]!),
    // ground everywhere, buildings south of `buildingBelowY` metres
    sampleKind: (_px: number, py: number) => ((200 - py) * 0.5 < buildingBelowY ? BUILDING : GROUND),
    streets: { origin: [0, 0], highways: ["primary"], carriageways, avoid: [] },
    walkable: { origin: [0, 0], ways: walkways.map(enc), areas: [] },
    railWays: [],
    nodes: {},
    lumaAt,
  }).reject;
}
const at = (reject: Reject, x: number, y: number) => {
  const p = toPx(x, y);
  return reject(p.px, p.py);
};

describe("carriagewayWidthM", () => {
  it("prefers the width tag, then the lane count, then the road class", () => {
    expect(carriagewayWidthM("primary", 4, 18, false)).toBe(18);
    expect(carriagewayWidthM("primary", 2, 0, true)).toBeCloseTo(6.8);
    expect(carriagewayWidthM("secondary", 0, 0, false)).toBe(10);
    expect(carriagewayWidthM("primary", 0, 0, true)).toBe(6.5);
    expect(carriagewayWidthM("trunk_link", 0, 0, false)).toBe(4.5);
  });
});

describe("pedestrian walk mask", () => {
  // two-way primary along y = 0: 13 m wide, kerbs at y = +-6.5 m
  const road = [0, 0, 0, 0, 0, 0, ...enc([[-90, 0], [90, 0]])];

  it("keeps people off the carriageway and on the sidewalk next to it", () => {
    const reject = mask({ carriageways: [road] });
    expect(at(reject, 0, 0)).toBe("carriageway");
    expect(at(reject, 0, 5)).toBe("carriageway");
    expect(at(reject, 0, 8.5)).toBe("");
    expect(at(reject, 0, -8.5)).toBe("");
    expect(at(reject, 0, 30)).toBe("not a sidewalk or walkway");
  });

  it("admits mapped footways away from any street", () => {
    const reject = mask({ walkways: [[[-60, 40], [60, 40]]] });
    expect(at(reject, 0, 40)).toBe("");
    expect(at(reject, 0, 55)).toBe("not a sidewalk or walkway");
  });

  it("rejects buildings and ground hard against their walls", () => {
    const reject = mask({ carriageways: [road], buildingBelowY: -9 });
    expect(at(reject, 0, -20)).toBe("building");
    expect(at(reject, 0, -8.2)).toBe("against a wall");
  });

  it("rejects the median between the two halves of a dual carriageway", () => {
    // one-way halves at y = +-6: 6.5 m wide each, leaving a 5.5 m strip in the middle
    const north = [0, 0, 0, 1, 0, 0, ...enc([[-90, 6], [90, 6]])];
    const south = [0, 0, 0, 1, 0, 0, ...enc([[90, -6], [-90, -6]])];
    const reject = mask({ carriageways: [north, south] });
    expect(at(reject, 0, 0)).toBe("median strip");
    expect(at(reject, 0, 10.5)).toBe("");
  });

  it("reads the drawing: no person on an outline or inside a roof ringed by one", () => {
    const roof = toPx(0, 40);
    const lumaAt = (px: number, py: number) => {
      // a 40x40 px roof outline 2 px thick, centred on the footway
      const dx = Math.abs(px - roof.px);
      const dy = Math.abs(py - roof.py);
      const onRing = Math.max(dx, dy) >= 18 && Math.max(dx, dy) < 20;
      return onRing ? 30 : 200;
    };
    const reject = mask({ walkways: [[[-60, 40], [60, 40]]], lumaAt });
    expect(at(reject, 0, 40)).toBe("inside a painted roof");
    expect(at(reject, 9.5, 40)).toBe("painted outline");
    expect(at(reject, 30, 40)).toBe("");
  });
});

describe("resizeRgbaArea", () => {
  it("averages every source pixel a destination pixel covers", () => {
    // 4x2 -> 2x1: each output pixel is the mean of a 2x2 block
    const src = new Uint8Array([
      0, 0, 0, 255, 100, 0, 0, 255, 200, 200, 200, 255, 0, 0, 0, 255,
      100, 0, 0, 255, 200, 0, 0, 255, 200, 200, 200, 255, 0, 0, 0, 255,
    ]);
    const out = resizeRgbaArea(src, 4, 2, 2, 1);
    expect(Array.from(out)).toEqual([100, 0, 0, 255, 100, 100, 100, 255]);
  });
});
