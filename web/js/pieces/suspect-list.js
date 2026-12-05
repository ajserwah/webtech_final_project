// The case's suspects as Suspect rows: full name, role and handle, each in
// its suspect colour (lib/suspect-colour.js, in script order), with the
// suspect's statement under it when the case has one.
// Mounted by case.js. The colours match the ones the play screen gives each
// suspect (crime board, chat), so a suspect looks the same everywhere.

import { el, clear } from "/js/lib/dom.js";
import { suspectClass } from "/js/lib/suspect-colour.js";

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
          el("div", { class: `cc-suspect ${suspectClass(i)} cc-suspect--row` },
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
