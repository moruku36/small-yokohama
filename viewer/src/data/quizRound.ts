import { QUIZ_SPOTS, type QuizSlug } from "./quizSpots.js";

interface Choice {
  ja: string;
  en: string;
}

// The first location is correct. Shuffle only when starting a round so resuming or
// switching languages never moves a choice. Keep the alternatives geographically plausible.
export const LOCATIONS: Record<QuizSlug, [Choice, Choice, Choice]> = {
  "circle-walk": [
    { ja: "新港サークルウォーク", en: "Shinko Circle Walk" },
    { ja: "桜木町駅前広場", en: "Sakuragicho Station Plaza" },
    { ja: "横浜駅東口", en: "Yokohama Station East Exit" },
  ],
  "red-brick": [
    { ja: "横浜赤レンガ倉庫", en: "Yokohama Red Brick Warehouse" },
    { ja: "横浜税関", en: "Yokohama Customs" },
    { ja: "神奈川県庁本庁舎", en: "Kanagawa Prefectural Office" },
  ],
  osanbashi: [
    { ja: "大さん橋", en: "Osanbashi Pier" },
    { ja: "新港ふ頭", en: "Shinko Pier" },
    { ja: "山下ふ頭", en: "Yamashita Pier" },
  ],
  "yokohama-stadium": [
    { ja: "横浜公園", en: "Yokohama Park" },
    { ja: "山下公園", en: "Yamashita Park" },
    { ja: "臨港パーク", en: "Rinko Park" },
  ],
  "nippon-maru": [
    { ja: "日本丸メモリアルパーク", en: "Nippon Maru Memorial Park" },
    { ja: "象の鼻パーク", en: "Zou-no-hana Park" },
    { ja: "山下公園", en: "Yamashita Park" },
  ],
  "hikawa-maru": [
    { ja: "山下公園", en: "Yamashita Park" },
    { ja: "臨港パーク", en: "Rinko Park" },
    { ja: "赤レンガパーク", en: "Red Brick Park" },
  ],
  hammerhead: [
    { ja: "横浜ハンマーヘッド", en: "Yokohama Hammerhead" },
    { ja: "大さん橋", en: "Osanbashi Pier" },
    { ja: "山下ふ頭", en: "Yamashita Pier" },
  ],
};

function shuffled<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

/** Stays in this tab while the visitor explores the map. No answers go into shared URLs. */
export class QuizRound {
  readonly questions = shuffled(QUIZ_SPOTS).map((spot) => ({
    spot,
    correct: LOCATIONS[spot.slug][0],
    choices: shuffled(LOCATIONS[spot.slug]),
  }));
  readonly answers: Choice[] = [];
  index = 0;

  get current() {
    return this.questions[this.index];
  }

  get score(): number {
    return this.answers.filter((choice, i) => choice === this.questions[i]?.correct).length;
  }

  answer(choice: Choice): void {
    if (this.answers.length === this.index && this.current?.choices.includes(choice)) {
      this.answers.push(choice);
    }
  }

  next(): void {
    if (this.answers[this.index]) this.index++;
  }
}
