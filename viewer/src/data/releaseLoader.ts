import {
  SURFACE_KIND,
  type CameraManifest,
  type GroundControlPoint,
  type Landmark,
  type PoiRecord,
  type QaReport,
  type ReleaseManifest,
  type ReleasePointer,
  type SceneFeatureRecord,
} from "@small-yokohama/core";
import {
  fetchReleaseAsset,
  fetchReleaseJson,
  releaseLocationFromPointer,
  type ReleaseLocation,
} from "./releaseAsset.js";
import { cleanOsmName, cleanReleasePlaces } from "./releaseCleanup.js";
import { SurfaceIdTiles, fetchSurfaceIdTile } from "./surfaceIdTiles.js";

const HAS_JA = /[\u3040-\u30ff\u3400-\u9fff\uff65-\uff9f]/;

export type CompactBuildingTuple = [
  osmId: number,
  height10: number,
  levels: number,
  typeIdx: number,
  lonE6: number,
  latE6: number,
  areaM2: number,
  nameJa?: string,
  nameEn?: string,
  address?: string,
  yearBuilt?: string,
  category?: string,
  landmarkId?: string,
  poiId?: string,
];

export interface CompactBuildingsBundle {
  schemaVersion: string;
  idOffset: number;
  origin: [number, number];
  count: number;
  types: string[];
  records: CompactBuildingTuple[];
}

export interface NamedBuildingSearchItem {
  featureId: number;
  nameJa: string;
  nameEn: string;
  buildingType: string;
  address: string;
  lon: number;
  lat: number;
  heightM: number;
}

export interface DepthTile {
  col: number;
  row: number;
  bitmap: ImageBitmap;
}

export interface LoadedReleaseBundle {
  location: ReleaseLocation;
  release: ReleaseManifest;
  camera: CameraManifest;
  features: SceneFeatureRecord[];
  featureById: Map<number, SceneFeatureRecord>;
  landmarks: Landmark[];
  pois: PoiRecord[];
  buildings: CompactBuildingsBundle | null;
  namedBuildings: NamedBuildingSearchItem[];
  gcps: GroundControlPoint[];
  deckTestPoint: { lon: number; lat: number; elevationM: number; deckId: string };
  qaReport: QaReport;
  surfaceIds: SurfaceIdTiles;
  /** Streams the depth tiles to the GPU overlay; the base drawing does not wait for them. */
  loadDepthTiles: (onTile: (tile: DepthTile) => void) => Promise<void>;
}

const landmarkLookupCache = new WeakMap<
  readonly Landmark[],
  { byId: Map<string, Landmark>; byFid: Map<number, Landmark> }
>();
const poiLookupCache = new WeakMap<readonly PoiRecord[], Map<string, PoiRecord>>();

function getLandmarkLookups(landmarks: readonly Landmark[]) {
  let cached = landmarkLookupCache.get(landmarks);
  if (!cached) {
    const byId = new Map<string, Landmark>();
    const byFid = new Map<number, Landmark>();
    for (const lm of landmarks) {
      byId.set(lm.id, lm);
      if (lm.featureId >= 7 && !byFid.has(lm.featureId)) {
        byFid.set(lm.featureId, lm);
      }
    }
    cached = { byId, byFid };
    landmarkLookupCache.set(landmarks, cached);
  }
  return cached;
}

function getPoiLookup(pois: readonly PoiRecord[]): Map<string, PoiRecord> {
  let cached = poiLookupCache.get(pois);
  if (!cached) {
    cached = new Map<string, PoiRecord>();
    for (const poi of pois) {
      cached.set(poi.id, poi);
    }
    poiLookupCache.set(pois, cached);
  }
  return cached;
}

export function buildNamedBuildingsIndex(
  buildings: CompactBuildingsBundle | null,
): NamedBuildingSearchItem[] {
  if (!buildings) return [];
  const [lon0, lat0] = buildings.origin;
  const out: NamedBuildingSearchItem[] = [];
  for (let i = 0; i < buildings.records.length; i++) {
    const rec = buildings.records[i];
    if (!rec) continue;
    const nameJa = cleanOsmName((rec[7] ?? "").trim());
    const rawEn = cleanOsmName((rec[8] ?? "").trim());
    const nameEn = rawEn && !HAS_JA.test(rawEn) ? rawEn : "";
    if (!nameJa && !nameEn) continue;
    out.push({
      featureId: buildings.idOffset + i,
      nameJa,
      nameEn,
      buildingType: buildings.types[rec[3]] || "yes",
      address: (rec[9] ?? "").trim(),
      lon: lon0 + rec[4] / 1e6,
      lat: lat0 + rec[5] / 1e6,
      heightM: rec[1] / 10,
    });
  }
  return out;
}

export function resolveLandmarkForFeatureId(
  bundle: Pick<LoadedReleaseBundle, "landmarks" | "buildings">,
  fid: number,
): Landmark | null {
  const { byId, byFid } = getLandmarkLookups(bundle.landmarks);
  if (fid >= 7 && (!bundle.buildings || fid < bundle.buildings.idOffset)) {
    return byFid.get(fid) ?? null;
  }
  if (bundle.buildings && fid >= bundle.buildings.idOffset) {
    const rec = bundle.buildings.records[fid - bundle.buildings.idOffset];
    const lmId = rec?.[12];
    if (lmId) {
      return byId.get(lmId) ?? null;
    }
  }
  return null;
}

export function resolveFeatureById(
  bundle: Pick<LoadedReleaseBundle, "featureById" | "buildings" | "pois">,
  fid: number,
): SceneFeatureRecord | null {
  const staticFeat = bundle.featureById.get(fid);
  if (staticFeat) return staticFeat;

  const buildings = bundle.buildings;
  if (!buildings || fid < buildings.idOffset) return null;

  const rec = buildings.records[fid - buildings.idOffset];
  if (!rec) return null;

  const [lon0, lat0] = buildings.origin;
  const lon = lon0 + rec[4] / 1e6;
  const lat = lat0 + rec[5] / 1e6;
  const heightM = rec[1] / 10;
  const levels = rec[2] > 0 ? rec[2] : undefined;
  const buildingType = buildings.types[rec[3]] || "yes";
  const areaM2 = rec[6] > 0 ? rec[6] : undefined;
  const poiId = rec[13] || undefined;
  const poi = poiId ? getPoiLookup(bundle.pois).get(poiId) : undefined;

  const nameJa = cleanOsmName((rec[7] || poi?.nameJa || "").trim());
  const rawEn = cleanOsmName((rec[8] || poi?.nameEn || "").trim());
  const nameEn = rawEn && !HAS_JA.test(rawEn) ? rawEn : "";
  const address = (rec[9] || poi?.address || "").trim() || undefined;
  const yearBuilt = (rec[10] || "").trim() || undefined;
  const category = (rec[11] || poi?.category || "").trim() || undefined;
  const landmarkId = (rec[12] || "").trim() || undefined;

  return {
    featureId: fid,
    slug: `osm-building-${rec[0]}`,
    nameJa,
    nameEn,
    surfaceKind: SURFACE_KIND.BUILDING,
    heightM,
    levels,
    buildingType,
    areaM2,
    yearBuilt,
    category,
    address,
    descriptionJa: poi?.descriptionJa,
    descriptionEn: poi?.descriptionEn,
    googleMapsUrl: poi?.googleMapsUrl,
    landmarkId,
    poiId,
    osmId: rec[0],
    lon,
    lat,
    source: "osm-odbl",
    notes: "",
  };
}

export async function loadCurrentRelease(): Promise<LoadedReleaseBundle> {
  const pointerRes = await fetch("./releases/current.json", { cache: "no-store" });
  if (!pointerRes.ok) throw new Error(`Failed to fetch current.json: HTTP ${pointerRes.status}`);
  const location = releaseLocationFromPointer((await pointerRes.json()) as ReleasePointer);
  const release = await fetchReleaseJson<ReleaseManifest>(location, "release.json");

  const buildingsPromise = release.buildingsPath
    ? fetchReleaseAsset(location, release.buildingsPath)
        .then((r) => (r.ok ? (r.json() as Promise<CompactBuildingsBundle>) : null))
        .catch(() => null)
    : Promise.resolve(null);

  const [camera, rawFeatures, landmarksPayload, qaReport, buildings] = await Promise.all([
    fetchReleaseJson<CameraManifest>(location, release.cameraPath),
    fetchReleaseJson<SceneFeatureRecord[]>(location, release.featuresPath),
    fetchReleaseJson<{
      landmarks: Landmark[];
      pois?: PoiRecord[];
      gcps: GroundControlPoint[];
      deckTestPoint: { lon: number; lat: number; elevationM: number; deckId: string };
    }>(location, release.landmarksPath),
    fetchReleaseJson<QaReport>(location, release.qaReportPath),
    buildingsPromise,
  ]);

  const tilePath = (pattern: string, col: number, row: number) =>
    pattern.replace("{col}", String(col)).replace("{row}", String(row));

  const surfaceIds = new SurfaceIdTiles(camera, (col, row) =>
    fetchSurfaceIdTile(location, tilePath(release.layers.surfaceId.tilePattern, col, row)),
  );

  const loadDepthTiles = async (onTile: (tile: DepthTile) => void) => {
    const { cols, rows } = camera.dataTileGrid;
    await Promise.all(
      Array.from({ length: cols * rows }, async (_, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const res = await fetchReleaseAsset(
          location,
          tilePath(release.layers.depth.tilePattern, col, row),
        );
        if (!res.ok) throw new Error(`Failed to fetch depth tile ${col},${row}: HTTP ${res.status}`);
        const bitmap = await createImageBitmap(await res.blob(), {
          premultiplyAlpha: "none",
          colorSpaceConversion: "none",
        });
        onTile({ col, row, bitmap });
      }),
    );
  };

  const { landmarks, pois, features } = cleanReleasePlaces(
    landmarksPayload.landmarks,
    landmarksPayload.pois ?? [],
    rawFeatures,
  );

  const featureById = new Map<number, SceneFeatureRecord>();
  for (const f of features) {
    featureById.set(f.featureId, f);
  }

  const namedBuildings = buildNamedBuildingsIndex(buildings);

  return {
    location,
    release,
    camera,
    features,
    featureById,
    landmarks,
    pois,
    buildings,
    namedBuildings,
    gcps: landmarksPayload.gcps,
    deckTestPoint: landmarksPayload.deckTestPoint,
    qaReport,
    surfaceIds,
    loadDepthTiles,
  };
}

