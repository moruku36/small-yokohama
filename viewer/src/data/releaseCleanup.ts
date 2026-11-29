import type { Landmark, PoiRecord, SceneFeatureRecord } from "@small-yokohama/core";
import { COSMO_CLOCK_ORIGIN } from "./cosmoClock.js";

const WHEEL_ID = "lm-cosmo-world";
/** The wheel's own OSM building: the same place as WHEEL_ID, but anchored on the painted tower behind it. */
const WHEEL_OSM_ID = 363854124;

/** OSM joins the parts of a name with ";", which is not meant to be shown. */
export function cleanOsmName(name: string): string {
  return /[;；]/.test(name) ? name.replace(/\s*[;；]+\s*/g, " ").trim() : name;
}

function withCleanNames<T extends { nameJa: string; nameEn: string; googleMapsUrl?: string }>(item: T): T {
  const nameJa = cleanOsmName(item.nameJa ?? "");
  const nameEn = cleanOsmName(item.nameEn ?? "");
  if (nameJa === item.nameJa && nameEn === item.nameEn) return item;
  const clean = { ...item, nameJa, nameEn };
  if (item.googleMapsUrl) clean.googleMapsUrl = item.googleMapsUrl.replace(/%3B/gi, "%20");
  return clean;
}

const atWheel = <T extends Landmark | PoiRecord>(item: T): T => ({
  ...item,
  lon: COSMO_CLOCK_ORIGIN.lon,
  lat: COSMO_CLOCK_ORIGIN.lat,
  elevationM: COSMO_CLOCK_ORIGIN.hubElevM,
  labelElevM: COSMO_CLOCK_ORIGIN.topElevM,
});

/**
 * Tidies the release's place data for display: OSM name separators are removed, and Cosmo Clock 21
 * becomes one place that stands where the 3D wheel does.
 */
export function cleanReleasePlaces(
  rawLandmarks: readonly Landmark[],
  rawPois: readonly PoiRecord[],
  rawFeatures: readonly SceneFeatureRecord[],
): { landmarks: Landmark[]; pois: PoiRecord[]; features: SceneFeatureRecord[] } {
  const hasWheel = rawPois.some((p) => p.id === WHEEL_ID);
  const duplicate = hasWheel
    ? rawPois.find((p) => p.osmId === WHEEL_OSM_ID && p.id !== WHEEL_ID)
    : undefined;
  return {
    landmarks: rawLandmarks.map((l) => {
      const lm = withCleanNames(l);
      if (l.id !== WHEEL_ID) return lm;
      return duplicate
        ? { ...atWheel(lm), aliases: [{ ja: duplicate.nameJa, en: duplicate.nameEn }] }
        : atWheel(lm);
    }),
    pois: rawPois
      .filter((p) => p !== duplicate)
      .map((p) => (p.id === WHEEL_ID ? atWheel(withCleanNames(p)) : withCleanNames(p))),
    features: rawFeatures.map((f) => withCleanNames(f)),
  };
}
