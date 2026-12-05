// The Detective Toolkit: the panel in focus on the play screen.
// Page source shows the exact HTML the server sent this player for the open
// page. The Element inspector shows the live page as a tree from reporter.js
// (hidden parts marked), and highlights the element the player picks. The
// Cookie jar lists the cookies the open page sets, with the expiry a browser
// never shows a page (so it asks the API). The player selects a line, an
// element or a cookie and saves it; the server decides whether its token is
// evidence.
// Mounted by play.js, except in hard mode, where the player uses the real
// browser's dev tools instead. Each case unlocks some tools (case.json
// "tools"); locked ones show as disabled pills. The Toolkit follows the
// browser frame through pageOpened. Page source and Cookies come from the
// game API (server/api/source.js); the Element inspector asks the live page
// through lib/reporter.js. A decoy looks just like a clue code, so the
// Toolkit can't tell them apart: only the server can.

import { el, clear } from "/js/lib/dom.js";
import { emit, on } from "/js/lib/events.js";
import { getCookies, getSource, getSourceByPath, saveClue } from "/js/lib/api.js";
import { isConnected, request, send as tellPage } from "/js/lib/reporter.js";
// findToken: the 8-character code in a line, element or cookie (shared with
// the Notebook's hard-mode paste box)
import { findToken } from "/js/lib/clue-code.js";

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
  // { kind: "line", line, text }, { kind: "node", nodeId, label, text }
  // or { kind: "cookie", index, name, text }
  let selected = null;
  // Bumped on every load and tool switch. A reply that comes back after the
  // player has moved on sees a newer number and is thrown away.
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

  // Only Toolkit tools count: the URL reader ("url") lives in the address bar
  const unlocked = TOOLS.filter((t) => available.has(t.id)).length;
  eyebrow.textContent = available.has("url")
    ? `${unlocked} of ${TOOLS.length} tools · address bar editable`
    : `${unlocked} of ${TOOLS.length} tools`;

  // The frame opened a page: forget the selection and reload the open tool.
  on("pageOpened", (detail) => {
    pageId = detail.pageId ?? null;
    pagePath = detail.path ?? null;
    select(null);
    if (tool === "source") loadSource();
    if (tool === "inspector") loadInspector();
    if (tool === "cookies") loadCookies();
  });

  // A tool pill was pressed. Storage, console and network are listed but not
  // built yet.
  function switchTool(id) {
    tool = id;
    loadToken++; // a source still loading must not draw over this tool
    pills.forEach((pill, i) => pill.setAttribute("aria-pressed", String(TOOLS[i].id === id)));
    select(null);
    message.textContent = "";
    if (id === "source") loadSource();
    else if (id === "inspector") loadInspector();
    else if (id === "cookies") loadCookies();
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

  // The source as one button per line, so a line can be picked by mouse or
  // keyboard. Indentation is shown with data-indent (two spaces a step, at most
  // six steps) instead of the raw spaces.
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
        onClick: () => select({ kind: "line", line: number, text }),
      },
        el("span", { class: "cc-code__num", "aria-hidden": "true" }, number),
        el("span", { class: "cc-code__text", dataset: { indent }, "aria-hidden": "true" }, highlight(text.trim())),
      );
    });
    view.lines = buttons;
    view.nodes = null;
    view.cookies = null;
    return el("div", { class: "cc-code", role: "group", "aria-label": "Page source" }, buttons);
  }

  // Pick a line, node or cookie (or null to clear), mark it in whichever view
  // is showing, and tell the notebook (clueSelected) so a slot can wait for it.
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
    (view.cookies ?? []).forEach((button, i) => {
      const on = choice?.kind === "cookie" && i === choice.index;
      button.classList.toggle("play-cookie--selected", on);
      button.setAttribute("aria-pressed", String(on));
    });
    // The page outlines the picked element (and clears it otherwise)
    if (isConnected()) tellPage({ type: "highlight", nodeId: choice?.kind === "node" ? choice.nodeId : null });
    updateSave();
    selection.textContent = choice ? `${describeChoice(choice)} selected` : "";
    message.textContent = "";
    emit("clueSelected", {
      pageId,
      line: choice?.kind === "line" ? choice.line : null,
      element: choice?.kind === "node" ? choice.label : null,
      cookie: choice?.kind === "cookie" ? choice.name : null,
    });
  }

  function describeChoice(choice) {
    if (choice.kind === "line") return `Line ${choice.line}`;
    if (choice.kind === "cookie") return `The ${choice.name} cookie`;
    return choice.label;
  }

  function updateSave() {
    saveButton.disabled = saving || closed || selected === null;
  }

  // Find the code in what is selected and send it to the server. The server
  // decides whether it is a clue, a decoy or nothing.
  async function save() {
    if (!selected || saving || closed) return;
    const token = findToken(selected.text);
    if (!token) {
      message.textContent = {
        line: `Line ${selected.line} has nothing the server can check. Look for a line with a code or reference in it.`,
        node: "That element has nothing the server can check. Look for one with a code or reference in it.",
        cookie: `The ${selected.name} cookie has nothing the server can check. Look for a cookie with a code or reference in it.`,
      }[selected.kind];
      return;
    }
    // What's being saved: the player may select something else (or open
    // another page) while this waits, and the replies must talk about this one
    const sent = { pageId, kind: selected.kind, line: selected.line, nodeId: selected.nodeId, index: selected.index, label: describeChoice(selected) };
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
      const refused = error.code === "notEvidence";
      // A refused choice is let go, like a saved one, so the notebook stops
      // waiting for it (select() announces the empty selection). Not if the
      // player picked something else while the save was out.
      if (refused && selected && sameChoice(selected, sent) && pageId === sent.pageId) select(null);
      else updateSave();
      message.textContent = refused
        ? `${sent.label} isn't evidence. Try another ${{ line: "line", node: "element", cookie: "cookie" }[sent.kind]}.`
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
    else if (pageId === sent.pageId && tool === "cookies" && sent.kind === "cookie") view.cookies?.[sent.index]?.focus();
  }

  // Whether two selections are the same thing on the page.
  function sameChoice(a, b) {
    if (a.kind !== b.kind) return false;
    if (a.kind === "line") return a.line === b.line;
    if (a.kind === "cookie") return a.index === b.index;
    return a.nodeId === b.nodeId;
  }

  // ---------- Cookie jar ----------

  // Always by address: the API matches it the way the case site did, and an
  // unlisted page (a door session like /session?id=4) has no id here yet.
  async function loadCookies() {
    if (!pagePath) return;
    const mine = ++loadToken;
    const askedFor = pagePath;
    clear(view).append(el("p", { class: "cc-eyebrow", role: "status" }, "Opening the cookie jar…"));
    message.textContent = "";
    try {
      const jar = await getCookies(run.runId, askedFor);
      if (mine !== loadToken) return; // the player moved on while this loaded
      // The reply names the page, so saves know it too (as with the source)
      if (!pageId && pagePath === askedFor && jar?.pageId) pageId = jar.pageId;
      clear(view).append(cookieView(jar?.cookies ?? []));
    } catch (error) {
      if (mine !== loadToken) return;
      const why = error.code === "noPage"
        ? "This page isn't part of the case, so it has no cookies to read."
        : error.message;
      clear(view).append(
        el("p", { class: "play-message" }, `Couldn't open the cookie jar. ${why}`),
        el("button", { class: "cc-btn", type: "button", onClick: loadCookies }, "↻ Try again"),
      );
    }
  }

  // One button per cookie: name = value, with its story expiry and path.
  function cookieView(cookies) {
    view.lines = null;
    view.nodes = null;
    view.cookies = cookies.map((cookie, index) => {
      const name = String(cookie.name ?? "");
      const value = String(cookie.value ?? "");
      const expiry = expiryWords(cookie.expires);
      const path = `Path ${cookie.path ?? "/"}`;
      return el("button", {
        class: "play-cookie",
        type: "button",
        "aria-pressed": "false",
        "aria-label": `${name} = ${value}. ${expiry}. ${path}`,
        onClick: () => select({ kind: "cookie", index, name, text: value }),
      },
        el("span", { class: "play-cookie__pair", "aria-hidden": "true" },
          el("span", { class: "cc-code__tag" }, name),
          " = ",
          el("span", { class: "play-cookie__value" }, value),
        ),
        el("span", { class: "play-cookie__meta", "aria-hidden": "true" },
          el("span", {}, expiry),
          el("span", {}, path),
        ),
      );
    });
    return el("div", { class: "play-cookies" },
      el("div", { class: "play-inspector__bar" },
        el("span", { class: "cc-eyebrow" }, "Cookies this page sets"),
        el("button", { class: "cc-btn play-inspector__refresh", type: "button", onClick: loadCookies }, "↻ Refresh"),
      ),
      cookies.length
        ? el("div", { class: "cc-code play-cookies__list", role: "group", "aria-label": "Cookies" }, view.cookies)
        : el("p", { class: "play-message" }, "This page sets no cookies."),
    );
  }

  // ---------- Element inspector ----------

  // The live page's element tree, or a tree built from the source when there's
  // no live page to ask.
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
    view.cookies = null;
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

  // One tree row: a pick button for the node and, for elements with children,
  // an expand/collapse toggle and the child list.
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

// A cookie's expiry in words, on the story's own clock: the case writes it
// in UTC, so it's read in UTC, never in the player's time zone.
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function expiryWords(iso) {
  if (iso === null || iso === undefined) return "Session cookie (no expiry)";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return `Expires ${iso}`;
  const hours = at.getUTCHours();
  const minutes = String(at.getUTCMinutes()).padStart(2, "0");
  const clock = `${hours % 12 || 12}:${minutes} ${hours < 12 ? "AM" : "PM"}`;
  return `Expires ${DAYS[at.getUTCDay()]} ${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}, ${clock}`;
}

// Tag names in code-tag colour; comments and text stay plain.
function highlight(text) {
  // Split the line into comments, tags and the text between them. The capture
  // group keeps the tags and comments in the result.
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
      // Spaces removed so "display: none" and "display:none" both match below.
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
