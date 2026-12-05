// Mode choice and "Start the case →". Starting asks the server for a new run,
// then goes to the play screen for it. With ?fake the fake flag (and any named
// outcomes) is carried over so the play screen keeps using fixtures.
// Mounted by case.js, under the case file. Calls POST /api/cases/:caseId/runs
// (server/api/runs.js); the modes are explained there.

import { el, clear } from "/js/lib/dom.js";
import { startRun } from "/js/lib/api.js";
import { isSignedOut, sendToSignIn } from "/js/lib/sign-in.js";

// Every mode is playable. A mode with ready: false would stay visible but
// disabled ("coming later"); mode is passed to startRun. `about` takes the
// case, so a mode can describe itself in that case's terms.
const MODES = [
  { id: "story", label: "Story", ready: true, about: () => "No clock. Take your time and ask for hints whenever you like." },
  { id: "timed", label: "Timed", ready: true, about: timedAbout },
  { id: "hard", label: "Hard", ready: true, about: () => "No Detective Toolkit. Open the case site with your browser's own developer tools, then paste each code you find into the Notebook." },
];

// Timed-mode target for each case label. The server keeps the real rule and
// decides the bonus; this only words the description.
const TARGET_MINUTES = { Easy: 15, Medium: 20, Hard: 30 };

function timedAbout(caseData) {
  const minutes = TARGET_MINUTES[caseData.label];
  const target = minutes ? `${minutes} minutes` : "the target time";
  return `A clock runs from the moment you start. Finish under ${target} for bonus points; going over never ends the case.`;
}

export function mount(root, { caseData }) {
  let mode = "story";

  const about = el("p", { class: "case-mode-about", id: "case-mode-about", "aria-live": "polite" });
  const pills = MODES.map((m) =>
    el("button", {
      class: "cc-pill",
      type: "button",
      dataset: { mode: m.id },
      disabled: !m.ready,
      onClick: () => choose(m.id),
    }, m.ready ? m.label : `${m.label} · coming later`),
  );
  // Focusable so focus can land here when the Start button is disabled
  const message = el("p", { class: "case-start__message", role: "status", tabindex: "-1" });
  const button = el("button", {
    class: "cc-btn cc-btn--primary cc-btn--xl",
    type: "button",
    "aria-describedby": "case-mode-about",
    onClick: start,
  }, "Start the case →");

  clear(root).append(
    el("section", { class: "cc-panel case-start" },
      el("fieldset", {},
        el("legend", { class: "cc-title" }, "Pick a mode."),
        el("div", { class: "case-modes" }, pills),
      ),
      about,
      el("div", { class: "case-start__actions" }, button, message),
    ),
  );

  // Press one mode pill and describe it.
  function choose(id) {
    mode = id;
    for (const pill of pills) pill.setAttribute("aria-pressed", String(pill.dataset.mode === mode));
    about.textContent = MODES.find((m) => m.id === mode).about(caseData);
  }

  async function start() {
    // Disabling the focused button would drop focus to <body>; park it on
    // the status message (it says "Starting…", then the outcome) instead.
    const hadFocus = document.activeElement === button;
    message.textContent = "Starting…";
    if (hadFocus) message.focus();
    button.disabled = true;
    button.textContent = "Starting…";
    try {
      const { runId } = await startRun(caseData.id, mode);
      location.assign(playUrl(runId));
    } catch (problem) {
      if (isSignedOut(problem)) return sendToSignIn({ keepThisPage: true }); // Back returns to this case file
      message.textContent = problem.code === "network"
        ? "Can't reach the server."
        : `Couldn't start the case. ${problem.message}`;
      button.textContent = "↻ Try again";
      button.disabled = false;
      if (hadFocus) button.focus(); // back on "↻ Try again"
    }
  }

  choose(mode);
}

// /play.html?run=<runId>, with the fake flag first when faking.
function playUrl(runId) {
  const fake = new URLSearchParams(location.search).get("fake");
  const parts = [];
  if (fake !== null) parts.push(fake === "" ? "fake" : `fake=${encodeURIComponent(fake)}`);
  parts.push(`run=${encodeURIComponent(runId)}`);
  return `/play.html?${parts.join("&")}`;
}
