import { describe, expect, it } from "vitest";
import { QuizRound } from "../data/quizRound.js";
import { QUIZ_SPOTS } from "../data/quizSpots.js";
import { searchKey } from "../ui/renderUi.js";

describe("illustrated quiz", () => {
  it("offers every spot once with three distinct choices and exactly one correct answer", () => {
    const round = new QuizRound();
    expect(new Set(round.questions.map((q) => q.spot))).toEqual(new Set(QUIZ_SPOTS));
    for (const { correct, choices } of round.questions) {
      expect(new Set(choices).size).toBe(3);
      expect(choices).toContain(correct);
      expect(new Set(choices.map((c) => c.ja)).size).toBe(3);
      expect(new Set(choices.map((c) => c.en)).size).toBe(3);
      expect(choices).toHaveLength(3);
    }
  });

  it("requires one valid answer per question, locks it and resets on replay", () => {
    const round = new QuizRound();
    for (const [i, { correct, choices }] of round.questions.entries()) {
      round.answer({ ja: "", en: "" });
      round.next();
      expect(round.index).toBe(i);
      const wrong = choices.find((q) => q !== correct)!;
      round.answer(i % 2 ? wrong : correct);
      round.answer(i % 2 ? correct : wrong);
      expect(round.score).toBe(Math.floor(i / 2) + 1);
      round.next();
    }
    round.next();
    expect(round.current).toBeUndefined();
    expect(round.answers).toHaveLength(QUIZ_SPOTS.length);
    expect(new QuizRound().score).toBe(0);
  });
});

it("matches searches across spacing, width, case and kana variants", () => {
  expect(searchKey("Ｙｏｋｏｈａｍａ　Red-Brick")).toBe(searchKey("yokohama red brick"));
  expect(searchKey("ﾊﾝﾏｰﾍｯﾄﾞ")).toBe(searchKey("はんまーへっど"));
  expect(searchKey("赤 れんが")).toBe(searchKey("赤レンガ"));
  expect(searchKey("マリン・タワー")).toBe(searchKey("マリンタワー"));
});
