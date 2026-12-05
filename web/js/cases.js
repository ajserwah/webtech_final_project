// Case picker entry. Loads the player's cases from the server, then mounts
// the case cards and the stage. Picking a card announces caseSelected; this
// file hears it and re-themes the page (data-theme on <html>).
//
// Opened as /cases.html. With ?fake the fixture list is used; the open link
// keeps ?fake so the case file is faked too.
// Loaded by web/pages/cases.html. Signed-out players are sent to sign in.

import { listCases } from "/js/lib/api.js";
import { isSignedOut, sendToSignIn } from "/js/lib/sign-in.js";
import { el, clear, $ } from "/js/lib/dom.js";
import { on } from "/js/lib/events.js";

import { mount as mountCaseList } from "/js/pieces/case-list.js";
import { mount as mountCaseStage } from "/js/pieces/case-stage.js";
import { mount as mountPixelScene } from "/js/pieces/pixel-scene.js";

// Same list as THEMES in server/engine/cases.js (colours in web/css/tokens.css).
const THEMES = ["night", "dusk", "dawn", "storm", "midnight", "ember"];

// How each concept is written on screen. cases.list sends lowercase ids.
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
const board = $("#cases-board");

// Links out of the page (the wordmark and "← Home") keep ?fake
for (const link of document.querySelectorAll('a[href="/"]')) {
  link.href = keepFake(link.getAttribute("href"));
}

const scene = mountPixelScene($('[data-piece="pixel-scene"]'));

// Set once, while the page lives: every caseSelected re-themes the page and
// swaps the scene's case layer (cases without a drawn layer show the base only).
on("caseSelected", ({ caseId, theme }) => {
  if (THEMES.includes(theme)) document.documentElement.dataset.theme = theme;
  scene.setLayer(caseId);
});

load();

// Fetch the list, add the labels the pieces show, and mount them. Also the
// Try again button's handler.
async function load() {
  clear(board).append(
    el("p", { class: "cases-loading cc-eyebrow", role: "status" }, "Fetching the case files…"),
  );

  let cases;
  try {
    ({ cases } = await listCases());
  } catch (error) {
    if (isSignedOut(error)) return sendToSignIn();
    showProblem(`Couldn't load the cases. ${error.message}`);
    return;
  }

  if (!cases?.length) {
    showProblem("There are no cases yet.");
    return;
  }

  const context = {
    cases: [...cases]
      // The server already sorts by number; sorting again keeps fixtures honest.
      .sort((a, b) => a.number - b.number)
      .map((item) => ({
        ...item,
        conceptLabel: conceptLabel(item.concept),
        themeLabel: capitalise(item.theme),
        unlockText: unlockText(item),
      })),
    caseHref,
  };

  clear(board);
  const slot = (name) => el("div", { class: `cases-board__${name}`, dataset: { piece: name } });
  const list = slot("case-list");
  const stage = slot("case-stage");
  board.append(list, stage);

  // Stage first, so it hears the first caseSelected from the list
  mountCaseStage(stage, context);
  mountCaseList(list, context);
}

// Replace the board with one alert panel and a Try again button.
function showProblem(message) {
  clear(board).append(
    el("section", { class: "cc-panel cases-error", role: "alert" },
      el("h2", { class: "cc-title" }, "Case files unavailable."),
      el("p", {}, message),
      el("button", { class: "cc-btn", type: "button", onClick: load }, "↻ Try again"),
    ),
  );
}

// /case.html?case=<id>, keeping ?fake (and any named outcomes) while faking
function caseHref(caseId) {
  return keepFake(`/case.html?case=${encodeURIComponent(caseId)}`);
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

// Cases unlock in order (handbook: a closed run of the case before it).
// cases.list doesn't say what unlocks a case, so it's worked out here.
function unlockText(item) {
  return item.number > 1 ? `Close case ${item.number - 1} to unlock` : "Locked for now";
}

function conceptLabel(concept) {
  return CONCEPT_LABELS[concept] ?? capitalise(concept);
}

function capitalise(word) {
  const text = String(word ?? "");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
