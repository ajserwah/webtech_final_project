// Case file screen entry. Loads the case from the server, sets the case
// theme, then mounts the pieces. This file only wires pieces to their
// elements and shows the page-level states (loading, no case, errors).
//
// Opened as /case.html?case=<caseId>. With ?fake and no case, the fixture
// case is used so the screen can be built before the API exists.
// Loaded by web/pages/case.html. The player gets here from a card on the case
// picker and leaves through the start-case piece, which starts a run and opens
// the play screen.

import { getCase } from "/js/lib/api.js";
import { isSignedOut, sendToSignIn } from "/js/lib/sign-in.js";
import { el, clear, $ } from "/js/lib/dom.js";

import { mount as mountCaseFile } from "/js/pieces/case-file.js";
import { mount as mountSuspectList } from "/js/pieces/suspect-list.js";
import { mount as mountStartCase } from "/js/pieces/start-case.js";
import { mount as mountPixelScene } from "/js/pieces/pixel-scene.js";

const FAKE_CASE_ID = "case-1"; // id in fixtures/cases.get.ok.json
// Same list as THEMES in server/engine/cases.js; each has colours in
// web/css/tokens.css. An unknown theme leaves the default (night).
const THEMES = ["night", "dusk", "dawn", "storm", "midnight", "ember"];

// How each concept is written on screen (same labels as the case picker).
const CONCEPT_LABELS = {
  html: "HTML",
  css: "CSS",
  urls: "URLs",
  cookies: "Cookies",
  storage: "Storage",
  console: "Console",
  network: "Network",
  base64: "Base64",
};

const params = new URLSearchParams(location.search);
const caseId = params.get("case") || (params.has("fake") ? FAKE_CASE_ID : null);
const main = $("#case-main");

// Links out of the page (the wordmark and "← Pick a case") keep ?fake
const casesHref = keepFake("/cases.html");
const pickCase = () => el("a", { class: "cc-link", href: casesHref }, "← Pick a case");
for (const link of document.querySelectorAll('a[href="/"], a[href="/cases.html"]')) {
  link.href = keepFake(link.getAttribute("href"));
}

load();

// Show "loading", fetch the case file, then either a problem panel or the
// three pieces. Also the Try again button's handler.
async function load() {
  if (!caseId) {
    showProblem("No case picked.", "Pick a case to open its file.", pickCase());
    return;
  }

  clear(main).append(
    el("p", { class: "case-loading cc-eyebrow", role: "status" }, "Opening the case file…"),
  );

  let caseData;
  try {
    caseData = await getCase(caseId);
  } catch (error) {
    if (isSignedOut(error)) return sendToSignIn();
    // Opened by address before the case before it was closed.
    if (error.status === 403 || error.code === "locked") {
      showProblem("This case is locked.", lockedMessage(caseId), pickCase());
      return;
    }
    showProblem(
      "Case file unavailable.",
      `Couldn't open the case file. ${error.message}`,
      el("button", { class: "cc-btn", type: "button", onClick: load }, "↻ Try again"),
      pickCase(),
    );
    return;
  }

  if (THEMES.includes(caseData.theme)) document.documentElement.dataset.theme = caseData.theme;
  mountPixelScene($('[data-piece="pixel-scene"]'), { layer: caseData.id });
  document.title = `${caseData.title} | Case Closed`;

  // An empty <div data-piece="name"> for each piece to draw into.
  const slot = (name) => el("div", { dataset: { piece: name } });
  const pieces = {
    "case-file": slot("case-file"),
    "suspect-list": slot("suspect-list"),
    "start-case": slot("start-case"),
  };
  clear(main).append(...Object.values(pieces));

  const context = { caseData, conceptLabel: conceptLabel(caseData.concept) };
  mountCaseFile(pieces["case-file"], context);
  mountSuspectList(pieces["suspect-list"], context);
  mountStartCase(pieces["start-case"], context);
}

// A case unlocks when the player has closed the case before it.
function lockedMessage(id) {
  // The number from an id like "case-3"; NaN for any other id, which falls to
  // the general message.
  const number = Number(/^case-(\d+)$/.exec(id)?.[1]);
  return number > 1
    ? `Close case ${number - 1} to unlock it.`
    : "Close the case before it to unlock this one.";
}

// "urls" -> "URLs" from the table; unknown concepts just get a capital letter.
function conceptLabel(concept) {
  const text = String(concept ?? "");
  return CONCEPT_LABELS[text] ?? text.charAt(0).toUpperCase() + text.slice(1);
}

// Replace the page body with one alert panel: a title, a message and buttons.
function showProblem(title, message, ...actions) {
  clear(main).append(
    el("section", { class: "cc-panel case-problem", role: "alert" },
      el("h1", { class: "cc-title" }, title),
      el("p", {}, message),
      el("div", { class: "case-problem__actions" }, actions),
    ),
  );
}

// While faking (?fake or ?fake=<outcomes>), keep the same parameter on a
// link so the next screen fakes too. Outside fake mode the href is unchanged.
function keepFake(href) {
  const fake = params.get("fake");
  if (fake === null) return href;
  const url = new URL(href, location.origin);
  const flag = fake ? `fake=${encodeURIComponent(fake)}` : "fake";
  return `${url.pathname}${url.search ? `${url.search}&` : "?"}${flag}${url.hash}`;
}
