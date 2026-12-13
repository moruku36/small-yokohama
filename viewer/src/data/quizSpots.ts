export type QuizSlug =
  | "circle-walk"
  | "red-brick"
  | "osanbashi"
  | "yokohama-stadium"
  | "nippon-maru"
  | "hikawa-maru"
  | "hammerhead";

export interface QuizSpot {
  slug: QuizSlug;
  number: 1 | 2 | 3 | 4 | 5 | 6 | 7;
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
  {
    slug: "yokohama-stadium",
    number: 4,
    landmarkId: "lm-kannai-stadium",
    lat: 35.44324,
    lon: 139.64012,
    elevationM: 12,
    tightMetersAcross: 320,
    wideCenterLat: 35.44449,
    wideCenterLon: 139.64069,
    wideMetersAcross: 880,
    cropCenterPx: { x: 4140, y: 2180 },
    squareCropPx: 820,
    ogCropPx: { w: 1120, h: 588 },
    ogImagePath: "/quiz/og-yokohama-stadium.jpg",
    questionJa: "街の真ん中にぽっかり開いた、この丸い緑の野球場はどこでしょう？",
    questionEn: "Where in central Yokohama is this circular green ballpark?",
    answerJa: "横浜スタジアム（横浜公園）",
    answerEn: "Yokohama Stadium (Yokohama Park)",
    contextJa:
      "関内駅すぐの横浜公園に建つ円形スタジアム。少し引くと、日本庭園の池や神奈川県庁（キングの塔）まで一望できます。",
    contextEn:
      "Circular ballpark inside Yokohama Park beside Kannai Station, a short stroll from King's Tower.",
    shortPromptJa: "Q4：丸い緑の野球場",
    shortPromptEn: "Q4: Circular green ballpark",
  },
  {
    slug: "nippon-maru",
    number: 5,
    landmarkId: "lm-landmark-tower",
    lat: 35.45346,
    lon: 139.63245,
    elevationM: 4,
    tightMetersAcross: 220,
    wideCenterLat: 35.45396,
    wideCenterLon: 139.63181,
    wideMetersAcross: 760,
    cropCenterPx: { x: 7945, y: 2845 },
    squareCropPx: 520,
    ogCropPx: { w: 780, h: 410 },
    ogImagePath: "/quiz/og-nippon-maru.jpg",
    questionJa: "石造りのドックに浮かぶ白い帆船、横浜のどこでしょう？",
    questionEn: "Where in Yokohama is this white tall ship moored in a stone dock?",
    answerJa: "帆船日本丸・日本丸メモリアルパーク",
    answerEn: "Sail Training Ship Nippon Maru",
    contextJa:
      "かつて「太平洋の白鳥」と呼ばれた練習帆船を旧石造りドックに保存。少し引くと、すぐ隣に横浜ランドマークタワーとロープウェイが現れます。",
    contextEn:
      "Preserved four-masted tall ship in a historic stone dry dock right beside Yokohama Landmark Tower.",
    shortPromptJa: "Q5：石ドックの白い帆船",
    shortPromptEn: "Q5: Tall ship in a stone dock",
  },
  {
    slug: "hikawa-maru",
    number: 6,
    landmarkId: "lm-yamashita-park",
    lat: 35.44656,
    lon: 139.65119,
    elevationM: 4,
    tightMetersAcross: 260,
    wideCenterLat: 35.44503,
    wideCenterLon: 139.65044,
    wideMetersAcross: 840,
    cropCenterPx: { x: 2810, y: 4215 },
    squareCropPx: 680,
    ogCropPx: { w: 960, h: 504 },
    ogImagePath: "/quiz/og-hikawa-maru.jpg",
    questionJa: "海沿いの公園の目の前に係留されたこの歴史ある客船、どこでしょう？",
    questionEn: "Which historic ocean liner is moored beside this Yokohama waterfront park?",
    answerJa: "日本郵船氷川丸（山下公園）",
    answerEn: "NYK Hikawa Maru (Yamashita Park)",
    contextJa:
      "1930年竣工の貨客船を山下公園の海沿いに係留展示。少し引くと、公園のバラ園や横浜マリンタワー、港を行き交う船が広がります。",
    contextEn:
      "Historic 1930 ocean liner moored off Yamashita Park, overlooking the waterfront gardens and Marine Tower.",
    shortPromptJa: "Q6：公園前の歴史ある客船",
    shortPromptEn: "Q6: Moored historic liner",
  },
  {
    slug: "hammerhead",
    number: 7,
    landmarkId: "lm-hammerhead",
    lat: 35.45643,
    lon: 139.64214,
    elevationM: 8,
    tightMetersAcross: 280,
    wideCenterLat: 35.45465,
    wideCenterLon: 139.64227,
    wideMetersAcross: 820,
    cropCenterPx: { x: 6795, y: 4615 },
    squareCropPx: 760,
    ogCropPx: { w: 1040, h: 546 },
    ogImagePath: "/quiz/og-hammerhead.jpg",
    questionJa: "埠頭の角に立つ赤い大型クレーン、横浜のどこでしょう？",
    questionEn: "Where on the Yokohama waterfront does this historic red pier crane stand?",
    answerJa: "横浜ハンマーヘッド・50tクレーン",
    answerEn: "Yokohama Hammerhead & 50-Ton Crane",
    contextJa:
      "大正時代から残る50トン起重機と客船ターミナルが並ぶ新港ふ頭の先端。少し引くと赤レンガ倉庫やサークルウォークとのつながりが見えます。",
    contextEn:
      "Preserved 1914 50-ton hammerhead crane and cruise pier at the tip of Shinko Pier near Red Brick Warehouse.",
    shortPromptJa: "Q7：埠頭の赤いクレーン",
    shortPromptEn: "Q7: Red crane on the pier",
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
