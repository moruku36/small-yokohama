import "./style.css";
import "./ui/quiz.css";
import {
  computeYokohamaSun,
  type PoiRecord,
  type SceneFeatureRecord,
} from "@small-yokohama/core";
import { Soundscape } from "./audio/Soundscape.js";
import {
  resolveAirCabinForFrame,
  type ResolvedAirCabinGondola,
} from "./data/airCabinFeed.js";
import {
  fetchLivePlanesApi,
  resolvePlanesForFrame,
  type LivePlaneApiPayload,
  type ResolvedPlane,
} from "./data/planeFeed.js";
import { QuizRound } from "./data/quizRound.js";
import { openQuiz } from "./ui/QuizDialog.js";
import { QuizAnalytics } from "./data/analytics.js";
import {
  buildQuizShareUrl,
  findQuizSpot,
  getNextQuizSpot,
  type QuizSlug,
} from "./data/quizSpots.js";
import {
  loadCurrentRelease,
  resolveFeatureById,
  type LoadedReleaseBundle,
} from "./data/releaseLoader.js";
import { isStationSelection } from "./data/stationDepartures.js";
import {
  loadAmbientFixtures,
  pickRideAlongCarId,
  resolveRideAlongCar,
  type ResolvedRideAlongCar,
} from "./data/trafficFeed.js";
import {
  fetchLiveTrainsApi,
  loadRailBundle,
  resolveTrainsForFrame,
  type LiveTrainApiPayload,
  type ResolvedTrain,
  type YokohamaRailBundle,
} from "./data/trainFeed.js";
import {
  fetchLiveBusesApi,
  fetchSnapshotForPreset,
  resolveVehiclesForFrame,
  type AnimatedPortCall,
  type LiveBusApiPayload,
  type ResolvedFeedState,
  type ResolvedVehicle,
} from "./data/vehicleFeed.js";
import {
  fetchYokohamaWeather,
  resolveWeatherState,
  type LiveWeatherPayload,
  type WeatherMode,
} from "./data/weatherFeed.js";
import { getDict } from "./i18n.js";
import {
  createInitialViewerState,
  serializeShareUrl,
  type DropTab,
  type FeedPreset,
  type MapVariant,
  type ViewerState,
} from "./state.js";
import { HoverTip, describePick } from "./ui/HoverTip.js";
import { LabelLayer, type UiRect } from "./ui/LabelLayer.js";
import { Minimap } from "./ui/Minimap.js";
import { TransitBadgeLayer } from "./ui/TransitBadgeLayer.js";
import {
  renderBar,
  renderCard,
  renderCreditAndAboutModal,
  renderDrop,
  renderSq,
  renderStatus,
  renderStreetViewModal,
  type BooleanOptionKey,
  type StreetViewModalState,
  type UiHandlers,
} from "./ui/renderUi.js";
import { CloudIntro } from "./viewer/CloudIntro.js";
import { MapViewer, type MapLoadState } from "./viewer/MapViewer.js";
import { metersAcrossToZoom, zoomToMetersAcross } from "./viewer/geoView.js";
import {
  SKY_PRESETS,
  getSunDateForHourJst,
  isNightAltitude,
} from "./viewer/skyLighting.js";

const TV_STOP_IDS = [
  "lm-yokohama-station",
  "lm-bay-quarter",
  "lm-landmark-tower",
  "lm-pacifico",
  "lm-redbrick-2",
  "lm-circle-walk",
  "lm-hammerhead",
  "lm-osanbashi",
  "lm-yamashita-park",
  "lm-chinatown",
  "lm-kannai-stadium",
  "lm-noge",
  "lm-motomachi-yamate",
];

async function bootstrap(): Promise<void> {
  const barEl = document.getElementById("bar")!;
  const dropEl = document.getElementById("drop")!;
  const toastEl = document.getElementById("toast");
  const quizDialog = document.querySelector<HTMLDialogElement>("#quiz-round")!;
  const shareDialog = document.querySelector<HTMLDialogElement>("#share-dialog")!;
  let round: QuizRound | undefined;
  const cardEl = document.getElementById("card")!;
  const statusEl = document.getElementById("status")!;
  const mapErrorEl = document.getElementById("map-error")!;
  const mapErrorTextEl = document.getElementById("map-error-text")!;
  const retryMapButton = document.getElementById("retry-map")!;
  const sqEl = document.getElementById("sq")!;
  const minimapEl = document.getElementById("minimap");
  const creditEl = document.getElementById("credit")!;
  const aboutModalEl = document.getElementById("about-modal")!;
  const streetViewModalEl = document.getElementById("streetview-modal");
  const transitLayerEl = document.getElementById("transit-layer");
  const labelLayerEl = document.getElementById("label-layer")!;
  const osdEl = document.getElementById("osd-container")!;
  const glCanvas = document.getElementById("webgl-overlay") as HTMLCanvasElement;

  // The opening: cloud covers the map while it loads, then the camera falls through it
  const bootParams = new URLSearchParams(window.location.search);
  const bootLang = bootParams.get("lang") === "ja" ? "ja" : "en";
  const renderLoadingStatus = (el: HTMLElement, text: string) => {
    const existing = el.firstElementChild;
    if (
      el.childElementCount === 1 &&
      existing instanceof HTMLSpanElement &&
      existing.className === "g loading"
    ) {
      if (existing.textContent !== text) existing.textContent = text;
      return;
    }
    const span = document.createElement("span");
    span.className = "g loading";
    span.textContent = text;
    el.replaceChildren(span);
  };
  renderLoadingStatus(statusEl, getDict(bootLang).loadingCity);
  let cloudIntro: CloudIntro | null = null;
  const reducedAtBoot = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  if (bootParams.get("intro") !== "0" && !reducedAtBoot) {
    const sunRaw = Number(bootParams.get("sun"));
    const bootSunHour =
      bootParams.has("sun") && bootParams.get("sun") !== "live" && Number.isFinite(sunRaw)
        ? sunRaw
        : bootParams.get("theme") === "dark"
          ? SKY_PRESETS.night
          : null;
    cloudIntro = new CloudIntro(
      computeYokohamaSun(getSunDateForHourJst(bootSunHour)).altitudeDeg,
    );
    cloudIntro.mount();
    document.getElementById("veil")?.setAttribute("hidden", "");
  }

  const showFatalInitError = (err: unknown) => {
    console.error(err);
    cloudIntro?.finish();
    document.getElementById("veil")?.setAttribute("hidden", "");
    const msg = err instanceof Error ? err.message : String(err);
    barEl.textContent = "";
    const titleEl = document.createElement("span");
    titleEl.className = "title";
    titleEl.textContent = `Small Yokohama — Failed to initialize: ${msg}`;
    barEl.appendChild(titleEl);
    statusEl.textContent = "";
    const statusSpan = document.createElement("span");
    statusSpan.className = "g";
    statusSpan.textContent =
      bootLang === "en" ? "Initialization error" : "初期化エラーが発生しました";
    statusEl.appendChild(statusSpan);
  };

  try {
    const bundle = await loadCurrentRelease();

  const prefersReducedMotion =
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const state: ViewerState = createInitialViewerState(
    bundle.camera,
    window.location.search,
    prefersReducedMotion,
    { width: window.innerWidth, height: window.innerHeight },
  );
  const analytics = new QuizAnalytics(window.location.search);
  const isCompactViewport = () => window.innerWidth <= 700;
  if (state.activeQuizSlug) {
    const initialQuiz = findQuizSpot(state.activeQuizSlug);
    const quizLandmark = initialQuiz
      ? bundle.landmarks.find((l) => l.id === initialQuiz.landmarkId)
      : undefined;
    if (quizLandmark) {
      state.selected = { kind: "landmark", landmark: quizLandmark };
    } else {
      state.activeQuizSlug = null;
    }
  }

  const sessionStartDate = new Date();
  // Weather enriches the map, but the base drawing must not wait for either endpoint.
  const initialWeather = fetchYokohamaWeather();

  // --- Live-feed error reporting (B4) -------------------------------------
  // Every live fetcher resolves to `null` when its upstream is unreachable, so
  // without this an outage would stay completely invisible to the user.
  type LiveFeedKey = "trains" | "buses" | "planes" | "weather";
  const FEED_ERROR_NOTICE_COOLDOWN_MS = 5 * 60_000;
  const lastFeedErrorNoticeAt = new Map<LiveFeedKey, number>();
  let pendingFeedErrors: Set<LiveFeedKey> | null = null;
  const feedErrorLabel = (feed: LiveFeedKey): string => {
    const d = getDict(state.lang);
    switch (feed) {
      case "trains":
        return d.feedOutageTrains;
      case "buses":
        return d.feedOutageBuses;
      case "planes":
        return d.feedOutagePlanes;
      case "weather":
        return d.feedOutageWeather;
    }
  };
  const flushFeedErrors = () => {
    const feeds = pendingFeedErrors;
    pendingFeedErrors = null;
    if (!feeds || feeds.size === 0) return;
    const keys = [...feeds].join(", ");
    console.warn(`[small-yokohama] live feed unavailable: ${keys}`);
    const d = getDict(state.lang);
    // One toast per turn: the status bar spans the bottom of the screen, so
    // stacking several anchored notices there would only hide each other.
    const [only] = feeds;
    showToast(only && feeds.size === 1 ? feedErrorLabel(only) : d.feedOutageBoot);
  };
  const reportFeedError = (feed: LiveFeedKey) => {
    const now = Date.now();
    const last = lastFeedErrorNoticeAt.get(feed);
    if (last !== undefined && now - last < FEED_ERROR_NOTICE_COOLDOWN_MS) return;
    lastFeedErrorNoticeAt.set(feed, now);
    if (!pendingFeedErrors) {
      pendingFeedErrors = new Set();
      window.setTimeout(flushFeedErrors, 0);
    }
    pendingFeedErrors.add(feed);
  };

  // --- Teardown bookkeeping (B5) ------------------------------------------
  // Without this, navigating away leaves intervals, a rAF loop, listeners and
  // audio running against state whose DOM is gone (notably on bfcache pages).
  const teardownTimers: number[] = [];
  const every = (fn: () => void, ms: number): number => {
    const id = window.setInterval(fn, ms);
    teardownTimers.push(id);
    return id;
  };

  let [
    currentSnapshot,
    { railBundle, streetlights },
    ambient,
  ] = await Promise.all([
    fetchSnapshotForPreset(bundle.location, state.feedPreset, state.liveEndpoint),
    loadRailBundle(bundle.location),
    loadAmbientFixtures(bundle.location),
  ]);
  // Live feeds join when they answer (see the polls below): a slow one must not delay the map
  let liveTrainsApi: LiveTrainApiPayload | null = null;
  let liveBusesApi: LiveBusApiPayload | null = null;
  let livePlanesApi: LivePlaneApiPayload | null = null;

  let currentWeatherPayload: LiveWeatherPayload | null = null;
  const resolveCurrentWeather = () => {
    const d = getDict(state.lang);
    const sun = computeYokohamaSun(getSunDateForHourJst(state.sunHourJst));
    return resolveWeatherState(
      state.weatherMode,
      currentWeatherPayload,
      d.skyDescriptions[sun.phase],
      state.lang,
    );
  };

  let resolvedFeed: ResolvedFeedState = resolveVehiclesForFrame(
    currentSnapshot,
    state.feedPreset,
    state.simTimeSec,
    Date.now(),
    liveBusesApi,
  );
  let resolvedTrains: ResolvedTrain[] = resolveTrainsForFrame(
    railBundle,
    liveTrainsApi,
    state.simTimeSec,
    sessionStartDate,
  );
  let resolvedPlanes: ResolvedPlane[] = resolvePlanesForFrame(
    livePlanesApi,
    state.simTimeSec,
  );
  let resolvedAirCabins: ResolvedAirCabinGondola[] = resolveAirCabinForFrame(
    state.simTimeSec,
    sessionStartDate,
  );
  let activeRideCar: ResolvedRideAlongCar | null = null;

  const currentHourJst = () => {
    if (state.sunHourJst !== null) return state.sunHourJst;
    const jst = new Date(Date.now() + 9 * 3600_000);
    return jst.getUTCHours() + jst.getUTCMinutes() / 60;
  };

  const soundscape = new Soundscape();
  const hoverTip = new HoverTip();
  const labelLayer = new LabelLayer();
  const transitLayer = new TransitBadgeLayer();
  let mapViewer: MapViewer;
  let mapLoadState: MapLoadState = "loading";
  let minimap: Minimap | null = null;
  let tvIndex = 0;
  let tvTimerId = 0;

  const stopTv = (reRender = true) => {
    if (!state.tvMode) return;
    state.tvMode = false;
    if (tvTimerId) {
      window.clearInterval(tvTimerId);
      const at = teardownTimers.indexOf(tvTimerId);
      if (at >= 0) teardownTimers.splice(at, 1);
      tvTimerId = 0;
    }
    if (reRender) refreshUi();
  };

  const selectVehicle = (rv: ResolvedVehicle) => {
    stopTv(false);
    state.activeQuizSlug = null;
    state.quizZoomedOut = false;
    analytics.trackExploreTap("vehicle", state.lang, isCompactViewport());
    state.following = true;
    state.selected = {
      kind: "vehicle",
      vehicle: rv.record,
      ageSec: rv.freshness.ageSec,
      status: rv.freshness.status,
    };
    state.activeTab = null;
    mapViewer.updateState(state, resolvedFeed, resolvedTrains, false, resolvedPlanes, resolvedAirCabins);
    refreshUi();
  };

  const selectTrain = (tr: ResolvedTrain) => {
    stopTv(false);
    state.activeQuizSlug = null;
    state.quizZoomedOut = false;
    analytics.trackExploreTap("train", state.lang, isCompactViewport());
    const liveTr = resolvedTrains.find((x) => x.id === tr.id) ?? tr;
    state.following = true;
    state.selected = { kind: "train", train: liveTr };
    state.activeTab = null;
    mapViewer.updateState(state, resolvedFeed, resolvedTrains, false, resolvedPlanes, resolvedAirCabins);
    refreshUi();
  };

  const selectPlane = (p: ResolvedPlane) => {
    stopTv(false);
    state.activeQuizSlug = null;
    state.quizZoomedOut = false;
    analytics.trackExploreTap("plane", state.lang, isCompactViewport());
    const liveP = resolvedPlanes.find((x) => x.id === p.id) ?? p;
    state.following = true;
    state.selected = { kind: "plane", plane: liveP };
    state.activeTab = null;
    mapViewer.panToLonLat(liveP.lon, liveP.lat, liveP.displayElevM);
    mapViewer.updateState(state, resolvedFeed, resolvedTrains, false, resolvedPlanes, resolvedAirCabins);
    refreshUi();
  };

  const selectAirCabin = (cabin: ResolvedAirCabinGondola) => {
    stopTv(false);
    state.activeQuizSlug = null;
    state.quizZoomedOut = false;
    analytics.trackExploreTap("aircabin", state.lang, isCompactViewport());
    const liveC = resolvedAirCabins.find((x) => x.id === cabin.id) ?? cabin;
    state.following = true;
    state.selected = { kind: "aircabin", cabin: liveC };
    state.activeTab = null;
    mapViewer.panToLonLat(liveC.lon, liveC.lat, liveC.cableElevM - 2.2);
    mapViewer.updateState(state, resolvedFeed, resolvedTrains, false, resolvedPlanes, resolvedAirCabins);
    refreshUi();
  };

  const selectRideAlong = (car: ResolvedRideAlongCar, zoomToStreet = false) => {
    stopTv(false);
    state.activeQuizSlug = null;
    state.quizZoomedOut = false;
    analytics.trackExploreTap("ridealong", state.lang, isCompactViewport());
    state.showTraffic = true;
    activeRideCar = car;
    state.following = true;
    state.selected = { kind: "ridealong", car };
    state.activeTab = null;
    if (zoomToStreet) {
      mapViewer.panToLonLat(
        car.lon,
        car.lat,
        car.elevM + 1.5,
        metersAcrossToZoom(bundle.camera, 210),
      );
    }
    mapViewer.updateState(state, resolvedFeed, resolvedTrains, false, resolvedPlanes, resolvedAirCabins);
    refreshUi();
  };

  const startRideAlong = (excludeCarId?: number | null) => {
    if (!ambient.traffic) return;
    const pickedId = pickRideAlongCarId(
      ambient.traffic,
      state.simTimeSec,
      currentHourJst(),
      excludeCarId,
    );
    if (pickedId === null) return;
    const car = resolveRideAlongCar(ambient.traffic, pickedId, state.simTimeSec, currentHourJst());
    if (car) selectRideAlong(car, true);
  };

  // Labels and badges ask for these several times a frame: cache until chrome geometry changes
  let obstacleRects: UiRect[] | null = null;
  let chromeResizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    chromeResizeObserver = new ResizeObserver(() => {
      obstacleRects = null;
    });
    for (const el of [barEl, statusEl, sqEl, minimapEl]) {
      if (el) chromeResizeObserver.observe(el);
    }
  }
  const measureUiObstacles = (): UiRect[] => {
    if (obstacleRects) return obstacleRects;
    const pad = 6;
    const rects: UiRect[] = [];
    const chromeEls: Array<HTMLElement | null> = [barEl, statusEl, sqEl, minimapEl];
    for (const el of chromeEls) {
      if (!el || el.hidden) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      rects.push({
        l: r.left - pad,
        r: r.right + pad,
        t: r.top - pad,
        b: r.bottom + pad,
      });
    }
    obstacleRects = rects;
    return rects;
  };

  const syncUiLayoutMetrics = () => {
    obstacleRects = null;
    const barRect = barEl.getBoundingClientRect();
    if (barRect.bottom > 0) {
      document.documentElement.style.setProperty("--bar-bottom", `${Math.ceil(barRect.bottom + 8)}px`);
    }
  };

  const syncTransitBadges = () => {
    if (!mapViewer) return;
    const bounds = mapViewer.getViewportInfo();
    transitLayer.render(
      transitLayerEl,
      bundle,
      state,
      bounds,
      resolvedFeed,
      resolvedTrains,
      selectVehicle,
      handlers.onSelectPortCall,
      selectTrain,
      resolvedPlanes,
      resolvedAirCabins,
      selectPlane,
      selectAirCabin,
      measureUiObstacles(),
    );
  };

  const syncViewportOverlays = () => {
    if (!mapViewer) return;
    const bounds = mapViewer.getViewportInfo();
    const uiObstacles = measureUiObstacles();
    labelLayer.render(
      labelLayerEl,
      bundle,
      state,
      bounds,
      handlers.onSelectPoi,
      resolvedFeed,
      resolvedTrains,
      resolvedPlanes,
      resolvedAirCabins,
      activeRideCar,
      uiObstacles,
    );
    transitLayer.render(
      transitLayerEl,
      bundle,
      state,
      bounds,
      resolvedFeed,
      resolvedTrains,
      selectVehicle,
      handlers.onSelectPortCall,
      selectTrain,
      resolvedPlanes,
      resolvedAirCabins,
      selectPlane,
      selectAirCabin,
      uiObstacles,
    );
    minimap?.render(state, bounds);
  };

  const syncDocumentPrefs = () => {
    document.documentElement.dataset.theme = state.theme;
    document.documentElement.lang = state.lang;
    document.title = getDict(state.lang).pageTitle;
    document.body.classList.toggle("has-panel", Boolean(state.activeTab || state.selected));
    const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.content = state.theme === "dark" ? "#383838" : "#ebe6dc";
    }
  };

  const updateStatus = (weatherStatusText = resolveCurrentWeather().statusText) => {
    const d = getDict(state.lang);
    const prevHidden = statusEl.hidden;
    const prevHtml = statusEl.innerHTML;
    statusEl.hidden = mapLoadState === "failed";
    if (mapLoadState === "failed") {
      if (statusEl.textContent) statusEl.textContent = "";
      if (mapErrorTextEl.textContent !== d.mapLoadError) mapErrorTextEl.textContent = d.mapLoadError;
      if (retryMapButton.textContent !== d.retryMap) retryMapButton.textContent = d.retryMap;
    } else if (mapLoadState === "loading") {
      renderLoadingStatus(statusEl, d.loadingCity);
    } else {
      renderStatus(statusEl, state, resolvedFeed, resolvedTrains, weatherStatusText, resolvedPlanes);
    }
    if (statusEl.hidden !== prevHidden || statusEl.innerHTML !== prevHtml) {
      obstacleRects = null;
    }
    mapErrorEl.hidden = mapLoadState !== "failed";
  };

  const refreshDrop = () => renderDrop(
    dropEl,
    state,
    bundle,
    resolvedFeed,
    handlers,
    mapViewer.hasWebGLOverlay,
    resolvedTrains,
    resolvedPlanes,
    resolvedAirCabins,
  );

  const refreshUi = () => {
    syncDocumentPrefs();
    renderBar(barEl, state, handlers, mapViewer.hasWebGLOverlay);
    refreshDrop();
    const drift =
      state.selected?.kind === "vehicle" && mapViewer ? mapViewer.measureMaxMarkerDriftCssPx() : 0;
    renderCard(
      cardEl,
      state,
      resolvedFeed,
      drift,
      handlers,
      resolvedTrains,
      resolvedPlanes,
      resolvedAirCabins,
      railBundle,
    );
    const wState = resolveCurrentWeather();
    updateStatus(wState.statusText);
    mapViewer?.setWeatherVisual(
      wState.rainIntensity,
      wState.windSlope,
      wState.cloudCover,
      wState.mistIntensity,
      wState.windSpeedKmh,
    );
    renderSq(sqEl, state, handlers);
    renderCreditAndAboutModal(creditEl, aboutModalEl, state, bundle, handlers);
    renderStreetViewModal(streetViewModalEl, activeStreetView, state.lang, closeStreetView);
    syncUiLayoutMetrics();
    syncViewportOverlays();
  };

  const advanceTvStop = () => {
    const preferred = TV_STOP_IDS
      .map((id) => bundle.landmarks.find((l) => l.id === id))
      .filter((l): l is NonNullable<typeof l> => Boolean(l));
    const tvLandmarks = preferred.length > 0 ? preferred : bundle.landmarks.slice(0, 12);

    if (tvLandmarks.length === 0) return;
    const lm = tvLandmarks[tvIndex % tvLandmarks.length]!;
    tvIndex++;
    state.following = false;
    state.selected = { kind: "landmark", landmark: lm };
    mapViewer.panToLonLat(lm.lon, lm.lat, lm.elevationM);
    refreshUi();
  };

  const loadFeed = async (preset: FeedPreset) => {
    state.feedPreset = preset;
    const snapshot = await fetchSnapshotForPreset(bundle.location, preset, state.liveEndpoint);
    // a slower answer for a source the visitor has since switched away from
    if (state.feedPreset !== preset) return;
    currentSnapshot = snapshot;
    resolvedFeed = resolveVehiclesForFrame(
      currentSnapshot,
      preset,
      state.simTimeSec,
      Date.now(),
      liveBusesApi,
    );
    mapViewer.updateState(state, resolvedFeed, resolvedTrains, false, resolvedPlanes, resolvedAirCabins);
    refreshUi();
  };

  let toastTimer = 0;
  let toastHideTimer = 0;
  const showToast = (label: string, anchorEl?: HTMLElement | null) => {
    if (!toastEl) return;
    window.clearTimeout(toastTimer);
    window.clearTimeout(toastHideTimer);
    let msgEl = toastEl.querySelector<HTMLSpanElement>("span.toast-msg");
    if (!msgEl) {
      toastEl.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg><span class="toast-msg"></span>`;
      msgEl = toastEl.querySelector<HTMLSpanElement>("span.toast-msg")!;
    }
    msgEl.textContent = label;
    toastEl.hidden = false;

    const b = anchorEl?.getBoundingClientRect();
    toastEl.classList.toggle("unanchored", !b || b.width <= 0);
    if (b && b.width > 0) {
      const w = toastEl.offsetWidth || 220;
      const cx = b.left + b.width * 0.5;
      const x = Math.max(12 + w * 0.5, Math.min(window.innerWidth - 12 - w * 0.5, cx));
      toastEl.style.left = `${Math.round(x)}px`;
      const y = Math.min(b.bottom + 14, window.innerHeight - toastEl.offsetHeight - 10);
      toastEl.style.top = `${Math.round(Math.max(10, y))}px`;
      toastEl.style.setProperty("--ox", `${Math.round(cx - (x - w * 0.5))}px`);
    } else {
      toastEl.style.left = "";
      toastEl.style.top = "";
      toastEl.style.removeProperty("--ox");
    }

    window.requestAnimationFrame(() => {
      toastEl.classList.remove("gone");
    });
    toastTimer = window.setTimeout(() => {
      toastEl.classList.add("gone");
      toastHideTimer = window.setTimeout(() => {
        if (toastEl.classList.contains("gone")) toastEl.hidden = true;
      }, 220);
    }, 2000);
  };

  /** Where the selected bus, train or ship is this frame (null when it is gone or stands still). */
  const followTarget = (): { lon: number; lat: number; elevM: number } | null => {
    const sel = state.selected;
    if (!sel) return null;
    if (sel.kind === "vehicle") {
      const rv = resolvedFeed.vehicles.find((x) => x.record.entityId === sel.vehicle.entityId);
      return rv ? { lon: rv.record.lon, lat: rv.record.lat, elevM: rv.record.roadElevationM + 1.5 } : null;
    }
    if (sel.kind === "train") {
      const tr = resolvedTrains.find((x) => x.id === sel.train.id);
      if (!tr) return null;
      const mid = tr.cars[Math.floor(tr.cars.length / 2)];
      return mid
        ? { lon: mid.lon, lat: mid.lat, elevM: mid.elevM + tr.carHeightM * 0.5 }
        : { lon: tr.lon, lat: tr.lat, elevM: 6 };
    }
    if (sel.kind === "portcall") {
      const pc = resolvedFeed.portCalls.find((x) => x.id === sel.portCall.id);
      return pc ? { lon: pc.lon, lat: pc.lat, elevM: 3.5 } : null;
    }
    if (sel.kind === "plane") {
      const p = resolvedPlanes.find((x) => x.id === sel.plane.id);
      return p ? { lon: p.lon, lat: p.lat, elevM: p.displayElevM } : null;
    }
    if (sel.kind === "aircabin") {
      const c = resolvedAirCabins.find((x) => x.id === sel.cabin.id);
      return c ? { lon: c.lon, lat: c.lat, elevM: c.cableElevM - 2.2 } : null;
    }
    if (sel.kind === "ridealong") {
      const car = activeRideCar && activeRideCar.carId === sel.car.carId ? activeRideCar : sel.car;
      return { lon: car.lon, lat: car.lat, elevM: car.elevM + 1.5 };
    }
    return null;
  };

  const stopFollowing = () => {
    if (!state.following) return;
    state.following = false;
    if (state.selected) {
      renderCard(
        cardEl,
        state,
        resolvedFeed,
        0,
        handlers,
        resolvedTrains,
        resolvedPlanes,
        resolvedAirCabins,
        railBundle,
      );
    }
  };

  /** What the soundscape hears: the weather, the sun, the ships, and how close the camera is. */
  const syncSound = () => {
    if (!state.soundOn) return;
    const metersAcross = zoomToMetersAcross(bundle.camera, state.cameraView.zoom);
    const closeness = Math.max(
      0,
      Math.min(1, (Math.log(8000) - Math.log(metersAcross)) / (Math.log(8000) - Math.log(150))),
    );
    const wCur = resolveCurrentWeather();
    soundscape.update({
      rainIntensity: wCur.rainIntensity,
      mistIntensity: wCur.mistIntensity,
      sunAltitudeDeg: computeYokohamaSun(getSunDateForHourJst(state.sunHourJst)).altitudeDeg,
      shipCount: state.showBoats ? resolvedFeed.portCalls.length : 0,
      closeness,
    });
  };

  let lastFocusedBeforeModal: HTMLElement | null = null;
  let lastFocusedId: string | null = null;
  const captureFocusBeforeModal = () => {
    if (!lastFocusedBeforeModal && document.activeElement instanceof HTMLElement) {
      lastFocusedBeforeModal = document.activeElement;
      lastFocusedId = document.activeElement.id || null;
    }
  };
  const focusModalClose = (selector: string, root: HTMLElement | null) => {
    window.requestAnimationFrame(() => {
      root?.querySelector<HTMLElement>(selector)?.focus();
    });
  };
  const restoreFocusAfterModal = () => {
    const prev = lastFocusedBeforeModal;
    const prevId = lastFocusedId;
    lastFocusedBeforeModal = null;
    lastFocusedId = null;
    const target =
      (prev && prev.isConnected ? prev : null) ??
      (prevId ? document.getElementById(prevId) : null);
    target?.focus();
  };

  let activeStreetView: StreetViewModalState | null = null;
  const closeStreetView = () => {
    if (!activeStreetView) return;
    activeStreetView = null;
    renderStreetViewModal(streetViewModalEl, null, state.lang, closeStreetView);
    restoreFocusAfterModal();
  };
  const openStreetView = (modal: StreetViewModalState) => {
    stopTv(false);
    captureFocusBeforeModal();
    activeStreetView = modal;
    renderStreetViewModal(streetViewModalEl, activeStreetView, state.lang, closeStreetView);
    focusModalClose("#btn-close-sv", streetViewModalEl);
  };

  async function copyLink(url: string, message: string, anchor?: HTMLElement | null) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        showToast(message, anchor);
        return true;
      }
    } catch {
      // Clipboard permission can be denied even on HTTPS. Keep the actual link accessible.
    }
    shareDialog.querySelector("label")!.textContent =
      state.lang === "ja" ? "リンクを選択してコピーしてください" : "Select and copy this link";
    shareDialog.querySelector("button")!.textContent = getDict(state.lang).closeLabel;
    const input = shareDialog.querySelector("input")!;
    input.value = url;
    shareDialog.showModal();
    input.focus();
    input.select();
    return false;
  }

  quizDialog.onclose = () => {
    if (state.activeTab === "places") {
      refreshDrop();
      dropEl.querySelector<HTMLElement>("#btn-play-quiz")?.focus({ preventScroll: true });
    } else if (state.activeQuizSlug && state.selected?.kind === "landmark") {
      refreshUi();
    }
  };

  function playQuiz(restart = false) {
    if (!round || restart) round = new QuizRound();
    openQuiz(quizDialog, round, state.lang,
      (spot) => bundle.landmarks.some((l) => l.id === spot.landmarkId),
      (slug) => {
        handlers.onStartQuiz?.(slug);
        cardEl.querySelector<HTMLElement>("#btn-resume-quiz")?.focus({ preventScroll: true });
      },
      () => playQuiz(true),
    );
  }

  const handlers: UiHandlers = {
    onPlayQuiz: () => playQuiz(),
    getQuizRound: () => round,
    onSetTab: (tab: DropTab) => {
      stopTv(false);
      state.activeTab = tab;
      if (tab) {
        activeRideCar = null;
        state.following = false;
        state.selected = null;
      }
      refreshUi();
    },
    onSearchQuery: (q: string) => {
      state.searchQuery = q;
      refreshDrop();
    },
    onToggleTv: () => {
      if (state.tvMode) {
        stopTv(true);
        return;
      }
      state.tvMode = true;
      state.activeTab = null;
      state.aboutOpen = false;
      advanceTvStop();
      tvTimerId = every(advanceTvStop, 7500);
    },
    onStartRideAlong: () => {
      const curId = state.selected?.kind === "ridealong" ? state.selected.car.carId : null;
      startRideAlong(curId);
    },
    onSwitchRideAlong: () => {
      const curId = state.selected?.kind === "ridealong" ? state.selected.car.carId : null;
      startRideAlong(curId);
    },
    onShare: async (anchorEl?: HTMLElement | null) => {
      const url = serializeShareUrl(state, window.location.href, bundle.camera);
      window.history.replaceState(null, "", url);
      return copyLink(url, state.lang === "en" ? "Copied your current view to clipboard." : "この視点のURLをコピーしました", anchorEl);
    },
    onToggleAbout: (open: boolean) => {
      if (open) {
        captureFocusBeforeModal();
        stopTv(false);
        state.activeTab = null;
      }
      state.aboutOpen = open;
      refreshUi();
      if (open) {
        focusModalClose("#btn-close-about", aboutModalEl);
      } else {
        restoreFocusAfterModal();
      }
    },
    onToggleLang: () => {
      state.lang = state.lang === "ja" ? "en" : "ja";
      refreshUi();
    },
    onToggleTheme: () => {
      const goDark = state.theme !== "dark";
      const liveIsNight = isNightAltitude(computeYokohamaSun(getSunDateForHourJst(null)).altitudeDeg);
      state.theme = goDark ? "dark" : "light";
      state.sunHourJst = goDark
        ? liveIsNight
          ? null
          : SKY_PRESETS.night
        : liveIsNight
          ? SKY_PRESETS.day
          : null;
      mapViewer.updateState(state, resolvedFeed, resolvedTrains);
      refreshUi();
    },
    onZoomIn: () => {
      stopTv(true);
      mapViewer.zoomBy(1.6);
    },
    onZoomOut: () => {
      stopTv(true);
      mapViewer.zoomBy(1 / 1.6);
    },
    onToggleFullscreen: () => {
      const docAny = document as unknown as {
        webkitFullscreenElement?: Element;
        webkitExitFullscreen?: () => Promise<void>;
      };
      const elAny = document.documentElement as unknown as {
        webkitRequestFullscreen?: () => Promise<void>;
      };
      if (document.fullscreenElement || docAny.webkitFullscreenElement) {
        void (document.exitFullscreen ?? docAny.webkitExitFullscreen)?.call(document);
      } else {
        void (document.documentElement.requestFullscreen ?? elAny.webkitRequestFullscreen)?.call(
          document.documentElement,
        );
      }
    },
    onResetView: () => {
      stopTv(true);
      mapViewer.resetView();
    },
    onChangeVariant: (v: MapVariant) => {
      state.variant = v;
      mapViewer.updateState(state, resolvedFeed, resolvedTrains);
      refreshUi();
    },
    onChangeFeed: (f: FeedPreset) => {
      void loadFeed(f);
    },
    onChangeSunHour: (hour: number | null) => {
      state.sunHourJst = hour;
      const sun = computeYokohamaSun(getSunDateForHourJst(hour));
      state.theme = isNightAltitude(sun.altitudeDeg) ? "dark" : "light";
      mapViewer.updateState(state, resolvedFeed, resolvedTrains);
      refreshUi();
    },
    onChangeWeatherMode: (mode: WeatherMode) => {
      state.weatherMode = mode;
      const wState = resolveCurrentWeather();
      mapViewer.setWeatherVisual(
        wState.rainIntensity,
        wState.windSlope,
        wState.cloudCover,
        wState.mistIntensity,
        wState.windSpeedKmh,
      );
      mapViewer.renderOverlayFrame(false, true);
      refreshUi();
    },
    onTogglePlay: () => {
      state.playing = !state.playing;
      refreshUi();
    },
    onToggleOption: (key: BooleanOptionKey) => {
      state[key] = !state[key];
      if (key === "reducedMotion" && state.reducedMotion) {
        state.playing = false;
      }
      mapViewer.updateState(state, resolvedFeed, resolvedTrains);
      refreshUi();
    },
    onToggleSound: () => {
      if (state.soundOn) {
        soundscape.disable();
        state.soundOn = false;
        renderSq(sqEl, state, handlers);
        return;
      }
      state.soundOn = true;
      syncSound();
      void soundscape.enable().then((ok) => {
        // switched off again while the browser was still starting the audio
        if (!state.soundOn) {
          soundscape.disable();
          return;
        }
        state.soundOn = ok;
        if (ok) syncSound();
        renderSq(sqEl, state, handlers);
      });
      renderSq(sqEl, state, handlers);
    },
    onOpenStreetView: openStreetView,
    onCloseStreetView: closeStreetView,
    onToggleFollow: () => {
      state.following = !state.following;
      renderCard(
        cardEl,
        state,
        resolvedFeed,
        0,
        handlers,
        resolvedTrains,
        resolvedPlanes,
        resolvedAirCabins,
        railBundle,
      );
    },
    onStartQuiz: (slug: QuizSlug) => {
      const q = findQuizSpot(slug);
      if (!q) return;
      const lm = bundle.landmarks.find((l) => l.id === q.landmarkId);
      if (!lm) return;
      stopTv(false);
      state.following = false;
      state.activeQuizSlug = q.slug;
      state.quizZoomedOut = false;
      state.selected = { kind: "landmark", landmark: lm };
      state.activeTab = null;
      mapViewer.panToLonLat(
        q.lon,
        q.lat,
        q.elevationM,
        metersAcrossToZoom(bundle.camera, q.tightMetersAcross),
      );
      mapViewer.updateState(state, resolvedFeed, resolvedTrains);
      refreshUi();
    },
    onQuizToggleZoom: () => {
      const q = state.activeQuizSlug ? findQuizSpot(state.activeQuizSlug) : null;
      if (!q) return;
      stopTv(false);
      state.following = false;
      if (!state.quizZoomedOut) {
        state.quizZoomedOut = true;
        analytics.trackQuizZoomOut(q.slug, state.lang, isCompactViewport());
        mapViewer.panToLonLat(
          q.wideCenterLon,
          q.wideCenterLat,
          q.elevationM,
          metersAcrossToZoom(bundle.camera, q.wideMetersAcross),
        );
      } else {
        state.quizZoomedOut = false;
        mapViewer.panToLonLat(
          q.lon,
          q.lat,
          q.elevationM,
          metersAcrossToZoom(bundle.camera, q.tightMetersAcross),
        );
      }
      refreshUi();
    },
    onQuizNext: () => {
      const cur = state.activeQuizSlug;
      if (!cur) return;
      const next = getNextQuizSpot(cur);
      analytics.trackQuizNext(next.slug, state.lang, isCompactViewport());
      handlers.onStartQuiz?.(next.slug);
    },
    onQuizShare: async (anchorEl?: HTMLElement | null) => {
      const q = state.activeQuizSlug ? findQuizSpot(state.activeQuizSlug) : null;
      if (!q) return false;
      analytics.trackQuizShare(q.slug, state.lang, isCompactViewport());
      const shareUrl = buildQuizShareUrl(window.location.origin, q.slug, { lang: state.lang });
      return copyLink(shareUrl, getDict(state.lang).quizShareCopied, anchorEl);
    },
    onSelectLandmarkId: (id: string) => {
      stopTv(false);
      state.activeQuizSlug = null;
      state.quizZoomedOut = false;
      analytics.trackExploreTap("landmark", state.lang, isCompactViewport());
      state.following = false;
      const lm = bundle.landmarks.find((l) => l.id === id);
      if (!lm) return;
      state.selected = { kind: "landmark", landmark: lm };
      state.activeTab = null;
      mapViewer.panToLonLat(lm.lon, lm.lat, lm.elevationM);
      refreshUi();
    },
    onSelectFeatureId: (fid: number) => {
      stopTv(false);
      state.activeQuizSlug = null;
      state.quizZoomedOut = false;
      analytics.trackExploreTap("feature", state.lang, isCompactViewport());
      state.following = false;
      const feat = resolveFeatureById(bundle, fid);
      if (!feat || feat.lon === undefined || feat.lat === undefined) return;
      state.selected = { kind: "feature", feature: feat, lon: feat.lon, lat: feat.lat };
      state.activeTab = null;
      mapViewer.panToLonLat(feat.lon, feat.lat, Math.min(feat.heightM, 40));
      mapViewer.updateState(state, resolvedFeed, resolvedTrains);
      refreshUi();
    },
    onSelectPoi: (poi: PoiRecord) => {
      stopTv(false);
      state.activeQuizSlug = null;
      state.quizZoomedOut = false;
      analytics.trackExploreTap("poi", state.lang, isCompactViewport());
      state.following = false;
      state.selected = { kind: "poi", poi };
      state.activeTab = null;
      mapViewer.panToLonLat(poi.lon, poi.lat, poi.elevationM);
      refreshUi();
    },
    onSelectPortCall: (pc: AnimatedPortCall) => {
      stopTv(false);
      state.activeQuizSlug = null;
      state.quizZoomedOut = false;
      analytics.trackExploreTap("portcall", state.lang, isCompactViewport());
      const livePc = resolvedFeed.portCalls.find((x) => x.id === pc.id) ?? pc;
      state.following = livePc.moving !== false;
      state.selected = { kind: "portcall", portCall: livePc };
      state.activeTab = null;
      mapViewer.panToLonLat(livePc.lon, livePc.lat, 3.5);
      refreshUi();
    },
    onSelectTrain: selectTrain,
    onSelectPlane: selectPlane,
    onSelectAirCabin: selectAirCabin,
    onClearSelection: () => {
      stopTv(false);
      activeRideCar = null;
      state.activeQuizSlug = null;
      state.quizZoomedOut = false;
      state.following = false;
      state.selected = null;
      mapViewer.updateState(state, resolvedFeed, resolvedTrains);
      refreshUi();
    },
  };

  mapViewer = new MapViewer(osdEl, glCanvas, bundle, state, {
    onSelectVehicle: selectVehicle,
    onSelectTrain: selectTrain,
    onSelectPlane: selectPlane,
    onSelectAirCabin: selectAirCabin,
    onSelectRideAlong: (car) => selectRideAlong(car, false),
    onSelectLandmark: (lm) => {
      stopTv(false);
      state.activeQuizSlug = null;
      state.quizZoomedOut = false;
      analytics.trackExploreTap("landmark", state.lang, isCompactViewport());
      state.following = false;
      state.selected = { kind: "landmark", landmark: lm };
      state.activeTab = null;
      mapViewer.updateState(state, resolvedFeed, resolvedTrains);
      refreshUi();
    },
    onSelectFeature: (feat: SceneFeatureRecord, lon: number, lat: number) => {
      stopTv(false);
      state.activeQuizSlug = null;
      state.quizZoomedOut = false;
      analytics.trackExploreTap("feature", state.lang, isCompactViewport());
      state.following = false;
      state.selected = { kind: "feature", feature: feat, lon, lat };
      state.activeTab = null;
      mapViewer.updateState(state, resolvedFeed, resolvedTrains);
      refreshUi();
    },
    onSelectPortCall: (pc) => {
      stopTv(false);
      state.activeQuizSlug = null;
      state.quizZoomedOut = false;
      analytics.trackExploreTap("portcall", state.lang, isCompactViewport());
      state.following = pc.moving !== false;
      state.selected = { kind: "portcall", portCall: pc };
      state.activeTab = null;
      mapViewer.updateState(state, resolvedFeed, resolvedTrains);
      refreshUi();
    },
    onClearSelection: () => {
      const hadUi = Boolean(state.selected || state.activeTab || state.activeQuizSlug);
      activeRideCar = null;
      state.activeQuizSlug = null;
      state.quizZoomedOut = false;
      state.following = false;
      state.selected = null;
      state.activeTab = null;
      if (hadUi) {
        mapViewer.updateState(state, resolvedFeed, resolvedTrains);
        refreshUi();
      }
    },
    onViewChanged: (centerImgX, centerImgY, zoom) => {
      state.cameraView = { centerImgX, centerImgY, zoom };
      syncViewportOverlays();
    },
    onMapLoadStateChange: (loadState) => {
      mapLoadState = loadState;
      updateStatus();
      syncViewportOverlays();
      if (loadState === "ready") {
        analytics.trackMapOpen(state.lang, isCompactViewport());
      }
      if (loadState !== "loading" && cloudIntro) {
        const intro = cloudIntro;
        cloudIntro = null;
        if (loadState === "ready") {
          void mapViewer.playIntro(2600, (t) => intro.setProgress(t)).finally(() => intro.finish());
        } else {
          intro.finish();
        }
      }
    },
    onTogglePlay: handlers.onTogglePlay,
    onUserPan: stopFollowing,
    onHover: (pick, x, y) => {
      if (pick) hoverTip.show(describePick(pick, state.lang), x, y);
      else hoverTip.hide();
    },
    onUserInteract: () => {
      stopTv(true);
      if (state.activeTab) {
        state.activeTab = null;
        refreshUi();
      }
    },
  });

  if (streetlights) {
    mapViewer.setStreetlights(streetlights);
  }
  if (ambient.pedestrians) {
    mapViewer.setPedestrians(ambient.pedestrians);
  }
  if (ambient.traffic) {
    mapViewer.setAmbientTraffic(ambient.traffic);
  }
  const initWeather = resolveCurrentWeather();
  mapViewer.setWeatherVisual(
    initWeather.rainIntensity,
    initWeather.windSlope,
    initWeather.cloudCover,
    initWeather.mistIntensity,
    initWeather.windSpeedKmh,
  );

  if (minimapEl) {
    minimap = new Minimap(minimapEl, bundle, (imgX, imgY, imm) => {
      stopTv(true);
      mapViewer.panToImagePx(imgX, imgY, imm);
    });
  }

  mapViewer.updateState(
    state,
    resolvedFeed,
    resolvedTrains,
    true,
    resolvedPlanes,
    resolvedAirCabins,
  );
  refreshUi();
  retryMapButton.addEventListener("click", () => mapViewer.openMap(true));
  mapViewer.openMap();

  const applyLiveWeather = (weather: LiveWeatherPayload | null) => {
    if (!weather) return;
    currentWeatherPayload = weather;
    const wState = resolveCurrentWeather();
    mapViewer.setWeatherVisual(
      wState.rainIntensity,
      wState.windSlope,
      wState.cloudCover,
      wState.mistIntensity,
      wState.windSpeedKmh,
    );
    updateStatus(wState.statusText);
  };
  void initialWeather.then((weather) => {
    if (weather) {
      applyLiveWeather(weather);
    } else {
      reportFeedError("weather");
    }
  });

  const handleKeydown = (e: KeyboardEvent) => {
    if (quizDialog.open || shareDialog.open || e.isComposing || e.defaultPrevented) return;
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLSelectElement ||
      e.target instanceof HTMLTextAreaElement
    ) {
      if (e.key === "Escape") {
        (e.target as HTMLElement).blur();
        state.activeTab = null;
        refreshUi();
      }
      return;
    }

    // Browser shortcuts (Ctrl +/-/0 and so on) are not ours, and neither are keys behind a dialog
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const dialogOpen = Boolean(activeStreetView) || state.aboutOpen;
    if (dialogOpen && e.key !== "Escape") return;

    if (e.key === "/") {
      e.preventDefault();
      handlers.onSetTab("search");
      dropEl.querySelector<HTMLInputElement>("#inp-search")?.focus();
      return;
    }
    if (e.key === "Escape") {
      if (activeStreetView) {
        closeStreetView();
      } else if (state.aboutOpen) {
        handlers.onToggleAbout(false);
      } else if (state.activeTab) {
        state.activeTab = null;
        refreshUi();
      } else if (state.tvMode) {
        stopTv(true);
      } else if (state.selected) {
        handlers.onClearSelection();
      }
      return;
    }

    const stepPx = 72;
    if (e.key.startsWith("Arrow")) stopFollowing();
    if (e.key === "ArrowLeft") mapViewer.panByCssPx(-stepPx, 0);
    else if (e.key === "ArrowRight") mapViewer.panByCssPx(stepPx, 0);
    else if (e.key === "ArrowUp") mapViewer.panByCssPx(0, -stepPx);
    else if (e.key === "ArrowDown") mapViewer.panByCssPx(0, stepPx);
    else if (e.key === "+" || e.key === "=") mapViewer.zoomBy(1.6);
    else if (e.key === "-") mapViewer.zoomBy(1 / 1.6);
    else if (e.key === "0") handlers.onResetView();
    else if (
      e.key === " " &&
      !(e.target instanceof Element && e.target.closest("button, a, summary, [role='button']"))
    ) {
      e.preventDefault();
      handlers.onTogglePlay();
    }
  };
    window.addEventListener("keydown", handleKeydown);
    const handleWindowResize = () => {
      syncUiLayoutMetrics();
      syncViewportOverlays();
    };
    window.addEventListener("resize", handleWindowResize);

  every(() => {
    if (state.feedPreset === "live" && !document.hidden) {
      void fetchSnapshotForPreset(bundle.location, "live", state.liveEndpoint).then(
        (snap) => {
          currentSnapshot = snap;
          resolvedFeed = resolveVehiclesForFrame(
            currentSnapshot,
            "live",
            state.simTimeSec,
            Date.now(),
            liveBusesApi,
          );
          mapViewer.updateState(state, resolvedFeed, resolvedTrains, false, resolvedPlanes, resolvedAirCabins);
          refreshUi();
        },
      );
    }
  }, 30_000);

  const pollLive = (load: () => Promise<void>, everyMs: number) => {
    let busy = false;
    const run = () => {
      if (busy || document.hidden) return;
      busy = true;
      void load().finally(() => {
        busy = false;
      });
    };
    run();
    every(run, everyMs);
  };
  const showLiveUpdate = () => {
    mapViewer.updateState(state, resolvedFeed, resolvedTrains, false, resolvedPlanes, resolvedAirCabins);
    syncTransitBadges();
    updateStatus();
  };

  pollLive(async () => {
    const payload = await fetchLiveBusesApi(state.liveEndpoint);
    if (!payload) return reportFeedError("buses");
    liveBusesApi = payload;
    resolvedFeed = resolveVehiclesForFrame(
      currentSnapshot,
      state.feedPreset,
      state.simTimeSec,
      Date.now(),
      liveBusesApi,
    );
    showLiveUpdate();
  }, 25_000);

  pollLive(async () => {
    const payload = await fetchLiveTrainsApi();
    if (!payload) return reportFeedError("trains");
    liveTrainsApi = payload;
    resolvedTrains = resolveTrainsForFrame(
      railBundle,
      liveTrainsApi,
      state.simTimeSec,
      sessionStartDate,
    );
    showLiveUpdate();
  }, 20_000);

  pollLive(async () => {
    const payload = await fetchLivePlanesApi();
    if (!payload) return reportFeedError("planes");
    livePlanesApi = payload;
    resolvedPlanes = resolvePlanesForFrame(livePlanesApi, state.simTimeSec);
    showLiveUpdate();
  }, 15_000);

  every(() => {
    if (document.hidden) return;
    void fetchYokohamaWeather().then((w) => {
      if (w) {
        applyLiveWeather(w);
      } else {
        reportFeedError("weather");
      }
    });
  }, 600_000);

  every(() => {
    if (document.hidden) return;
    updateStatus();
    if (state.sunHourJst === null) {
      const liveIsNight = isNightAltitude(
        computeYokohamaSun(getSunDateForHourJst(null)).altitudeDeg,
      );
      const nextTheme = liveIsNight ? "dark" : "light";
      if (state.theme !== nextTheme) {
        state.theme = nextTheme;
        syncDocumentPrefs();
        renderSq(sqEl, state, handlers);
      }
      mapViewer.updateState(state, resolvedFeed, resolvedTrains, true, resolvedPlanes, resolvedAirCabins);
      minimap?.render(state, mapViewer.getViewportInfo());
    }
  }, 15_000);

  every(() => {
    if (state.soundOn && !document.hidden) syncSound();
  }, 1000);

  // Rebuilding the card between press and release would swallow the click
  let cardPressed = false;
  let cardReleaseTimer = 0;
  const releaseCard = () => {
    window.clearTimeout(cardReleaseTimer);
    cardReleaseTimer = window.setTimeout(() => {
      cardPressed = false;
    }, 0);
  };
  cardEl.addEventListener("pointerdown", () => {
    // on a busy page the last release may still be waiting: it must not end this press
    window.clearTimeout(cardReleaseTimer);
    cardPressed = true;
  });
  window.addEventListener("pointerup", releaseCard);
  window.addEventListener("pointercancel", releaseCard);

  let lastTs = performance.now();
  let lastUiRefreshTs = lastTs;
  let lastStationBoardRefreshTs = lastTs;
  let rafId = 0;

  const tick = (now: number) => {
    if (document.hidden) {
      rafId = 0;
      return;
    }
    const dtSec = Math.min(0.2, Math.max(0, (now - lastTs) / 1000));
    lastTs = now;

    if (state.following) {
      const target = followTarget();
      if (target) {
        mapViewer.followLonLat(target.lon, target.lat, target.elevM, dtSec);
      } else {
        stopFollowing();
      }
    }

    const wState = resolveCurrentWeather();
    if (
      (state.playing || wState.rainIntensity > 0.05 || wState.mistIntensity > 0.05) &&
      !state.reducedMotion
    ) {
      state.fxTimeSec += dtSec;
      if (state.playing) {
        state.simTimeSec += dtSec;
        resolvedFeed = resolveVehiclesForFrame(
          currentSnapshot,
          state.feedPreset,
          state.simTimeSec,
          Date.now(),
          liveBusesApi,
        );
        resolvedTrains = resolveTrainsForFrame(
          railBundle,
          liveTrainsApi,
          state.simTimeSec,
          sessionStartDate,
        );
        resolvedPlanes = resolvePlanesForFrame(livePlanesApi, state.simTimeSec);
        resolvedAirCabins = resolveAirCabinForFrame(state.simTimeSec, sessionStartDate);
        if (state.selected?.kind === "ridealong" && ambient.traffic) {
          activeRideCar = resolveRideAlongCar(
            ambient.traffic,
            state.selected.car.carId,
            state.simTimeSec,
            currentHourJst(),
          );
          if (activeRideCar) {
            state.selected = { kind: "ridealong", car: activeRideCar };
          }
        }
      }
      mapViewer.updateState(
        state,
        resolvedFeed,
        resolvedTrains,
        false,
        resolvedPlanes,
        resolvedAirCabins,
      );
      if (state.playing) {
        syncTransitBadges();
      }

      if (now - lastUiRefreshTs > 250) {
        lastUiRefreshTs = now;
        const movingSel =
          state.selected?.kind === "vehicle" ||
          state.selected?.kind === "portcall" ||
          state.selected?.kind === "train" ||
          state.selected?.kind === "plane" ||
          state.selected?.kind === "aircabin" ||
          state.selected?.kind === "ridealong";
        const stationRefreshDue =
          now - lastStationBoardRefreshTs >= 1000 && isStationSelection(state.selected);
        if (state.playing && !cardPressed && (movingSel || stationRefreshDue)) {
          if (stationRefreshDue) lastStationBoardRefreshTs = now;
          const drift =
            state.selected?.kind === "vehicle" ? mapViewer.measureMaxMarkerDriftCssPx() : 0;
          renderCard(
            cardEl,
            state,
            resolvedFeed,
            drift,
            handlers,
            resolvedTrains,
            resolvedPlanes,
            resolvedAirCabins,
            railBundle,
          );
        }
        if (
          state.playing &&
          (state.selected?.kind === "portcall" ||
            state.selected?.kind === "train" ||
            state.selected?.kind === "plane" ||
            state.selected?.kind === "aircabin" ||
            state.selected?.kind === "ridealong")
        ) {
          const bounds = mapViewer.getViewportInfo();
          labelLayer.render(
            labelLayerEl,
            bundle,
            state,
            bounds,
            handlers.onSelectPoi,
            resolvedFeed,
            resolvedTrains,
            resolvedPlanes,
            resolvedAirCabins,
            activeRideCar,
            measureUiObstacles(),
          );
        }
        updateStatus(wState.statusText);
      }
    }

    rafId = window.requestAnimationFrame(tick);
  };

  const handleVisibilityChange = () => {
    if (!document.hidden && rafId === 0) {
      const now = performance.now();
      // the timetable kept going while this tab was in the background
      if (state.playing && !state.reducedMotion) {
        state.simTimeSec += Math.max(0, (now - lastTs) / 1000);
      }
      lastTs = now;
      rafId = window.requestAnimationFrame(tick);
    }
  };
  document.addEventListener("visibilitychange", handleVisibilityChange);

  // Releases every timer, listener and audio node this page started.
  const teardown = () => {
    for (const id of teardownTimers) window.clearInterval(id);
    teardownTimers.length = 0;
    chromeResizeObserver?.disconnect();
    chromeResizeObserver = null;
    if (rafId !== 0) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    window.removeEventListener("pointerup", releaseCard);
    window.removeEventListener("pointercancel", releaseCard);
    window.removeEventListener("keydown", handleKeydown);
    window.removeEventListener("resize", handleWindowResize);
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    closeStreetView();
    soundscape.disable();
  };
  window.addEventListener("pagehide", (e) => {
    if (!e.persisted) {
      teardown();
      return;
    }
    // Parked in the back/forward cache: the browser freezes timers and frames itself, and the
    // visitor may come back to this very page, so only silence it
    soundscape.disable();
  });
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    if (state.soundOn) {
      state.soundOn = false;
      renderSq(sqEl, state, handlers);
    }
    if (rafId !== 0) window.cancelAnimationFrame(rafId);
    rafId = 0;
    handleVisibilityChange();
  });

    rafId = window.requestAnimationFrame(tick);
  } catch (err) {
    showFatalInitError(err);
  }
}

void bootstrap();
