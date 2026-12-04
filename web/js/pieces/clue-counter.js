// Header pill: one box per clue in the case, filled for each saved clue.
// The total is the case's clueCount; what's found comes from the server.

import { el, clear } from "/js/lib/dom.js";
import { on } from "/js/lib/events.js";

export function mount(root, { run, caseData }) {
  const total = caseData.clueCount ?? 0;
  const found = new Set((run.clues ?? []).map((clue) => clue.clueId));

  function draw() {
    const count = Math.min(found.size, total);
    const boxes = Array.from({ length: total }, (_, i) =>
      el("span", { class: i < count ? "cc-counter__box cc-counter__box--found" : "cc-counter__box" }),
    );
    clear(root).append(
      el("div", { class: "cc-counter", role: "img", "aria-label": `${count} of ${total} clues saved` },
        el("span", { "aria-hidden": "true" }, "CLUES"),
        el("span", { class: "cc-counter__boxes", "aria-hidden": "true" }, boxes),
        el("span", { "aria-hidden": "true" }, `${count}/${total}`),
      ),
    );
  }

  on("clueSaved", ({ clueId }) => {
    found.add(clueId);
    draw();
  });

  draw();
}
