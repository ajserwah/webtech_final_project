// Who is signed in, for a page header: "Detective Kofi Mensah · Account" when
// signed in, a "Sign in" link when not. The home page works either way, so
// nothing here sends the player anywhere; if the check fails the slot stays
// empty rather than showing an error in the header.
// Mounted by home.js into data-piece="account".

import { el, clear } from "/js/lib/dom.js";
import { getMe } from "/js/lib/api.js";
import { isSignedOut, signInHref } from "/js/lib/sign-in.js";

// Every piece exports mount(root, context): draw into root, using what the
// page's entry file passes in. Pieces never import each other.
export async function mount(root) {
  clear(root);
  let me;
  try {
    me = await getMe();
  } catch (error) {
    if (isSignedOut(error)) {
      root.append(el("a", { class: "cc-btn", href: signInHref() }, "Sign in →"));
    }
    return;
  }
  root.append(
    el("span", { class: "home-account__name" }, "Detective ", el("strong", {}, me.player?.displayName ?? "")),
    // The sign-in page shows who is signed in and has Sign out
    el("a", { class: "cc-link", href: signInHref() }, "Account"),
  );
}
