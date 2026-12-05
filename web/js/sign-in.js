// Sign-in page entry. Asks the server who is signed in: a signed-out player
// gets the account form, a signed-in one sees who they are with a way on and
// a way to sign out. After signing in, the player goes to ?next (a path on
// this site) or the case picker.
//
// Opened as /sign-in.html, /sign-in.html?mode=register or
// /sign-in.html?next=/play.html%3Frun%3Dr_8f3k2q. With ?fake the default
// answer is "signed in"; use ?fake=me.get.signedOut to see the form.
// Loaded by web/pages/sign-in.html. lib/sign-in.js builds the links that bring
// players here from other pages.

import { getMe, logout } from "/js/lib/api.js";
import { el, clear, $ } from "/js/lib/dom.js";
import { once } from "/js/lib/events.js";

import { mount as mountAccountForm } from "/js/pieces/account-form.js";

const params = new URLSearchParams(location.search);
const main = $("#account-main");
const nextHref = keepFake(safeNext(params.get("next")) ?? "/cases.html");

for (const link of document.querySelectorAll('a[href="/"]')) link.href = keepFake("/");

load();

// Ask the server who is signed in and show the matching view. Also the Try
// again button's handler.
async function load() {
  clear(main).append(
    el("p", { class: "account-loading cc-eyebrow", role: "status" }, "Checking your account…"),
  );

  let me;
  try {
    me = await getMe();
  } catch (error) {
    if (error.code === "signedOut") {
      showForm();
      return;
    }
    showProblem(`Couldn't check your account. ${error.message}`);
    return;
  }
  showSignedIn(me.player);
}

// The account form announces signedIn when register or login works; then the
// player moves on to nextHref.
function showForm() {
  const slot = el("div", { dataset: { piece: "account-form" } });
  clear(main).append(slot);
  once("signedIn", () => location.assign(nextHref));
  mountAccountForm(slot, { mode: params.get("mode") === "register" ? "register" : "signIn" });
}

// Signed in already: say who, with Carry on and Sign out.
function showSignedIn(player) {
  const message = el("p", { class: "account-message", role: "alert", tabindex: "-1" });
  const signOut = el("button", { class: "cc-btn", type: "button", onClick: doSignOut }, "Sign out");

  clear(main).append(
    el("section", { class: "cc-panel cc-panel--focus account-panel", "aria-labelledby": "account-title" },
      el("span", { class: "cc-eyebrow" }, "Signed in"),
      el("h1", { class: "cc-title", id: "account-title" }, "You're signed in."),
      el("p", { class: "account-who" }, "Detective ", el("strong", {}, player?.displayName ?? ""), "."),
      message,
      el("div", { class: "account-actions" },
        el("a", { class: "cc-btn cc-btn--primary", href: nextHref }, "Carry on →"),
        signOut,
      ),
    ),
  );

  async function doSignOut() {
    signOut.disabled = true;
    message.textContent = "";
    try {
      await logout();
    } catch (error) {
      signOut.disabled = false;
      message.textContent = `Couldn't sign you out. ${error.message}`;
      signOut.focus();
      return;
    }
    showForm();
  }
}

function showProblem(text) {
  clear(main).append(
    el("section", { class: "cc-panel account-panel", role: "alert" },
      el("h1", { class: "cc-title" }, "Accounts unavailable."),
      el("p", {}, text),
      el("div", { class: "account-actions" },
        el("button", { class: "cc-btn", type: "button", onClick: load }, "↻ Try again"),
      ),
    ),
  );
}

// Only a path on this site: "/play.html?run=…" yes, "//evil.example" or
// "https://…" no, so a link can't send the player somewhere else after sign-in.
function safeNext(value) {
  // "//host" and "/\host" are both read by browsers as another site's address
  // (protocol-relative), so they are refused before the URL check below.
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return null;
  try {
    const url = new URL(value, location.origin);
    return url.origin === location.origin ? url.pathname + url.search + url.hash : null;
  } catch {
    return null;
  }
}

// While building on fixtures (?fake or ?fake=outcomes), carry the same
// parameter to the next page so it fakes too.
function keepFake(href) {
  if (!params.has("fake")) return href;
  const url = new URL(href, location.origin);
  url.searchParams.delete("fake");
  const fake = params.get("fake");
  const rest = url.searchParams.toString();
  const fakePart = fake ? `fake=${encodeURIComponent(fake)}` : "fake";
  return `${url.pathname}?${rest ? `${rest}&` : ""}${fakePart}${url.hash}`;
}
