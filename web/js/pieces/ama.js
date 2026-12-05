// Inspector Ama's dialogue card. She starts with the case's briefing (her
// intro from story.amaIntro, then her tutorial lines from ama.tutorial) and
// then speaks whenever a clue is saved, a hint is shown or an accusation is
// made. Back and Next step through everything she has said so far. Her words
// come from the server, word for word.
// Mounted by play.js. Ama is the game's guide character: the senior detective
// who briefs the player and reacts to what they do. Her reactions arrive
// inside other pieces' events (clueSaved, hintShown, accusationMade), so this
// piece never calls the API itself.

import { el, clear } from "/js/lib/dom.js";
import { on } from "/js/lib/events.js";

const SVG = "http://www.w3.org/2000/svg";

const ACCUSATION_LABELS = {
  correct: "Accusation · Case closed",
  noProof: "Accusation · Not proven",
  wrong: "Accusation · Wrong suspect",
};

export function mount(root, { caseData }) {
  const intro = [caseData.story?.amaIntro, ...(caseData.ama?.tutorial ?? [])].filter(Boolean);
  // Everything she has said so far, oldest first; index is the one on screen.
  const said = intro.map((text, i) => ({
    label: `Case ${caseData.number} · Briefing · ${i + 1} of ${intro.length}`,
    text,
  }));
  let index = 0;

  const label = el("span", { class: "cc-eyebrow" });
  const line = el("p", { class: "cc-ama__line", "aria-live": "polite" });
  const back = el("button", { class: "cc-btn cc-btn--on-light", type: "button", onClick: () => go(-1) }, "← Back");
  const next = el("button", { class: "cc-btn cc-btn--on-light", type: "button", onClick: () => go(1) }, "Next →");

  clear(root).append(
    el("section", { class: "cc-ama", "aria-label": "Inspector Ama" },
      portrait(),
      el("div", { class: "cc-ama__body" },
        el("div", { class: "play-ama__head" },
          el("span", { class: "cc-ama__name" }, "Inspector Ama"),
          label,
        ),
        line,
        el("div", { class: "play-ama__nav" }, back, next),
      ),
    ),
  );

  function draw() {
    const current = said[index];
    label.textContent = current?.label ?? "";
    line.textContent = current?.text ?? "";
    back.disabled = index <= 0;
    next.disabled = index >= said.length - 1;
  }

  function go(step) {
    index = Math.max(0, Math.min(said.length - 1, index + step));
    draw();
    // At either end the pressed button turns off, which drops focus: hand it
    // to the other one
    const pressed = step < 0 ? back : next;
    const other = step < 0 ? next : back;
    if (pressed.disabled && !other.disabled) other.focus();
  }

  // Add a new line and jump to it. Empty lines are ignored.
  function say(labelText, text) {
    if (!text) return;
    said.push({ label: labelText, text });
    index = said.length - 1;
    draw();
  }

  on("clueSaved", ({ clueId, amaReaction }) => say(`Clue ${clueId} saved`, amaReaction));
  on("hintShown", ({ level, text }) => say(`Hint · Level ${level}`, text));
  on("accusationMade", ({ result, line }) => say(ACCUSATION_LABELS[result] ?? "Accusation", line));

  draw();
}

// Ama's pixel portrait from the design system's AmaDialogue component.
// The fills are the portrait's own pixel art, not interface colours.
function portrait() {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "cc-ama__portrait");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Inspector Ama");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("shape-rendering", "crispEdges");
  const layers = [
    ["#2A1B3D", "M4 0h4v1h-4z M3 1h6v1h-6z M2 2h8v1h-8z M2 3h1v2h-1z M9 3h1v2h-1z"],
    ["#9C5A3C", "M3 3h6v2h-6z M2 5h8v2h-8z M3 7h6v1h-6z M5 8h2v1h-2z"],
    ["#141310", "M4 4h1v1h-1z M7 4h1v1h-1z"],
    ["#5E2B1F", "M5 6h2v1h-2z"],
    ["#FFC83D", "M2 8h3v1h-3z M7 8h3v1h-3z M1 9h10v3h-10z"],
  ];
  for (const [fill, d] of layers) {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("fill", fill);
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}
