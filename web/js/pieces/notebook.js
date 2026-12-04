// The player's notebook: one slot per clue in the case. Filled slots hold the
// text the server sent back for a saved clue; the client never knows clue
// text in advance. While a line is selected in the Toolkit, the next empty
// slot shows it's waiting.

import { el, clear } from "/js/lib/dom.js";
import { on } from "/js/lib/events.js";

export function mount(root, { run, caseData }) {
  const total = caseData.clueCount ?? 0;
  const saved = (run.clues ?? []).map(({ clueId, notebookText }) => ({ clueId, notebookText }));
  let waiting = null; // "line 34" or an element like "<p class=\"byline-full\">"

  const eyebrow = el("span", { class: "cc-eyebrow" });
  const list = el("ul", { class: "play-slots" });

  clear(root).append(
    el("section", { class: "cc-panel", "aria-labelledby": "notebook-title" },
      el("div", { class: "play-panel-head" },
        el("h2", { class: "cc-title", id: "notebook-title" }, "Notebook."),
        eyebrow,
      ),
      list,
    ),
  );

  function draw() {
    eyebrow.textContent = `${Math.min(saved.length, total)} of ${total} saved`;
    const slots = [];
    for (let i = 0; i < total; i++) {
      const clue = saved[i];
      if (clue) {
        slots.push(el("li", { class: "cc-slot cc-slot--filled" },
          el("span", { class: "cc-slot__id" }, clue.clueId),
          clue.notebookText,
        ));
      } else if (i === saved.length && waiting !== null) {
        slots.push(el("li", { class: "cc-slot cc-slot--waiting" }, `Waiting for ${waiting}`));
      } else {
        slots.push(el("li", { class: "cc-slot" }, "Empty"));
      }
    }
    clear(list).append(...slots);
  }

  // A line from Page source, or an element from the Element inspector
  on("clueSelected", ({ line, element }) => {
    waiting = line != null ? `line ${line}` : element ?? null;
    draw();
  });

  on("clueSaved", ({ clueId, notebookText }) => {
    if (!saved.some((clue) => clue.clueId === clueId)) saved.push({ clueId, notebookText });
    waiting = null;
    draw();
  });

  draw();
}
