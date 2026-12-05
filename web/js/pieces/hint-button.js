// "Get a hint" in the header. The server records the hint before sending it,
// then Ama reads it out (she listens for hintShown). Once the case is closed
// there's nothing left to hint at, so the button stays off.
// Mounted by play.js. Calls POST /api/runs/:runId/hints (server/api/hints.js),
// which also charges the hint's cost against the final score.

import { el, clear } from "/js/lib/dom.js";
import { emit, on } from "/js/lib/events.js";
import { nextHint } from "/js/lib/api.js";

export function mount(root, { run }) {
  let busy = false;
  let closed = run.status === "closed";

  const error = el("span", { class: "play-hint__error", role: "status" });
  const button = el("button", { class: "cc-btn", type: "button", onClick: ask }, "Get a hint");

  clear(root).append(el("div", { class: "play-hint" }, error, button));

  // Enable or disable the button from the two flags.
  function draw() {
    button.disabled = busy || closed;
    if (closed) {
      error.textContent = "";
      button.textContent = "Get a hint";
    }
  }

  // Ask the server for the next hint and announce it.
  async function ask() {
    if (busy || closed) return;
    const hadFocus = document.activeElement === button;
    busy = true;
    draw();
    error.textContent = "";
    try {
      const hint = await nextHint(run.runId);
      emit("hintShown", { level: hint.level, text: hint.text });
    } catch (problem) {
      error.textContent = problem.code === "network"
        ? "Can't reach the server."
        : "Couldn't get a hint.";
      button.textContent = "↻ Try again";
    } finally {
      busy = false;
      draw();
      if (!error.textContent) button.textContent = "Get a hint";
      // It was disabled while waiting, which drops focus
      const lost = [button, document.body, null].includes(document.activeElement);
      if (hadFocus && lost && !closed) button.focus();
    }
  }

  // The accusation panel emits this; only a correct one closes the case.
  on("accusationMade", ({ result }) => {
    if (result !== "correct") return;
    closed = true;
    draw();
  });

  draw();
}
