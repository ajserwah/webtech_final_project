// The stage in the picker: the hero card for the selected case. It listens
// for caseSelected and redraws: number, concept and theme, the title once
// the case is unlocked, a "Closed" tag for closed cases, and
// "Open case file →". A locked case shows what unlocks it instead.
// No CASE CLOSED stamp here: it only appears at the moment a case closes.
// Mounted by cases.js before the case list, so it hears the list's first pick.

import { el, clear } from "/js/lib/dom.js";
import { on } from "/js/lib/events.js";

export function mount(root, { cases, caseHref }) {
  const byId = new Map(cases.map((item) => [item.id, item]));
  root.setAttribute("aria-live", "polite"); // a new pick is read out

  // Rebuild the whole card for one case.
  function draw(item) {
    const meta = `Case ${item.number} · ${item.conceptLabel} · ${item.themeLabel}`;

    clear(root).append(
      el("section",
        {
          class: item.locked
            ? "cc-panel cc-panel--card cc-panel--hero cases-stage cases-stage--locked"
            : "cc-panel cc-panel--card cc-panel--hero cases-stage",
          "aria-labelledby": "cases-stage-title",
        },
        el("div", { class: "cc-sticker cases-stage__sticker", "aria-hidden": "true" }, stickerLine(item)),
        el("p", { class: "cc-eyebrow" }, meta),
        el("h2", { class: "cases-stage__title", id: "cases-stage-title" },
          item.locked ? `Case ${item.number} is locked.` : item.title),
        el("div", { class: "cases-stage__tags" },
          el("span", { class: "cc-tag cc-tag--concept" }, item.conceptLabel),
          el("span", { class: "cc-tag" }, item.themeLabel),
          item.closed && el("span", { class: "cc-tag" }, "Closed"),
          item.locked && el("span", { class: "cc-tag" }, "Locked"),
        ),
        item.locked
          ? el("p", { class: "cases-stage__unlock" }, item.unlockText)
          : el("a",
            { class: "cc-btn cc-btn--primary cc-btn--on-light cases-stage__open", href: caseHref(item.id) },
            "Open case file →"),
      ),
    );
  }

  on("caseSelected", ({ caseId }) => {
    const item = byId.get(caseId);
    if (item) draw(item);
  });
}

// The one sticker on the screen. Never instructions, only a comment.
function stickerLine(item) {
  if (item.locked) return "not yet, detective";
  if (item.closed) return "solved it once";
  return "start here";
}
