import OpenSeadragon from "openseadragon";
import {
  SURFACE_KIND,
  computeYokohamaSun,
  imagePxToNdc,
  imageToLocalOnPlane,
  localToImage,
  localToWgs84,
  wgs84ToLocal,
  type CameraManifest,
  type Landmark,
  type SceneFeatureRecord,
} from "@small-yokohama/core";
import type { ResolvedAirCabinGondola } from "../data/airCabinFeed.js";
import { resolveCosmoClockState } from "../data/cosmoClock.js";
import type { ResolvedPlane } from "../data/planeFeed.js";
import { releaseAssetUrl } from "../data/releaseAsset.js";
import {
  resolveFeatureById,
  resolveLandmarkForFeatureId,
  type LoadedReleaseBundle,
} from "../data/releaseLoader.js";
import {
  resolveRideAlongCar,
  sampleVisibleAmbientCars,
  type AmbientCarInstance,
  type AmbientTrafficBundle,
  type ResolvedRideAlongCar,
} from "../data/trafficFeed.js";
import type { ResolvedTrain } from "../data/trainFeed.js";
import type {
  AnimatedPortCall,
  ResolvedFeedState,
  ResolvedVehicle,
} from "../data/vehicleFeed.js";
import type { MapVariant, ViewerState } from "../state.js";
import type { ViewportImageBounds } from "../ui/LabelLayer.js";
import { WebGLOverlay } from "./WebGLOverlay.js";
import {
  RED_BRICK_CENTER_IMG,
  computeDefaultFullMapZoom,
  computeFullMapMaxZoom,
  computeFullMapMinZoom,
  computeLandmarkZoom,
  computePinchZoom,
  computeWheelZoomFactor,
  isFullYokohamaCamera,
} from "./cameraMath.js";
import {
  computeSkyGrade,
  getSunDateForHourJst,
  type SkyGrade,
} from "./skyLighting.js";

export type MapPick =
  | { kind: "vehicle"; vehicle: ResolvedVehicle }
  | { kind: "train"; train: ResolvedTrain }
  | { kind: "plane"; plane: ResolvedPlane }
  | { kind: "aircabin"; cabin: ResolvedAirCabinGondola }
  | { kind: "ridealong"; car: ResolvedRideAlongCar }
  | { kind: "portcall"; portCall: AnimatedPortCall }
  | { kind: "landmark"; landmark: Landmark }
  | { kind: "feature"; feature: SceneFeatureRecord; lon: number; lat: number };

export type MapLoadState = "loading" | "ready" | "failed";

export interface MapViewerCallbacks {
  onSelectVehicle: (rv: ResolvedVehicle) => void;
  onSelectTrain: (tr: ResolvedTrain) => void;
  onSelectPlane?: (plane: ResolvedPlane) => void;
  onSelectAirCabin?: (cabin: ResolvedAirCabinGondola) => void;
  onSelectRideAlong?: (car: ResolvedRideAlongCar) => void;
  onSelectLandmark: (lm: Landmark) => void;
  onSelectFeature: (feat: SceneFeatureRecord, lon: number, lat: number) => void;
  onSelectPortCall: (pc: AnimatedPortCall) => void;
  onClearSelection: () => void;
  onViewChanged: (centerImgX: number, centerImgY: number, zoom: number) => void;
  onMapLoadStateChange: (state: MapLoadState) => void;
  onTogglePlay: () => void;
  onUserInteract?: () => void;
  /** The visitor started dragging the map (not a click, not a zoom): ends following. */
  onUserPan?: () => void;
  /** Desktop hover: what is under the cursor (null when nothing is), in client coordinates. */
  onHover?: (pick: MapPick | null, clientX: number, clientY: number) => void;
}

const UI_CHROME_SELECTOR = "#bar, #drop, #card, #sq, #status, #minimap, #about-modal, #credit";
const PIN_SELECTOR = ".map-label, .search-pin, .bus-pill, .boat-pill, .train-pill, .plane-pill, .cabin-pill";

export class MapViewer {
  private readonly osd: OpenSeadragon.Viewer;
  private glOverlay: WebGLOverlay | null;
  private streetlights: Float32Array | null = null;
  private pedestrians: Float32Array | null = null;
  private readonly camera: CameraManifest;
  private readonly isMobile: boolean;
  private readonly inputRoot: HTMLElement;
  private readonly skyTintEl: HTMLElement | null;
  private readonly veilEl: HTMLElement | null;
  private currentVariant: MapVariant;
  private pendingCameraView: ViewerState["cameraView"] | null = null;
  private feedState: ResolvedFeedState | null = null;
  private trainsState: readonly ResolvedTrain[] = [];
  private planesState: readonly ResolvedPlane[] = [];
  private airCabinsState: readonly ResolvedAirCabinGondola[] = [];
  private trafficBundle: AmbientTrafficBundle | null = null;
  private lastVisibleCars: AmbientCarInstance[] = [];
  private lastHourJst = 12;
  private lastClickId = 0;
  private depthRedrawRaf = 0;
  private weatherVisual: {
    rainIntensity: number;
    windSlope: number;
    cloudCover: number;
    mistIntensity: number;
    windSpeedKmh: number;
  } = {
    rainIntensity: 0,
    windSlope: 0.08,
    cloudCover: 0.2,
    mistIntensity: 0,
    windSpeedKmh: 10,
  };
  private resizeObserver: ResizeObserver;
  private cleanupInput: () => void = () => {};
  private zoomStepFn: ((factor: number, pixel: OpenSeadragon.Point) => void) | null = null;
  private currentSunAlt = 24;
  private targetSunAlt = 24;
  private skyAnimRaf = 0;
  private skyAnimLastTs = 0;
  private lastFilterStr = "";
  private lastBgCss = "";
  private lastScrimKey = "";
  private cachedOsdWidth = 0;
  private cachedOsdHeight = 0;
  private isDestroyed = false;

  constructor(
    private readonly osdElement: HTMLElement,
    private readonly glCanvas: HTMLCanvasElement,
    private readonly bundle: LoadedReleaseBundle,
    private state: ViewerState,
    private readonly callbacks: MapViewerCallbacks,
  ) {
    this.camera = bundle.camera;
    this.currentVariant = state.variant;
    this.inputRoot = osdElement.parentElement ?? osdElement;
    this.skyTintEl = document.getElementById("sky-tint");
    this.veilEl = document.getElementById("veil");
    this.glOverlay = this.createOverlay();
    // Phones drop the GPU context of a backgrounded tab; without this the vehicles never return
    glCanvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.glOverlay = null;
    });
    glCanvas.addEventListener("webglcontextrestored", () => {
      if (this.isDestroyed) return;
      this.glOverlay = this.createOverlay();
      this.glOverlay?.setStreetlights(this.streetlights);
      this.glOverlay?.setPedestrians(this.pedestrians);
      this.renderOverlayFrame(true);
    });

    const isFull = isFullYokohamaCamera(bundle.camera);
    this.isMobile =
      typeof window !== "undefined" &&
      ((window.matchMedia?.("(pointer: coarse)").matches ?? false) || window.innerWidth <= 700);

    this.osd = OpenSeadragon({
      element: osdElement,
      drawer: this.isMobile || !this.glOverlay ? "canvas" : ["webgl", "canvas"],
      mouseNavEnabled: false,
      maxImageCacheCount: this.isMobile ? 60 : 250,
      imageLoaderLimit: this.isMobile ? 4 : 8,
      minPixelRatio: 1.0,
      smoothTileEdgesMinZoom: Infinity,
      showNavigationControl: false,
      showNavigator: false,
      animationTime: state.reducedMotion ? 0 : 0.6,
      springStiffness: state.reducedMotion ? 100 : 9,
      minZoomImageRatio: isFull ? 0.72 : 0.55,
      maxZoomPixelRatio: isFull ? (this.isMobile ? 4.5 : 5.5) : 6,
      visibilityRatio: isFull ? 0.85 : 0.65,
      constrainDuringPan: isFull,
      gestureSettingsMouse: {
        dragToPan: false,
        clickToZoom: false,
        dblClickToZoom: false,
        dblClickDragToZoom: false,
        scrollToZoom: false,
        flickEnabled: false,
      },
      gestureSettingsTouch: {
        dragToPan: false,
        clickToZoom: false,
        dblClickToZoom: false,
        dblClickDragToZoom: false,
        pinchToZoom: false,
        pinchRotate: false,
        flickEnabled: false,
      },
      gestureSettingsPen: {
        dragToPan: false,
        clickToZoom: false,
        dblClickToZoom: false,
        dblClickDragToZoom: false,
        pinchToZoom: false,
        flickEnabled: false,
      },
    });

    this.osd.addHandler("open", () => {
      this.refreshOsdDimensions();
      this.updateViewportMinZoom(false);
      this.applyCameraView(this.pendingCameraView ?? this.state.cameraView, true);
      this.osd.viewport?.applyConstraints(true);
      this.pendingCameraView = null;
      this.glCanvas.hidden = !this.glOverlay;
      this.renderOverlayFrame(true);
      this.dismissVeil();
      this.syncCameraViewState();
      this.callbacks.onMapLoadStateChange("ready");
    });
    this.osd.addHandler("open-failed", (event) => {
      console.warn("Failed to open the map drawing", event.message);
      this.pendingCameraView = null;
      this.dismissVeil();
      this.callbacks.onMapLoadStateChange("failed");
    });

    // "update-viewport" fires whenever the drawing is redrawn, which includes every animated frame
    const syncHandler = () => {
      this.syncCameraViewState();
      this.renderOverlayFrame(false, false);
    };
    this.osd.addHandler("update-viewport", syncHandler);
    this.osd.addHandler("resize", () => {
      this.refreshOsdDimensions();
      this.updateViewportMinZoom(true);
      syncHandler();
    });

    this.resizeObserver = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        this.cachedOsdWidth = rect.width;
        this.cachedOsdHeight = rect.height;
      } else {
        this.refreshOsdDimensions();
      }
      this.updateViewportMinZoom(true);
      this.renderOverlayFrame(false);
    });
    this.refreshOsdDimensions();
    this.resizeObserver.observe(osdElement);

    this.cleanupInput = this.installDirectInputController();
    this.renderOverlayFrame(true);
  }

  get hasWebGLOverlay(): boolean {
    return this.glOverlay !== null;
  }

  private createOverlay(): WebGLOverlay | null {
    let overlay: WebGLOverlay;
    try {
      overlay = new WebGLOverlay(this.glCanvas, this.bundle.camera);
    } catch (err) {
      console.warn("Map overlays are unavailable; using the base map", err);
      this.glCanvas.hidden = true;
      return null;
    }
    this.bundle
      .loadDepthTiles((tile) => {
        if (this.glOverlay === overlay) {
          overlay.setDepthTile(tile);
          this.scheduleDepthRedraw();
        } else {
          tile.bitmap.close();
        }
      })
      .catch((err: unknown) => console.warn("Some depth tiles failed to load", err));
    return overlay;
  }

  /** Two dozen tiles arrive in a burst: redraw once for all that came in since the last frame. */
  private scheduleDepthRedraw(): void {
    if (this.depthRedrawRaf) return;
    this.depthRedrawRaf = window.requestAnimationFrame(() => {
      this.depthRedrawRaf = 0;
      this.renderOverlayFrame(false, false);
    });
  }

  openMap(retry = false): void {
    this.pendingCameraView = { ...this.state.cameraView };
    this.glCanvas.hidden = true;
    this.callbacks.onMapLoadStateChange("loading");
    const path = this.bundle.release.variants[this.currentVariant].dziPath;
    const url = new URL(releaseAssetUrl(this.bundle.location, path), window.location.href);
    // A cached 404 must not prevent retrying after the release is restored.
    if (retry) url.searchParams.set("retry", String(Date.now()));
    this.osd.open({ tileSource: url.href });
  }

  setStreetlights(points: Float32Array | null): void {
    this.streetlights = points;
    this.glOverlay?.setStreetlights(points);
    this.renderOverlayFrame(false, false);
  }

  setPedestrians(points: Float32Array | null): void {
    this.pedestrians = points;
    this.glOverlay?.setPedestrians(points);
    this.renderOverlayFrame(false, false);
  }

  setAmbientTraffic(bundle: AmbientTrafficBundle | null): void {
    this.trafficBundle = bundle;
    this.renderOverlayFrame(false, false);
  }

  setWeatherVisual(
    rainIntensity: number,
    windSlope: number,
    cloudCover = 0.25,
    mistIntensity = 0,
    windSpeedKmh = 10,
  ): void {
    const changed =
      Math.abs(this.weatherVisual.rainIntensity - rainIntensity) > 0.02 ||
      Math.abs(this.weatherVisual.cloudCover - cloudCover) > 0.04 ||
      Math.abs(this.weatherVisual.mistIntensity - mistIntensity) > 0.02;
    this.weatherVisual = { rainIntensity, windSlope, cloudCover, mistIntensity, windSpeedKmh };
    if (changed) {
      this.renderOverlayFrame(false, true);
    }
  }

  private dismissVeil(): void {
    if (!this.veilEl || this.veilEl.hidden) return;
    this.veilEl.classList.add("gone");
    window.setTimeout(() => {
      if (this.veilEl?.classList.contains("gone")) {
        this.veilEl.hidden = true;
      }
    }, 520);
  }

  private computeCurrentSky(): { altitudeDeg: number; grade: SkyGrade } {
    const sunDate = getSunDateForHourJst(this.state.sunHourJst);
    const sun = computeYokohamaSun(sunDate);
    return { altitudeDeg: sun.altitudeDeg, grade: computeSkyGrade(sun.altitudeDeg) };
  }

  private writeSkyFilterValues(grade: SkyGrade): void {
    const rainAmt =
      this.weatherVisual.rainIntensity > 0.05 && grade.nightLights < 0.35
        ? Math.min(1, this.weatherVisual.rainIntensity)
        : 0;
    const filterStr =
      rainAmt > 0.02
        ? `${grade.cssFilter ? `${grade.cssFilter} ` : ""}brightness(${(1 - 0.14 * rainAmt).toFixed(3)}) saturate(${(1 - 0.16 * rainAmt).toFixed(3)})`.trim()
        : grade.cssFilter;

    if (this.lastFilterStr !== filterStr) {
      this.lastFilterStr = filterStr;
      this.osdElement.style.filter = filterStr;
    }

    const bgRgb = this.resolveCloudBaseWithRain(grade);
    const bgCss = `rgb(${Math.round(bgRgb[0] * 255)}, ${Math.round(bgRgb[1] * 255)}, ${Math.round(bgRgb[2] * 255)})`;
    if (this.lastBgCss !== bgCss) {
      this.lastBgCss = bgCss;
      this.inputRoot.style.background = bgCss;
      document.documentElement.style.setProperty("--bg", bgCss);
    }

    if (this.skyTintEl) {
      const [sr, sg, sb, sa] = grade.scrimRgba;
      const effA = rainAmt > 0.02 ? Math.max(sa, 0.12 * rainAmt) : sa;
      const effR = rainAmt > 0.02 && sa < 0.1 ? 66 : sr;
      const effG = rainAmt > 0.02 && sa < 0.1 ? 84 : sg;
      const effB = rainAmt > 0.02 && sa < 0.1 ? 108 : sb;
      const scrimKey = effA < 0.005 ? "0" : `${effR},${effG},${effB},${effA.toFixed(3)}`;
      if (this.lastScrimKey !== scrimKey) {
        this.lastScrimKey = scrimKey;
        if (effA < 0.005) {
          this.skyTintEl.style.opacity = "0";
        } else {
          this.skyTintEl.style.background = `rgb(${effR}, ${effG}, ${effB})`;
          this.skyTintEl.style.opacity = effA.toFixed(3);
        }
      }
    }
  }

  private resolveCloudBaseWithRain(grade: SkyGrade): [number, number, number] {
    const r =
      this.weatherVisual.rainIntensity > 0.05 && grade.nightLights < 0.45
        ? Math.min(0.65, this.weatherVisual.rainIntensity * 0.55)
        : 0;
    const overcast: readonly [number, number, number] = [0.62, 0.67, 0.74];
    const mixChan = (v255: number, tVal: number) => (v255 / 255) * (1 - r) + tVal * r;
    return [
      mixChan(grade.cloudBaseRgb[0], overcast[0]),
      mixChan(grade.cloudBaseRgb[1], overcast[1]),
      mixChan(grade.cloudBaseRgb[2], overcast[2]),
    ];
  }

  private resolveCloudShadowWithRain(grade: SkyGrade): [number, number, number] {
    const r =
      this.weatherVisual.rainIntensity > 0.05 && grade.nightLights < 0.45
        ? Math.min(0.65, this.weatherVisual.rainIntensity * 0.55)
        : 0;
    const overcast: readonly [number, number, number] = [0.46, 0.52, 0.61];
    const mixChan = (v255: number, tVal: number) => (v255 / 255) * (1 - r) + tVal * r;
    return [
      mixChan(grade.cloudShadowRgb[0], overcast[0]),
      mixChan(grade.cloudShadowRgb[1], overcast[1]),
      mixChan(grade.cloudShadowRgb[2], overcast[2]),
    ];
  }

  private resolveCloudHighlightWithRain(grade: SkyGrade): [number, number, number] {
    const r =
      this.weatherVisual.rainIntensity > 0.05 && grade.nightLights < 0.45
        ? Math.min(0.65, this.weatherVisual.rainIntensity * 0.55)
        : 0;
    const overcast: readonly [number, number, number] = [0.76, 0.80, 0.85];
    const mixChan = (v255: number, tVal: number) => (v255 / 255) * (1 - r) + tVal * r;
    return [
      mixChan(grade.cloudHighlightRgb[0], overcast[0]),
      mixChan(grade.cloudHighlightRgb[1], overcast[1]),
      mixChan(grade.cloudHighlightRgb[2], overcast[2]),
    ];
  }

  private applySkyFilter(targetAltDeg: number, grade: SkyGrade, immediate: boolean): void {
    this.targetSunAlt = targetAltDeg;

    if (immediate || this.state.reducedMotion) {
      if (this.skyAnimRaf) {
        window.cancelAnimationFrame(this.skyAnimRaf);
        this.skyAnimRaf = 0;
      }
      this.currentSunAlt = targetAltDeg;
      this.writeSkyFilterValues(grade);
      return;
    }

    if (!this.skyAnimRaf) {
      this.skyAnimLastTs = 0;
      const step = (ts: number) => {
        this.skyAnimRaf = 0;
        if (this.isDestroyed) return;
        const dt = Math.min(0.05, (ts - (this.skyAnimLastTs || ts)) / 1000);
        this.skyAnimLastTs = ts;
        const alpha = 1 - Math.exp(-dt / 0.14);
        this.currentSunAlt += (this.targetSunAlt - this.currentSunAlt) * alpha;
        this.writeSkyFilterValues(computeSkyGrade(this.currentSunAlt));

        if (Math.abs(this.targetSunAlt - this.currentSunAlt) > 0.06) {
          this.skyAnimRaf = window.requestAnimationFrame(step);
        } else {
          this.currentSunAlt = this.targetSunAlt;
          this.writeSkyFilterValues(computeSkyGrade(this.targetSunAlt));
        }
      };
      this.skyAnimRaf = window.requestAnimationFrame(step);
    }
  }

  private installDirectInputController(): () => void {
    const cam = {
      vx: 0,
      vy: 0,
      glide: false,
      zoomTo: null as number | null,
      zoomAt: null as OpenSeadragon.Point | null,
      samples: [] as Array<{ t: number; dx: number; dy: number }>,
      raf: 0,
      last: 0,
      wheelRaf: 0,
      wheelZFactor: 1,
      wheelDx: 0,
      wheelDy: 0,
      wheelAt: null as OpenSeadragon.Point | null,
      wheelSettleTimer: 0,
    };

    const isFull = isFullYokohamaCamera(this.camera);
    const panPx = (dx: number, dy: number) => {
      const vp = this.osd.viewport;
      if (!vp) return;
      vp.panBy(vp.deltaPointsFromPixels(new OpenSeadragon.Point(dx, dy)), true);
      if (isFull) {
        vp.applyConstraints(true);
      }
    };

    const clampZoom = (z: number): number => {
      const vp = this.osd.viewport;
      if (!vp) return z;
      return Math.min(vp.getMaxZoom(), Math.max(vp.getMinZoom(), z));
    };

    const outOfBounds = (): boolean => {
      const vp = this.osd.viewport;
      if (!vp) return false;
      const b = vp.getBounds(true);
      const c = vp.getConstrainedBounds(true);
      return Math.abs(b.x - c.x) + Math.abs(b.y - c.y) > b.width * 0.002;
    };

    const stopPhysics = () => {
      cam.glide = false;
      cam.vx = 0;
      cam.vy = 0;
      cam.zoomTo = null;
      cam.zoomAt = null;
    };

    const runLoop = () => {
      if (!cam.raf && !this.isDestroyed) {
        cam.raf = window.requestAnimationFrame(tick);
      }
    };

    const tick = (t: number) => {
      cam.raf = 0;
      if (this.isDestroyed) return;
      const vp = this.osd.viewport;
      if (!vp) {
        cam.last = 0;
        return;
      }
      const dt = Math.min(0.05, (t - (cam.last || t)) / 1000);
      cam.last = t;
      let busy = false;

      if (cam.glide) {
        panPx(-cam.vx * dt, -cam.vy * dt);
        const damp = Math.exp(-dt / (outOfBounds() ? 0.08 : 0.34));
        cam.vx *= damp;
        cam.vy *= damp;
        if (Math.hypot(cam.vx, cam.vy) < 12) {
          cam.glide = false;
          vp.applyConstraints(this.state.reducedMotion);
        } else {
          busy = true;
        }
      }

      if (cam.zoomTo !== null) {
        const z = vp.getZoom(true);
        const nz = z * Math.pow(cam.zoomTo / z, 1 - Math.exp(-dt / 0.085));
        vp.zoomTo(nz, cam.zoomAt ?? undefined, true);
        if (isFull) vp.applyConstraints(true);
        if (Math.abs(Math.log(cam.zoomTo / Math.max(1e-6, nz))) < 0.002) {
          vp.zoomTo(cam.zoomTo, cam.zoomAt ?? undefined, true);
          cam.zoomTo = null;
          cam.zoomAt = null;
          vp.applyConstraints(isFull || this.state.reducedMotion);
        } else {
          busy = true;
        }
      }

      if (busy) {
        runLoop();
      } else {
        cam.last = 0;
      }
    };

    const zoomStep = (factor: number, pixel: OpenSeadragon.Point) => {
      const vp = this.osd.viewport;
      if (!vp) return;
      cam.glide = false;
      const base = cam.zoomTo ?? vp.getZoom(true);
      const target = clampZoom(base * factor);
      const refPt = vp.pointFromPixel(pixel, true);
      if (this.state.reducedMotion) {
        cam.zoomTo = null;
        vp.zoomTo(target, refPt, true);
        vp.applyConstraints(true);
        return;
      }
      cam.zoomTo = target;
      cam.zoomAt = refPt;
      cam.last = 0;
      runLoop();
    };
    this.zoomStepFn = zoomStep;

    const pushSample = (dx: number, dy: number) => {
      const now = performance.now();
      cam.samples.push({ t: now, dx, dy });
      while (cam.samples.length > 0 && now - cam.samples[0]!.t > 90) {
        cam.samples.shift();
      }
    };

    const startGlideFromSamples = () => {
      const vp = this.osd.viewport;
      const now = performance.now();
      const recent = cam.samples.filter((s) => now - s.t < 90);
      cam.samples = [];
      if (!this.state.reducedMotion && recent.length >= 2) {
        const spanSec = Math.max(16, now - recent[0]!.t) / 1000;
        let vx = recent.reduce((acc, s) => acc + s.dx, 0) / spanSec;
        let vy = recent.reduce((acc, s) => acc + s.dy, 0) / spanSec;
        const speed = Math.hypot(vx, vy);
        if (speed > 4200) {
          vx *= 4200 / speed;
          vy *= 4200 / speed;
        }
        if (speed > 60) {
          cam.vx = vx;
          cam.vy = vy;
          cam.glide = true;
          cam.last = 0;
          runLoop();
          return;
        }
      }
      vp?.applyConstraints(this.state.reducedMotion);
    };

    const isUiChrome = (target: EventTarget | null): boolean =>
      target instanceof Element && Boolean(target.closest(UI_CHROME_SELECTOR));

    // Prevent iOS Safari native pinch-zoom from fighting the viewer
    const onGestureBlock = (ev: Event) => {
      if (isUiChrome(ev.target)) return;
      ev.preventDefault();
    };
    this.inputRoot.addEventListener("gesturestart", onGestureBlock, { passive: false });
    this.inputRoot.addEventListener("gesturechange", onGestureBlock, { passive: false });
    this.inputRoot.addEventListener("gestureend", onGestureBlock, { passive: false });

    // Direct touch pan + non-inverted pinch controller (also supports dragging from map labels)
    let touchMode: "none" | "pan" | "pinch" = "none";
    let wasPinching = false;
    let lastTouchX = 0;
    let lastTouchY = 0;
    let startTouchX = 0;
    let startTouchY = 0;
    let touchTotalMove = 0;
    let lastPinchDist = 0;
    let lastPinchMidX = 0;
    let lastPinchMidY = 0;
    let lastTapAt = 0;
    let lastTapX = 0;
    let lastTapY = 0;
    let touchLabelTarget: HTMLButtonElement | null = null;

    const onTouchStart = (e: TouchEvent) => {
      if (isUiChrome(e.target)) return;
      if (e.cancelable) e.preventDefault();
      stopPhysics();
      cam.samples = [];
      this.callbacks.onUserInteract?.();

      const labelBtn =
        e.target instanceof Element
          ? e.target.closest<HTMLButtonElement>(PIN_SELECTOR)
          : null;

      if (e.touches.length === 1) {
        const t = e.touches[0]!;
        touchMode = "pan";
        wasPinching = false;
        touchLabelTarget = labelBtn;
        lastTouchX = startTouchX = t.clientX;
        lastTouchY = startTouchY = t.clientY;
        touchTotalMove = 0;
      } else if (e.touches.length >= 2) {
        const t0 = e.touches[0]!;
        const t1 = e.touches[1]!;
        touchMode = "pinch";
        wasPinching = true;
        touchLabelTarget = null;
        lastPinchDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        lastPinchMidX = (t0.clientX + t1.clientX) * 0.5;
        lastPinchMidY = (t0.clientY + t1.clientY) * 0.5;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (touchMode === "none") return;
      if (e.cancelable) e.preventDefault();
      const vp = this.osd.viewport;
      if (!vp) return;

      if (e.touches.length >= 2) {
        const t0 = e.touches[0]!;
        const t1 = e.touches[1]!;
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        const midX = (t0.clientX + t1.clientX) * 0.5;
        const midY = (t0.clientY + t1.clientY) * 0.5;

        if (touchMode !== "pinch") {
          touchMode = "pinch";
          wasPinching = true;
          lastPinchDist = dist;
          lastPinchMidX = midX;
          lastPinchMidY = midY;
          return;
        }

        const dx = midX - lastPinchMidX;
        const dy = midY - lastPinchMidY;
        if (dx !== 0 || dy !== 0) {
          panPx(-dx, -dy);
        }

        const rect = this.osdElement.getBoundingClientRect();
        const refPt = vp.pointFromPixel(
          new OpenSeadragon.Point(midX - rect.left, midY - rect.top),
          true,
        );
        const nextZoom = computePinchZoom(
          vp.getZoom(true),
          lastPinchDist,
          dist,
          vp.getMinZoom(),
          vp.getMaxZoom(),
        );
        vp.zoomTo(nextZoom, refPt, true);
        if (isFull) {
          vp.applyConstraints(true);
        }

        lastPinchDist = dist;
        lastPinchMidX = midX;
        lastPinchMidY = midY;
      } else if (e.touches.length === 1) {
        const t = e.touches[0]!;
        if (touchMode !== "pan") {
          touchMode = "pan";
          lastTouchX = t.clientX;
          lastTouchY = t.clientY;
          cam.samples = [];
          return;
        }
        const dx = t.clientX - lastTouchX;
        const dy = t.clientY - lastTouchY;
        const wasStill = touchTotalMove < 10;
        touchTotalMove += Math.hypot(dx, dy);
        if (wasStill && touchTotalMove >= 10) this.callbacks.onUserPan?.();
        panPx(-dx, -dy);
        pushSample(dx, dy);
        lastTouchX = t.clientX;
        lastTouchY = t.clientY;
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (touchMode === "none") return;
      if (e.touches.length === 1) {
        const t = e.touches[0]!;
        touchMode = "pan";
        lastTouchX = t.clientX;
        lastTouchY = t.clientY;
        cam.samples = [];
        return;
      }
      if (e.touches.length === 0) {
        const isTap = !wasPinching && touchTotalMove < 10 && touchMode === "pan";
        const tappedBtn = touchLabelTarget;
        touchMode = "none";
        touchLabelTarget = null;
        if (isTap) {
          if (e.cancelable) e.preventDefault();
          if (tappedBtn && tappedBtn.isConnected) {
            tappedBtn.click();
            return;
          }
          const rect = this.osdElement.getBoundingClientRect();
          const pt = new OpenSeadragon.Point(startTouchX - rect.left, startTouchY - rect.top);
          const now = performance.now();
          if (
            now - lastTapAt < 280 &&
            Math.hypot(startTouchX - lastTapX, startTouchY - lastTapY) < 32
          ) {
            lastTapAt = 0;
            zoomStep(2, pt);
            return;
          }
          lastTapAt = now;
          lastTapX = startTouchX;
          lastTapY = startTouchY;
          this.handleClick(pt);
          return;
        }

        if (!wasPinching) {
          startGlideFromSamples();
        } else {
          this.osd.viewport?.applyConstraints(this.state.reducedMotion);
        }
        wasPinching = false;
      }
    };

    const onTouchCancel = () => {
      touchMode = "none";
      touchLabelTarget = null;
      wasPinching = false;
      cam.samples = [];
      this.osd.viewport?.applyConstraints(this.state.reducedMotion);
    };

    this.inputRoot.addEventListener("touchstart", onTouchStart, { passive: false });
    this.inputRoot.addEventListener("touchmove", onTouchMove, { passive: false });
    this.inputRoot.addEventListener("touchend", onTouchEnd, { passive: false });
    this.inputRoot.addEventListener("touchcancel", onTouchCancel, { passive: false });

    // Pointer drag + click + double-click for desktop/pen (OSD mouseNavEnabled=false keeps pointerdown unobstructed)
    let activePointerId: number | null = null;
    let mouseMoved = 0;
    let lastMouseX = 0;
    let lastMouseY = 0;
    let lastClickAt = 0;
    let lastClickX = 0;
    let lastClickY = 0;
    let suppressNextLabelClick = false;
    let mouseStartedOnLabel = false;

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      if (e.button !== 0 || isUiChrome(e.target)) return;
      activePointerId = e.pointerId;
      mouseMoved = 0;
      mouseStartedOnLabel =
        e.target instanceof Element && Boolean(e.target.closest(PIN_SELECTOR));
      if (!mouseStartedOnLabel) {
        e.preventDefault();
      }
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      stopPhysics();
      cam.samples = [];
      this.callbacks.onUserInteract?.();
      this.callbacks.onHover?.(null, 0, 0);
    };

    let hoverRaf = 0;
    let hoverInside = false;
    let hoverX = 0;
    let hoverY = 0;
    let hoverTarget: EventTarget | null = null;
    const runHover = () => {
      hoverRaf = 0;
      if (!this.callbacks.onHover || !hoverInside || activePointerId !== null) return;
      if (
        isUiChrome(hoverTarget) ||
        (hoverTarget instanceof Element && hoverTarget.closest(PIN_SELECTOR))
      ) {
        this.inputRoot.classList.remove("is-pointing");
        this.callbacks.onHover(null, hoverX, hoverY);
        return;
      }
      const rect = this.osdElement.getBoundingClientRect();
      const hoverPt = new OpenSeadragon.Point(hoverX - rect.left, hoverY - rect.top);
      const pick = this.pickAt(hoverPt);
      if (!pick && this.osd.isOpen()) {
        const at = this.osd.viewport.viewerElementToImageCoordinates(hoverPt);
        if (!this.bundle.surfaceIds.isReady(at.x, at.y)) {
          void this.bundle.surfaceIds.ensure(at.x, at.y).then(() => {
            if (!hoverRaf && !this.isDestroyed) hoverRaf = window.requestAnimationFrame(runHover);
          });
        }
      }
      this.inputRoot.classList.toggle("is-pointing", pick !== null);
      this.callbacks.onHover(pick, hoverX, hoverY);
    };
    const onHoverMove = (e: PointerEvent) => {
      if (e.pointerType === "touch" || activePointerId !== null) return;
      hoverX = e.clientX;
      hoverY = e.clientY;
      hoverTarget = e.target;
      hoverInside = true;
      if (!hoverRaf) hoverRaf = window.requestAnimationFrame(runHover);
    };
    const onHoverLeave = () => {
      if (hoverRaf) window.cancelAnimationFrame(hoverRaf);
      hoverRaf = 0;
      hoverInside = false;
      this.inputRoot.classList.remove("is-pointing");
      this.callbacks.onHover?.(null, 0, 0);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (activePointerId === null || e.pointerId !== activePointerId) return;
      const dx = e.clientX - lastMouseX;
      const dy = e.clientY - lastMouseY;
      const wasStill = mouseMoved < 3;
      mouseMoved += Math.hypot(dx, dy);
      if (mouseMoved >= 3) {
        this.inputRoot.classList.add("is-dragging");
        if (wasStill) this.callbacks.onUserPan?.();
      }
      panPx(-dx, -dy);
      pushSample(dx, dy);
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (activePointerId === null || e.pointerId !== activePointerId) return;
      activePointerId = null;
      this.inputRoot.classList.remove("is-dragging");
      const onLabel = mouseStartedOnLabel;
      mouseStartedOnLabel = false;
      if (mouseMoved < 6) {
        if (onLabel) {
          // Let native button click handle label selection
          return;
        }
        const rect = this.osdElement.getBoundingClientRect();
        const pt = new OpenSeadragon.Point(e.clientX - rect.left, e.clientY - rect.top);
        const now = performance.now();
        if (
          now - lastClickAt < 280 &&
          Math.hypot(e.clientX - lastClickX, e.clientY - lastClickY) < 8
        ) {
          lastClickAt = 0;
          zoomStep(e.shiftKey ? 0.5 : 2, pt);
          return;
        }
        lastClickAt = now;
        lastClickX = e.clientX;
        lastClickY = e.clientY;
        this.handleClick(pt);
        return;
      }
      if (onLabel) {
        suppressNextLabelClick = true;
        window.setTimeout(() => {
          suppressNextLabelClick = false;
        }, 80);
      }
      startGlideFromSamples();
    };

    const onPointerCancel = (e: PointerEvent) => {
      if (activePointerId === null || e.pointerId !== activePointerId) return;
      activePointerId = null;
      this.inputRoot.classList.remove("is-dragging");
      mouseStartedOnLabel = false;
      cam.samples = [];
      this.osd.viewport?.applyConstraints(this.state.reducedMotion);
    };

    const onLabelCaptureClick = (e: MouseEvent) => {
      if (suppressNextLabelClick) {
        suppressNextLabelClick = false;
        e.preventDefault();
        e.stopPropagation();
      }
    };

    this.inputRoot.addEventListener("pointerdown", onPointerDown);
    this.inputRoot.addEventListener("pointermove", onHoverMove);
    this.inputRoot.addEventListener("pointerleave", onHoverLeave);
    this.inputRoot.addEventListener("click", onLabelCaptureClick, true);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);

    // Smooth wheel / trackpad zoom & shift-pan (bypasses OSD 50ms throttle)
    const applyWheel = () => {
      cam.wheelRaf = 0;
      const vp = this.osd.viewport;
      if (!vp) return;
      if (cam.wheelDx !== 0 || cam.wheelDy !== 0) {
        panPx(cam.wheelDx, cam.wheelDy);
      }
      if (cam.wheelZFactor !== 1 && cam.wheelAt) {
        const nextZoom = clampZoom(vp.getZoom(true) * cam.wheelZFactor);
        vp.zoomTo(nextZoom, vp.pointFromPixel(cam.wheelAt, true), true);
        if (isFull) {
          vp.applyConstraints(true);
        }
      }
      cam.wheelDx = 0;
      cam.wheelDy = 0;
      cam.wheelZFactor = 1;
      window.clearTimeout(cam.wheelSettleTimer);
      cam.wheelSettleTimer = window.setTimeout(() => {
        this.osd.viewport?.applyConstraints(isFull || this.state.reducedMotion);
      }, 180);
    };

    const onWheel = (ev: WheelEvent) => {
      if (isUiChrome(ev.target)) return;
      ev.preventDefault();
      ev.stopPropagation();
      this.callbacks.onUserInteract?.();

      const rect = this.osdElement.getBoundingClientRect();
      const at = new OpenSeadragon.Point(ev.clientX - rect.left, ev.clientY - rect.top);
      const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1;
      const isMouseWheel =
        ev.deltaMode !== 0 ||
        (ev.deltaX === 0 && Math.abs(ev.deltaY) >= 40 && Number.isInteger(ev.deltaY));

      if (ev.ctrlKey) {
        stopPhysics();
        cam.wheelZFactor *= computeWheelZoomFactor(ev.deltaY, ev.deltaMode, true);
        cam.wheelAt = at;
      } else if (isMouseWheel) {
        const stepPow = -Math.sign(ev.deltaY) * Math.min(3, Math.abs(ev.deltaY * unit) / 100 || 1);
        zoomStep(Math.pow(1.45, stepPow), at);
        return;
      } else if (ev.shiftKey) {
        cam.glide = false;
        cam.wheelDx += -ev.deltaX * unit;
        cam.wheelDy += -ev.deltaY * unit;
      } else {
        stopPhysics();
        cam.wheelZFactor *= computeWheelZoomFactor(ev.deltaY, ev.deltaMode, false);
        cam.wheelAt = at;
      }

      if (!cam.wheelRaf) {
        cam.wheelRaf = window.requestAnimationFrame(applyWheel);
      }
    };

    this.inputRoot.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      this.zoomStepFn = null;
      this.inputRoot.classList.remove("is-dragging");
      if (cam.raf) window.cancelAnimationFrame(cam.raf);
      if (cam.wheelRaf) window.cancelAnimationFrame(cam.wheelRaf);
      window.clearTimeout(cam.wheelSettleTimer);
      this.inputRoot.removeEventListener("gesturestart", onGestureBlock);
      this.inputRoot.removeEventListener("gesturechange", onGestureBlock);
      this.inputRoot.removeEventListener("gestureend", onGestureBlock);
      this.inputRoot.removeEventListener("touchstart", onTouchStart);
      this.inputRoot.removeEventListener("touchmove", onTouchMove);
      this.inputRoot.removeEventListener("touchend", onTouchEnd);
      this.inputRoot.removeEventListener("touchcancel", onTouchCancel);
      this.inputRoot.removeEventListener("pointerdown", onPointerDown);
      this.inputRoot.removeEventListener("pointermove", onHoverMove);
      this.inputRoot.removeEventListener("pointerleave", onHoverLeave);
      if (hoverRaf) window.cancelAnimationFrame(hoverRaf);
      this.inputRoot.removeEventListener("click", onLabelCaptureClick, true);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      this.inputRoot.removeEventListener("wheel", onWheel);
    };
  }

  private refreshOsdDimensions(): void {
    const w = this.osdElement.clientWidth;
    const h = this.osdElement.clientHeight;
    if (w > 0 && h > 0) {
      this.cachedOsdWidth = w;
      this.cachedOsdHeight = h;
    }
  }

  private updateViewportMinZoom(applyBounds = true): void {
    const vp = this.osd.viewport;
    if (!vp) return;
    if (this.cachedOsdWidth <= 0 || this.cachedOsdHeight <= 0) {
      this.refreshOsdDimensions();
    }
    if (this.cachedOsdWidth <= 0 || this.cachedOsdHeight <= 0) return;
    const minZoom = computeFullMapMinZoom(this.camera, this.cachedOsdWidth, this.cachedOsdHeight);
    const maxZoom = computeFullMapMaxZoom(this.camera, this.cachedOsdWidth, this.cachedOsdHeight);
    (vp as unknown as { minZoomLevel: number }).minZoomLevel = minZoom;
    (vp as unknown as { maxZoomLevel: number }).maxZoomLevel = maxZoom;
    if (applyBounds) {
      const z = vp.getZoom(true);
      if (z < minZoom) {
        vp.zoomTo(minZoom, undefined, true);
      } else if (z > maxZoom) {
        vp.zoomTo(maxZoom, undefined, true);
      }
      if (isFullYokohamaCamera(this.camera)) {
        vp.applyConstraints(true);
      }
    }
  }

  updateState(
    nextState: ViewerState,
    feedState: ResolvedFeedState | null,
    trainsState: readonly ResolvedTrain[] = this.trainsState,
    forceSkyRefresh = false,
    planesState: readonly ResolvedPlane[] = this.planesState,
    airCabinsState: readonly ResolvedAirCabinGondola[] = this.airCabinsState,
  ): void {
    const prevSun = this.state.sunHourJst;
    const prevTheme = this.state.theme;
    this.state = nextState;
    this.feedState = feedState;
    this.trainsState = trainsState;
    this.planesState = planesState;
    this.airCabinsState = airCabinsState;

    if (nextState.variant !== this.currentVariant) {
      this.currentVariant = nextState.variant;
      this.openMap();
    }

    const lightingChanged =
      forceSkyRefresh || prevSun !== nextState.sunHourJst || prevTheme !== nextState.theme;
    this.renderOverlayFrame(false, lightingChanged);
  }

  panToLonLat(lon: number, lat: number, elevM: number, zoom?: number): void {
    const rect = this.osdElement.getBoundingClientRect();
    const targetZoom =
      zoom ??
      computeLandmarkZoom(
        this.camera,
        rect.width > 0 ? rect.width : window.innerWidth,
        rect.height > 0 ? rect.height : window.innerHeight,
      );
    const img = localToImage(this.camera, wgs84ToLocal(this.camera, lon, lat, elevM));
    this.applyCameraView(
      { centerImgX: img.px, centerImgY: img.py, zoom: targetZoom },
      this.state.reducedMotion,
    );
  }

  panToImagePx(imgX: number, imgY: number, immediately = false): void {
    if (!this.osd.viewport) return;
    const vpPoint = this.osd.viewport.imageToViewportCoordinates(
      Math.max(0, Math.min(this.camera.imageWidthPx, imgX)),
      Math.max(0, Math.min(this.camera.imageHeightPx, imgY)),
    );
    this.osd.viewport.panTo(vpPoint, immediately || this.state.reducedMotion);
    if (immediately) {
      this.osd.viewport.applyConstraints(true);
    }
  }

  resetView(): void {
    const isFullMap = isFullYokohamaCamera(this.camera);
    const rect = this.osdElement.getBoundingClientRect();
    const vw = rect.width > 0 ? rect.width : window.innerWidth;
    const vh = rect.height > 0 ? rect.height : window.innerHeight;
    this.applyCameraView(
      {
        centerImgX: isFullMap ? RED_BRICK_CENTER_IMG.x : this.camera.imageWidthPx * 0.66,
        centerImgY: isFullMap ? RED_BRICK_CENTER_IMG.y : this.camera.imageHeightPx * 0.59,
        zoom: isFullMap ? computeDefaultFullMapZoom(this.camera, vw, vh) : 2.25,
      },
      this.state.reducedMotion,
    );
  }

  getViewportInfo(): ViewportImageBounds | null {
    if (!this.osd.viewport) return null;
    const bounds = this.getViewportImageBounds();
    if (!bounds) return null;
    return {
      topLeft: bounds.topLeft,
      bottomRight: bounds.bottomRight,
      widthCssPx: bounds.cssWidth,
      heightCssPx: bounds.cssHeight,
      zoom: this.osd.viewport.getZoom(true),
    };
  }

  zoomBy(factor: number): void {
    if (!this.osd.viewport) return;
    const rect = this.osdElement.getBoundingClientRect();
    if (this.zoomStepFn && rect.width > 0 && rect.height > 0) {
      this.zoomStepFn(
        factor,
        new OpenSeadragon.Point(rect.width * 0.5, rect.height * 0.5),
      );
      return;
    }
    this.osd.viewport.zoomBy(factor, undefined, this.state.reducedMotion);
    this.osd.viewport.applyConstraints(this.state.reducedMotion);
  }

  panByCssPx(dx: number, dy: number): void {
    if (!this.osd.viewport) return;
    const delta = this.osd.viewport.deltaPointsFromPixels(new OpenSeadragon.Point(dx, dy));
    this.osd.viewport.panBy(delta, this.state.reducedMotion);
    this.osd.viewport.applyConstraints(this.state.reducedMotion);
  }

  private applyCameraView(
    view: { centerImgX: number; centerImgY: number; zoom: number },
    immediately: boolean,
  ): void {
    if (!this.osd.viewport) return;
    const vpPoint = this.osd.viewport.imageToViewportCoordinates(view.centerImgX, view.centerImgY);
    this.osd.viewport.panTo(vpPoint, immediately);
    this.osd.viewport.zoomTo(view.zoom, undefined, immediately);
    if (immediately && isFullYokohamaCamera(this.camera)) {
      this.osd.viewport.applyConstraints(true);
    }
  }

  private syncCameraViewState(): void {
    if (!this.osd.viewport || this.pendingCameraView || !this.osd.isOpen()) return;
    const centerVp = this.osd.viewport.getCenter(true);
    const centerImg = this.osd.viewport.viewportToImageCoordinates(centerVp);
    const zoom = this.osd.viewport.getZoom(true);
    this.callbacks.onViewChanged(centerImg.x, centerImg.y, zoom);
  }

  private getViewportImageBounds(): {
    topLeft: { x: number; y: number };
    bottomRight: { x: number; y: number };
    cssWidth: number;
    cssHeight: number;
  } | null {
    if (!this.osd.viewport || !this.osd.isOpen()) return null;
    if (this.cachedOsdWidth <= 0 || this.cachedOsdHeight <= 0) {
      this.refreshOsdDimensions();
    }
    const cssWidth = this.cachedOsdWidth;
    const cssHeight = this.cachedOsdHeight;
    if (cssWidth <= 0 || cssHeight <= 0) return null;

    const tl = this.osd.viewport.viewerElementToImageCoordinates(new OpenSeadragon.Point(0, 0));
    const br = this.osd.viewport.viewerElementToImageCoordinates(
      new OpenSeadragon.Point(cssWidth, cssHeight),
    );
    return {
      topLeft: { x: tl.x, y: tl.y },
      bottomRight: { x: br.x, y: br.y },
      cssWidth,
      cssHeight,
    };
  }

  /**
   * Diagnostic measurement for Step 2 sync acceptance (<= 2 CSS px marker drift).
   */
  measureMaxMarkerDriftCssPx(): number {
    if (!this.osd.viewport) return 0;
    const bounds = this.getViewportImageBounds();
    if (!bounds) return 0;

    let maxDrift = 0;
    for (const gcp of this.bundle.gcps) {
      const img = localToImage(
        this.camera,
        wgs84ToLocal(this.camera, gcp.lon, gcp.lat, gcp.elevationM),
      );
      const osdPx = this.osd.viewport.imageToViewerElementCoordinates(
        new OpenSeadragon.Point(img.px, img.py),
      );
      const ndc = imagePxToNdc(img.px, img.py, bounds.topLeft, bounds.bottomRight);
      const glCssX = (ndc.x * 0.5 + 0.5) * bounds.cssWidth;
      const glCssY = (0.5 - ndc.y * 0.5) * bounds.cssHeight;
      const drift = Math.hypot(osdPx.x - glCssX, osdPx.y - glCssY);
      if (drift > maxDrift) maxDrift = drift;
    }
    return maxDrift;
  }

  renderOverlayFrame(immediateSky = false, updateSky = true): void {
    if (this.isDestroyed) return;
    const { altitudeDeg, grade } = this.computeCurrentSky();
    if (updateSky || immediateSky) {
      this.applySkyFilter(altitudeDeg, grade, immediateSky);
    }

    if (!this.glOverlay) return;
    const bounds = this.getViewportImageBounds();
    if (!bounds) return;
    const sunDate = getSunDateForHourJst(this.state.sunHourJst);

    const selectedVehicleId =
      this.state.selected?.kind === "vehicle" ? this.state.selected.vehicle.entityId : null;
    const selectedTrainId =
      this.state.selected?.kind === "train" ? this.state.selected.train.id : null;
    const selectedPlaneId =
      this.state.selected?.kind === "plane" ? this.state.selected.plane.id : null;
    const selectedAirCabinId =
      this.state.selected?.kind === "aircabin" ? this.state.selected.cabin.id : null;
    const selectedRideCarId =
      this.state.selected?.kind === "ridealong" ? this.state.selected.car.carId : null;
    const selectedPortCallId =
      this.state.selected?.kind === "portcall" ? this.state.selected.portCall.id : null;

    const imgPxPerCssPx =
      (bounds.bottomRight.x - bounds.topLeft.x) / Math.max(1, bounds.cssWidth);
    const carAlpha = this.state.showTraffic
      ? Math.min(1, Math.max(0, (4.8 - imgPxPerCssPx) / 2.2))
      : 0;
    const pedAlpha = this.state.showPedestrians
      ? Math.min(1, Math.max(0, (3.6 - imgPxPerCssPx) / 1.8))
      : 0;
    const hourJst =
      this.state.sunHourJst !== null
        ? this.state.sunHourJst
        : (() => {
            const jst = new Date(sunDate.getTime() + 9 * 3600_000);
            return jst.getUTCHours() + jst.getUTCMinutes() / 60;
          })();
    this.lastHourJst = hourJst;
    const ambientCars =
      (carAlpha > 0.01 || (this.state.showTraffic && selectedRideCarId !== null)) &&
      this.trafficBundle
        ? sampleVisibleAmbientCars(
            this.trafficBundle,
            bounds.topLeft,
            bounds.bottomRight,
            this.state.simTimeSec,
            this.camera,
            420,
            hourJst,
            selectedRideCarId,
          )
        : [];
    this.lastVisibleCars = ambientCars;

    const cosmoClock = resolveCosmoClockState(
      sunDate,
      this.state.simTimeSec,
      this.state.reducedMotion,
    );

    this.glOverlay.render({
      viewTopLeftImgPx: bounds.topLeft,
      viewBottomRightImgPx: bounds.bottomRight,
      viewportCssWidth: bounds.cssWidth,
      viewportCssHeight: bounds.cssHeight,
      glowTintRgba: grade.glowRgba,
      skyTintRgb: grade.matrixRgb,
      cloudShadowRgb: this.resolveCloudShadowWithRain(grade),
      cloudBaseRgb: this.resolveCloudBaseWithRain(grade),
      cloudHighlightRgb: this.resolveCloudHighlightWithRain(grade),
      nightIntensity: grade.nightLights,
      vehicleBrightness: grade.vehicleBrightness,
      simTimeSec: this.state.fxTimeSec,
      showDepthMap: this.state.showDepthMap,
      xrayOcclusion: this.state.xrayOcclusion,
      showTileGrid: this.state.showTileGrid,
      showGcps: this.state.showGcps,
      showDeckTestPoint: this.state.showDeckTestPoint,
      vehicles: this.state.showBuses ? (this.feedState?.vehicles ?? []) : [],
      trains: this.state.showTrains ? this.trainsState : [],
      ambientCars,
      carAlpha,
      pedAlpha,
      rainIntensity: this.weatherVisual.rainIntensity,
      windSlope: this.weatherVisual.windSlope,
      sunAltitudeDeg: altitudeDeg,
      cloudCover: this.weatherVisual.cloudCover,
      mistIntensity: this.weatherVisual.mistIntensity,
      windSpeedKmh: this.weatherVisual.windSpeedKmh,
      reducedMotion: this.state.reducedMotion,
      selectedVehicleId,
      selectedTrainId,
      selectedPlaneId,
      selectedAirCabinId,
      selectedRideCarId,
      selectedPortCallId,
      gcps: this.bundle.gcps,
      deckTestPoint: this.bundle.deckTestPoint,
      portCalls: this.state.showBoats ? (this.feedState?.portCalls ?? []) : [],
      planes: this.state.showPlanes ? this.planesState : [],
      airCabins: this.state.showAirCabin ? this.airCabinsState : [],
      showAirCabin: this.state.showAirCabin,
      cosmoClock,
      showCosmoClock: this.state.showCosmoClock,
    });
  }

  private handleClick(viewerPos: OpenSeadragon.Point): void {
    const pick = this.pickAt(viewerPos);
    if (!pick) {
      const vp = this.osd.viewport;
      if (vp && this.osd.isOpen()) {
        // Nothing moving here, and which building this is has not been loaded yet: look, then decide
        const at = vp.viewerElementToImageCoordinates(viewerPos);
        if (!this.bundle.surfaceIds.isReady(at.x, at.y)) {
          const clickId = ++this.lastClickId;
          void this.bundle.surfaceIds.ensure(at.x, at.y).then(() => {
            if (this.isDestroyed || clickId !== this.lastClickId) return;
            this.dispatchPick(this.pickBuildingAt(at.x, at.y));
          });
          return;
        }
      }
    }
    this.lastClickId++;
    this.dispatchPick(pick);
  }

  private dispatchPick(pick: MapPick | null): void {
    if (!pick) {
      this.callbacks.onClearSelection();
      return;
    }
    switch (pick.kind) {
      case "vehicle":
        this.callbacks.onSelectVehicle(pick.vehicle);
        return;
      case "train":
        this.callbacks.onSelectTrain(pick.train);
        return;
      case "plane":
        this.callbacks.onSelectPlane?.(pick.plane);
        return;
      case "aircabin":
        this.callbacks.onSelectAirCabin?.(pick.cabin);
        return;
      case "ridealong":
        this.callbacks.onSelectRideAlong?.(pick.car);
        return;
      case "portcall":
        this.callbacks.onSelectPortCall(pick.portCall);
        return;
      case "landmark":
        this.callbacks.onSelectLandmark(pick.landmark);
        return;
      case "feature":
        this.callbacks.onSelectFeature(pick.feature, pick.lon, pick.lat);
        return;
    }
  }

  /** What is drawn at a point of the viewer element: sky & moving things first, then the building under it. */
  pickAt(viewerPos: OpenSeadragon.Point): MapPick | null {
    if (!this.osd.viewport || !this.osd.isOpen()) return null;
    const imgPt = this.osd.viewport.viewerElementToImageCoordinates(viewerPos);

    // 0a. Check airborne aircraft first (highest layer)
    if (this.glOverlay && this.state.showPlanes && this.planesState.length > 0) {
      for (const p of this.planesState) {
        const pImg = localToImage(
          this.camera,
          wgs84ToLocal(this.camera, p.lon, p.lat, p.displayElevM + 2.5),
        );
        const pScreen = this.osd.viewport.imageToViewerElementCoordinates(
          new OpenSeadragon.Point(pImg.px, pImg.py),
        );
        if (Math.hypot(viewerPos.x - pScreen.x, viewerPos.y - pScreen.y) <= 32) {
          return { kind: "plane", plane: p };
        }
      }
    }

    // 0b. Check YOKOHAMA AIR CABIN gondolas
    if (this.glOverlay && this.state.showAirCabin && this.airCabinsState.length > 0) {
      for (const cabin of this.airCabinsState) {
        const gImg = localToImage(
          this.camera,
          wgs84ToLocal(this.camera, cabin.lon, cabin.lat, cabin.cableElevM - 2.6),
        );
        const gScreen = this.osd.viewport.imageToViewerElementCoordinates(
          new OpenSeadragon.Point(gImg.px, gImg.py),
        );
        if (Math.hypot(viewerPos.x - gScreen.x, viewerPos.y - gScreen.y) <= 24) {
          return { kind: "aircabin", cabin };
        }
      }
    }

    // 1. Check vehicles first
    if (this.glOverlay && this.feedState && this.state.showBuses) {
      for (const rv of this.feedState.vehicles) {
        const vImg = localToImage(
          this.camera,
          wgs84ToLocal(this.camera, rv.record.lon, rv.record.lat, rv.record.roadElevationM + 1.5),
        );
        const vScreen = this.osd.viewport.imageToViewerElementCoordinates(
          new OpenSeadragon.Point(vImg.px, vImg.py),
        );
        if (Math.hypot(viewerPos.x - vScreen.x, viewerPos.y - vScreen.y) <= 28) {
          return { kind: "vehicle", vehicle: rv };
        }
      }
    }

    // 1b. Check railway trains (hit test across every car in consist)
    if (this.glOverlay && this.state.showTrains && this.trainsState.length > 0) {
      for (const tr of this.trainsState) {
        for (const car of tr.cars) {
          const cImg = localToImage(
            this.camera,
            wgs84ToLocal(this.camera, car.lon, car.lat, car.elevM + tr.carHeightM * 0.5),
          );
          const cScreen = this.osd.viewport.imageToViewerElementCoordinates(
            new OpenSeadragon.Point(cImg.px, cImg.py),
          );
          if (Math.hypot(viewerPos.x - cScreen.x, viewerPos.y - cScreen.y) <= 24) {
            return { kind: "train", train: tr };
          }
        }
      }
    }

    // 1c. Check autonomous sensor-pod cars on streets when zoomed in for Ride Along
    if (this.state.showTraffic && this.trafficBundle && this.lastVisibleCars.length > 0) {
      const bounds = this.getViewportImageBounds();
      const imgPxPerCssPx = bounds
        ? (bounds.bottomRight.x - bounds.topLeft.x) / Math.max(1, bounds.cssWidth)
        : 10;
      if (imgPxPerCssPx < 4.5) {
        for (const ac of this.lastVisibleCars) {
          if (ac.kind !== 4) continue;
          const acImg = localToImage(
            this.camera,
            wgs84ToLocal(this.camera, ac.lon, ac.lat, ac.elevM + 1.0),
          );
          const acScreen = this.osd.viewport.imageToViewerElementCoordinates(
            new OpenSeadragon.Point(acImg.px, acImg.py),
          );
          if (Math.hypot(viewerPos.x - acScreen.x, viewerPos.y - acScreen.y) <= 22) {
            const car = resolveRideAlongCar(
              this.trafficBundle,
              ac.carId,
              this.state.simTimeSec,
              this.lastHourJst,
            );
            if (car) return { kind: "ridealong", car };
          }
        }
      }
    }

    // 2. Check scheduled port calls & harbor vessels
    if (this.glOverlay && this.feedState && this.state.showBoats) {
      for (const pc of this.feedState.portCalls) {
        const pcImg = localToImage(
          this.camera,
          wgs84ToLocal(this.camera, pc.lon, pc.lat, (pc.heightM ?? 6) * 0.45),
        );
        const pcScreen = this.osd.viewport.imageToViewerElementCoordinates(
          new OpenSeadragon.Point(pcImg.px, pcImg.py),
        );
        const hitRadius = Math.max(24, Math.min(44, (pc.lengthM ?? 24) * 0.45));
        if (Math.hypot(viewerPos.x - pcScreen.x, viewerPos.y - pcScreen.y) <= hitRadius) {
          return { kind: "portcall", portCall: pc };
        }
      }
    }

    return this.pickBuildingAt(imgPt.x, imgPt.y);
  }

  /** Static feature or city-wide building from the lossless 24-bit surfaceId tiles. */
  private pickBuildingAt(imgX: number, imgY: number): MapPick | null {
    const imgPt = { x: imgX, y: imgY };
    const fid = this.bundle.surfaceIds.idAt(imgX, imgY);
    if (fid !== null) {
      const lm = resolveLandmarkForFeatureId(this.bundle, fid);
      if (lm) {
        return { kind: "landmark", landmark: lm };
      }
      const feat = resolveFeatureById(this.bundle, fid);
      if (
        feat &&
        feat.featureId > 1 &&
        feat.surfaceKind !== SURFACE_KIND.WATER &&
        feat.surfaceKind !== SURFACE_KIND.GROUND
      ) {
        let lon = feat.lon;
        let lat = feat.lat;
        if (lon === undefined || lat === undefined) {
          const local = imageToLocalOnPlane(
            this.camera,
            imgPt.x,
            imgPt.y,
            Math.max(0, feat.heightM * 0.5),
          );
          const wgs = localToWgs84(this.camera, local);
          lon = wgs.lon;
          lat = wgs.lat;
        }
        return { kind: "feature", feature: feat, lon, lat };
      }
    }

    return null;
  }

  /**
   * Keeps a moving thing in the middle of the screen. Called every frame while following:
   * eases the centre toward it so live position jumps glide instead of snapping.
   */
  followLonLat(lon: number, lat: number, elevM: number, dtSec: number): void {
    const vp = this.osd.viewport;
    if (!vp) return;
    const img = localToImage(this.camera, wgs84ToLocal(this.camera, lon, lat, elevM));
    const target = vp.imageToViewportCoordinates(img.px, img.py);
    const c = vp.getCenter(true);
    const k = this.state.reducedMotion ? 1 : 1 - Math.pow(1 - 0.12, Math.max(0, dtSec) * 60);
    vp.panTo(
      new OpenSeadragon.Point(c.x + (target.x - c.x) * k, c.y + (target.y - c.y) * k),
      true,
    );
    if (isFullYokohamaCamera(this.camera)) vp.applyConstraints(true);
  }

  /**
   * The opening: start high over the city and come down to the starting view, while
   * `onProgress` (0 → 1) lets the cloud layer part in step. Resolves once landed; a visitor
   * who grabs, scrolls or taps the map ends the fall where it is.
   */
  playIntro(durationMs: number, onProgress: (t: number) => void): Promise<void> {
    const vp = this.osd.viewport;
    if (!vp || this.state.reducedMotion) {
      onProgress(1);
      return Promise.resolve();
    }
    const targetZoom = vp.getZoom(true);
    const targetCenter = vp.getCenter(true);
    const startZoom = Math.max(vp.getMinZoom(), targetZoom / 7);
    const ease = (t: number) => 1 - Math.pow(1 - t, 3);
    const isFull = isFullYokohamaCamera(this.camera);
    return new Promise((resolve) => {
      let start = 0;
      let cancelled = false;
      const cancel = () => {
        cancelled = true;
      };
      const unbind = () => {
        this.inputRoot.removeEventListener("pointerdown", cancel);
        this.inputRoot.removeEventListener("touchstart", cancel);
        this.inputRoot.removeEventListener("wheel", cancel);
      };
      this.inputRoot.addEventListener("pointerdown", cancel);
      this.inputRoot.addEventListener("touchstart", cancel, { passive: true });
      this.inputRoot.addEventListener("wheel", cancel, { passive: true });
      const frame = (now: number) => {
        if (this.isDestroyed) {
          unbind();
          resolve();
          return;
        }
        if (!start) start = now;
        const t = cancelled ? 1 : Math.min(1, (now - start) / durationMs);
        if (!cancelled) {
          vp.zoomTo(startZoom * Math.pow(targetZoom / startZoom, ease(t)), undefined, true);
          vp.panTo(targetCenter, true);
          if (isFull) vp.applyConstraints(true);
        }
        onProgress(t);
        if (t < 1) {
          window.requestAnimationFrame(frame);
        } else {
          unbind();
          resolve();
        }
      };
      vp.zoomTo(startZoom, undefined, true);
      vp.panTo(targetCenter, true);
      if (isFull) vp.applyConstraints(true);
      window.requestAnimationFrame(frame);
    });
  }

  destroy(): void {
    this.isDestroyed = true;
    if (this.skyAnimRaf) window.cancelAnimationFrame(this.skyAnimRaf);
    this.cleanupInput();
    this.resizeObserver.disconnect();
    this.osd.destroy();
  }
}
