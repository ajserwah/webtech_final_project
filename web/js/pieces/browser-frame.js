// The fake browser holding the case site: one tab per page, the address bar,
// and the real page from the sites origin in an iframe. Everything inside the
// iframe is the case's own website and never uses the game's styles. The
// frame is connected to the reporter channel (lib/reporter.js) so the
// Toolkit can ask the live page what it holds.
//
// The player can also move inside the case site (a link, a form, an address
// the page changes itself). The reporter says where the page is now (ready on
// every load, navigated for in-page changes); when that isn't the page the
// frame last opened, the tabs and address bar follow it and pageOpened is
// announced again, with pageId null for a page the case doesn't list. An
// address is a listed page when its path and query match the page's, the
// query in any order (as the server matches pages). Another query on a
// listed path still lights that path's tab, but sends no page id.
//
// In cases with the "url" tool the address bar is the URL reader: the player
// can edit the address and press Enter (or Go) to open any path on this run's
// case site, including pages no tab links to. Escape puts the address back.
// Without that tool the bar stays read-only.
// Mounted by play.js, last, so every listener hears its first pageOpened.
// siteBase (from GET /api/runs/:runId) is this run's case-site address,
// e.g. http://localhost:3001/r/<siteKey>. The case site is a different origin
// from the game, so the browser itself keeps the two apart: the page in the
// iframe can't read the game page, its cookies or its storage, and the game can
// only talk to it by postMessage (lib/reporter.js). The sites origin in turn
// only lets the game origin frame its pages (frame-ancestors, server/sites).

import { el, clear } from "/js/lib/dom.js";
import { emit } from "/js/lib/events.js";
import { connect, pageChanging, onReporter } from "/js/lib/reporter.js";
import { matchPage } from "/js/lib/page-match.js";

export function mount(root, { run, caseData }) {
  const pages = caseData.pages ?? [];
  const siteBase = run.siteBase;
  let current = pages.find((page) => page.id === caseData.startPage) ?? pages[0];
  let shownPath = null; // the case path the frame is showing, e.g. "/post/482"
  const urlReader = (caseData.tools ?? []).includes("url");

  const tabs = pages.map((page) =>
    el("button", { class: "cc-browser__tab", type: "button", onClick: () => open(page) }, page.title),
  );
  const reader = urlReader ? urlReaderParts() : null;
  const address = reader ? reader.input : el("span", { class: "cc-browser__url" });
  // Without a site origin or any pages there's nothing to load: say so in the frame
  const frame = siteBase && current
    ? el("iframe", {
        class: "play-frame__site",
        title: "Case website",
        // Don't tell the case site which game page framed it.
        referrerpolicy: "no-referrer",
      })
    : el("p", { class: "play-frame__missing" }, "This case's website isn't available yet.");

  if (siteBase && current) {
    try {
      connect(frame, new URL(siteBase).origin);
    } catch {
      // A malformed siteBase: the frame still loads nothing useful, so leave it unconnected
    }
  }

  clear(root).append(
    el("section", { class: "cc-browser", "aria-label": "Case website" },
      tabs.length ? el("div", { class: "cc-browser__tabs", role: "toolbar", "aria-label": "Pages" }, tabs) : null,
      reader ? el("div", { class: "cc-browser__bar play-url" }, reader.form, reader.message)
        : el("div", { class: "cc-browser__bar" }, address),
      el("div", { class: "cc-browser__site" }, frame),
    ),
  );

  // Light the tab for page (aria-current), and only that one.
  function markTab(page) {
    pages.forEach((p, i) => {
      if (p === page) tabs[i].setAttribute("aria-current", "page");
      else tabs[i].removeAttribute("aria-current");
    });
  }

  // A tab was clicked (or the start page on load): load it in the frame.
  function open(page) {
    current = page;
    shownPath = page.path;
    markTab(page);
    showAddress(page.path);
    if (siteBase) pageChanging();
    if (siteBase) frame.src = siteUrl(page.path);
    // Still announced without a site, so the toolkit can show the page source
    emit("pageOpened", { pageId: page.id, path: page.path });
  }

  // The page moved without a tab being clicked: follow it
  function followed(path) {
    if (typeof path !== "string" || !path.startsWith("/") || path === shownPath) return;
    shownPath = path;
    // The page id only when the address is that page (same path, same query
    // in any order). Any other address (a query the case doesn't list, an
    // unlisted page) goes to the source tab by address, so the server picks
    // the page the same way the case site did.
    const { page, exact } = matchPage(pages, path);
    current = page;
    markTab(current); // the nearest listed page keeps its tab lit
    showAddress(path);
    emit("pageOpened", { pageId: exact?.id ?? null, path });
  }

  function showAddress(path) {
    if (reader) reader.show(addressFor(path));
    else address.textContent = addressFor(path);
  }

  // The full address on the sites origin for a case path
  function siteUrl(path) {
    // Drop the path's leading "/" and make sure the base ends in one, so the path
    // is added under /r/<siteKey>/ instead of replacing it.
    return new URL(path.replace(/^\//, ""), `${siteBase.replace(/\/$/, "")}/`).href;
  }

  // ---------- URL reader ----------

  function urlReaderParts() {
    const input = el("input", {
      class: "cc-browser__url play-url__field",
      id: "play-url-field",
      type: "text",
      inputmode: "url",
      autocomplete: "off",
      autocapitalize: "off",
      autocorrect: "off",
      spellcheck: "false",
      "aria-describedby": "play-url-message",
      onKeydown: (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        reset();
      },
      onInput: () => setError(null),
    });
    const message = el("p", { class: "play-url__message", id: "play-url-message", role: "status" });
    const form = el("form", {
      class: "play-url__form",
      "aria-label": "Address bar",
      onSubmit: (event) => {
        event.preventDefault();
        go(input.value);
      },
    },
      el("label", { class: "play-url__label", for: "play-url-field" }, "Page address"),
      input,
      el("button", { class: "cc-btn cc-btn--on-light play-url__go", type: "submit" }, "Go"),
    );
    if (!siteBase) message.textContent = "The case website isn't available, so pages won't load here.";

    let shown = "";
    function show(text) {
      shown = text;
      input.value = text;
      setError(null);
    }
    function reset() {
      input.value = shown;
      setError(null);
    }
    function setError(text) {
      if (text) {
        input.setAttribute("aria-invalid", "true");
        message.textContent = text;
      } else {
        input.removeAttribute("aria-invalid");
        message.textContent = siteBase ? "" : "The case website isn't available, so pages won't load here.";
      }
    }
    return { form, input, message, show, setError };
  }

  // The player pressed Enter or Go: open the typed address if it is on this site
  function go(typed) {
    const result = readAddress(typed);
    if (result.error) {
      reader.setError(result.error);
      return;
    }
    const { path } = result;
    if (path === shownPath) {
      reader.show(addressFor(path)); // tidy what they typed; the page is already open
      return;
    }
    if (siteBase) pageChanging();
    // Same path as a page that moved by itself: tabs, address bar and pageOpened
    // follow now, and the reporter's "ready" for this path then changes nothing.
    followed(path);
    if (siteBase) frame.src = siteUrl(result.href);
  }

  // Turns what the player typed into a case path ("/dashboard?creator=kj"), or
  // says in plain words why it can't be opened. Only paths on this run's site.
  function readAddress(typed) {
    const outside = "That address isn't on this case website. Type a path that starts with /, like /about.";
    let text = String(typed ?? "").trim();
    if (!text) return { error: "Type a path that starts with /, like /about." };

    const host = siteHost();
    if (host) {
      const lower = text.toLowerCase();
      for (const prefix of [`http://${host}`, `https://${host}`, host]) {
        // Pasted the full address? Strip the host when what follows it is a path, a
        // query, a fragment or nothing, so "localhost:3001x" isn't mistaken for it.
        if (lower.startsWith(prefix.toLowerCase()) && /^[/?#]|^$/.test(text.slice(prefix.length))) {
          text = text.slice(prefix.length) || "/";
          break;
        }
      }
    }
    if (text.startsWith("?") || text.startsWith("#")) text = `/${text}`;
    // "//x" and "/\x" mean another host to a browser; anything else must be a path
    if (!text.startsWith("/") || /^\/[/\\]/.test(text)) return { error: outside };

    // Resolve against the run's site, so "/../" can't climb out of it
    const base = siteBase ? siteBase.replace(/\/$/, "") : "http://case.invalid";
    let url;
    try {
      url = new URL(text.slice(1), `${base}/`);
    } catch {
      return { error: outside };
    }
    const root = new URL(`${base}/`);
    // Still on the sites origin and still under /r/<siteKey>/ after resolving.
    if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return { error: outside };
    const path = `/${url.pathname.slice(root.pathname.length)}${url.search}`;
    return { path, href: `${path}${url.hash}` };
  }

  function siteHost() {
    try {
      return siteBase ? new URL(siteBase).host : null;
    } catch {
      return null;
    }
  }

  // reporter.js reports the page's path on each load (ready) and on in-page
  // address changes such as history.pushState (navigated).
  onReporter("ready", ({ path }) => followed(path));
  onReporter("navigated", ({ path }) => followed(path));

  // What the address bar shows: the case site's host and the page's path
  // (e.g. localhost:3001/post/482), without the run's private site key.
  function addressFor(path) {
    if (!siteBase) return path;
    try {
      return `${new URL(siteBase).host}${path}`;
    } catch {
      return path;
    }
  }

  if (current) open(current);
}
