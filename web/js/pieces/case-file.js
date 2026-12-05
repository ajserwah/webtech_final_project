// The case file itself: the tilted hero card ("Case 1 · HTML" over the
// title, fact tags, the content notes, the screen's one sticker) and the
// briefing: the story summary, then Ama's intro in her own words.
// Mounted by case.js. Ama (Inspector Ama) is the detective who guides the
// player through every case; her lines come from the case package.

import { el, clear } from "/js/lib/dom.js";

export function mount(root, { caseData, conceptLabel = caseData.concept }) {
  const suspects = caseData.suspects ?? [];
  const story = caseData.story ?? {};
  const notes = caseData.contentNotes ?? [];

  // The small fact tags under the title. Missing facts give null, which el()
  // skips.
  const tags = [
    el("span", { class: "cc-tag cc-tag--concept" }, conceptLabel),
    caseData.label ? el("span", { class: "cc-tag" }, caseData.label) : null,
    suspects.length ? el("span", { class: "cc-tag" }, plural(suspects.length, "suspect")) : null,
    caseData.clueCount ? el("span", { class: "cc-tag" }, plural(caseData.clueCount, "clue")) : null,
  ];

  const note = notes.length
    ? el("aside", { class: "case-note", "aria-label": "Content notes" },
        el("span", { class: "cc-eyebrow" }, notes.length === 1 ? "Content note" : "Content notes"),
        el("ul", { class: "case-note__list" }, notes.map((text) => el("li", {}, text))),
      )
    : null;

  clear(root).append(
    el("section", { class: "cc-panel cc-panel--card cc-panel--hero case-hero", "aria-labelledby": "case-title" },
      el("div", { class: "cc-sticker case-hero__sticker", "aria-hidden": "true" }, "eyes only, detective"),
      el("span", { class: "cc-eyebrow" }, `Case ${caseData.number} · ${conceptLabel}`),
      el("h1", { class: "case-hero__title", id: "case-title" }, caseData.title),
      el("div", { class: "case-hero__tags" }, tags),
      note,
    ),
    el("section", { class: "cc-panel case-briefing", "aria-labelledby": "case-briefing-title" },
      el("div", { class: "case-panel-head" },
        el("h2", { class: "cc-title", id: "case-briefing-title" }, "Briefing."),
        el("span", { class: "cc-eyebrow" }, "Case summary"),
      ),
      story.summary ? el("p", {}, story.summary) : null,
      story.amaIntro
        ? el("figure", { class: "case-briefing__ama" },
            el("blockquote", {}, el("p", {}, story.amaIntro)),
            el("figcaption", { class: "cc-eyebrow" }, "Inspector Ama"),
          )
        : null,
    ),
  );
}

// "1 clue", "3 clues".
function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}
