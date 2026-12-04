// The case's name in the play-screen header: "CASE 1 · HTML" over the title.

import { el, clear } from "/js/lib/dom.js";

export function mount(root, { caseData }) {
  clear(root).append(
    el("span", { class: "cc-eyebrow" }, `Case ${caseData.number} · ${caseData.concept}`),
    el("h1", { class: "cc-title" }, caseData.title),
  );
}
