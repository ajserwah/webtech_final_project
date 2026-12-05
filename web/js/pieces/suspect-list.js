// The case's suspects as Suspect rows: full name, role and handle, each in
// its suspect colour (suspect-1 to suspect-4, in script order), with the
// suspect's statement under it when the case has one.
// Mounted by case.js. The colours match the ones the play screen gives each
// suspect (crime board, chat), so a suspect looks the same everywhere.

import { el, clear } from "/js/lib/dom.js";

export function mount(root, { caseData }) {
  const suspects = caseData.suspects ?? [];

  clear(root).append(
    el("section", { class: "cc-panel", "aria-labelledby": "case-suspects-title" },
      el("div", { class: "case-panel-head" },
        el("h2", { class: "cc-title", id: "case-suspects-title" }, "Suspects."),
        el("span", { class: "cc-eyebrow" }, `${suspects.length} on file`),
      ),
      el("ul", { class: "case-suspects" },
        suspects.map((suspect, i) => el("li", {},
          el("div", { class: `cc-suspect ${colourClass(i)} cc-suspect--row` },
            el("span", {},
              el("span", { class: "cc-suspect__name" }, suspect.name),
              el("span", { class: "cc-suspect__role" }, suspect.role),
            ),
            el("span", { class: "cc-suspect__handle" }, suspect.handle),
          ),
          suspect.statement
            ? el("blockquote", { class: "case-statement" },
                el("p", {}, suspect.statement),
              )
            : null,
        )),
      ),
    ),
  );
}

// suspect-1 is the base cc-suspect colour; 2 to 4 have modifiers.
function colourClass(index) {
  // 1 to 4, then round again for a fifth suspect.
  const n = (index % 4) + 1;
  return n === 1 ? "" : `cc-suspect--${n}`;
}
