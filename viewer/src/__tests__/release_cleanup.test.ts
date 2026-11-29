import { describe, expect, it } from "vitest";
import type { Landmark, PoiRecord, SceneFeatureRecord } from "@small-yokohama/core";
import { COSMO_CLOCK_ORIGIN } from "../data/cosmoClock.js";
import { cleanReleasePlaces } from "../data/releaseCleanup.js";
import {
  buildNamedBuildingsIndex,
  resolveFeatureById,
  type CompactBuildingsBundle,
} from "../data/releaseLoader.js";

const MANYO = "横浜みなとみらい;万葉倶楽部";
const MANYO_CLEAN = "横浜みなとみらい 万葉倶楽部";
const place = (id: string, nameJa: string, nameEn: string, osmId = 0) => ({
  id,
  osmId,
  featureId: 2,
  nameJa,
  nameEn,
  category: "landmark" as const,
  lon: 139.6368,
  lat: 35.4552,
  elevationM: 45,
  descriptionJa: "",
  descriptionEn: "",
  sourceKind: "osm-odbl" as const,
  tier: 1 as const,
  googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(nameJa)}`,
});
const wheel = place("lm-cosmo-world", "よこはまコスモワールド（大観覧車）", "Yokohama Cosmo World & Clock 21");
const wheelBuilding = place("osm-bldg-363854124", "コスモクロック21", "Cosmo Clock 21", 363854124);
const manyo = place("osm-bldg-72968487", MANYO, "Manyo Club YOKOHAMA", 72968487);

describe("release place cleanup", () => {
  const out = cleanReleasePlaces(
    [wheel] as Landmark[],
    [wheel, wheelBuilding, manyo] as PoiRecord[],
    [manyo] as unknown as SceneFeatureRecord[],
  );

  it("labels Cosmo Clock 21 once, at the top of the 3D wheel", () => {
    expect(out.pois.map((p) => p.id)).toEqual(["lm-cosmo-world", "osm-bldg-72968487"]);
    for (const p of [out.pois[0]!, out.landmarks[0]!]) {
      expect([p.lon, p.lat]).toEqual([COSMO_CLOCK_ORIGIN.lon, COSMO_CLOCK_ORIGIN.lat]);
      expect(p.labelElevM).toBe(COSMO_CLOCK_ORIGIN.topElevM);
    }
  });

  it("still finds the wheel by the name of the removed duplicate", () => {
    expect(out.landmarks[0]!.aliases).toEqual([{ ja: "コスモクロック21", en: "Cosmo Clock 21" }]);
  });

  it("keeps the wheel's building when there is no curated entry to take its place", () => {
    const alone = cleanReleasePlaces([], [wheelBuilding] as PoiRecord[], []);
    expect(alone.pois).toHaveLength(1);
  });

  it("shows no OSM separators in names or map links", () => {
    expect(out.pois[1]!.nameJa).toBe(MANYO_CLEAN);
    expect(out.features[0]!.nameJa).toBe(MANYO_CLEAN);
    expect(new URL(out.pois[1]!.googleMapsUrl).searchParams.get("query")).toBe(MANYO_CLEAN);

    const buildings: CompactBuildingsBundle = {
      schemaVersion: "1.0.0",
      idOffset: 10000,
      origin: [139.601, 35.427],
      count: 1,
      types: ["yes"],
      records: [[72968487, 90, 0, 0, 37213, 28961, 3149, MANYO, "Manyo Club YOKOHAMA"]],
    };
    expect(buildNamedBuildingsIndex(buildings)[0]!.nameJa).toBe(MANYO_CLEAN);
    const feature = resolveFeatureById({ featureById: new Map(), buildings, pois: [] }, 10000);
    expect(feature!.nameJa).toBe(MANYO_CLEAN);
  });
});
