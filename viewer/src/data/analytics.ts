import { findQuizSpot, type QuizSlug } from "./quizSpots.js";

export type QuizAnalyticsEventName =
  | "map_open"
  | "quiz_zoom_out"
  | "quiz_next"
  | "quiz_share"
  | "explore_tap";

export type ExploreTargetKind =
  | "landmark"
  | "poi"
  | "feature"
  | "vehicle"
  | "train"
  | "portcall"
  | "plane"
  | "aircabin"
  | "ridealong";

export interface QuizAttribution {
  quiz: QuizSlug | "none";
  src: string;
  post: string;
}

const SAFE_TAG_RE = /^[a-zA-Z0-9_-]{1,48}$/;
const SID_STORAGE_KEY = "sy_sid_v1";
const MAX_EVENTS_PER_SESSION = 24;

function cleanAttributionTag(raw: string | null | undefined, fallback: string): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  return SAFE_TAG_RE.test(trimmed) ? trimmed : fallback;
}

export function parseQuizAttribution(search: string): QuizAttribution {
  const params = new URLSearchParams(search);
  const quizSpot = findQuizSpot(params.get("quiz"));
  const src = cleanAttributionTag(params.get("src") ?? params.get("utm_source"), "direct");
  const post = cleanAttributionTag(params.get("post") ?? params.get("utm_campaign"), "default");
  return {
    quiz: quizSpot ? quizSpot.slug : "none",
    src,
    post,
  };
}

function generateSessionId(): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function resolveSessionId(): string {
  try {
    const existing = window.sessionStorage?.getItem(SID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{6,32}$/.test(existing)) return existing;
    const fresh = generateSessionId();
    window.sessionStorage?.setItem(SID_STORAGE_KEY, fresh);
    return fresh;
  } catch {
    return generateSessionId();
  }
}

export class QuizAnalytics {
  readonly attribution: QuizAttribution;
  private readonly sid: string;
  private opened = false;
  private exploredOnce = false;
  private readonly zoomedOutSlugs = new Set<string>();
  private sentCount = 0;

  constructor(search: string) {
    this.attribution = parseQuizAttribution(search);
    this.sid = resolveSessionId();
  }

  private emit(
    event: QuizAnalyticsEventName,
    extra: Record<string, unknown>,
    quizOverride?: QuizSlug,
  ): void {
    if (this.sentCount >= MAX_EVENTS_PER_SESSION) return;
    this.sentCount++;

    const payload = JSON.stringify({
      event,
      sid: this.sid,
      quiz: quizOverride ?? this.attribution.quiz,
      src: this.attribution.src,
      post: this.attribution.post,
      ...extra,
    });

    try {
      if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
        const blob = new Blob([payload], { type: "application/json" });
        if (navigator.sendBeacon("/api/event", blob)) return;
      }
      if (typeof fetch === "function") {
        void fetch("/api/event", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload,
          keepalive: true,
        }).catch(() => {});
      }
    } catch {
      // Analytics must never throw into UI interaction paths
    }
  }

  trackMapOpen(lang: "ja" | "en", isMobile: boolean): void {
    if (this.opened) return;
    this.opened = true;
    this.emit("map_open", { lang, vp: isMobile ? "mobile" : "desktop" });
  }

  trackQuizZoomOut(slug: QuizSlug, lang: "ja" | "en", isMobile: boolean): void {
    if (this.zoomedOutSlugs.has(slug)) return;
    this.zoomedOutSlugs.add(slug);
    this.emit("quiz_zoom_out", { lang, vp: isMobile ? "mobile" : "desktop" }, slug);
  }

  trackQuizNext(slug: QuizSlug, lang: "ja" | "en", isMobile: boolean): void {
    this.emit("quiz_next", { lang, vp: isMobile ? "mobile" : "desktop" }, slug);
  }

  trackQuizShare(slug: QuizSlug, lang: "ja" | "en", isMobile: boolean): void {
    this.emit("quiz_share", { lang, vp: isMobile ? "mobile" : "desktop" }, slug);
  }

  trackExploreTap(
    targetKind: ExploreTargetKind,
    lang: "ja" | "en",
    isMobile: boolean,
  ): void {
    const firstExplore = !this.exploredOnce;
    this.exploredOnce = true;
    this.emit("explore_tap", {
      targetKind,
      firstExplore,
      lang,
      vp: isMobile ? "mobile" : "desktop",
    });
  }
}
