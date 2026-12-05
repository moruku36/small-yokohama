import { wgs84ToImage, type CameraManifest, type PoiRecord } from "@small-yokohama/core";
import type { ResolvedAirCabinGondola } from "../data/airCabinFeed.js";
import type { ResolvedPlane } from "../data/planeFeed.js";
import type { LoadedReleaseBundle } from "../data/releaseLoader.js";
import type { ResolvedRideAlongCar } from "../data/trafficFeed.js";
import type { ResolvedTrain } from "../data/trainFeed.js";
import type { ResolvedFeedState } from "../data/vehicleFeed.js";
import { formatBuildingType, formatSurfaceKind, type Lang } from "../i18n.js";
import type { ViewerState } from "../state.js";

export interface UiRect {
  l: number;
  r: number;
  t: number;
  b: number;
}

export function rectIntersectsAny(box: UiRect, obstacles: readonly UiRect[]): boolean {
  for (const other of obstacles) {
    if (box.l < other.r && box.r > other.l && box.t < other.b && box.b > other.t) {
      return true;
    }
  }
  return false;
}

export interface ViewportImageBounds {
  topLeft: { x: number; y: number };
  bottomRight: { x: number; y: number };
  widthCssPx: number;
  heightCssPx: number;
  zoom: number;
}

export interface ProjectedPoi {
  poi: PoiRecord;
  px: number;
  py: number;
  label: string;
  effectiveTier: 1 | 2 | 3;
  /** Lower anchor used when the label does not fit at (px, py); same as py for most places. */
  fallbackPy: number;
}

export interface PlacedLabel {
  item: ProjectedPoi;
  cssX: number;
  cssY: number;
}

export interface LabelZoomPolicy {
  maxTier: 1 | 2 | 3;
  maxLabels: number;
  padPx: number;
}

const HIDDEN_PIN_CATEGORIES = new Set([
  "bicycle_rental",
  "parking",
  "parking_entrance",
  "vending_machine",
  "dry_cleaning",
  "animal_boarding",
  "copyshop",
  "mobile_phone",
  "dentist",
  "doctors",
  "chemist",
  "beauty",
  "car",
  "pet",
  "variety_store",
  "convenience",
  "supermarket",
  "post_office",
  "bank",
  "pub",
  "fast_food",
  "bar",
  "clothes",
  "furniture",
  "gift",
  "books",
  "pastry",
]);

/** Secondary destination categories eligible to appear at medium (district) zoom. */
const TIER2_DESTINATION_CATEGORIES = new Set([
  "museum",
  "park",
  "hotel",
  "mall",
  "public_bath",
  "pier",
  "civic",
  "library",
  "university",
]);

export function isCuratedPoi(poi: PoiRecord): boolean {
  return poi.id.startsWith("lm-") || poi.id.startsWith("cur-");
}

/**
 * Raw OSM bus stops (`transit`) and street/intersection names (`street`) heavily duplicate
 * curated landmarks (e.g. "Aka-Renga soko", "Hammerhead") while remaining searchable.
 */
export function shouldHidePoiLabel(poi: PoiRecord): boolean {
  if (HIDDEN_PIN_CATEGORIES.has(poi.category)) return true;
  if (!isCuratedPoi(poi) && (poi.category === "transit" || poi.category === "street")) {
    return true;
  }
  return false;
}

/**
 * Assigns a progressive display tier so wide/home views stay calm (~4-7 anchor landmarks)
 * while zooming closer gradually reveals stations, museums, civic halls, hotels, and shops.
 */
export function effectiveLabelTier(poi: PoiRecord): 1 | 2 | 3 {
  if (
    poi.id.startsWith("lm-") ||
    (poi.id.startsWith("cur-station-") && poi.tier === 1) ||
    poi.id === "cur-station-bashamichi" ||
    poi.id === "cur-city-hall" ||
    poi.id === "cur-pacifico-main"
  ) {
    return 1;
  }
  if (poi.id.startsWith("cur-") && poi.tier <= 2) {
    return 2;
  }
  if (
    poi.id === "osm-bldg-72665070" || // Yokohama World Porters major waterfront mall
    (!isCuratedPoi(poi) && poi.tier <= 2 && TIER2_DESTINATION_CATEGORIES.has(poi.category))
  ) {
    return 2;
  }
  return 3;
}

export function resolveLabelZoomPolicy(metersAcross: number, isNarrow: boolean): LabelZoomPolicy {
  if (metersAcross >= 1400) {
    return { maxTier: 1, maxLabels: isNarrow ? 5 : 8, padPx: isNarrow ? 12 : 16 };
  }
  if (metersAcross >= 640) {
    return { maxTier: 1, maxLabels: isNarrow ? 5 : 7, padPx: isNarrow ? 10 : 14 };
  }
  if (metersAcross >= 340) {
    return { maxTier: 2, maxLabels: isNarrow ? 9 : 14, padPx: isNarrow ? 8 : 11 };
  }
  return { maxTier: 3, maxLabels: isNarrow ? 14 : 20, padPx: isNarrow ? 6 : 9 };
}

function normalizePlaceKeyEn(raw: string): string {
  const withoutParens = raw.replace(/\([^)]*\)/g, " ").toLowerCase();
  const base = withoutParens
    .replace(/\bcup\s+noodles?\b/g, "cupnoodle")
    .replace(/\bcupnoodles?\b/g, "cupnoodle")
    .replace(/\bshinkou\b/g, "shinko")
    .replace(/[^a-z0-9\s]/g, " ");
  const stopWords = new Set([
    "yokohama",
    "international",
    "passenger",
    "terminal",
    "center",
    "centre",
    "building",
    "bldg",
    "warehouse",
    "soko",
    "walking",
    "walk",
    "crane",
    "museum",
    "park",
    "pier",
    "station",
    "bridge",
    "my",
    "and",
    "of",
    "the",
    "in",
  ]);
  const tokens = base.split(/\s+/).filter(Boolean);
  const core = tokens.filter((t) => !stopWords.has(t)).join("");
  return core.length >= 4 ? core : tokens.join("");
}

function normalizePlaceKeyJa(raw: string): string {
  let s = raw
    .replace(/（[^）]*）/g, "")
    .replace(/\([^)]*\)/g, "")
    .replace(/[・＆&\s「」"'’\-/／]/g, "")
    .replace(/カップヌードル[ズ]?/g, "カップヌードル")
    .replace(/大桟橋/g, "大さん橋")
    .replace(/萬國橋/g, "万国橋");
  const trimmed = s
    .replace(/横浜港|横浜/g, "")
    .replace(/国際客船ターミナル|国際センター|ミュージアム|パーク|ウォーク|公園|倉庫|ビルディング/g, "")
    .replace(/[12]号館/g, "");
  return trimmed.length >= 3 ? trimmed : s;
}

function isNearDuplicatePoi(
  cand: ProjectedPoi,
  kept: readonly ProjectedPoi[],
  dedupeRadiusImgPx: number,
  exactRadiusImgPx: number,
): boolean {
  const r2 = dedupeRadiusImgPx * dedupeRadiusImgPx;
  const er2 = exactRadiusImgPx * exactRadiusImgPx;
  const candRaw = cand.label.trim().toLowerCase();
  const candEn = normalizePlaceKeyEn(cand.poi.nameEn || "");
  const candJa = normalizePlaceKeyJa(cand.poi.nameJa || "");

  for (const prev of kept) {
    const dx = cand.px - prev.px;
    const dy = cand.py - prev.py;
    const distSq = dx * dx + dy * dy;
    if (distSq > er2) continue;

    if (candRaw === prev.label.trim().toLowerCase()) {
      return true;
    }
    if (distSq > r2) continue;

    const prevEn = normalizePlaceKeyEn(prev.poi.nameEn || "");
    if (candEn.length >= 4 && prevEn.length >= 4) {
      if (candEn === prevEn || candEn.includes(prevEn) || prevEn.includes(candEn)) {
        return true;
      }
    }

    const prevJa = normalizePlaceKeyJa(prev.poi.nameJa || "");
    if (candJa.length >= 3 && prevJa.length >= 3) {
      if (candJa === prevJa || candJa.includes(prevJa) || prevJa.includes(candJa)) {
        return true;
      }
    }
  }
  return false;
}

export function buildProjectedPois(
  pois: readonly PoiRecord[],
  camera: CameraManifest,
  lang: Lang,
): ProjectedPoi[] {
  const enriched = pois
    .filter((poi) => !shouldHidePoiLabel(poi))
    .map((poi) => ({ poi, effectiveTier: effectiveLabelTier(poi) }));

  enriched.sort((a, b) => {
    if (a.effectiveTier !== b.effectiveTier) return a.effectiveTier - b.effectiveTier;
    const aLm = a.poi.id.startsWith("lm-") ? 0 : a.poi.id.startsWith("cur-") ? 1 : 2;
    const bLm = b.poi.id.startsWith("lm-") ? 0 : b.poi.id.startsWith("cur-") ? 1 : 2;
    if (aLm !== bLm) return aLm - bLm;
    if (a.poi.tier !== b.poi.tier) return a.poi.tier - b.poi.tier;
    if (a.poi.category === "station" && b.poi.category !== "station") return -1;
    if (b.poi.category === "station" && a.poi.category !== "station") return 1;
    return (b.poi.heightM ?? 0) - (a.poi.heightM ?? 0);
  });

  const metersPerPx = Math.max(0.05, camera.metersPerPixel);
  const dedupeRadiusImgPx = 300 / metersPerPx;
  const exactRadiusImgPx = 420 / metersPerPx;
  const projected: ProjectedPoi[] = [];

  for (const entry of enriched) {
    const { poi, effectiveTier } = entry;
    const label = ((lang === "en" ? poi.nameEn : poi.nameJa) || poi.nameJa || poi.nameEn).trim();
    if (!label) continue;

    // Anchor slightly above building roof / deck so label floats cleanly above geometry
    const roofZ = (poi.elevationM ?? 0) + Math.min(poi.heightM ?? 6, 22);
    const img = wgs84ToImage(camera, poi.lon, poi.lat, poi.labelElevM ?? roofZ);
    const fallbackPy =
      poi.labelElevM === undefined ? img.py : wgs84ToImage(camera, poi.lon, poi.lat, roofZ).py;
    if (
      img.px < 0 ||
      img.py < 0 ||
      img.px > camera.imageWidthPx ||
      img.py > camera.imageHeightPx
    ) {
      continue;
    }

    const cand: ProjectedPoi = {
      poi,
      px: img.px,
      py: img.py,
      fallbackPy,
      label,
      effectiveTier,
    };
    if (isNearDuplicatePoi(cand, projected, dedupeRadiusImgPx, exactRadiusImgPx)) {
      continue;
    }
    projected.push(cand);
  }

  return projected;
}

function estimateLabelSize(
  label: string,
  tier: 1 | 2 | 3,
  isNarrow = false,
): { w: number; h: number } {
  let asciiCount = 0;
  for (let i = 0; i < label.length; i++) {
    if (label.charCodeAt(i) < 128) asciiCount++;
  }
  const wideCount = label.length - asciiCount;
  const charPx = isNarrow ? (tier === 1 ? 12.6 : 11.4) : tier === 1 ? 14.5 : tier === 2 ? 13.0 : 12.2;
  const asciiPx = isNarrow ? 6.8 : tier === 1 ? 7.8 : 7.1;
  const textPx = wideCount * charPx + asciiCount * asciiPx;
  return {
    w: Math.ceil(textPx + (isNarrow ? 18 : 22)),
    h: isNarrow ? (tier === 1 ? 25 : 23) : tier === 1 ? 30 : 26,
  };
}

export function buildDefaultChromeObstacles(
  widthCssPx: number,
  heightCssPx: number,
  isNarrow: boolean,
): UiRect[] {
  return [
    { l: 0, r: Math.min(widthCssPx - 64, 520), t: 0, b: isNarrow ? 90 : 68 },
    {
      l: Math.max(0, widthCssPx - 72),
      r: widthCssPx,
      t: 0,
      b: 290,
    },
    {
      l: 0,
      r: isNarrow ? widthCssPx : Math.min(widthCssPx, 640),
      t: Math.max(0, heightCssPx - (isNarrow ? 92 : 68)),
      b: heightCssPx,
    },
    ...(!isNarrow
      ? [
          {
            l: Math.max(0, widthCssPx - 236),
            r: widthCssPx,
            t: Math.max(0, heightCssPx - 120),
            b: heightCssPx,
          },
        ]
      : []),
  ];
}

export function selectVisibleLabels(
  projected: readonly ProjectedPoi[],
  camera: CameraManifest,
  bounds: ViewportImageBounds,
  uiObstacles: readonly UiRect[],
  selectedOpts?: { poiId?: string; landmarkId?: string; selectedBox?: UiRect | null },
): PlacedLabel[] {
  const spanX = bounds.bottomRight.x - bounds.topLeft.x;
  const spanY = bounds.bottomRight.y - bounds.topLeft.y;
  if (spanX <= 0 || spanY <= 0 || bounds.widthCssPx <= 0 || bounds.heightCssPx <= 0) {
    return [];
  }

  const isNarrow = bounds.widthCssPx <= 700;
  const metersAcross = spanX * camera.metersPerPixel;
  const policy = resolveLabelZoomPolicy(metersAcross, isNarrow);

  const placedBoxes: UiRect[] =
    uiObstacles.length > 0
      ? [...uiObstacles]
      : buildDefaultChromeObstacles(bounds.widthCssPx, bounds.heightCssPx, isNarrow);
  if (selectedOpts?.selectedBox) {
    placedBoxes.push(selectedOpts.selectedBox);
  }

  const selectedPoiId = selectedOpts?.poiId ?? "";
  const selectedLmId = selectedOpts?.landmarkId ?? "";
  const placed: PlacedLabel[] = [];

  for (const item of projected) {
    if (item.poi.id === selectedPoiId || item.poi.id === selectedLmId) {
      continue;
    }
    if (item.effectiveTier > policy.maxTier) {
      continue;
    }

    const cssX = ((item.px - bounds.topLeft.x) / spanX) * bounds.widthCssPx;
    const size = estimateLabelSize(item.label, item.effectiveTier, isNarrow);
    const pad = policy.padPx;
    const fit = (py: number): { cssY: number; box: UiRect } | null => {
      const cssY = ((py - bounds.topLeft.y) / spanY) * bounds.heightCssPx;
      if (
        cssX - size.w * 0.5 < 6 ||
        cssX + size.w * 0.5 > bounds.widthCssPx - 6 ||
        cssY - size.h - 8 < 6 ||
        cssY > bounds.heightCssPx - 8
      ) {
        return null;
      }
      const box: UiRect = {
        l: cssX - size.w * 0.5 - pad,
        r: cssX + size.w * 0.5 + pad,
        t: cssY - size.h - 8 - pad,
        b: cssY + pad,
      };
      return rectIntersectsAny(box, placedBoxes) ? null : { cssY, box };
    };

    const hit = fit(item.py) ?? (item.fallbackPy !== item.py ? fit(item.fallbackPy) : null);
    if (!hit) continue;

    placedBoxes.push(hit.box);
    placed.push({ item, cssX, cssY: hit.cssY });
    if (placed.length >= policy.maxLabels) break;
  }

  return placed;
}

interface PooledLabelEntry {
  btn: HTMLButtonElement;
  lastLabel: string;
  lastCls: string;
  lastX: string;
  lastY: string;
}

export class LabelLayer {
  private projectedCache: ProjectedPoi[] | null = null;
  private cachedLang: ViewerState["lang"] | null = null;
  private cachedBundle: LoadedReleaseBundle | null = null;
  private lastRenderKey = "";
  private lastContainer: HTMLElement | null = null;
  private readonly buttonPool = new Map<string, PooledLabelEntry>();
  private readonly latestPois = new Map<string, PoiRecord>();
  private onSelectHandler: ((poi: PoiRecord) => void) | null = null;
  private searchPinEl: HTMLDivElement | null = null;
  private lastSearchPinLabel = "";
  private lastSearchPinX = "";
  private lastSearchPinY = "";

  private ensureProjected(bundle: LoadedReleaseBundle, lang: ViewerState["lang"]): ProjectedPoi[] {
    if (
      this.projectedCache &&
      this.cachedBundle === bundle &&
      this.cachedLang === lang
    ) {
      return this.projectedCache;
    }

    const projected = buildProjectedPois(bundle.pois, bundle.camera, lang);
    this.projectedCache = projected;
    this.cachedBundle = bundle;
    this.cachedLang = lang;
    this.lastRenderKey = "";
    return projected;
  }

  private clearDom(container: HTMLElement): void {
    for (const entry of this.buttonPool.values()) {
      entry.btn.remove();
    }
    this.buttonPool.clear();
    this.latestPois.clear();
    if (this.searchPinEl) {
      this.searchPinEl.remove();
      this.searchPinEl = null;
      this.lastSearchPinLabel = "";
      this.lastSearchPinX = "";
      this.lastSearchPinY = "";
    }
    if (container.childElementCount > 0) {
      container.replaceChildren();
    }
  }

  private resolveSelectedAnchor(
    bundle: LoadedReleaseBundle,
    state: ViewerState,
    feed: ResolvedFeedState | null,
    trains: readonly ResolvedTrain[] = [],
    planes: readonly ResolvedPlane[] = [],
    airCabins: readonly ResolvedAirCabinGondola[] = [],
    rideCar: ResolvedRideAlongCar | null = null,
  ): { px: number; py: number; label: string; id: string } | null {
    const sel = state.selected;
    if (!sel) return null;
    if (sel.kind === "landmark") {
      const lm = sel.landmark;
      const img = wgs84ToImage(bundle.camera, lm.lon, lm.lat, lm.labelElevM ?? lm.elevationM);
      return {
        px: img.px,
        py: img.py,
        label: state.lang === "en" ? lm.nameEn : lm.nameJa,
        id: `lm:${lm.id}`,
      };
    }
    if (sel.kind === "poi") {
      const p = sel.poi;
      const anchorZ = p.labelElevM ?? (p.elevationM ?? 0) + Math.min(p.heightM ?? 6, 22);
      const img = wgs84ToImage(bundle.camera, p.lon, p.lat, anchorZ);
      return {
        px: img.px,
        py: img.py,
        label: (state.lang === "en" ? p.nameEn : p.nameJa) || p.nameJa,
        id: `poi:${p.id}`,
      };
    }
    if (sel.kind === "portcall") {
      const pc = feed?.portCalls.find((x) => x.id === sel.portCall.id) ?? sel.portCall;
      const img = wgs84ToImage(bundle.camera, pc.lon, pc.lat, 5);
      return {
        px: img.px,
        py: img.py,
        label: state.lang === "en" ? pc.vesselNameEn : pc.vesselNameJa,
        id: `pc:${pc.id}`,
      };
    }
    if (sel.kind === "train") {
      const tr = trains.find((x) => x.id === sel.train.id) ?? sel.train;
      const img = wgs84ToImage(bundle.camera, tr.lon, tr.lat, tr.elevM + tr.carHeightM + 1.5);
      return {
        px: img.px,
        py: img.py,
        label: `${tr.code} ${state.lang === "en" ? tr.lineNameEn : tr.lineNameJa}`,
        id: `tr:${tr.id}`,
      };
    }
    if (sel.kind === "plane") {
      const p = planes.find((x) => x.id === sel.plane.id) ?? sel.plane;
      const img = wgs84ToImage(bundle.camera, p.lon, p.lat, p.displayElevM + 10);
      return {
        px: img.px,
        py: img.py,
        label: `${p.callsign} · ${p.altitudeM}m`,
        id: `pl:${p.id}`,
      };
    }
    if (sel.kind === "aircabin") {
      const c = airCabins.find((x) => x.id === sel.cabin.id) ?? sel.cabin;
      const img = wgs84ToImage(bundle.camera, c.lon, c.lat, c.cableElevM + 2);
      return {
        px: img.px,
        py: img.py,
        label: `AIR CABIN #${c.cabinNumber}`,
        id: `ac:${c.id}`,
      };
    }
    if (sel.kind === "ridealong") {
      const car = rideCar && rideCar.carId === sel.car.carId ? rideCar : sel.car;
      const img = wgs84ToImage(bundle.camera, car.lon, car.lat, car.elevM + 3.2);
      return {
        px: img.px,
        py: img.py,
        label: `${state.lang === "en" ? car.labelEn : car.labelJa} · ${car.speedKmh} km/h`,
        id: `ra:${car.carId}`,
      };
    }
    if (sel.kind === "feature") {
      const f = sel.feature;
      const label =
        (state.lang === "en" ? f.nameEn : f.nameJa) ||
        (f.buildingType
          ? formatBuildingType(f.buildingType, state.lang)
          : formatSurfaceKind(f.surfaceKind, state.lang));
      const img = wgs84ToImage(
        bundle.camera,
        sel.lon,
        sel.lat,
        Math.min(f.heightM, 40) + 2,
      );
      return {
        px: img.px,
        py: img.py,
        label,
        id: `feat:${f.featureId}`,
      };
    }
    return null;
  }

  render(
    container: HTMLElement,
    bundle: LoadedReleaseBundle,
    state: ViewerState,
    bounds: ViewportImageBounds | null,
    onSelectPoi: (poi: PoiRecord) => void,
    feed: ResolvedFeedState | null = null,
    trains: readonly ResolvedTrain[] = [],
    planes: readonly ResolvedPlane[] = [],
    airCabins: readonly ResolvedAirCabinGondola[] = [],
    rideCar: ResolvedRideAlongCar | null = null,
    uiObstacles: readonly UiRect[] = [],
  ): void {
    if (container !== this.lastContainer) {
      this.clearDom(container);
      this.lastContainer = container;
      this.lastRenderKey = "";
    }
    this.onSelectHandler = onSelectPoi;

    if (!bounds) {
      this.clearDom(container);
      this.lastRenderKey = "none";
      return;
    }

    const spanX = bounds.bottomRight.x - bounds.topLeft.x;
    const spanY = bounds.bottomRight.y - bounds.topLeft.y;
    if (spanX <= 0 || spanY <= 0 || bounds.widthCssPx <= 0 || bounds.heightCssPx <= 0) {
      return;
    }

    const obsKey = uiObstacles
      .map((o) => `${Math.round(o.l)},${Math.round(o.t)},${Math.round(o.r)},${Math.round(o.b)}`)
      .join(";");
    const selAnchor = this.resolveSelectedAnchor(bundle, state, feed, trains, planes, airCabins, rideCar);
    const renderKey = [
      state.lang,
      state.showLabels ? "1" : "0",
      bounds.topLeft.x.toFixed(1),
      bounds.topLeft.y.toFixed(1),
      bounds.bottomRight.x.toFixed(1),
      bounds.bottomRight.y.toFixed(1),
      bounds.widthCssPx,
      bounds.heightCssPx,
      bounds.zoom.toFixed(2),
      selAnchor?.id ?? "",
      selAnchor?.label ?? "",
      obsKey,
    ].join("|");

    if (renderKey === this.lastRenderKey) {
      return;
    }
    this.lastRenderKey = renderKey;

    const isNarrow = bounds.widthCssPx <= 700;
    let selectedBox: UiRect | null = null;
    let showSearchPin = false;

    if (selAnchor) {
      const sx = ((selAnchor.px - bounds.topLeft.x) / spanX) * bounds.widthCssPx;
      const sy = ((selAnchor.py - bounds.topLeft.y) / spanY) * bounds.heightCssPx;
      if (
        sx >= 12 &&
        sx <= bounds.widthCssPx - 12 &&
        sy >= 24 &&
        sy <= bounds.heightCssPx - 12
      ) {
        showSearchPin = true;
        const size = estimateLabelSize(selAnchor.label, 1, isNarrow);
        selectedBox = {
          l: sx - size.w * 0.5 - 16,
          r: sx + size.w * 0.5 + 16,
          t: sy - size.h - 20,
          b: sy + 10,
        };
        if (!this.searchPinEl) {
          this.searchPinEl = document.createElement("div");
          this.searchPinEl.className = "search-pin";
          container.appendChild(this.searchPinEl);
        } else if (!this.searchPinEl.isConnected) {
          container.appendChild(this.searchPinEl);
        }
        const sxStr = `${sx.toFixed(1)}px`;
        const syStr = `${sy.toFixed(1)}px`;
        if (this.lastSearchPinX !== sxStr) {
          this.lastSearchPinX = sxStr;
          this.searchPinEl.style.setProperty("--lx", sxStr);
        }
        if (this.lastSearchPinY !== syStr) {
          this.lastSearchPinY = syStr;
          this.searchPinEl.style.setProperty("--ly", syStr);
        }
        if (this.lastSearchPinLabel !== selAnchor.label) {
          this.lastSearchPinLabel = selAnchor.label;
          this.searchPinEl.textContent = selAnchor.label;
        }
      }
    }

    if (!showSearchPin && this.searchPinEl) {
      this.searchPinEl.remove();
      this.searchPinEl = null;
      this.lastSearchPinLabel = "";
      this.lastSearchPinX = "";
      this.lastSearchPinY = "";
    }

    const visible: PlacedLabel[] = state.showLabels
      ? selectVisibleLabels(
          this.ensureProjected(bundle, state.lang),
          bundle.camera,
          bounds,
          uiObstacles,
          {
            poiId: state.selected?.kind === "poi" ? state.selected.poi.id : "",
            landmarkId: state.selected?.kind === "landmark" ? state.selected.landmark.id : "",
            selectedBox,
          },
        )
      : [];

    const activeIds = new Set<string>();
    const appendFrag = document.createDocumentFragment();

    for (const placed of visible) {
      const { item, cssX, cssY } = placed;
      const poiId = item.poi.id;
      activeIds.add(poiId);
      this.latestPois.set(poiId, item.poi);

      const isPark = item.poi.category === "park";
      const isStation = item.poi.category === "station";
      const isCorp = item.poi.category === "corporate";
      const isWater = item.poi.category === "river";
      const cls = `map-label tier-${item.effectiveTier}${isPark ? " park" : ""}${isStation ? " station" : ""}${isCorp ? " corporate" : ""}${isWater ? " water" : ""}`;
      const lxStr = `${cssX.toFixed(1)}px`;
      const lyStr = `${cssY.toFixed(1)}px`;

      let entry = this.buttonPool.get(poiId);
      if (!entry) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = cls;
        btn.dataset.poiId = poiId;
        btn.textContent = item.label;
        btn.style.setProperty("--lx", lxStr);
        btn.style.setProperty("--ly", lyStr);
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const cur = this.latestPois.get(poiId);
          if (cur) this.onSelectHandler?.(cur);
        });
        entry = { btn, lastLabel: item.label, lastCls: cls, lastX: lxStr, lastY: lyStr };
        this.buttonPool.set(poiId, entry);
        appendFrag.appendChild(btn);
      } else {
        if (entry.lastCls !== cls) {
          entry.lastCls = cls;
          entry.btn.className = cls;
        }
        if (entry.lastLabel !== item.label) {
          entry.lastLabel = item.label;
          entry.btn.textContent = item.label;
        }
        if (entry.lastX !== lxStr) {
          entry.lastX = lxStr;
          entry.btn.style.setProperty("--lx", lxStr);
        }
        if (entry.lastY !== lyStr) {
          entry.lastY = lyStr;
          entry.btn.style.setProperty("--ly", lyStr);
        }
        if (!entry.btn.isConnected) {
          appendFrag.appendChild(entry.btn);
        }
      }
    }

    for (const [poiId, entry] of this.buttonPool) {
      if (!activeIds.has(poiId)) {
        entry.btn.remove();
        this.buttonPool.delete(poiId);
        this.latestPois.delete(poiId);
      }
    }

    if (appendFrag.childElementCount > 0) {
      container.appendChild(appendFrag);
    }
  }
}
