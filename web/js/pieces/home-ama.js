// Inspector Ama greets the player on the home screen: her portrait and one
// line on a light card. Nothing to step through, so no Back or Next.
// Mounted by home.js. Her play-screen card, which does step through her lines,
// is ama.js.

import { el, clear } from "/js/lib/dom.js";

const SVG = "http://www.w3.org/2000/svg";

// Draft greeting: awaiting approval from the Story & Case Designer.
const GREETING = "Welcome, detective. Every website keeps more than it shows on screen. Pick a case and I'll show you where to look.";

export function mount(root) {
  clear(root).append(
    el("section", { class: "cc-ama home-ama", "aria-label": "Inspector Ama" },
      portrait(),
      el("div", { class: "cc-ama__body" },
        el("div", { class: "home-ama__head" },
          el("span", { class: "cc-ama__name" }, "Inspector Ama"),
          el("span", { class: "cc-eyebrow" }, "Your partner"),
        ),
        el("p", { class: "cc-ama__line" }, GREETING),
      ),
    ),
  );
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
  // Each layer is one colour and an SVG path of 1x1 pixel rectangles on a
  // 12x12 grid: "M4 0h4v1h-4z" is a box 4 wide and 1 tall at (4, 0). From top
  // to bottom: hair, skin, eyes, mouth, coat.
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
