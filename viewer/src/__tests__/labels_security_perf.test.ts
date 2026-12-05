import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { wgs84ToImage, type CameraManifest, type Landmark, type PoiRecord } from "@small-yokohama/core";
import {
  isTrustedStreetViewEmbedUrl,
  sanitizeExternalHttpUrl,
} from "../data/googleMapsLinks.js";
import { cleanReleasePlaces } from "../data/releaseCleanup.js";
import {
  buildProjectedPois,
  effectiveLabelTier,
  resolveLabelZoomPolicy,
  selectVisibleLabels,
  shouldHidePoiLabel,
  type ViewportImageBounds,
} from "../ui/LabelLayer.js";
import { RED_BRICK_CENTER_IMG } from "../viewer/cameraMath.js";

function loadCommonJsApi<T>(relPathFromTest: string): T {
  const absPath = path.resolve(__dirname, relPathFromTest);
  const code = fs.readFileSync(absPath, "utf8");
  const mod = { exports: {} as T };
  const cjsRequire = createRequire(absPath);
  const fn = new Function(
    "exports",
    "require",
    "module",
    "__filename",
    "__dirname",
    code,
  );
  fn(mod.exports, cjsRequire, mod, absPath, path.dirname(absPath));
  return mod.exports;
}

function makeCenteredBounds(
  camera: CameraManifest,
  centerImgX: number,
  centerImgY: number,
  metersAcross: number,
  widthCssPx: number,
  heightCssPx: number,
): ViewportImageBounds {
  const spanX = metersAcross / camera.metersPerPixel;
  const spanY = spanX * (heightCssPx / widthCssPx);
  return {
    topLeft: { x: centerImgX - spanX * 0.5, y: centerImgY - spanY * 0.5 },
    bottomRight: { x: centerImgX + spanX * 0.5, y: centerImgY + spanY * 0.5 },
    widthCssPx,
    heightCssPx,
    zoom: camera.imageWidthPx / spanX,
  };
}

describe("Progressive zoom-reveal & de-cluttered labels", () => {
  const releaseDir = path.resolve(__dirname, "../../public/releases/full-yokohama-v1");
  const camera = JSON.parse(
    fs.readFileSync(path.join(releaseDir, "camera.json"), "utf8"),
  ) as CameraManifest;
  const rawLm = JSON.parse(
    fs.readFileSync(path.join(releaseDir, "landmarks.json"), "utf8"),
  ) as { landmarks: Landmark[]; pois: PoiRecord[] };
  const cleaned = cleanReleasePlaces(rawLm.landmarks, rawLm.pois, []);

  it("keeps home view calm (<= 7 labels desktop, <= 5 mobile) with zero raw OSM clutter or duplicates", () => {
    const projectedEn = buildProjectedPois(cleaned.pois, camera, "en");
    const projectedJa = buildProjectedPois(cleaned.pois, camera, "ja");

    const desktopHome = selectVisibleLabels(
      projectedEn,
      camera,
      makeCenteredBounds(camera, RED_BRICK_CENTER_IMG.x, RED_BRICK_CENTER_IMG.y, 870, 1280, 720),
      [],
    );
    const portraitHome = selectVisibleLabels(
      projectedEn,
      camera,
      makeCenteredBounds(camera, RED_BRICK_CENTER_IMG.x, RED_BRICK_CENTER_IMG.y, 780, 760, 1200),
      [],
    );
    const mobileHome = selectVisibleLabels(
      projectedEn,
      camera,
      makeCenteredBounds(camera, RED_BRICK_CENTER_IMG.x, RED_BRICK_CENTER_IMG.y, 800, 390, 844),
      [],
    );
    const desktopHomeJa = selectVisibleLabels(
      projectedJa,
      camera,
      makeCenteredBounds(camera, RED_BRICK_CENTER_IMG.x, RED_BRICK_CENTER_IMG.y, 870, 1280, 720),
      [],
    );

    expect(desktopHome.length).toBeGreaterThanOrEqual(2);
    expect(desktopHome.length).toBeLessThanOrEqual(7);
    expect(desktopHomeJa.length).toBeLessThanOrEqual(7);
    expect(portraitHome.length).toBeGreaterThanOrEqual(2);
    expect(portraitHome.length).toBeLessThanOrEqual(7);
    expect(mobileHome.length).toBeGreaterThanOrEqual(1);
    expect(mobileHome.length).toBeLessThanOrEqual(5);

    for (const viewLabels of [desktopHome, portraitHome, mobileHome]) {
      for (const p of viewLabels) {
        expect(p.item.effectiveTier).toBe(1);
      }
      const names = viewLabels.map((p) => p.item.label);
      expect(names.some((n) => /Aka-Renga soko|Marine & Walk|Restored Facade|Yokohama Minato/i.test(n))).toBe(false);
      expect(names.filter((n) => /Hammerhead/i.test(n)).length).toBeLessThanOrEqual(1);
      expect(names.filter((n) => /Red Brick/i.test(n)).length).toBeLessThanOrEqual(1);
    }
  });

  it("progressively reveals secondary and street-level facilities as the user zooms closer", () => {
    const projectedEn = buildProjectedPois(cleaned.pois, camera, "en");
    const cupnoodles = cleaned.pois.find((p) => p.id === "osm-bldg-72970880")!;
    const center = wgs84ToImage(camera, cupnoodles.lon, cupnoodles.lat, 8);

    const wide = selectVisibleLabels(
      projectedEn,
      camera,
      makeCenteredBounds(camera, RED_BRICK_CENTER_IMG.x, RED_BRICK_CENTER_IMG.y, 870, 1280, 720),
      [],
    );
    const district = selectVisibleLabels(
      projectedEn,
      camera,
      makeCenteredBounds(camera, center.px, center.py, 540, 1280, 720),
      [],
    );
    const street = selectVisibleLabels(
      projectedEn,
      camera,
      makeCenteredBounds(camera, center.px, center.py, 260, 1280, 720),
      [],
    );

    expect(resolveLabelZoomPolicy(870, false).maxTier).toBe(1);
    expect(resolveLabelZoomPolicy(540, false).maxTier).toBe(2);
    expect(resolveLabelZoomPolicy(260, false).maxTier).toBe(3);

    expect(district.some((p) => p.item.effectiveTier === 2)).toBe(true);
    expect(district.length).toBeGreaterThan(wide.length);
    expect(street.some((p) => p.item.effectiveTier === 3)).toBe(true);

    // Deduplication holds at every zoom level too
    for (const list of [wide, district, street]) {
      const names = list.map((p) => p.item.label);
      expect(names.filter((n) => /Hammerhead/i.test(n)).length).toBeLessThanOrEqual(1);
      expect(names.filter((n) => /Red Brick/i.test(n)).length).toBeLessThanOrEqual(1);
      expect(names.filter((n) => /JICA/i.test(n)).length).toBeLessThanOrEqual(1);
      expect(names.filter((n) => /Circle Walk/i.test(n)).length).toBeLessThanOrEqual(1);
    }

    // Raw OSM bus stops and street intersections are suppressed from canvas labels
    const osmBus = cleaned.pois.find((p) => p.id === "osm-node-866545941")!;
    const osmStreet = cleaned.pois.find((p) => p.id === "osm-node-283015852")!;
    expect(shouldHidePoiLabel(osmBus)).toBe(true);
    expect(shouldHidePoiLabel(osmStreet)).toBe(true);
    expect(effectiveLabelTier(cupnoodles)).toBe(2);
  });
});

describe("Security & accessibility hardening", () => {
  it("sanitizes external URLs and strictly validates Google Street View embed URLs", () => {
    expect(sanitizeExternalHttpUrl("https://www.google.com/maps/search/?api=1&query=Yokohama")).toBe(
      "https://www.google.com/maps/search/?api=1&query=Yokohama",
    );
    expect(sanitizeExternalHttpUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeExternalHttpUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(sanitizeExternalHttpUrl("http://example.com")).toBeNull();
    expect(sanitizeExternalHttpUrl("")).toBeNull();

    expect(
      isTrustedStreetViewEmbedUrl(
        "https://www.google.com/maps/embed/v1/streetview?key=abc&location=35.45,139.64",
      ),
    ).toBe(true);
    expect(isTrustedStreetViewEmbedUrl("https://evil.example/maps/embed/v1/streetview")).toBe(false);
    expect(isTrustedStreetViewEmbedUrl("javascript:alert(1)")).toBe(false);
  });

  it("enforces GET/HEAD only (405) + nosniff + GTFS-RT max size across serverless APIs", async () => {
    const apiFiles = ["buses.js", "planes.js", "trains.js", "weather.js"] as const;
    for (const file of apiFiles) {
      const handler = loadCommonJsApi<(req: { method?: string }, res: unknown) => Promise<void>>(
        `../../../api/${file}`,
      );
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
      await handler({ method: "POST" }, res);
      expect(res.statusCode, `${file} POST status`).toBe(405);
      expect(headers.get("allow")).toBe("GET, HEAD");
      expect(headers.get("x-content-type-options")).toBe("nosniff");
      expect(JSON.parse(body)).toEqual({ error: "Method Not Allowed" });
    }

    const buses = loadCommonJsApi<{
      decodeGtfsRtVehiclePositions: (buf: Buffer) => unknown[];
    }>("../../../api/buses.js");
    const oversized = Buffer.alloc(4 * 1024 * 1024 + 1);
    expect(() => buses.decodeGtfsRtVehiclePositions(oversized)).toThrow(/exceeds max size/i);
  });

  it("configures defense-in-depth HTTP security headers and accessible landmark layers", () => {
    const deployScript = fs.readFileSync(
      path.resolve(__dirname, "../../../tools/prepare-vercel-deploy.mjs"),
      "utf8",
    );
    expect(deployScript).toContain("Content-Security-Policy");
    expect(deployScript).toContain("X-Frame-Options");
    expect(deployScript).toContain("Permissions-Policy");
    expect(deployScript).toContain("Strict-Transport-Security");
    expect(deployScript).toContain("Cross-Origin-Opener-Policy");

    const html = fs.readFileSync(path.resolve(__dirname, "../../index.html"), "utf8");
    expect(html).not.toMatch(/id="transit-layer"[^>]*aria-hidden="true"/);
    expect(html).not.toMatch(/id="label-layer"[^>]*aria-hidden="true"/);
    expect(html).toContain('translate="no"');
  });
});
