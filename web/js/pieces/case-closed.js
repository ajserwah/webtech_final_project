// The case-closed moment: the CASE CLOSED stamp, the score and the lesson
// card, shown once the server says the accusation is correct. Hidden until
// then. A run that was already closed shows the stamp and score on load; the
// lesson card only arrives with the accusation, so it isn't shown again.
//
// When the server sends a scoreBreakdown, it's listed under the score
// ("Start 100", "Hints −5", ...) so players see why they got it. Servers
// without the field just show the score. If the accusation event carries no
// breakdown, the run is fetched once to look for one.
// Mounted by play.js into the overlay slot in play.html. The scoring rule
// itself is server-side only (server/engine/scoring.js); this only shows it.

import { el, clear } from "/js/lib/dom.js";
import { on } from "/js/lib/events.js";
import { getRun } from "/js/lib/api.js";

// Breakdown lines in the order they're shown. Start is always shown; the
// rest only when they changed the score.
const BREAKDOWN = [
  { key: "base", label: "Start", always: true },
  { key: "hints", label: "Hints" },
  { key: "wrongAccusations", label: "Wrong accusations" },
  { key: "extraClues", label: "Extra clues" },
  { key: "timeBonus", label: "Time bonus" },
];

export function mount(root, { run, caseData, casesHref = "/cases.html" }) {
  root.hidden = true;
  const scoreSlot = el("div", { class: "play-closed__score-slot" });

  // Build and show the panel. moveFocus is true at the moment of closing, so
  // keyboard and screen reader users land on the stamp; not on a page load.
  function show({ score, scoreBreakdown, lessonCard }, moveFocus) {
    const title = el("h2", { class: "play-closed__title", id: "closed-title", tabindex: "-1" },
      el("span", { class: "cc-stamp" }, "CASE CLOSED"),
    );
    drawScore(score, scoreBreakdown);

    clear(root).append(
      el("section", { class: "cc-panel cc-panel--card play-closed", "aria-labelledby": "closed-title" },
        el("div", { class: "play-closed__head" },
          el("span", { class: "cc-eyebrow" }, `Case ${caseData.number} · ${caseData.concept}`),
          title,
          el("p", { class: "play-closed__case" }, caseData.title),
        ),
        scoreSlot,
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

  // The score and its breakdown, in their own slot so a late breakdown can be
  // drawn in without rebuilding the panel.
  function drawScore(score, breakdown) {
    const hasScore = score !== null && score !== undefined;
    scoreSlot.hidden = !hasScore;
    clear(scoreSlot);
    if (!hasScore) return;
    const lines = breakdown && typeof breakdown === "object"
      ? BREAKDOWN.filter(({ key, always }) => typeof breakdown[key] === "number" && (always || breakdown[key] !== 0))
      : [];
    scoreSlot.append(
      el("div", { class: "play-closed__score" },
        el("span", { class: "cc-eyebrow" }, "Score"),
        el("span", { class: "play-closed__points" }, score),
      ),
      lines.length ? el("dl", { class: "play-closed__breakdown", "aria-label": "How your score adds up" },
        lines.map(({ key, label, always }) => el("div", { class: "play-closed__line" },
          el("dt", {}, label),
          el("dd", {}, always ? String(breakdown[key]) : signed(breakdown[key])),
        )),
      ) : null,
    );
  }

  on("accusationMade", ({ result, score, scoreBreakdown, lessonCard }) => {
    if (result !== "correct") return;
    show({ score, scoreBreakdown, lessonCard }, true);
    if (!scoreBreakdown) fetchBreakdown(score);
  });

  // The accusation event may not carry the breakdown; the closed run does
  async function fetchBreakdown(score) {
    try {
      const closedRun = await getRun(run.runId);
      if (closedRun?.scoreBreakdown) drawScore(closedRun.score ?? score, closedRun.scoreBreakdown);
    } catch {
      // The score is already on screen; the breakdown is extra
    }
  }

  if (run.status === "closed") show({ score: run.score, scoreBreakdown: run.scoreBreakdown }, false);
}

// 5 → "+5", -10 → "−10" (a real minus sign)
function signed(n) {
  if (n > 0) return `+${n}`;
  if (n < 0) return `−${Math.abs(n)}`;
  return "0";
}

// A lesson-card part is plain text with paragraphs split by blank lines; its
// first paragraph is the part's heading ("How web pages work").
function lessonPart(text) {
  // Split on a blank line (newline, optional spaces, newline).
  const [heading, ...paragraphs] = String(text).split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return el("section", { class: "play-closed__part" },
    paragraphs.length ? el("h4", { class: "play-closed__part-title" }, heading) : el("p", {}, heading),
    paragraphs.map((p) => el("p", {}, p)),
  );
}
