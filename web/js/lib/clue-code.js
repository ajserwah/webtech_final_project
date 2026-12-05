// Clue codes: finding one in a bit of text, and the plain words for what the
// server said about it. Shared by the Toolkit (a selected line, element or
// cookie) and the Notebook's hard-mode paste box. No DOM and no imports, so
// node:test can run it (see clue-code.test.mjs).

// A clue's proof is an 8-character token disguised in the line (a ref=, an
// entry ID). Decoys look the same; only the server can tell them apart.
// Tokens use only 2-9 and capital letters without I, L and O (the server's
// alphabet), so lowercase runs like "22height" in a data: URL never count.
// Prefers a run with a digit in it; a token can be all letters, though.
export function findToken(text) {
  // Eight characters from the token alphabet ([2-9A-HJKMNP-Z] is 2-9 and A-Z
  // without I, L and O), not touching another letter or digit on either side
  // (the lookbehind and lookahead), so it must be a whole word.
  const candidates = String(text ?? "").match(/(?<![A-Za-z0-9])[2-9A-HJKMNP-Z]{8}(?![A-Za-z0-9])/g) ?? [];
  return candidates.find((word) => /[0-9]/.test(word)) ?? candidates[0] ?? null;
}

// What the paste box sends for what the player pasted: the code-shaped word
// if there is one (so a whole pasted line or attribute works), otherwise the
// trimmed text as typed (the server ignores case and decides). null when
// there's nothing to send.
export function codeFromPaste(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return null;
  return findToken(trimmed) ?? trimmed;
}

// "30 seconds", "1 minute", "2 minutes"; null without a usable number.
export function waitWords(seconds) {
  const s = Math.ceil(Number(seconds));
  if (!Number.isFinite(s) || s <= 0) return null;
  if (s < 60) return s === 1 ? "1 second" : `${s} seconds`;
  // Round up: 61 seconds is "2 minutes", never less than the real wait.
  const m = Math.ceil(s / 60);
  return m === 1 ? "1 minute" : `${m} minutes`;
}

// The line under the paste box after a code is accepted. alreadyFound: the
// clue was in the notebook before this paste.
export function pasteSavedMessage(clueId, alreadyFound) {
  return alreadyFound
    ? `Already found: clue ${clueId} is in your notebook.`
    : `Clue ${clueId} saved to your notebook.`;
}

// The line under the paste box when the server refuses a code (an ApiError:
// code, message, and retryAfter in seconds when the server sent Retry-After).
export function pasteErrorMessage(error) {
  switch (error?.code) {
    case "notEvidence":
      return "That is not evidence.";
    case "rateLimited": {
      const wait = waitWords(error.retryAfter);
      return wait
        ? `Too many tries in a row. Wait ${wait}, then try again.`
        : "Too many tries in a row. Wait a minute, then try again.";
    }
    case "runClosed":
      return "This case is closed. Start a new run to keep playing.";
    case "network":
      return "Can't reach the server. Check your connection and try again.";
    default:
      return `Couldn't check that code. ${error?.message ?? "Try again."}`;
  }
}
