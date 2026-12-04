// The case-closed moment: the CASE CLOSED stamp, the score and the lesson
// card, shown once the server says the accusation is correct. Hidden until
// then. A run that was already closed shows the stamp and score on load; the
// lesson card only arrives with the accusation, so it isn't shown again.

import { el, clear } from "/js/lib/dom.js";
import { on } from "/js/lib/events.js";

export function mount(root, { run, caseData, casesHref = "/cases.html" }) {
  root.hidden = true;

  function show({ score, lessonCard }, moveFocus) {
    const title = el("h2", { class: "play-closed__title", id: "closed-title", tabindex: "-1" },
      el("span", { class: "cc-stamp" }, "CASE CLOSED"),
    );

    clear(root).append(
      el("section", { class: "cc-panel cc-panel--card play-closed", "aria-labelledby": "closed-title" },
        el("div", { class: "play-closed__head" },
          el("span", { class: "cc-eyebrow" }, `Case ${caseData.number} · ${caseData.concept}`),
          title,
          el("p", { class: "play-closed__case" }, caseData.title),
        ),
        score === null || score === undefined ? null : el("div", { class: "play-closed__score" },
          el("span", { class: "cc-eyebrow" }, "Score"),
          el("span", { class: "play-closed__points" }, score),
        ),
        lessonCard ? el("div", { class: "play-closed__lesson", "aria-labelledby": "lesson-title", role: "region" },
          el("span", { class: "cc-eyebrow" }, "What you learned"),
          el("h3", { class: "play-closed__lesson-title", id: "lesson-title" }, lessonCard.title),
          (lessonCard.parts ?? []).map(lessonPart),
        ) : null,
        el("a", { class: "cc-btn cc-btn--primary cc-btn--on-light play-closed__next", href: casesHref }, "Pick another case →"),
      ),
    );

    root.hidden = false;
    if (moveFocus) {
      title.focus();
      root.scrollIntoView({ block: "start" });
    }
  }

  on("accusationMade", ({ result, score, lessonCard }) => {
    if (result === "correct") show({ score, lessonCard }, true);
  });

  if (run.status === "closed") show({ score: run.score }, false);
}

// A lesson-card part is plain text with paragraphs split by blank lines; its
// first paragraph is the part's heading ("How web pages work").
function lessonPart(text) {
  const [heading, ...paragraphs] = String(text).split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return el("section", { class: "play-closed__part" },
    paragraphs.length ? el("h4", { class: "play-closed__part-title" }, heading) : el("p", {}, heading),
    paragraphs.map((p) => el("p", {}, p)),
  );
}
