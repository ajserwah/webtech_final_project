// The crime board: one exhibit card per suspect, pinned on the red thread.
// The player pins a saved clue onto a suspect (or unpins it) with real
// buttons, so it works by keyboard. The server keeps the pins: every change
// goes through the API and the board redraws from the links it sends back.
// Mounted by play.js. Each pin is a link (server/api/links.js); the
// accusation only closes the case when every required clue is pinned on the
// culprit. The board never says whether a pin is right.

import { el, clear } from "/js/lib/dom.js";
import { emit, on } from "/js/lib/events.js";
import { linkClue, unlinkClue } from "/js/lib/api.js";

// One string per (clue, suspect) pair, so pins fit in a Set.
const linkKey = (clueId, suspectId) => `${clueId}|${suspectId}`;

export function mount(root, { run, caseData }) {
  const suspects = caseData.suspects ?? [];
  const clues = (run.clues ?? []).map(({ clueId, notebookText }) => ({ clueId, notebookText }));
  let links = new Set((run.links ?? []).map((l) => linkKey(l.clueId, l.suspectId)));
  let buttons = new Map(); // linkKey → its pin button, so focus survives a redraw
  let busy = false;
  let closed = run.status === "closed"; // a closed case's board is read-only
  let lastTry = null; // the pin change that failed, for "Try again"

  const eyebrow = el("span", { class: "cc-eyebrow" });
  const exhibits = el("ul", { class: "play-board__exhibits" });
  const message = el("p", { class: "play-message", role: "status" });
  const retry = el("button", { class: "cc-btn", type: "button", hidden: true, onClick: () => lastTry?.() }, "↻ Try again");

  clear(root).append(
    el("section", { class: "cc-panel play-board", "aria-labelledby": "board-title" },
      el("div", { class: "play-panel-head" },
        el("h2", { class: "cc-title", id: "board-title" }, "Crime board."),
        eyebrow,
      ),
      el("div", { class: "play-board__wall" },
        el("div", { class: "cc-thread play-board__thread", "aria-hidden": "true" }),
        exhibits,
      ),
      message,
      retry,
    ),
  );

  // Rebuild every exhibit card. Remembers which pin button had focus and puts
  // focus back on its new copy.
  function draw() {
    const focusedKey = [...buttons].find(([, button]) => button === document.activeElement)?.[0];
    buttons = new Map();
    eyebrow.textContent = links.size === 1 ? "1 pin" : `${links.size} pins`;
    clear(exhibits).append(...suspects.map(exhibit));
    if (focusedKey) buttons.get(focusedKey)?.focus();
  }

  // One suspect's card: name, role, the clues pinned on them, and a Pin or
  // Unpin button for every saved clue.
  function exhibit(suspect, index) {
    const colour = (index % 4) + 1; // suspect-1 to suspect-4, as in suspect-list.js
    const firstName = suspect.firstName ?? suspect.name.split(" ")[0];
    const pinned = clues.filter((clue) => links.has(linkKey(clue.clueId, suspect.id)));

    const actions = clues.map((clue) => {
      const isPinned = links.has(linkKey(clue.clueId, suspect.id));
      const button = el("button", {
        class: "cc-btn cc-btn--on-light",
        type: "button",
        disabled: busy || closed,
        "aria-label": isPinned
          ? `Unpin ${clue.clueId} from ${suspect.name}`
          : `Pin ${clue.clueId} on ${suspect.name}`,
        onClick: () => toggle(clue.clueId, suspect, !isPinned),
      }, isPinned ? `Unpin ${clue.clueId}` : `Pin ${clue.clueId}`);
      buttons.set(linkKey(clue.clueId, suspect.id), button);
      return button;
    });

    return el("li", { class: "cc-exhibit play-board__exhibit", "aria-labelledby": `board-suspect-${suspect.id}` },
      el("span", { class: "cc-pin", "aria-hidden": "true" }),
      el("span", { class: colour === 1 ? "cc-suspect play-board__chip" : `cc-suspect cc-suspect--${colour} play-board__chip` },
        `${firstName} · ${suspect.handle}`),
      el("div", {},
        el("h3", { class: "play-board__name", id: `board-suspect-${suspect.id}` }, suspect.name),
        el("p", { class: "play-board__role" }, suspect.role),
      ),
      el("div", { class: "play-board__pinned" },
        el("span", { class: "cc-eyebrow" }, `Pinned · ${pinned.length}`),
        pinned.length
          ? el("ul", { class: "play-board__slips" }, pinned.map((clue) =>
              el("li", { class: "cc-slot cc-slot--filled" },
                el("span", { class: "cc-slot__id" }, clue.clueId),
                clue.notebookText,
              )))
          : el("p", { class: "play-board__empty" }, "Nothing pinned yet."),
      ),
      clues.length
        ? el("div", { class: "play-board__actions" }, actions)
        : el("p", { class: "play-board__empty" }, "Save a clue to pin it here."),
    );
  }

  // Pin (link true) or unpin (link false), then redraw from the server's list.
  async function toggle(clueId, suspect, link) {
    if (busy || closed) return;
    busy = true;
    message.textContent = "";
    retry.hidden = true;
    draw();
    try {
      const result = link
        ? await linkClue(run.runId, clueId, suspect.id)
        : await unlinkClue(run.runId, clueId, suspect.id);
      links = new Set(result.links.map((l) => linkKey(l.clueId, l.suspectId)));
      busy = false;
      draw();
      buttons.get(linkKey(clueId, suspect.id))?.focus(); // disabled while waiting, which drops focus
      emit("clueLinked", { clueId, suspectId: suspect.id, linked: link, links: result.links });
    } catch (error) {
      busy = false;
      draw();
      message.textContent = link
        ? `Couldn't pin ${clueId} on ${suspect.name}. ${error.message}`
        : `Couldn't unpin ${clueId} from ${suspect.name}. ${error.message}`;
      retry.hidden = false;
      lastTry = () => toggle(clueId, suspect, link);
      retry.focus();
    }
  }

  // A newly saved clue gets Pin buttons straight away.
  on("clueSaved", ({ clueId, notebookText }) => {
    if (!clues.some((clue) => clue.clueId === clueId)) clues.push({ clueId, notebookText });
    draw();
  });

  on("accusationMade", ({ result }) => {
    if (result !== "correct") return;
    closed = true;
    draw();
  });

  draw();
}
