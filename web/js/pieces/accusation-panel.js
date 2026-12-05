// The accusation: the player picks a suspect and accuses. The server reads
// the clues pinned on the crime board and decides the result; the client
// never knows the culprit. A wrong or unproven accusation lets the player
// keep going. Ama reads the line out (she listens for accusationMade).
// Mounted by play.js. Calls POST /api/runs/:runId/accusation
// (server/api/accusation.js). Results: correct (the culprit, with every
// required clue pinned on them: the case closes), noProof (the culprit, but the
// board doesn't prove it yet; no penalty) and wrong (anyone else; costs 10).
// The panel keeps its own copy of the pins, from clueLinked, only to show
// what is pinned on each suspect.

import { el, clear } from "/js/lib/dom.js";
import { emit, on } from "/js/lib/events.js";
import { accuse } from "/js/lib/api.js";

// What the panel says after each result. Ama's line carries the story.
const AFTER = {
  correct: "Case closed.",
  noProof: "Not proven yet. Pin the clues that back it up on the crime board, then accuse again.",
  wrong: "The evidence doesn't point there. Keep investigating, then accuse again.",
};

export function mount(root, { run, caseData }) {
  const suspects = caseData.suspects ?? [];
  let links = (run.links ?? []).map(({ clueId, suspectId }) => ({ clueId, suspectId }));
  let chosen = null; // a suspect
  let busy = false;
  let closed = run.status === "closed";

  const eyebrow = el("span", { class: "cc-eyebrow" });
  const options = el("ul", { class: "play-accuse__options", "aria-label": "Suspects" });
  const accuseButton = el("button", { class: "cc-btn cc-btn--primary", type: "button", onClick: makeAccusation });
  const message = el("p", { class: "play-message", role: "status" });
  const retry = el("button", { class: "cc-btn", type: "button", hidden: true, onClick: makeAccusation }, "↻ Try again");

  clear(root).append(
    el("section", { class: "cc-panel play-accuse", "aria-labelledby": "accuse-title" },
      el("div", { class: "play-panel-head" },
        el("h2", { class: "cc-title", id: "accuse-title" }, "Accuse a suspect."),
        eyebrow,
      ),
      el("p", { class: "play-accuse__intro" }, "Choose who did it. Ama checks the clues you pinned on them."),
      options,
      el("div", { class: "play-accuse__actions" }, accuseButton),
      message,
      retry,
    ),
  );

  // Redraw the suspect buttons and the Accuse button from the current state,
  // putting focus back on the suspect it was on.
  function draw() {
    eyebrow.textContent = links.length === 1 ? "1 clue pinned" : `${links.length} clues pinned`;

    const focusedId = options.contains(document.activeElement) ? document.activeElement.dataset.suspect : null;
    clear(options).append(...suspects.map((suspect, index) => {
      const colour = (index % 4) + 1; // suspect-1 to suspect-4, as in suspect-list.js
      const firstName = suspect.firstName ?? suspect.name.split(" ")[0];
      const pinned = links.filter((link) => link.suspectId === suspect.id).map((link) => link.clueId);
      const pinsId = `accuse-pins-${suspect.id}`;
      return el("li", { class: "play-accuse__option" },
        el("button", {
          class: colour === 1 ? "cc-suspect play-accuse__suspect" : `cc-suspect cc-suspect--${colour} play-accuse__suspect`,
          type: "button",
          "aria-pressed": String(chosen === suspect),
          "aria-describedby": pinsId,
          dataset: { suspect: suspect.id },
          disabled: busy || closed,
          onClick: () => choose(suspect),
        }, `${firstName} · ${suspect.handle}`),
        el("span", { class: "play-accuse__pins", id: pinsId },
          pinned.length ? `Pinned · ${pinned.join(", ")}` : "Nothing pinned"),
      );
    }));
    if (focusedId) [...options.querySelectorAll("button")].find((b) => b.dataset.suspect === focusedId)?.focus();

    accuseButton.textContent = chosen
      ? `Accuse ${chosen.firstName ?? chosen.name.split(" ")[0]} →`
      : "Accuse →";
    accuseButton.disabled = busy || closed || chosen === null;
    if (closed && !message.textContent) message.textContent = AFTER.correct;
  }

  function choose(suspect) {
    chosen = suspect;
    message.textContent = "";
    retry.hidden = true;
    draw();
  }

  async function makeAccusation() {
    if (!chosen || busy || closed) return;
    busy = true;
    message.textContent = "";
    retry.hidden = true;
    draw();
    try {
      const response = await accuse(run.runId, chosen.id);
      const { result, line, score, scoreBreakdown, lessonCard } = response;
      busy = false;
      closed = result === "correct";
      message.textContent = AFTER[result] ?? "";
      draw();
      emit("accusationMade", {
        result,
        line,
        // Spreading false adds nothing, so each field is only included when the
        // server sent it.
        ...(score !== undefined && { score }),
        ...(scoreBreakdown !== undefined && { scoreBreakdown }),
        ...(lessonCard !== undefined && { lessonCard }),
      });
      if (!closed) accuseButton.focus(); // it was disabled while waiting, which drops focus
    } catch (error) {
      busy = false;
      draw();
      message.textContent = `Couldn't make the accusation. ${error.message}`;
      retry.hidden = false;
      retry.focus();
    }
  }

  // Prefer the full list the server sent back; fall back to applying the one
  // change.
  on("clueLinked", ({ clueId, suspectId, linked, links: serverLinks }) => {
    if (Array.isArray(serverLinks)) {
      links = serverLinks.map((link) => ({ clueId: link.clueId, suspectId: link.suspectId }));
    } else if (linked) {
      if (!links.some((l) => l.clueId === clueId && l.suspectId === suspectId)) links.push({ clueId, suspectId });
    } else {
      links = links.filter((l) => !(l.clueId === clueId && l.suspectId === suspectId));
    }
    draw();
  });

  draw();
}
