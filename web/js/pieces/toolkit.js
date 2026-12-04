// The Detective Toolkit: the panel in focus on the play screen.
// Page source shows the exact HTML the server sent this player for the open
// page. The player selects a line and saves it; the server decides whether
// that line's token is evidence.

import { el, clear } from "/js/lib/dom.js";
import { emit, on } from "/js/lib/events.js";
import { getSource, saveClue } from "/js/lib/api.js";

// Every tool the engine knows, in the order players unlock them.
const TOOLS = [
  { id: "source", label: "Page source" },
  { id: "inspector", label: "Element inspector" },
  { id: "cookies", label: "Cookies" },
  { id: "storage", label: "Storage" },
  { id: "console", label: "Console" },
  { id: "network", label: "Network" },
];

export function mount(root, { run, caseData }) {
  const available = new Set(caseData.tools ?? []);
  let tool = "source";
  let pageId = null;
  let selected = null; // { line, text }
  let loadToken = 0;
  let saving = false; // a save is waiting on the server
  let closed = run.status === "closed"; // nothing left to save once the case is closed

  const pills = TOOLS.map((t) => {
    const locked = !available.has(t.id);
    return el("button", {
      class: "cc-pill",
      type: "button",
      "aria-pressed": String(t.id === tool),
      disabled: locked,
      onClick: () => switchTool(t.id),
    }, locked ? `${t.label} · locked` : t.label);
  });

  const eyebrow = el("span", { class: "cc-eyebrow" });
  const view = el("div", { class: "play-toolkit__view" });
  const selection = el("span", { class: "play-toolkit__selection", "aria-live": "polite" });
  const saveButton = el("button", { class: "cc-btn cc-btn--primary", type: "button", disabled: true, onClick: save }, "Save to notebook →");
  const message = el("p", { class: "play-message", role: "status" });

  clear(root).append(
    el("section", { class: "cc-panel cc-panel--focus play-toolkit", "aria-labelledby": "toolkit-title" },
      el("div", { class: "play-panel-head" },
        el("h2", { class: "cc-title", id: "toolkit-title" }, "Detective toolkit."),
        eyebrow,
      ),
      el("div", { class: "play-tools", role: "toolbar", "aria-label": "Tools" }, pills),
      view,
      el("div", { class: "play-toolkit__actions" }, saveButton, selection),
      message,
    ),
  );

  eyebrow.textContent = `${available.size} of ${TOOLS.length} tools`;

  on("pageOpened", (detail) => {
    pageId = detail.pageId;
    select(null);
    if (tool === "source") loadSource();
  });

  function switchTool(id) {
    tool = id;
    loadToken++; // a source still loading must not draw over this tool
    pills.forEach((pill, i) => pill.setAttribute("aria-pressed", String(TOOLS[i].id === id)));
    select(null);
    message.textContent = "";
    if (id === "source") loadSource();
    else clear(view).append(el("p", { class: "play-message" }, "This tool isn't built yet."));
  }

  async function loadSource() {
    if (!pageId) return;
    const mine = ++loadToken;
    clear(view).append(el("p", { class: "cc-eyebrow", role: "status" }, "Loading page source…"));
    message.textContent = "";
    try {
      const source = await getSource(run.runId, pageId);
      if (mine !== loadToken) return; // the player moved on while this loaded
      clear(view).append(codeView(source.html));
    } catch (error) {
      if (mine !== loadToken) return;
      clear(view).append(
        el("p", { class: "play-message" }, `Couldn't load this page's source. ${error.message}`),
        el("button", { class: "cc-btn", type: "button", onClick: loadSource }, "↻ Try again"),
      );
    }
  }

  function codeView(html) {
    const lines = html.replace(/\n$/, "").split("\n");
    const buttons = lines.map((text, i) => {
      const number = i + 1;
      const indent = Math.min(6, Math.floor((text.match(/^ */)[0].length) / 2));
      return el("button", {
        class: "cc-code__line play-line",
        type: "button",
        "aria-pressed": "false",
        "aria-label": `Line ${number}: ${text.trim() || "blank"}`,
        onClick: () => select({ line: number, text }, buttons),
      },
        el("span", { class: "cc-code__num", "aria-hidden": "true" }, number),
        el("span", { class: "cc-code__text", dataset: { indent }, "aria-hidden": "true" }, highlight(text.trim())),
      );
    });
    view.lines = buttons;
    return el("div", { class: "cc-code", role: "group", "aria-label": "Page source" }, buttons);
  }

  function select(choice) {
    selected = choice;
    const lines = view.lines ?? [];
    lines.forEach((button, i) => {
      const on = choice !== null && i + 1 === choice.line;
      button.classList.toggle("cc-code__line--clue", on);
      button.setAttribute("aria-pressed", String(on));
    });
    updateSave();
    selection.textContent = choice ? `Line ${choice.line} selected` : "";
    message.textContent = "";
    if (choice) emit("clueSelected", { pageId, line: choice.line });
    else emit("clueSelected", { pageId, line: null });
  }

  function updateSave() {
    saveButton.disabled = saving || closed || selected === null;
  }

  async function save() {
    if (!selected || saving || closed) return;
    const token = findToken(selected.text);
    if (!token) {
      message.textContent = `Line ${selected.line} has nothing the server can check. Look for a line with a code or reference in it.`;
      return;
    }
    // The line being saved: the player may select another (or open another
    // page) while this waits, and the replies must talk about this one
    const sent = { pageId, line: selected.line };
    saving = true;
    updateSave();
    message.textContent = "";
    try {
      const result = await saveClue(run.runId, token);
      saving = false;
      emit("clueSaved", { clueId: result.clueId, notebookText: result.notebookText, amaReaction: result.amaReaction });
      if (selected && selected.line === sent.line && pageId === sent.pageId) select(null);
      else updateSave();
      keepFocus(sent);
    } catch (error) {
      saving = false;
      updateSave();
      message.textContent = error.code === "notEvidence"
        ? `Line ${sent.line} isn't evidence. Try another line.`
        : `Couldn't save that. ${error.message}`;
      keepFocus(sent);
    }
  }

  // Save was disabled while waiting, which drops focus. Put it back on Save
  // if it can be pressed, otherwise on the line that was saved.
  function keepFocus(sent) {
    const lost = document.activeElement === saveButton || document.activeElement === document.body || !document.activeElement;
    if (!lost) return;
    if (!saveButton.disabled) saveButton.focus();
    else if (pageId === sent.pageId && tool === "source") view.lines?.[sent.line - 1]?.focus();
  }

  on("accusationMade", ({ result }) => {
    if (result !== "correct") return;
    closed = true;
    updateSave();
  });

  updateSave();
}

// A clue's proof is an 8-character token disguised in the line (a ref=, an
// entry ID). Decoys look the same; only the server can tell them apart.
// Tokens use only 2-9 and capital letters without I, L and O (the server's
// alphabet), so lowercase runs like "22height" in a data: URL never count.
// Prefers a run with a digit in it; a token can be all letters, though.
function findToken(text) {
  const candidates = text.match(/(?<![A-Za-z0-9])[2-9A-HJKMNP-Z]{8}(?![A-Za-z0-9])/g) ?? [];
  return candidates.find((word) => /[0-9]/.test(word)) ?? candidates[0] ?? null;
}

// Tag names in code-tag colour; comments and text stay plain.
function highlight(text) {
  return text.split(/(<!--.*?-->|<[^>]*>)/g).filter(Boolean).map((part) =>
    part.startsWith("<") && !part.startsWith("<!--")
      ? el("span", { class: "cc-code__tag" }, part)
      : part,
  );
}
