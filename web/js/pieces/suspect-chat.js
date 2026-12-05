// Suspect chat: pick a suspect, ask them questions, read their replies.
//
//   import { mount } from "/js/pieces/suspect-chat.js";
//   mount(document.querySelector("#chat"), { runId, suspects, closed });
//
// closed (optional) says the run is already closed. The piece also closes
// itself when it hears accusationMade with a correct result, as the hint
// button and toolkit do: the conversation stays readable, asking stops.
//
// suspects is case.json's list in script order; that order sets each
// suspect's colour (lib/suspect-colour.js). The conversation lives on the
// server: picking a suspect fetches it with api.chatHistory, and nothing is
// kept in storage. Replies are untrusted text and only ever go in through
// el(), never innerHTML.
// Mounted by play.js in every mode, and by the development page dev-chat.js.
// The server side is server/api/chat.js: an AI plays each suspect from their
// persona, and the whole case allows a fixed number of questions.

import * as api from "/js/lib/api.js";
import { el, clear } from "/js/lib/dom.js";
import { on } from "/js/lib/events.js";
import { suspectClass, suspectColour } from "/js/lib/suspect-colour.js";

const MAX_LENGTH = 500; // see fixtures/README.md: longer is badBody

// Errors that stop every conversation in this run, not just one suspect's.
const RUN_STOPPED = new Set(["runClosed", "signedOut", "noRun"]);
// Errors where asking the same question again can't work.
const NO_RETRY = new Set([...RUN_STOPPED, "noPersona", "noSuspect", "noMessagesLeft", "badBody"]);

let mounted = 0; // keeps element ids unique if the piece is mounted twice

// Shown once the case is closed: the same words as the server's runClosed.
const CLOSED = { code: "runClosed", message: "This case is closed. Start a new run to keep playing." };

export function mount(element, { runId, suspects, closed = false }) {
  const uid = `chat-${++mounted}`;
  const chats = new Map(); // suspect id -> that suspect's conversation (see chatFor)
  let current = suspects[0]?.id ?? null;
  let stopped = closed ? CLOSED : null; // the ApiError that ended the run for chat, if any
  let questionsLeft = null; // for the whole case, shared by every suspect; from the server

  // --- Elements -----------------------------------------------------------

  const left = el("p", { class: "cc-eyebrow chat__left" });

  const chips = suspects.map((suspect, index) =>
    el("button", {
      class: `cc-suspect ${suspectClass(index)}`,
      type: "button",
      "aria-pressed": "false",
      onClick: () => select(suspect.id),
    }, `${firstName(suspect)} · ${suspect.handle}`));

  const log = el("ol", { class: "chat__log", "aria-label": "Conversation" });
  const announcer = el("p", { class: "chat__sr", "aria-live": "polite" });
  const statusText = el("p");
  const retryButton = el("button", { class: "cc-btn", type: "button", hidden: true, onClick: () => retry?.() }, "Try again");
  const status = el("div", { class: "chat__status", role: "status" }, statusText, retryButton);
  let retry = null;

  const input = el("textarea", {
    id: `${uid}-input`,
    class: "chat__input",
    rows: 2,
    maxlength: MAX_LENGTH,
    onInput: () => { chatFor(current).draft = input.value; showCount(); },
    onKeydown: (event) => {
      // Enter asks, Shift+Enter starts a new line.
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        form.requestSubmit();
      }
    },
  });
  const count = el("span", { class: "chat__hint" });
  const askButton = el("button", { class: "cc-btn cc-btn--primary", type: "submit" });
  const form = el("form", { class: "chat__form", onSubmit: submit },
    el("label", { class: "cc-eyebrow", for: `${uid}-input` }, "Your question"),
    input,
    el("div", { class: "chat__actions" },
      el("span", { class: "chat__hint" }, "Enter asks. Shift+Enter starts a new line."),
      count,
      askButton));

  clear(element).append(
    el("section", { class: "cc-panel chat", "aria-labelledby": `${uid}-title` },
      el("div", { class: "chat__head" },
        el("h2", { class: "cc-title", id: `${uid}-title` }, "Question a suspect."),
        left),
      el("div", { class: "chat__suspects", role: "group", "aria-label": "Choose a suspect" }, chips),
      log,
      status,
      form,
      announcer));

  if (current) select(current);
  else setStatus("This case has no suspects to question.");

  on("accusationMade", ({ result }) => {
    if (result !== "correct" || stopped) return;
    stopped = CLOSED;
    if (current) render();
  });

  // --- State --------------------------------------------------------------

  // One conversation per suspect:
  //   state         "loading" | "ready" | "failed" (load failed) | "closed" (can't be chatted with)
  //   messages      [{ role: "player" | "suspect", text, pending? }], oldest first
  //   draft         what the player had typed, kept when they switch suspects
  //   sending       a question is waiting for its reply
  //   error         the last ApiError to show, and retry, what "Try again" does
  function chatFor(id) {
    if (!chats.has(id)) {
      chats.set(id, { state: "loading", messages: [], draft: "", sending: false, error: null, retry: null });
    }
    return chats.get(id);
  }

  // Switch to a suspect. Their conversation is fetched the first time only.
  function select(id) {
    const isNew = !chats.has(id);
    current = id;
    input.value = chatFor(id).draft;
    render();
    if (isNew) load(id);
  }

  // Fetch one suspect's conversation and the questions left. Draws only if
  // the player is still looking at that suspect when it arrives.
  async function load(id) {
    const chat = chatFor(id);
    Object.assign(chat, { state: "loading", error: null, retry: null });
    if (id === current) render();

    try {
      const { messages, messagesLeft } = await api.chatHistory(runId, id);
      Object.assign(chat, { state: "ready", messages });
      questionsLeft = messagesLeft;
    } catch (error) {
      if (RUN_STOPPED.has(error.code)) stopped = error;
      if (error.code === "noPersona" || error.code === "noSuspect") {
        Object.assign(chat, { state: "closed", error });
      } else {
        Object.assign(chat, { state: "failed", error, retry: () => load(id) });
      }
    }
    if (id === current) render();
  }

  function submit(event) {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || !canAsk(chatFor(current))) return;
    ask(current, text);
  }

  // Show the question at once (pending), then the reply when it comes. id is
  // kept so a reply still lands in the right conversation if the player
  // switches suspects while waiting.
  async function ask(id, text) {
    const chat = chatFor(id);
    const question = { role: "player", text, pending: true };
    chat.messages.push(question);
    Object.assign(chat, { sending: true, draft: "", error: null, retry: null });
    if (id === current) input.value = "";
    render();

    try {
      const { reply, messagesLeft } = await api.chat(runId, id, text);
      question.pending = false;
      chat.messages.push({ role: "suspect", text: reply });
      questionsLeft = messagesLeft;
      if (id === current) announcer.textContent = `${firstName(suspectById(id))}: ${reply}`;
    } catch (error) {
      // Nothing was counted, so take the question back and give the text back.
      chat.messages.splice(chat.messages.indexOf(question), 1);
      if (!chat.draft) {
        chat.draft = text;
        if (id === current) input.value = text;
      }
      if (RUN_STOPPED.has(error.code)) stopped = error;
      if (error.code === "noMessagesLeft") questionsLeft = 0;
      if (error.code === "noPersona" || error.code === "noSuspect") chat.state = "closed";
      chat.error = error;
      chat.retry = NO_RETRY.has(error.code) ? null : () => form.requestSubmit();
    }
    chat.sending = false;
    if (id === current) render();
  }

  // Asking is allowed only when the run is open, this conversation has loaded,
  // nothing is already on its way, and questions remain.
  function canAsk(chat) {
    return !stopped && chat.state === "ready" && !chat.sending && questionsLeft > 0;
  }

  // --- Drawing ------------------------------------------------------------

  // Redraw everything for the current suspect from the state above.
  function render() {
    const suspect = suspectById(current);
    const name = firstName(suspect);
    const chat = chatFor(current);

    chips.forEach((chip, index) => chip.setAttribute("aria-pressed", String(suspects[index].id === current)));
    left.textContent = chat.state === "ready" ? leftText(questionsLeft) : "";

    clear(log).append(...chat.messages.map((message) => line(message, suspect)));
    if (chat.state === "ready" && chat.messages.length === 0) {
      log.append(el("li", { class: "chat__note" }, `You haven't asked ${name} anything yet.`));
    }
    if (chat.sending) log.append(el("li", { class: "chat__note" }, `${name} is answering…`));
    log.hidden = chat.state !== "ready";
    log.scrollTop = log.scrollHeight;

    if (stopped) setStatus(stopped.message);
    else if (chat.error) setStatus(chat.error.message, chat.retry);
    else if (chat.state === "loading") setStatus(`Opening your conversation with ${name}…`);
    else if (chat.state === "ready" && questionsLeft === 0) {
      setStatus("You've used all your questions for this case. The evidence will have to do the rest.");
    } else setStatus("");

    form.hidden = chat.state === "closed";
    const blocked = !canAsk(chat);
    input.disabled = blocked && !chat.sending; // keep typing while a reply is on its way
    askButton.disabled = blocked;
    askButton.textContent = `Ask ${name} →`;
    showCount();
  }

  // One message bubble. data-colour gives a suspect's bubbles their colour.
  function line(message, suspect) {
    const fromSuspect = message.role === "suspect";
    return el("li", {
      class: `chat__msg chat__msg--${fromSuspect ? "suspect" : "player"}${message.pending ? " chat__msg--pending" : ""}`,
      dataset: fromSuspect ? { colour: String(colourOf(suspect)) } : undefined,
    },
      el("span", { class: "chat__who" }, fromSuspect ? firstName(suspect) : "You"),
      message.text);
  }

  // Only touch the live region when the words change, so they're read out once.
  function setStatus(message, onRetry = null) {
    if (statusText.textContent !== message) statusText.textContent = message;
    retry = onRetry;
    retryButton.hidden = !onRetry;
  }

  function showCount() {
    count.textContent = `${input.value.length}/${MAX_LENGTH}`;
  }

  function suspectById(id) {
    return suspects.find((suspect) => suspect.id === id);
  }

  function colourOf(suspect) {
    return suspectColour(suspects.indexOf(suspect));
  }
}

function firstName(suspect) {
  return suspect.name.split(" ")[0];
}

// The count is for the whole case: a question to anyone uses one up.
function leftText(count) {
  if (count === 0) return "No questions left";
  return count === 1 ? "1 question left" : `${count} questions left`;
}
