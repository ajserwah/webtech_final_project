// The Detective Toolkit: the panel in focus on the play screen.
// Page source shows the exact HTML the server sent this player for the open
// page. The Element inspector shows the live page as a tree from reporter.js
// (hidden parts marked), and highlights the element the player picks. The
// player selects a line or an element and saves it; the server decides
// whether its token is evidence.

import { el, clear } from "/js/lib/dom.js";
import { emit, on } from "/js/lib/events.js";
import { getSource, getSourceByPath, saveClue } from "/js/lib/api.js";
import { isConnected, request, send as tellPage } from "/js/lib/reporter.js";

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
  let pageId = null; // null for a page the case doesn't list
  let pagePath = null; // the case path the frame shows, e.g. "/members"
  let selected = null; // { kind: "line", line, text } or { kind: "node", nodeId, label, text }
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
    pageId = detail.pageId ?? null;
    pagePath = detail.path ?? null;
    select(null);
    if (tool === "source") loadSource();
    if (tool === "inspector") loadInspector();
  });

  function switchTool(id) {
    tool = id;
    loadToken++; // a source still loading must not draw over this tool
    pills.forEach((pill, i) => pill.setAttribute("aria-pressed", String(TOOLS[i].id === id)));
    select(null);
    message.textContent = "";
    if (id === "source") loadSource();
    else if (id === "inspector") loadInspector();
    else clear(view).append(el("p", { class: "play-message" }, "This tool isn't built yet."));
  }

  // The exact HTML of the page the frame shows: by id for a listed page, by
  // its address for one the player reached inside the site (unlisted pages
  // included). The reply names the page, so saves and selections know it too.
  async function fetchSource() {
    const askedFor = pagePath;
    const source = pageId
      ? await getSource(run.runId, pageId)
      : await getSourceByPath(run.runId, pagePath);
    // Only if the frame is still on that page (a slow reply mustn't rename a newer one)
    if (!pageId && pagePath === askedFor && source?.pageId) pageId = source.pageId;
    return source;
  }

  async function loadSource() {
    if (!pageId && !pagePath) return;
    const mine = ++loadToken;
    clear(view).append(el("p", { class: "cc-eyebrow", role: "status" }, "Loading page source…"));
    message.textContent = "";
    try {
      const source = await fetchSource();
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
    view.nodes = null;
    return el("div", { class: "cc-code", role: "group", "aria-label": "Page source" }, buttons);
  }

  function select(choice) {
    selected = choice;
    const lines = view.lines ?? [];
    lines.forEach((button, i) => {
      const on = choice?.kind === "line" && i + 1 === choice.line;
      button.classList.toggle("cc-code__line--clue", on);
      button.setAttribute("aria-pressed", String(on));
    });
    for (const [nodeId, button] of view.nodes ?? []) {
      const on = choice?.kind === "node" && nodeId === choice.nodeId;
      button.classList.toggle("play-node--selected", on);
      button.setAttribute("aria-pressed", String(on));
    }
    // The page outlines the picked element (and clears it otherwise)
    if (isConnected()) tellPage({ type: "highlight", nodeId: choice?.kind === "node" ? choice.nodeId : null });
    updateSave();
    selection.textContent = choice ? `${describeChoice(choice)} selected` : "";
    message.textContent = "";
    emit("clueSelected", {
      pageId,
      line: choice?.kind === "line" ? choice.line : null,
      element: choice?.kind === "node" ? choice.label : null,
    });
  }

  function describeChoice(choice) {
    return choice.kind === "line" ? `Line ${choice.line}` : choice.label;
  }

  function updateSave() {
    saveButton.disabled = saving || closed || selected === null;
  }

  async function save() {
    if (!selected || saving || closed) return;
    const token = findToken(selected.text);
    if (!token) {
      message.textContent = selected.kind === "line"
        ? `Line ${selected.line} has nothing the server can check. Look for a line with a code or reference in it.`
        : "That element has nothing the server can check. Look for one with a code or reference in it.";
      return;
    }
    // What's being saved: the player may select something else (or open
    // another page) while this waits, and the replies must talk about this one
    const sent = { pageId, kind: selected.kind, line: selected.line, nodeId: selected.nodeId, label: describeChoice(selected) };
    saving = true;
    updateSave();
    message.textContent = "";
    try {
      const result = await saveClue(run.runId, token);
      saving = false;
      emit("clueSaved", { clueId: result.clueId, notebookText: result.notebookText, amaReaction: result.amaReaction });
      if (selected && sameChoice(selected, sent) && pageId === sent.pageId) select(null);
      else updateSave();
      keepFocus(sent);
    } catch (error) {
      saving = false;
      updateSave();
      message.textContent = error.code === "notEvidence"
        ? (sent.kind === "line" ? `Line ${sent.line} isn't evidence. Try another line.` : `${sent.label} isn't evidence. Try another element.`)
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
    else if (pageId === sent.pageId && tool === "source" && sent.kind === "line") view.lines?.[sent.line - 1]?.focus();
    else if (pageId === sent.pageId && tool === "inspector" && sent.kind === "node") view.nodes?.get(sent.nodeId)?.focus();
  }

  function sameChoice(a, b) {
    return a.kind === b.kind && (a.kind === "line" ? a.line === b.line : a.nodeId === b.nodeId);
  }

  // ---------- Element inspector ----------

  async function loadInspector() {
    if (!pageId && !pagePath) return;
    const mine = ++loadToken;
    clear(view).append(el("p", { class: "cc-eyebrow", role: "status" }, "Reading the page…"));
    message.textContent = "";
    try {
      let tree;
      let fromSource = false;
      if (isConnected()) {
        ({ tree } = await request("dom.get"));
      } else {
        // No live page (faking, or the run has no case site): build the tree
        // from the page source instead, and say so
        const source = await fetchSource();
        tree = treeFromHtml(source.html);
        fromSource = true;
      }
      if (mine !== loadToken) return;
      clear(view).append(inspectorView(tree, fromSource));
    } catch (error) {
      if (mine !== loadToken) return;
      clear(view).append(
        el("p", { class: "play-message" }, `Couldn't read this page. ${error.message}`),
        el("button", { class: "cc-btn", type: "button", onClick: loadInspector }, "↻ Try again"),
      );
    }
  }

  function inspectorView(tree, fromSource) {
    view.nodes = new Map();
    view.lines = null;
    const note = fromSource
      ? el("p", { class: "play-inspector__note" }, "Built from the page source, because the live page isn't connected. Elements hidden by the page's own CSS may not be marked.")
      : null;
    return el("div", { class: "play-inspector" },
      el("div", { class: "play-inspector__bar" },
        el("span", { class: "cc-eyebrow" }, "Elements"),
        el("button", { class: "cc-btn play-inspector__refresh", type: "button", onClick: loadInspector }, "↻ Refresh"),
      ),
      note,
      tree
        ? el("ul", { class: "cc-code play-inspector__tree", role: "group", "aria-label": "Page elements" }, nodeItem(tree, 0))
        : el("p", { class: "play-message" }, "This page is empty."),
    );
  }

  function nodeItem(node, depth) {
    const label = nodeLabel(node);
    const pick = el("button", {
      class: `play-node${node.hidden ? " play-node--hidden" : ""}`,
      type: "button",
      "aria-pressed": "false",
      "aria-label": `${label}${node.hidden ? ", hidden" : ""}`,
      onClick: () => select({ kind: "node", nodeId: node.nodeId, label: shortLabel(node), text: nodeText(node) }),
    },
      el("span", { "aria-hidden": "true" }, nodeContent(node)),
      node.hidden ? el("span", { class: "cc-tag play-node__hidden", "aria-hidden": "true" }, "hidden") : null,
    );
    view.nodes.set(node.nodeId, pick);

    const kids = node.children ?? [];
    if (!kids.length) return el("li", { class: "play-node__item" }, el("div", { class: "play-node__row" }, el("span", { class: "play-node__spacer" }), pick));

    // Open by default, except the parts a detective rarely needs first
    let open = !["head", "script", "style", "svg"].includes(node.tag);
    const list = el("ul", { class: "play-node__children", hidden: !open }, kids.map((kid) => nodeItem(kid, depth + 1)));
    const toggle = el("button", {
      class: "play-node__toggle",
      type: "button",
      "aria-expanded": String(open),
      "aria-label": `${open ? "Collapse" : "Expand"} ${shortLabel(node)}`,
      onClick: () => {
        open = !open;
        list.hidden = !open;
        toggle.setAttribute("aria-expanded", String(open));
        toggle.setAttribute("aria-label", `${open ? "Collapse" : "Expand"} ${shortLabel(node)}`);
        toggle.textContent = open ? "−" : "+";
      },
    }, open ? "−" : "+");

    return el("li", { class: "play-node__item" }, el("div", { class: "play-node__row" }, toggle, pick), list);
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

// ---------- Element inspector helpers ----------

const MAX_LABEL = 120;

function clip(text, max = MAX_LABEL) {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function attrText(attrs) {
  return Object.entries(attrs ?? {}).map(([name, value]) => (value === "" ? name : `${name}="${value}"`));
}

// How a node reads in the tree, as plain text (also its accessible name)
function nodeLabel(node) {
  if (node.kind === "comment") return `<!-- ${clip(node.text)} -->`;
  if (node.kind === "text") return `"${clip(node.text)}"`;
  const attrs = attrText(node.attrs);
  return `<${node.tag}${attrs.length ? ` ${attrs.join(" ")}` : ""}>`;
}

// Short enough for "selected" lines and the notebook's waiting slot
function shortLabel(node) {
  if (node.kind === "comment") return "a comment";
  if (node.kind === "text") return `"${clip(node.text, 30)}"`;
  const id = node.attrs?.id ? `#${node.attrs.id}` : "";
  const cls = node.attrs?.class ? `.${String(node.attrs.class).trim().split(/\s+/).join(".")}` : "";
  return `<${node.tag}${id}${cls}>`;
}

// The same label with the tag name in code-tag colour
function nodeContent(node) {
  if (node.kind !== "element") return nodeLabel(node);
  const attrs = attrText(node.attrs);
  return [
    el("span", { class: "cc-code__tag" }, `<${node.tag}`),
    attrs.length ? ` ${clip(attrs.join(" "), 400)}` : "",
    el("span", { class: "cc-code__tag" }, ">"),
  ];
}

// What a save checks for a token: an element's attributes and its own text
// (not its children's), or a text or comment node's text.
function nodeText(node) {
  if (node.kind !== "element") return node.text ?? "";
  const own = (node.children ?? []).filter((kid) => kid.kind === "text").map((kid) => kid.text);
  return [...Object.values(node.attrs ?? {}), ...own].join(" ");
}

// The fallback tree when there is no live page: same shape as reporter.js's
// dom message, built from the HTML with DOMParser (nothing in it runs). It can
// only see hiding written into the HTML: the hidden attribute, an inline
// display: none or visibility: hidden, and anything in <head>.
const NEVER_SHOWN = new Set(["head", "script", "style", "template", "noscript", "meta", "link", "title", "base"]);

function treeFromHtml(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  let next = 1;
  const walk = (node, parentHidden) => {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const tag = node.tagName.toLowerCase();
      if (tag === "script" && /\/reporter\.js$/.test(node.getAttribute("src") ?? "")) return null;
      const style = (node.getAttribute("style") ?? "").replace(/\s+/g, "").toLowerCase();
      const hidden = parentHidden || NEVER_SHOWN.has(tag) || node.hasAttribute("hidden")
        || style.includes("display:none") || style.includes("visibility:hidden");
      const attrs = {};
      for (const attr of node.attributes) attrs[attr.name] = attr.value;
      const children = [...node.childNodes].map((kid) => walk(kid, hidden)).filter(Boolean);
      return { nodeId: `s${next++}`, kind: "element", tag, attrs, hidden, text: null, children };
    }
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.data.trim()) return null;
      return { nodeId: `s${next++}`, kind: "text", tag: null, attrs: {}, hidden: parentHidden, text: node.data, children: [] };
    }
    if (node.nodeType === Node.COMMENT_NODE) {
      return { nodeId: `s${next++}`, kind: "comment", tag: null, attrs: {}, hidden: true, text: node.data, children: [] };
    }
    return null;
  };
  return walk(doc.documentElement, false);
}
