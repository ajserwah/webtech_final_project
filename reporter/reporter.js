// reporter.js: injected into every case page (sites origin) by
// server/sites/render.js. It lets the game's Detective Toolkit see the page
// as the browser has it, through postMessage only (handbook: "Toolkit and
// reporter messages").
//
// Rules it keeps:
// - It only reads the page and reports what's there, tokens included. The one
//   change it makes is a temporary outline around the element the player is
//   pointing at (highlight), put back exactly as it was.
// - Every message is { type, requestId?, ... }; a reply copies the requestId.
// - It talks only to the game origin and ignores anything else, or any type it
//   doesn't know.
//
// Finding the game origin: case pages are served with
// Content-Security-Policy frame-ancestors <game origin>, so the only window
// that can be this page's parent is the game. The origin is taken from
// location.ancestorOrigins where the browser has it (Chromium, Safari);
// otherwise from the first message whose source is the parent window. Until it
// is known, only "ready" (page id and path, nothing secret) is posted, and
// anything else waits in a short queue.
//
// Messages (reporter → Toolkit unless noted):
//   ready          { pageId, path }                     on every page load
//   dom.get        Toolkit → reporter { requestId }
//   dom            { requestId, tree }                  tree: see describe()
//   highlight      Toolkit → reporter { nodeId | null }
//   cookies.get    Toolkit → reporter { requestId }
//   cookies        { requestId, items: [{ name, value }] }
//   storage.get    Toolkit → reporter { requestId }
//   storage        { requestId, items: [{ key, value }] }
//   console.entry  { level, text }                      as each line is logged
//   navigated      { path }                             in-page address changes
// The game-side half is web/js/lib/reporter.js. The script is served at
// /reporter.js on the sites origin (server/sites/index.js), so the case page
// loads it as its own script, with the page's permissions and nothing more.

// Wrapped in a function that runs at once, so none of its names leak into
// the case page's own global scope (case pages have scripts of their own).
(function () {
  "use strict";

  if (window.parent === window) return; // opened on its own, not in the game

  const MAX_NODES = 5000; // a runaway page can't freeze the Toolkit
  // Messages kept while the game origin is unknown; any more are dropped.
  const MAX_QUEUE = 200;
  // Longest text sent for one text node, comment or console line.
  const MAX_TEXT = 2000;
  const OUTLINE = "3px solid #FFC83D"; // the game's action yellow, on the case page itself
  // This <script> tag. Its data-page attribute, written by the server, says
  // which case page this is.
  const script = document.currentScript;
  const pageId = (script && script.dataset && script.dataset.page) || null;

  let gameOrigin = (location.ancestorOrigins && location.ancestorOrigins[0]) || null;
  // A parent with an opaque origin reports the string "null"; never send to it.
  if (gameOrigin === "null") gameOrigin = null;
  const queue = [];

  // ---------- Sending ----------

  function send(message) {
    if (!gameOrigin) {
      if (queue.length < MAX_QUEUE) queue.push(message);
      return;
    }
    try {
      window.parent.postMessage(message, gameOrigin);
    } catch (error) {
      // The parent went away or the origin is wrong: nothing to report to
    }
  }

  function flush() {
    while (queue.length && gameOrigin) send(queue.shift());
  }

  // The path as the case writer wrote it: without the run's /r/<siteKey>
  function casePath() {
    // Strip "/r/<siteKey>" from the front: "/r/abc123/post/482" -> "/post/482".
    const path = location.pathname.replace(/^\/r\/[^/]+/, "") || "/";
    return path + location.search;
  }

  // ---------- The page as a tree ----------

  const ids = new WeakMap(); // node → nodeId, stable for this page load
  const nodes = new Map(); // nodeId → node
  let nextId = 1;

  function idFor(node) {
    let id = ids.get(node);
    if (!id) {
      id = "n" + nextId++;
      ids.set(node, id);
      nodes.set(id, node);
    }
    return id;
  }

  // Tags whose contents never show on screen
  const NEVER_SHOWN = new Set(["HEAD", "SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "META", "LINK", "TITLE", "BASE"]);

  // True when the element doesn't show on screen, for any reason: the hidden
  // attribute, display: none (its own or an ancestor's), visibility, zero
  // opacity, or living in <head>.
  function isHidden(element) {
    if (NEVER_SHOWN.has(element.tagName) || element.closest("head")) return true;
    if (element.hidden) return true;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return true;
    if (Number(style.opacity) === 0) return true;
    // display: contents has no box of its own but its children may show
    if (style.display !== "contents" && element.getClientRects().length === 0) return true;
    return false;
  }

  function trim(text) {
    return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + "…" : text;
  }

  // { nodeId, kind, tag, attrs, hidden, text, children }
  // kind is element, text or comment. Whitespace-only text is left out, and so
  // is the reporter's own script tag.
  function describe(node, parentHidden, budget) {
    if (budget.left <= 0) return null;

    if (node.nodeType === Node.ELEMENT_NODE) {
      if (node === script) return null;
      budget.left--;
      const hidden = parentHidden || isHidden(node);
      const attrs = {};
      for (const attr of node.attributes) attrs[attr.name] = attr.value;
      const children = [];
      for (const child of node.childNodes) {
        const described = describe(child, hidden, budget);
        if (described) children.push(described);
      }
      return { nodeId: idFor(node), kind: "element", tag: node.tagName.toLowerCase(), attrs, hidden, text: null, children };
    }

    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.data.trim()) return null;
      budget.left--;
      return { nodeId: idFor(node), kind: "text", tag: null, attrs: {}, hidden: parentHidden, text: trim(node.data), children: [] };
    }

    if (node.nodeType === Node.COMMENT_NODE) {
      budget.left--;
      // A comment is never drawn, whatever its parent does
      return { nodeId: idFor(node), kind: "comment", tag: null, attrs: {}, hidden: true, text: trim(node.data), children: [] };
    }

    return null;
  }

  function tree() {
    return describe(document.documentElement, false, { left: MAX_NODES });
  }

  // ---------- Highlight: the one change allowed ----------

  let highlighted = null; // { element, outline, outlineOffset }

  function highlight(nodeId) {
    if (highlighted) {
      highlighted.element.style.outline = highlighted.outline;
      highlighted.element.style.outlineOffset = highlighted.outlineOffset;
      if (!highlighted.hadStyle && !highlighted.element.getAttribute("style")) highlighted.element.removeAttribute("style");
      highlighted = null;
    }
    if (nodeId === null || nodeId === undefined) return;
    let element = nodes.get(String(nodeId));
    if (element && element.nodeType !== Node.ELEMENT_NODE) element = element.parentElement; // text or comment: its element
    if (!element || !element.isConnected) return;
    highlighted = {
      element,
      outline: element.style.outline,
      outlineOffset: element.style.outlineOffset,
      hadStyle: element.hasAttribute("style"),
    };
    element.style.outline = OUTLINE;
    element.style.outlineOffset = "2px";
  }

  // ---------- Cookies and storage ----------

  function cookieItems() {
    if (!document.cookie) return [];
    return document.cookie.split(";").map((pair) => {
      const at = pair.indexOf("=");
      const name = (at === -1 ? pair : pair.slice(0, at)).trim();
      const value = at === -1 ? "" : pair.slice(at + 1).trim();
      return { name, value };
    }).filter((item) => item.name);
  }

  function storageItems() {
    try {
      const items = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        items.push({ key, value: localStorage.getItem(key) });
      }
      return items;
    } catch (error) {
      return []; // storage blocked in this browser
    }
  }

  // ---------- Console ----------

  function format(value) {
    if (typeof value === "string") return value;
    if (value instanceof Error) return value.name + ": " + value.message;
    try {
      const json = JSON.stringify(value);
      return json === undefined ? String(value) : json;
    } catch (error) {
      return String(value);
    }
  }

  // Wrap each console method so every line the page logs is also sent to the
  // game (for the Toolkit's Console tool, not built yet), then logged as normal.
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    const original = console[level];
    if (typeof original !== "function") continue;
    console[level] = function (...args) {
      try {
        send({ type: "console.entry", level, text: trim(args.map(format).join(" ")) });
      } catch (error) {
        // Reporting must never break the page's own logging
      }
      return original.apply(this, args);
    };
  }

  // Uncaught errors and rejected promises are reported as console errors too, as a
  // browser's own console would show them.
  window.addEventListener("error", (event) => {
    send({ type: "console.entry", level: "error", text: trim(String(event.message || "Script error.")) });
  });
  window.addEventListener("unhandledrejection", (event) => {
    send({ type: "console.entry", level: "error", text: trim("Uncaught (in promise) " + format(event.reason)) });
  });

  // ---------- Address changes inside the page ----------

  let lastPath = casePath();
  function reportIfMoved() {
    const now = casePath();
    if (now === lastPath) return;
    lastPath = now;
    send({ type: "navigated", path: now });
  }
  // Pages can change their address without loading (history.pushState). There
  // is no event for that, so the two methods are wrapped to report it.
  for (const method of ["pushState", "replaceState"]) {
    const original = history[method];
    history[method] = function (...args) {
      const result = original.apply(this, args);
      reportIfMoved();
      return result;
    };
  }
  window.addEventListener("popstate", reportIfMoved);
  window.addEventListener("hashchange", reportIfMoved);

  // ---------- Receiving ----------

  window.addEventListener("message", (event) => {
    // The first message from the parent window names the game origin when the
    // browser couldn't (see the top of this file).
    if (!gameOrigin) {
      if (event.source !== window.parent || typeof event.origin !== "string" || event.origin === "null") return;
      gameOrigin = event.origin;
      flush();
    }
    // From here on, only messages from the game page that framed us.
    if (event.origin !== gameOrigin || event.source !== window.parent) return;

    const message = event.data;
    if (!message || typeof message !== "object" || typeof message.type !== "string") return;
    const requestId = message.requestId;

    switch (message.type) {
      case "dom.get":
        send({ type: "dom", requestId, tree: tree() });
        break;
      case "highlight":
        highlight(message.nodeId);
        break;
      case "cookies.get":
        send({ type: "cookies", requestId, items: cookieItems() });
        break;
      case "storage.get":
        send({ type: "storage", requestId, items: storageItems() });
        break;
      default:
        // Unknown type: ignored, as the handbook says
        break;
    }
  });

  // ready carries nothing secret, so if the game origin isn't known yet it goes
  // to the parent anyway: frame-ancestors means only the game can be there.
  const ready = { type: "ready", pageId, path: casePath() };
  if (gameOrigin) send(ready);
  else window.parent.postMessage(ready, "*");
})();
