// The player's notebook: one slot per clue in the case. Filled slots hold the
// text the server sent back for a saved clue; the client never knows clue
// text in advance. While a line, element or cookie is selected in the
// Toolkit, the next empty slot shows it's waiting. The Toolkit lets go of a
// choice once a save of it is answered (saved or refused), and says so with
// an empty clueSelected, so the slot never waits for a refused one.
//
// Hard mode has no Toolkit: the player digs through the case site with their
// own browser's dev tools. So the notebook gets a "Paste a code" box at the
// top. It sends what they found to the same route the Toolkit uses and, when
// the code is evidence, emits the same clueSaved, so the notebook, crime
// board, clue counter and Ama react exactly as they do to a Toolkit save.
// Mounted by play.js. Slots fill in the order clues are saved, not by clue
// number.

import { el, clear } from "/js/lib/dom.js";
import { emit, on } from "/js/lib/events.js";
import { saveClue } from "/js/lib/api.js";
import { codeFromPaste, pasteErrorMessage, pasteSavedMessage } from "/js/lib/clue-code.js";

export function mount(root, { run, caseData }) {
  const total = caseData.clueCount ?? 0;
  const saved = (run.clues ?? []).map(({ clueId, notebookText }) => ({ clueId, notebookText }));
  let waiting = null; // "line 34", an element like "<p.byline-full>" or "the ch_entry cookie"

  const eyebrow = el("span", { class: "cc-eyebrow" });
  const list = el("ul", { class: "play-slots" });
  const paste = run.mode === "hard" ? pasteBox() : null;

  clear(root).append(
    el("section", { class: "cc-panel", "aria-labelledby": "notebook-title" },
      el("div", { class: "play-panel-head" },
        el("h2", { class: "cc-title", id: "notebook-title" }, "Notebook."),
        eyebrow,
      ),
      paste,
      list,
    ),
  );

  // One slot per clue: filled ones first, then (if the Toolkit has something
  // selected) one waiting slot, then empty ones.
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

  // Hard mode's way in: paste a code (or the whole line it was on) and check
  // it. The server decides whether it's evidence and limits how fast players
  // can guess; this only words its answers.
  function pasteBox() {
    const inputId = "notebook-paste";
    let checking = false;
    let closed = run.status === "closed";

    const input = el("input", {
      id: inputId,
      class: "play-paste__field",
      type: "text",
      autocomplete: "off",
      autocapitalize: "characters",
      spellcheck: "false",
      "aria-describedby": "notebook-paste-help notebook-paste-message",
      disabled: closed,
    });
    const button = el("button", { class: "cc-btn play-paste__go", type: "submit", disabled: closed }, "Check code");
    // Focusable so focus can land here when the case closes under the player
    const message = el("p", { class: "play-paste__message", id: "notebook-paste-message", role: "status", tabindex: "-1" });

    function update() {
      button.disabled = checking || closed;
      input.disabled = closed;
    }

    // A form, so Enter in the field submits
    async function check(event) {
      event.preventDefault();
      if (checking || closed) return;
      const token = codeFromPaste(input.value);
      if (!token) {
        message.textContent = "Paste a code first.";
        input.focus();
        return;
      }
      const hadFocus = document.activeElement === button || document.activeElement === input;
      checking = true;
      update();
      message.textContent = "Checking…";
      try {
        const result = await saveClue(run.runId, token);
        // Pasting a clue that's already saved is fine: the server answers 200 again.
        const alreadyFound = saved.some((clue) => clue.clueId === result.clueId);
        input.value = "";
        message.textContent = pasteSavedMessage(result.clueId, alreadyFound);
        emit("clueSaved", { clueId: result.clueId, notebookText: result.notebookText, amaReaction: result.amaReaction });
      } catch (error) {
        if (error.code === "runClosed") closed = true;
        message.textContent = pasteErrorMessage(error);
      } finally {
        checking = false;
        update();
        // The button was disabled while waiting, which drops its focus; a
        // closed case disables the field too, so the answer takes it
        if (hadFocus) (closed ? message : input).focus();
      }
    }

    // A correct accusation closes the case: nothing left to hand in
    on("accusationMade", ({ result }) => {
      if (result !== "correct") return;
      closed = true;
      update();
    });

    return el("form", { class: "play-paste", onSubmit: check },
      el("label", { class: "cc-eyebrow", for: inputId }, "Paste a code"),
      el("p", { class: "play-paste__help", id: "notebook-paste-help" },
        "Found a code with your browser's dev tools? Paste it, or the whole line it's on."),
      el("div", { class: "play-paste__row" }, input, button),
      message,
    );
  }

  // A line from Page source, an element from the Element inspector, or a
  // cookie from the Cookie jar; all null when nothing is selected
  on("clueSelected", ({ line, element, cookie }) => {
    if (line != null) waiting = `line ${line}`;
    else if (element != null) waiting = element;
    else if (cookie != null) waiting = `the ${cookie} cookie`;
    else waiting = null;
    draw();
  });

  on("clueSaved", ({ clueId, notebookText }) => {
    if (!saved.some((clue) => clue.clueId === clueId)) saved.push({ clueId, notebookText });
    waiting = null;
    draw();
  });

  draw();
}
