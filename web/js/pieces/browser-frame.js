// The fake browser holding the case site: one tab per page, the address bar,
// and the real page from the sites origin in an iframe. Everything inside the
// iframe is the case's own website and never uses the game's styles. The
// frame is connected to the reporter channel (lib/reporter.js) so the
// Toolkit can ask the live page what it holds.

import { el, clear } from "/js/lib/dom.js";
import { emit } from "/js/lib/events.js";
import { connect, pageChanging } from "/js/lib/reporter.js";

export function mount(root, { run, caseData }) {
  const pages = caseData.pages ?? [];
  const siteBase = run.siteBase;
  let current = pages.find((page) => page.id === caseData.startPage) ?? pages[0];

  const tabs = pages.map((page) =>
    el("button", { class: "cc-browser__tab", type: "button", onClick: () => open(page) }, page.title),
  );
  const address = el("span", { class: "cc-browser__url" });
  // Without a site origin or any pages there's nothing to load: say so in the frame
  const frame = siteBase && current
    ? el("iframe", {
        class: "play-frame__site",
        title: "Case website",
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
      el("div", { class: "cc-browser__bar" }, address),
      el("div", { class: "cc-browser__site" }, frame),
    ),
  );

  function open(page) {
    current = page;
    pages.forEach((p, i) => {
      if (p === page) tabs[i].setAttribute("aria-current", "page");
      else tabs[i].removeAttribute("aria-current");
    });
    address.textContent = addressFor(page);
    if (siteBase) pageChanging();
    if (siteBase) frame.src = new URL(page.path.replace(/^\//, ""), `${siteBase.replace(/\/$/, "")}/`).href;
    // Still announced without a site, so the toolkit can show the page source
    emit("pageOpened", { pageId: page.id });
  }

  // What the address bar shows: the case site's host and the page's path
  // (e.g. localhost:3001/post/482), without the run's private site key.
  function addressFor(page) {
    if (!siteBase) return page.path;
    try {
      return `${new URL(siteBase).host}${page.path}`;
    } catch {
      return page.path;
    }
  }

  if (current) open(current);
}
