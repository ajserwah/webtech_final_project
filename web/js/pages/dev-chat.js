// Entry for dev-chat.html: loads the run and its case, then mounts the chat.
// Development only; see the comment in dev-chat.html.
import * as api from "/js/lib/api.js";
import { el, $ } from "/js/lib/dom.js";
import { mount } from "/js/pieces/suspect-chat.js";

const root = $("#chat");
// Defaults to the fixture run, so dev-chat.html?fake works with no server.
const runId = new URLSearchParams(location.search).get("run") ?? "r_8f3k2q"; // the fixtures' run

// Top-level await works because this is an ES module.
try {
  const run = await api.getRun(runId);
  const caseFile = await api.getCase(run.caseId);
  document.documentElement.dataset.theme = caseFile.theme;
  mount(root, { runId: run.runId, suspects: caseFile.suspects });
} catch (error) {
  root.replaceChildren(el("p", {}, error.message));
}
