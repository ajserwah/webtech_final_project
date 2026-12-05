// The row of case cards in the picker. One card per case: number, concept
// and theme; locked cards are dashed and say what unlocks them; closed cards
// say so. Selecting a card announces caseSelected (locked cases can be
// selected too, to preview their theme). Titles live on the stage.
// Mounted by cases.js. cases.js and case-stage.js listen for caseSelected.

import { el, clear } from "/js/lib/dom.js";
import { emit } from "/js/lib/events.js";

export function mount(root, { cases }) {
  let selectedId = null;

  const cards = cases.map((item) => {
    const status = item.locked ? "LOCKED" : item.closed ? "CLOSED" : null;
    const card = el("button",
      {
        class: item.locked ? "cc-casecard cc-casecard--locked" : "cc-casecard",
        type: "button",
        "aria-pressed": "false",
        dataset: { caseId: item.id },
        onClick: () => select(item),
      },
      el("span", { class: "cc-casecard__kicker" }, status ? `CASE ${item.number} · ${status}` : `CASE ${item.number}`),
      el("span", { class: "cc-casecard__concept" }, item.conceptLabel),
      item.locked && el("span", { class: "cases-card__unlock" }, item.unlockText),
      el("span", { class: "cc-casecard__kicker cases-card__theme" }, item.themeLabel.toUpperCase()),
    );
    return card;
  });

  const closedCount = cases.filter((item) => item.closed).length;
  clear(root).append(
    el("h2", { class: "cc-eyebrow cases-list__label", id: "cases-list-label" },
      `Cases · ${closedCount} of ${cases.length} closed`),
    el("div", { class: "cases-list", role: "group", "aria-labelledby": "cases-list-label" }, cards),
  );

  // Mark one card pressed (aria-pressed tells screen readers which) and
  // announce it. Picking the selected card again does nothing.
  function select(item) {
    if (item.id === selectedId) return;
    selectedId = item.id;
    for (const card of cards) {
      card.setAttribute("aria-pressed", String(card.dataset.caseId === item.id));
    }
    emit("caseSelected", { caseId: item.id, theme: item.theme });
  }

  // Start on the next case to play: the first open one that isn't closed,
  // else the last open one, else the first case.
  const open = cases.filter((item) => !item.locked);
  select(open.find((item) => !item.closed) ?? open.at(-1) ?? cases[0]);
}

