// The sign-in and create-account form. Two pills switch between the modes;
// the fields are checked here first (the server's own limits: a name of 1 to
// 40 characters, a valid email, a password of 8 characters to 72 bytes) so the
// player gets plain words before anything is sent. On success it announces
// signedIn { player } and the page decides where to go next.
// Mounted by sign-in.js. The server checks everything again
// (server/api/auth.js); these checks are only for friendlier messages.

import { el, clear } from "/js/lib/dom.js";
import { emit } from "/js/lib/events.js";
import { login, register } from "/js/lib/api.js";

// Copies of the server's limits in server/api/auth.js: keep them in step.
const NAME_MAX = 40;
const PASSWORD_MIN = 8;
const PASSWORD_MAX_BYTES = 72;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const MODES = {
  signIn: { title: "Sign in.", submit: "Sign in →", busy: "Signing in…" },
  register: { title: "Create an account.", submit: "Create account →", busy: "Creating your account…" },
};

export function mount(root, { mode: startMode = "signIn" } = {}) {
  let mode = MODES[startMode] ? startMode : "signIn";
  let busy = false;

  const pills = Object.fromEntries(
    Object.keys(MODES).map((key) => [key, el("button", {
      class: "cc-pill",
      type: "button",
      onClick: () => switchMode(key),
    }, key === "signIn" ? "Sign in" : "Create an account")]),
  );

  const title = el("h1", { class: "cc-title", id: "account-title" });
  const nameField = field({ id: "account-name", label: "Detective name", type: "text", autocomplete: "nickname", maxlength: NAME_MAX });
  const emailField = field({ id: "account-email", label: "Email", type: "email", autocomplete: "email" });
  const passwordField = field({ id: "account-password", label: "Password", type: "password" });
  const passwordHint = el("p", { class: "account-hint", id: "account-password-hint" }, `At least ${PASSWORD_MIN} characters.`);
  const message = el("p", { class: "account-message", role: "alert", tabindex: "-1" });
  const switchButton = el("button", { class: "cc-link account-switch", type: "button", hidden: true, onClick: () => switchMode("signIn", true) }, "Sign in instead");
  const submit = el("button", { class: "cc-btn cc-btn--primary", type: "submit" });

  const form = el("form", { class: "account-form", novalidate: true, "aria-labelledby": "account-title", onSubmit: send },
    nameField.wrap,
    emailField.wrap,
    passwordField.wrap,
    passwordHint,
    el("div", { class: "account-message-row" }, message, switchButton),
    el("div", { class: "account-actions" }, submit),
  );

  clear(root).append(
    el("section", { class: "cc-panel cc-panel--focus account-panel" },
      el("div", { class: "account-modes", role: "group", "aria-label": "Account" }, Object.values(pills)),
      title,
      form,
    ),
  );

  // Show the current mode: title, pills, which fields and hints appear, and
  // the password manager hint (new-password vs current-password).
  function draw() {
    const copy = MODES[mode];
    title.textContent = copy.title;
    for (const [key, pill] of Object.entries(pills)) pill.setAttribute("aria-pressed", String(key === mode));
    nameField.wrap.hidden = mode !== "register";
    passwordHint.hidden = mode !== "register";
    passwordField.input.setAttribute("autocomplete", mode === "register" ? "new-password" : "current-password");
    passwordField.input.toggleAttribute("aria-describedby", false);
    if (mode === "register") passwordField.input.setAttribute("aria-describedby", "account-password-hint");
    submit.textContent = busy ? copy.busy : copy.submit;
    submit.disabled = busy;
    for (const pill of Object.values(pills)) pill.disabled = busy;
  }

  // Change between sign in and create account, clearing old errors.
  function switchMode(key, focusEmail = false) {
    if (busy || !MODES[key]) return;
    mode = key;
    say("");
    switchButton.hidden = true;
    for (const f of [nameField, emailField, passwordField]) f.setError("");
    draw();
    if (focusEmail) emailField.input.focus();
  }

  // Submit: check the fields, then call register or login.
  async function send(event) {
    event.preventDefault();
    if (busy) return;

    const displayName = nameField.input.value.trim();
    const email = emailField.input.value.trim();
    const password = passwordField.input.value;

    // Check every field, then focus the first one that needs fixing
    const problems = [
      mode === "register" ? [nameField, checkName(displayName)] : [nameField, ""],
      [emailField, checkEmail(email)],
      [passwordField, mode === "register" ? checkNewPassword(password) : (password ? "" : "Enter your password.")],
    ];
    for (const [f, problem] of problems) f.setError(problem);
    const first = problems.find(([, problem]) => problem);
    if (first) {
      say("");
      first[0].input.focus();
      return;
    }

    busy = true;
    say("");
    switchButton.hidden = true;
    const hadFocus = document.activeElement === submit;
    draw();
    try {
      const { player } = mode === "register"
        ? await register({ displayName, email, password })
        : await login({ email, password });
      emit("signedIn", { player });
    } catch (error) {
      busy = false;
      draw();
      showError(error);
      if (hadFocus) message.focus();
    }
  }

  // Words for each error code the auth routes send.
  function showError(error) {
    if (error.code === "badLogin") {
      say("That email and password don't match an account. Check them and try again.");
      passwordField.input.value = "";
    } else if (error.code === "emailTaken") {
      say("There's already an account with that email.");
      switchButton.hidden = false;
    } else if (error.code === "badBody") {
      // The fields were checked above, so this is the server's stricter rule
      say(`The server didn't accept that: ${error.message}`);
    } else {
      say(`${mode === "register" ? "Couldn't create your account." : "Couldn't sign you in."} ${error.message}`);
    }
  }

  function say(text) {
    message.textContent = text;
  }

  draw();
  (mode === "register" ? nameField : emailField).input.focus();
}

// One labelled input with its own error line, linked for screen readers
function field({ id, label, ...attributes }) {
  const errorId = `${id}-error`;
  const input = el("input", { class: "account-input", id, name: id, required: true, spellcheck: "false", ...attributes });
  const error = el("p", { class: "account-field-error", id: errorId });
  const wrap = el("div", { class: "account-field" },
    el("label", { class: "cc-eyebrow account-label", for: id }, label),
    input,
    error,
  );
  return {
    wrap,
    input,
    setError(text) {
      error.textContent = text;
      if (text) {
        input.setAttribute("aria-invalid", "true");
        input.setAttribute("aria-errormessage", errorId);
      } else {
        input.removeAttribute("aria-invalid");
        input.removeAttribute("aria-errormessage");
      }
    },
  };
}

function checkName(name) {
  if (!name) return "Pick a detective name.";
  if (name.length > NAME_MAX) return `Keep it to ${NAME_MAX} characters or fewer.`;
  return "";
}

function checkEmail(email) {
  if (!email) return "Enter your email.";
  if (!EMAIL_PATTERN.test(email)) return "That doesn't look like an email address.";
  return "";
}

function checkNewPassword(password) {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  // Byte length, as bcrypt counts bytes (see server/api/auth.js).
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) return "That password is too long. Try a shorter one.";
  return "";
}
