// Timed-mode clock in the play-screen header: time since the run started
// against the case's target ("12:04 / 20:00"). Only a display: the server
// times the run and decides the bonus. Shown only when the run has a
// targetMinutes; story and hard runs (and servers without the field) get
// nothing.
//
// Screen readers aren't told every tick: the ticking text has no live
// region. One polite announcement is made when the clock passes the target
// during play. Going over never ends the case, so the wording stays calm.
//
// Stops when the case closes: on a correct accusationMade, or straight away
// for a run loaded as closed (frozen at closedAt).
// Mounted by play.js into the header. startedAt comes from the server, but the
// ticking uses this computer's clock, so a computer whose clock is off shows a
// slightly different time than the server will score. The score uses the
// server's times only (server/api/accusation.js).

import { el, clear } from "/js/lib/dom.js";
import { on } from "/js/lib/events.js";

export function mount(root, { run }) {
  const targetMinutes = Number(run.targetMinutes);
  const startedAt = Date.parse(run.startedAt);
  const closedAt = run.closedAt ? Date.parse(run.closedAt) : NaN;
  const closed = run.status === "closed";

  // No clock unless the run is timed and we know when it started. A closed
  // run we can't freeze at the right time shows no clock rather than a wrong one.
  // targetMinutes is null for untimed runs, and Number(null) is 0, so "> 0"
  // catches both missing and untimed.
  if (!(targetMinutes > 0) || Number.isNaN(startedAt) || (closed && Number.isNaN(closedAt))) {
    root.hidden = true;
    return;
  }

  const targetMs = targetMinutes * 60_000;
  const target = formatDuration(targetMs);

  const label = el("span", { class: "play-clock__label" }, "TIME");
  const elapsedText = el("span", { class: "play-clock__elapsed" });
  const clock = el("div", { class: "cc-counter play-clock" },
    label,
    el("span", { class: "play-clock__time" },
      elapsedText,
      // The hidden spans give screen readers "12:04 elapsed of a 20:00 target"
      // while sighted players see "12:04 / 20:00".
      el("span", { class: "play-clock__hidden" }, " elapsed of a "),
      el("span", { "aria-hidden": "true" }, " / "),
      target,
      el("span", { class: "play-clock__hidden" }, " target"),
    ),
  );
  const note = el("span", { class: "play-clock__note" });
  // The one announcement: filled once, when the target is passed during play
  const announcer = el("span", { class: "play-clock__hidden", role: "status" });

  clear(root).append(el("div", { class: "play-clock-wrap" }, clock, note, announcer));
  root.hidden = false;

  let timer = null;
  let wasOver = null; // null until the first draw, so loading over target doesn't announce

  function draw(now) {
    const elapsed = Math.max(0, now - startedAt);
    const over = elapsed >= targetMs;
    elapsedText.textContent = formatDuration(elapsed);
    clock.classList.toggle("play-clock--over", over);
    note.textContent = over ? "Over target — no time bonus" : "";
    if (over && wasOver === false) {
      announcer.textContent = `Passed the ${targetMinutes} minute target. No time bonus now, but the case stays open.`;
    }
    wasOver = over;
  }

  // Freeze the clock at a time and relabel it.
  function stop(at) {
    if (timer !== null) clearInterval(timer);
    timer = null;
    draw(at);
    label.textContent = "TIME TAKEN";
    clock.classList.add("play-clock--stopped");
  }

  if (closed) {
    stop(closedAt);
    return;
  }

  draw(Date.now());
  timer = setInterval(() => draw(Date.now()), 1000);

  on("accusationMade", ({ result }) => {
    if (result === "correct" && timer !== null) stop(Date.now());
  });
}

// 754000 → "12:34"; over an hour → "1:02:34"
function formatDuration(ms) {
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const two = (n) => String(n).padStart(2, "0");
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${two(minutes)}:${two(seconds)}`;
}
