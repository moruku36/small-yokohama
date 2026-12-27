import type { QuizRound } from "../data/quizRound.js";
import type { QuizSlug, QuizSpot } from "../data/quizSpots.js";
import { getDict, type Lang } from "../i18n.js";

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function button(label: string, className: string, action: () => void) {
  const node = element("button", className, label);
  node.type = "button";
  node.onclick = action;
  return node;
}

export function openQuiz(
  dialog: HTMLDialogElement,
  round: QuizRound,
  lang: Lang,
  canExplore: (spot: QuizSpot) => boolean,
  explore: (slug: QuizSlug) => void,
  replay: () => void,
): void {
  const ja = lang === "ja";
  const d = getDict(lang);
  const title = (q: QuizSpot) => ja ? q.answerJa : q.answerEn;
  const total = round.questions.length;
  const visit = (spot: QuizSpot) => {
    dialog.close();
    explore(spot.slug);
  };

  const render = () => {
    const current = round.current;
    const answer = round.answers[round.index];
    const heading = element("h2", "round-heading", d.quizEyebrow);
    heading.id = "round-heading";
    const header = element("div", "round-head");
    const close = button("×", "round-close", () => dialog.close());
    close.setAttribute("aria-label", d.closeLabel);
    header.append(heading, close);
    const body = element("div", "round-body");
    dialog.replaceChildren(header, body);

    const prompt = element("h3", "round-prompt");
    prompt.tabIndex = -1;
    if (current) {
      const { spot, choices } = current;
      const image = element("img", "round-image");
      image.src = spot.ogImagePath;
      image.alt = ""; // The question describes the illustration without giving away the answer.
      image.onerror = () => { image.hidden = true; };
      const progress = element("div", "round-progress");
      progress.append(
        element("span", "", "Q " + (round.index + 1) + " / " + total),
        element("span", "", ja ? round.score + " 問正解" : round.score + " correct"),
      );
      header.after(image);
      body.append(progress, prompt);
      if (!answer) {
        prompt.textContent = !ja && spot.slug === "hikawa-maru"
          ? "Which park overlooks this historic ocean liner?"
          : ja ? spot.questionJa : spot.questionEn;
        choices.forEach((choice, i) => {
          const option = button(choice[lang], "round-choice", () => {
            round.answer(choice);
            render();
          });
          option.prepend(element("span", "round-letter", "ABC"[i]));
          body.append(option);
        });
      } else {
        const correct = answer === current.correct;
        const feedback = element("span", correct ? "round-right" : "round-wrong",
          correct ? (ja ? "正解！" : "Correct!") : (ja ? "正解は…" : "The answer is…"));
        const location = current.correct[lang];
        prompt.append(feedback, title(spot));
        if (!title(spot).includes(location)) {
          body.append(element("p", "round-picked", location));
        }
        if (!correct) {
          body.append(element("p", "round-picked", (ja ? "選んだ答え　" : "You chose ") + answer[lang]));
        }
        body.append(element("p", "round-context", ja ? spot.contextJa : spot.contextEn));
        const next = round.index + 1 < total
          ? (ja ? d.quizNextBtn : "Next question")
          : (ja ? "結果を見る" : "See results");
        body.append(button(next + "  →", "round-primary", () => {
          round.next();
          render();
        }));
        if (canExplore(spot)) {
          body.append(button(ja ? "地図で見る" : "Explore on map", "round-secondary", () => visit(spot)));
        }
      }
    } else {
      prompt.classList.add("round-score");
      prompt.textContent = ja ? total + "問中 " + round.score + "問正解" : round.score + " / " + total + " correct";
      body.append(prompt);
      if (round.questions.some(({ spot }) => canExplore(spot))) {
        body.append(element("p", "round-context", ja ? "気になる場所を選んで地図へ" : "Choose a place to explore on the map"));
      }
      round.questions.forEach((question, i) => {
        const { spot } = question;
        const correct = round.answers[i] === question.correct;
        const available = canExplore(spot);
        const row = available
          ? button(title(spot), "round-result", () => visit(spot))
          : element("div", "round-result", title(spot));
        const mark = element("span", correct ? "round-right" : "round-wrong", correct ? "✓" : "×");
        mark.setAttribute("role", "img");
        mark.setAttribute("aria-label", correct ? (ja ? "正解" : "Correct") : (ja ? "不正解" : "Incorrect"));
        row.prepend(mark);
        if (available) row.append(element("span", "round-arrow", "→"));
        body.append(row);
      });
      body.append(button(ja ? "もう一度挑戦" : "Play again", "round-primary", replay));
    }
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    prompt.focus({ preventScroll: true });
  };
  render();
}
