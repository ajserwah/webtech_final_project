// Home screen entry. The hero and the "Pick a case" link are plain HTML, so
// the page works before this runs; this file mounts the pieces and keeps
// ?fake on every link out of the page.
// Loaded by web/pages/index.html. Each piece mounts into an element marked
// data-piece="..." in that page. The same keepFake helper is copied into each
// page's entry file (cases.js, case.js, sign-in.js) rather than shared.

import { $ } from "/js/lib/dom.js";

import { mount as mountPixelScene } from "/js/pieces/pixel-scene.js";
import { mount as mountHomeAma } from "/js/pieces/home-ama.js";
import { mount as mountAccountStatus } from "/js/pieces/account-status.js";

const params = new URLSearchParams(location.search);

// Links out of the page (the wordmark and "Pick a case") keep ?fake
for (const link of document.querySelectorAll('a[href="/"], a[href="/cases.html"]')) {
  link.href = keepFake(link.getAttribute("href"));
}

mountAccountStatus($('[data-piece="account"]'));
mountHomeAma($('[data-piece="home-ama"]'));
mountPixelScene($('[data-piece="pixel-scene"]'), { layer: "case-1" });

// While faking (?fake or ?fake=<outcomes>), keep the same parameter on a
// link so the next screen fakes too. Outside fake mode the href is unchanged.
function keepFake(href) {
  const fake = params.get("fake");
  if (fake === null) return href;
  const url = new URL(href, location.origin);
  // A bare ?fake stays bare; ?fake=a,b keeps its outcome list.
  const flag = fake ? `fake=${encodeURIComponent(fake)}` : "fake";
  return `${url.pathname}${url.search ? `${url.search}&` : "?"}${flag}${url.hash}`;
}
