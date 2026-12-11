export type QuizSlug = "circle-walk" | "red-brick" | "osanbashi";

export interface QuizSpot {
  slug: QuizSlug;
  number: 1 | 2 | 3;
  landmarkId: string;
  lat: number;
  lon: number;
  elevationM: number;
  tightMetersAcross: number;
  wideCenterLat: number;
  wideCenterLon: number;
  wideMetersAcross: number;
  cropCenterPx: { x: number; y: number };
  squareCropPx: number;
  ogCropPx: { w: number; h: number };
  ogImagePath: string;
  questionJa: string;
  questionEn: string;
  answerJa: string;
  answerEn: string;
  contextJa: string;
  contextEn: string;
  shortPromptJa: string;
  shortPromptEn: string;
}

export const QUIZ_SPOTS: readonly QuizSpot[] = [
  {
    slug: "circle-walk",
    number: 1,
    landmarkId: "lm-circle-walk",
    lat: 35.4531,
    lon: 139.6394,
    elevationM: 7,
    tightMetersAcross: 240,
    wideCenterLat: 35.4530,
    wideCenterLon: 139.6410,
    wideMetersAcross: 760,
    cropCenterPx: { x: 6495, y: 3935 },
    squareCropPx: 620,
    ogCropPx: { w: 920, h: 483 },
    ogImagePath: "/quiz/og-circle-walk.jpg",
    questionJa: "この丸い歩道橋、横浜のどこでしょう？",
    questionEn: "Where in Yokohama is this circular skywalk?",
    answerJa: "新港サークルウォーク",
    answerEn: "Shinko Circle Walk",
    contextJa:
      "国際大通りをまたぐ円形の歩道橋。少し引くと、すぐ海側に横浜赤レンガ倉庫が見えます。",
    contextEn:
      "Circular elevated skywalk over Kokusai-Odori Avenue, right beside Yokohama Red Brick Warehouse.",
    shortPromptJa: "Q1：丸い歩道橋",
    shortPromptEn: "Q1: Circular skywalk",
  },
  {
    slug: "red-brick",
    number: 2,
    landmarkId: "lm-redbrick-2",
    lat: 35.4526,
    lon: 139.6429,
    elevationM: 18,
    tightMetersAcross: 290,
    wideCenterLat: 35.4532,
    wideCenterLon: 139.6425,
    wideMetersAcross: 820,
    cropCenterPx: { x: 5620, y: 4030 },
    squareCropPx: 860,
    ogCropPx: { w: 1160, h: 609 },
    ogImagePath: "/quiz/og-red-brick.jpg",
    questionJa: "海に面したこの赤い屋根の建物、どこでしょう？",
    questionEn: "Which historic brick waterfront landmark in Yokohama is this?",
    answerJa: "横浜赤レンガ倉庫",
    answerEn: "Yokohama Red Brick Warehouse",
    contextJa:
      "明治末〜大正初期の保税倉庫を再生した新港ふ頭の象徴。海沿いをバスや客船が行き交います。",
    contextEn:
      "Early-1900s waterfront brick warehouses at Shinko Pier, framed by harbor buses and ships.",
    shortPromptJa: "Q2：赤い屋根の倉庫",
    shortPromptEn: "Q2: Twin brick warehouses",
  },
  {
    slug: "osanbashi",
    number: 3,
    landmarkId: "lm-osanbashi",
    lat: 35.4519,
    lon: 139.6481,
    elevationM: 10,
    tightMetersAcross: 340,
    wideCenterLat: 35.4500,
    wideCenterLon: 139.6470,
    wideMetersAcross: 920,
    cropCenterPx: { x: 4580, y: 4540 },
    squareCropPx: 1180,
    ogCropPx: { w: 1500, h: 788 },
    ogImagePath: "/quiz/og-osanbashi.jpg",
    questionJa: "波打つ木の屋根が海に突き出すこの場所、どこでしょう？",
    questionEn: "Where in Yokohama is this sculpted timber rooftop pier?",
    answerJa: "横浜港大さん橋国際客船ターミナル",
    answerEn: "Osanbashi International Passenger Terminal",
    contextJa:
      "「くじらのせなか」と呼ばれる木製屋上デッキ。少し引くと赤レンガ倉庫と山下公園のあいだに突き出しています。",
    contextEn:
      "Sculpted timber rooftop pier ('Whale's Back') welcoming cruise ships between Red Brick and Yamashita Park.",
    shortPromptJa: "Q3：波打つ木の屋上",
    shortPromptEn: "Q3: Sculpted timber pier",
  },
];

export function findQuizSpot(raw: string | null | undefined): QuizSpot | null {
  if (!raw) return null;
  const slug = raw.trim().toLowerCase();
  return QUIZ_SPOTS.find((q) => q.slug === slug) ?? null;
}

export function getNextQuizSpot(current: QuizSlug): QuizSpot {
  const idx = QUIZ_SPOTS.findIndex((q) => q.slug === current);
  return QUIZ_SPOTS[(idx + 1 + QUIZ_SPOTS.length) % QUIZ_SPOTS.length]!;
}

export function buildQuizShareUrl(
  origin: string,
  slug: QuizSlug,
  opts?: { lang?: "ja" | "en"; src?: string; post?: string },
): string {
  const base = origin.replace(/\/+$/, "");
  const u = new URL(`${base}/q/${slug}`);
  if (opts?.src) u.searchParams.set("src", opts.src);
  if (opts?.post) u.searchParams.set("post", opts.post);
  if (opts?.lang === "en") u.searchParams.set("lang", "en");
  return u.toString();
}
