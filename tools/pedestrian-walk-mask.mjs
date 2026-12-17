// Where people may stand on the drawing, on the half-resolution data grid (one cell = 2 image px).
//
// The depth/surface tiles know buildings and water everywhere, but carriageways only in the Shinko
// pilot, and a 2 m gap between two OSM buildings reads as ground although the drawing paints a roof
// over it. This mask adds what the tiles lack, from OpenStreetMap (data/yokohama-osm-streets.json,
// data/yokohama-osm-walkable.json):
//   - carriageways at their real width (width or lanes tag, else a class default),
//   - expressway and railway viaducts, with the ground under them,
//   - surface car parks, rail yards and construction sites,
//   - footways, pedestrian areas, squares and parks,
// and measures how far each cell is from a building and from a carriageway. A person may stand
// only on a sidewalk (just off a carriageway) or on mapped walkable ground, with room around them.
//
// Data and drawing still disagree in places: OSM lacks some buildings, and footprints are smaller
// than the painted blocks. The drawing outlines every building in dark ink, so the last check is on
// the paint itself: no ink where the body stands, and none between a sidewalk spot and the street.

export const WALK = {
  BUILDING: 1,
  WATER: 2,
  ROAD: 4,
  COVERED: 8,
  AVOID: 16,
  WALKWAY: 32,
};

const SURFACE = { WATER: 1, ROAD: 3, BUILDING: 4, BRIDGE_DECK: 5, QUAY: 7 };

/** Full carriageway width in metres. */
export function carriagewayWidthM(highway, lanes, widthTag, oneway) {
  if (widthTag > 0) return widthTag;
  if (lanes > 0) return lanes * 3.1 + (oneway ? 0.6 : 1.2);
  const twoWay = {
    motorway: 15,
    trunk: 16,
    primary: 13,
    secondary: 10,
    tertiary: 7.5,
    unclassified: 5.5,
    busway: 7,
    residential: 4.5,
    living_street: 3.5,
  };
  const base = highway.replace(/_link$/, "");
  if (highway.endsWith("_link")) return 4.5;
  const w = twoWay[base] ?? 5.5;
  return oneway ? Math.max(3.5, w / 2) : w;
}

/**
 * @param {object} p
 * @param {object} p.cam camera.json
 * @param {(lon:number, lat:number, z:number) => number[]} p.wgs84ToLocal
 * @param {(loc:number[]) => {px:number, py:number}} p.localToImage
 * @param {(px:number, py:number) => number} p.sampleKind surface kind at an image pixel
 * @param {object|null} p.streets data/yokohama-osm-streets.json
 * @param {object|null} p.walkable data/yokohama-osm-walkable.json
 * @param {Array<{bridge:string, layer:number, nodes:number[]}>} p.railWays
 * @param {Record<string, [number, number]>} p.nodes OSM node coordinates for railWays
 * @param {((px:number, py:number) => number) | null} [p.lumaAt] luminance of the drawing at an image pixel
 */
export function buildWalkMask({ cam, wgs84ToLocal, localToImage, sampleKind, streets, walkable, railWays, nodes, lumaAt = null }) {
  const scale = cam.dataTileGrid.scale;
  const W = Math.ceil(cam.imageWidthPx * scale);
  const H = Math.ceil(cam.imageHeightPx * scale);
  const flags = new Uint8Array(W * H);
  const kinds = new Uint8Array(W * H);
  // metres per cell across the image (the vertical axis shows more ground per pixel, so this is
  // the conservative choice for clearances)
  const mPerCell = cam.metersPerPixel / scale;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const k = sampleKind((x + 0.5) / scale, (y + 0.5) / scale);
      const i = y * W + x;
      kinds[i] = k < 0 ? 0 : k;
      if (k === SURFACE.BUILDING) flags[i] |= WALK.BUILDING;
      else if (k === SURFACE.WATER) flags[i] |= WALK.WATER;
      else if (k === SURFACE.ROAD) flags[i] |= WALK.ROAD;
    }
  }

  const toCell = (loc) => {
    const p = localToImage(loc);
    return [p.px * scale, p.py * scale];
  };
  const fillPolygon = (pts, flag) => {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [, y] of pts) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const y0 = Math.max(0, Math.floor(minY));
    const y1 = Math.min(H - 1, Math.ceil(maxY));
    const xs = [];
    for (let y = y0; y <= y1; y++) {
      const cy = y + 0.5;
      xs.length = 0;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i];
        const [xj, yj] = pts[j];
        if (yi > cy !== yj > cy) xs.push(xi + ((cy - yi) * (xj - xi)) / (yj - yi));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const xa = Math.max(0, Math.ceil(xs[k] - 0.5));
        const xb = Math.min(W - 1, Math.floor(xs[k + 1] - 0.5));
        for (let x = xa; x <= xb; x++) flags[y * W + x] |= flag;
      }
    }
  };
  const convexHull = (pts) => {
    const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [];
    for (const q of p) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
      lower.push(q);
    }
    const upper = [];
    for (let i = p.length - 1; i >= 0; i--) {
      const q = p[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
      upper.push(q);
    }
    return lower.slice(0, -1).concat(upper.slice(0, -1));
  };
  /** A straight piece of road or track, `halfW` either side, with square caps; raised to `z` if elevated. */
  const strip = (a, b, halfW, z, groundFlag) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len < 0.05) return;
    const tx = dx / len;
    const ty = dy / len;
    const nx = -ty * halfW;
    const ny = tx * halfW;
    const cap = Math.min(halfW, 3);
    const ax = a[0] - tx * cap;
    const ay = a[1] - ty * cap;
    const bx = b[0] + tx * cap;
    const by = b[1] + ty * cap;
    const corners = [
      [ax + nx, ay + ny],
      [bx + nx, by + ny],
      [bx - nx, by - ny],
      [ax - nx, ay - ny],
    ];
    if (z <= 0) {
      fillPolygon(corners.map(([x, y]) => toCell([x, y, 0])), groundFlag);
      return;
    }
    // a deck hides the ground under it and everything between, seen from the camera
    const pts = [];
    for (const [x, y] of corners) pts.push(toCell([x, y, 0]), toCell([x, y, z]));
    fillPolygon(convexHull(pts), WALK.COVERED);
  };

  let carriageways = 0;
  if (streets) {
    const [lon0, lat0] = streets.origin;
    for (const r of streets.carriageways) {
      const highway = streets.highways[r[0]];
      const elevated = r[4] > 0 || r[5] === 1;
      const motorway = highway.startsWith("motorway");
      const halfW = carriagewayWidthM(highway, r[1], r[2] / 10, r[3] === 1) / 2;
      const z = elevated ? (motorway ? 12 : 6 * Math.max(1, r[4])) : 0;
      let prev = null;
      for (let i = 6; i + 1 < r.length; i += 2) {
        const loc = wgs84ToLocal(lon0 + r[i] / 1e6, lat0 + r[i + 1] / 1e6, 0);
        if (prev) strip(prev, loc, halfW, z, WALK.ROAD);
        prev = loc;
      }
      carriageways++;
    }
    for (const ring of streets.avoid) {
      const pts = [];
      for (let i = 0; i + 1 < ring.length; i += 2) {
        pts.push(toCell(wgs84ToLocal(lon0 + ring[i] / 1e6, lat0 + ring[i + 1] / 1e6, 0)));
      }
      if (pts.length >= 3) fillPolygon(pts, WALK.AVOID);
    }
  }
  for (const w of railWays ?? []) {
    if (Number(w.layer) < 0) continue;
    const elevated = (w.bridge && w.bridge !== "no") || Number(w.layer) > 0;
    let prev = null;
    for (const id of w.nodes) {
      const c = nodes[String(id)];
      if (!c) {
        prev = null;
        continue;
      }
      const loc = wgs84ToLocal(c[0], c[1], 0);
      if (prev) strip(prev, loc, 4.5, elevated ? 9 : 0, WALK.AVOID);
      prev = loc;
    }
  }
  if (walkable) {
    const [lon0, lat0] = walkable.origin;
    for (const line of walkable.ways) {
      let prev = null;
      for (let i = 0; i + 1 < line.length; i += 2) {
        const loc = wgs84ToLocal(lon0 + line[i] / 1e6, lat0 + line[i + 1] / 1e6, 0);
        if (prev) strip(prev, loc, 2.2, 0, WALK.WALKWAY);
        prev = loc;
      }
    }
    for (const ring of walkable.areas) {
      const pts = [];
      for (let i = 0; i + 1 < ring.length; i += 2) {
        pts.push(toCell(wgs84ToLocal(lon0 + ring[i] / 1e6, lat0 + ring[i + 1] / 1e6, 0)));
      }
      if (pts.length >= 3) fillPolygon(pts, WALK.WALKWAY);
    }
  }

  // chamfer (3-4) distance, in cells, from every cell carrying `flag`
  const distanceFrom = (flag) => {
    const BIG = 0xffff;
    const d = new Uint16Array(W * H).fill(BIG);
    for (let i = 0; i < W * H; i++) if (flags[i] & flag) d[i] = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        let v = d[i];
        if (v === 0) continue;
        if (x > 0) v = Math.min(v, d[i - 1] + 3);
        if (y > 0) {
          v = Math.min(v, d[i - W] + 3);
          if (x > 0) v = Math.min(v, d[i - W - 1] + 4);
          if (x < W - 1) v = Math.min(v, d[i - W + 1] + 4);
        }
        d[i] = v;
      }
    }
    for (let y = H - 1; y >= 0; y--) {
      for (let x = W - 1; x >= 0; x--) {
        const i = y * W + x;
        let v = d[i];
        if (v === 0) continue;
        if (x < W - 1) v = Math.min(v, d[i + 1] + 3);
        if (y < H - 1) {
          v = Math.min(v, d[i + W] + 3);
          if (x < W - 1) v = Math.min(v, d[i + W + 1] + 4);
          if (x > 0) v = Math.min(v, d[i + W - 1] + 4);
        }
        d[i] = v;
      }
    }
    return d;
  };
  const distBuilding = distanceFrom(WALK.BUILDING);
  const distRoad = distanceFrom(WALK.ROAD);
  // summed-area table of building cells, for "how built-up is the neighbourhood"
  const sat = new Uint32Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let row = 0;
    for (let x = 0; x < W; x++) {
      row += flags[y * W + x] & WALK.BUILDING ? 1 : 0;
      sat[(y + 1) * (W + 1) + x + 1] = sat[y * (W + 1) + x + 1] + row;
    }
  }
  const buildingShare = (cx, cy, r) => {
    const x0 = Math.max(0, cx - r);
    const y0 = Math.max(0, cy - r);
    const x1 = Math.min(W, cx + r + 1);
    const y1 = Math.min(H, cy + r + 1);
    const n = (x1 - x0) * (y1 - y0);
    if (n <= 0) return 1;
    const s = sat[y1 * (W + 1) + x1] - sat[y0 * (W + 1) + x1] - sat[y1 * (W + 1) + x0] + sat[y0 * (W + 1) + x0];
    return s / n;
  };

  // Ink: building outlines and walls in shadow (luminance 20-60). Cast shadows on the ground stay
  // above 85, lane marks are light.
  const INK = 62;
  const isInk = (x, y) => lumaAt(x, y) < INK;
  /** Ink where the body would stand: the feet and about 7 px above them. */
  const inkOnBody = (px, py) => {
    let n = 0;
    for (let dy = -7; dy <= 0; dy++) {
      for (let dx = -2; dx <= 2; dx++) if (isInk(px + dx, py + dy)) n++;
    }
    return n >= 3;
  };
  /**
   * Ink between the spot and the nearest carriageway: walks down the distance field to the kerb
   * and looks for a line at least 2 px thick (a building's edge, not a stray pixel).
   */
  const inkTowardStreet = (px, py) => {
    let cx = Math.floor(px * scale);
    let cy = Math.floor(py * scale);
    let x = px;
    let y = py;
    let run = 0;
    for (let step = 0; step < 24; step++) {
      const i = cy * W + cx;
      if (distRoad[i] <= 3) return false;
      let best = i;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          if (distRoad[ny * W + nx] < distRoad[best]) best = ny * W + nx;
        }
      }
      if (best === i) return false;
      const nx = ((best % W) + 0.5) / scale;
      const ny = (Math.floor(best / W) + 0.5) / scale;
      const len = Math.max(1, Math.round(Math.hypot(nx - x, ny - y)));
      for (let s = 1; s <= len; s++) {
        const sx = x + ((nx - x) * s) / len;
        const sy = y + ((ny - y) * s) / len;
        if (Math.hypot(sx - px, sy - py) < 2.5) continue;
        run = isInk(sx, sy) ? run + 1 : 0;
        if (run >= 2) return true;
      }
      x = nx;
      y = ny;
      cx = best % W;
      cy = Math.floor(best / W);
    }
    return false;
  };

  /**
   * A roof is ringed by its outline; a street is open along its length. Casts 8 rays from the spot
   * and reports a roof when nearly all of them hit an outline within `reach` px.
   */
  const RAYS = Array.from({ length: 8 }, (_, k) => [Math.cos((k * Math.PI) / 4), Math.sin((k * Math.PI) / 4)]);
  const enclosedByInk = (px, py, reach = 64) => {
    let hits = 0;
    for (let r = 0; r < RAYS.length; r++) {
      const [dx, dy] = RAYS[r];
      let run = 0;
      for (let s = 3; s <= reach; s++) {
        run = isInk(px + dx * s, py + dy * s) ? run + 1 : 0;
        if (run >= 2) {
          hits++;
          break;
        }
      }
      // two open directions mean a street or an open square
      if (hits + (RAYS.length - 1 - r) < RAYS.length - 1) return false;
    }
    return true;
  };

  /**
   * A strip between the two halves of a dual carriageway: OSM maps each direction separately and
   * the drawing paints one wide road, so road lies on both sides within a few metres.
   */
  const MEDIAN_REACH_M = 7;
  const inMedian = (cx, cy) => {
    const at = (x, y) => distRoad[Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))];
    // away from the nearest road, along the distance field's gradient
    const gx = at(cx + 1, cy) - at(cx - 1, cy);
    const gy = at(cx, cy + 1) - at(cx, cy - 1);
    const g = Math.hypot(gx, gy);
    if (g === 0) return false;
    const reach = MEDIAN_REACH_M / mPerCell;
    for (let s = 1; s <= reach; s++) {
      const x = Math.round(cx + (gx / g) * s);
      const y = Math.round(cy + (gy / g) * s);
      if (x < 0 || y < 0 || x >= W || y >= H) return false;
      const f = flags[y * W + x];
      if (f & WALK.ROAD) return true;
      if (f & WALK.BUILDING) return false;
    }
    return false;
  };

  const FORBIDDEN = WALK.BUILDING | WALK.WATER | WALK.ROAD | WALK.COVERED | WALK.AVOID;
  const toM = (chamfer) => (chamfer / 3) * mPerCell;
  /**
   * Why a person may not stand at image pixel (px, py), or "" if they may. `deck` admits the
   * public decks and quays of the pilot (Osanbashi's rooftop plaza) without a sidewalk or footway.
   */
  const reject = (px, py, deck = false) => {
    const cx = Math.floor(px * scale);
    const cy = Math.floor(py * scale);
    if (cx < 0 || cy < 0 || cx >= W || cy >= H) return "outside";
    const i = cy * W + cx;
    const f = flags[i];
    if (deck) {
      const k = kinds[i];
      if (k !== SURFACE.BRIDGE_DECK && k !== SURFACE.QUAY) return "not deck";
      return toM(distBuilding[i]) < 1.4 ? "against a wall" : "";
    }
    if (f & FORBIDDEN) {
      if (f & WALK.BUILDING) return "building";
      if (f & WALK.ROAD) return "carriageway";
      if (f & WALK.WATER) return "water";
      if (f & WALK.COVERED) return "under a viaduct";
      return "car park or rail yard";
    }
    // a body is about 6.5 image px tall: keep it off the walls around it
    if (toM(distBuilding[i]) < 1.4) return "against a wall";
    // a gap between buildings (the drawing paints a roof over most of them)
    if (buildingShare(cx, cy, 6) > 0.5) return "between buildings";
    const nearRoadM = toM(distRoad[i]);
    const sidewalk = nearRoadM <= 3.6;
    if (!sidewalk && !(f & WALK.WALKWAY)) return "not a sidewalk or walkway";
    if (sidewalk && !(f & WALK.WALKWAY) && inMedian(cx, cy)) return "median strip";
    if (lumaAt) {
      if (inkOnBody(px, py)) return "painted outline";
      if (nearRoadM <= 8 && inkTowardStreet(px, py)) return "painted building toward the street";
      if (enclosedByInk(px, py)) return "inside a painted roof";
    }
    return "";
  };

  const count = (flag) => {
    let n = 0;
    for (let i = 0; i < W * H; i++) if (flags[i] & flag) n++;
    return n;
  };
  return {
    width: W,
    height: H,
    reject,
    stats: () => ({
      carriageways,
      roadCells: count(WALK.ROAD),
      coveredCells: count(WALK.COVERED),
      avoidCells: count(WALK.AVOID),
      walkwayCells: count(WALK.WALKWAY),
    }),
  };
}
