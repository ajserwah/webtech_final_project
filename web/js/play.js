// Play screen entry. Loads the run and its case from the server, sets the
// case theme, then mounts the pieces. Pieces talk to each other through
// events.js; this file only wires them to their elements.
//
// Opened as /play.html?run=<runId>. With ?fake and no run, the fixture run
// is used so the screen can be built before the API exists.
// Loaded by web/pages/play.html. The start-case piece sends the player here
// after creating a run. The header pieces (case header, clock, clue counter,
// hint button) and the case-closed overlay have fixed places in play.html;
// the main grid's pieces are made here so hard mode can leave the Toolkit out.

import { getRun, getCase } from "/js/lib/api.js";
import { isSignedOut, sendToSignIn } from "/js/lib/sign-in.js";
import { el, clear, $ } from "/js/lib/dom.js";

import { mount as mountCaseHeader } from "/js/pieces/case-header.js";
import { mount as mountCaseClock } from "/js/pieces/case-clock.js";
import { mount as mountClueCounter } from "/js/pieces/clue-counter.js";
import { mount as mountHintButton } from "/js/pieces/hint-button.js";
import { mount as mountBrowserFrame } from "/js/pieces/browser-frame.js";
import { mount as mountToolkit } from "/js/pieces/toolkit.js";
import { mount as mountNotebook } from "/js/pieces/notebook.js";
import { mount as mountAma } from "/js/pieces/ama.js";
import { mount as mountCrimeBoard } from "/js/pieces/crime-board.js";
import { mount as mountAccusationPanel } from "/js/pieces/accusation-panel.js";
import { mount as mountCaseClosed } from "/js/pieces/case-closed.js";
import { mount as mountSuspectChat } from "/js/pieces/suspect-chat.js";

const FAKE_RUN_ID = "r_8f3k2q"; // runId in fixtures/runs.get.ok.json

const params = new URLSearchParams(location.search);
const runId = params.get("run") || (params.has("fake") ? FAKE_RUN_ID : null);
const main = $("#play-main");
// Links to other screens keep ?fake (and any named outcomes), so fake data
// carries across the game
// "" when not faking, "?fake" or "?fake=<outcomes>" when faking.
const fakeQuery = params.has("fake")
  ? `?fake${params.get("fake") ? `=${encodeURIComponent(params.get("fake"))}` : ""}`
  : "";
const casesHref = `/cases.html${fakeQuery}`;
for (const link of document.querySelectorAll('a[href="/"]')) link.href = `/${fakeQuery}`;

// Case themes tokens.css defines; anything else keeps the page's default
const THEMES = new Set(["night", "dusk", "dawn", "storm", "midnight", "ember"]);

start();

// Load the run, then its case (the run says which case), then mount. A
// failure shows one problem panel; signed out goes to the sign-in page.
async function start() {
  if (!runId) {
    showProblem("No case is open.", el("a", { class: "cc-btn", href: casesHref }, "← Pick a case"));
    return;
  }

  let run;
  let caseData;
  try {
    run = await getRun(runId);
    caseData = await getCase(run.caseId);
  } catch (error) {
    if (isSignedOut(error)) return sendToSignIn();
    showProblem(
      `Couldn't open the case. ${error.message}`,
      el("button", { class: "cc-btn", type: "button", onClick: () => location.reload() }, "↻ Try again"),
    );
    return;
  }

  if (THEMES.has(caseData.theme)) document.documentElement.dataset.theme = caseData.theme;
  document.title = `${caseData.title} | Case Closed`;

  // Hard mode: the player uses the real browser's dev tools on the case site,
  // so there's no toolkit and the grid closes up around it. They hand in a
  // code they found through the notebook's "Paste a code" box instead.
  const hard = run.mode === "hard";
  main.classList.toggle("play-main--hard", hard);

  clear(main);
  // An empty <div data-piece="name"> for each piece, in grid order.
  const slot = (name) => el("div", { dataset: { piece: name } });
  const pieces = {
    "browser-frame": slot("browser-frame"),
    ...(hard ? {} : { toolkit: slot("toolkit") }),
    ama: slot("ama"),
    notebook: slot("notebook"),
    // Chat stays in every mode: it's questions, not dev tools
    "suspect-chat": slot("suspect-chat"),
    "crime-board": slot("crime-board"),
    "accusation-panel": slot("accusation-panel"),
  };
  main.append(...Object.values(pieces));

  const context = { run, caseData };
  mountCaseHeader($('[data-piece="case-header"]'), context);
  mountCaseClock($('[data-piece="case-clock"]'), context);
  mountClueCounter($('[data-piece="clue-counter"]'), context);
  mountHintButton($('[data-piece="hint-button"]'), context);
  // Listeners first, so they hear the first pageOpened from the browser frame
  if (!hard) mountToolkit(pieces.toolkit, context);
  mountNotebook(pieces.notebook, context);
  mountAma(pieces.ama, context);
  mountCrimeBoard(pieces["crime-board"], context);
  mountAccusationPanel(pieces["accusation-panel"], context);
  // Suspects in script order: that order sets each suspect's colour
  mountSuspectChat(pieces["suspect-chat"], {
    runId: run.runId,
    suspects: caseData.suspects ?? [],
    closed: run.status === "closed",
  });
  mountCaseClosed($('[data-piece="case-closed"]'), { ...context, casesHref });
  // Last, because it announces the first pageOpened as soon as it mounts.
  mountBrowserFrame(pieces["browser-frame"], context);
}

// Replace the play area with one alert panel and a single action.
function showProblem(message, action) {
  clear(main).append(
    el("section", { class: "cc-panel play-error", role: "alert" },
      el("h1", { class: "cc-title" }, "Case file unavailable."),
      el("p", {}, message),
      action,
    ),
  );
}
