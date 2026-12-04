// Tests for clue-code.js, the pure part of saving a clue: what the Toolkit and
// the hard-mode paste box send, and the words for what the server says back.
// .mjs because the frontend is ES modules and the repo's package.json isn't.
import test from "node:test";
import assert from "node:assert";
import { findToken, codeFromPaste, waitWords, pasteSavedMessage, pasteErrorMessage } from "./clue-code.js";

// --- findToken (moved from toolkit.js; behaviour unchanged) ---

test("findToken picks the 8-character code out of a line", () => {
  assert.strictEqual(findToken('<a href="/post/482?ref=Q7M2X9KD">'), "Q7M2X9KD");
});

test("findToken prefers a code with a digit over an all-letter word", () => {
  assert.strictEqual(findToken("ABCDEFGH then K3M4N5P6"), "K3M4N5P6");
  assert.strictEqual(findToken("only ABCDEFGH here"), "ABCDEFGH");
});

test("findToken ignores lowercase runs, letters outside the alphabet and longer words", () => {
  assert.strictEqual(findToken("data:image/svg+xml,%22height%22"), null);
  assert.strictEqual(findToken("q7m2x9kd"), null);
  assert.strictEqual(findToken("Q7M2X9KI"), null); // I is not in the alphabet
  assert.strictEqual(findToken("Q7M2X9KDZ"), null); // nine characters
  assert.strictEqual(findToken(""), null);
});

// --- codeFromPaste ---

test("a pasted code is trimmed", () => {
  assert.strictEqual(codeFromPaste("  Q7M2X9KD \n"), "Q7M2X9KD");
});

test("a pasted line sends just the code in it", () => {
  assert.strictEqual(codeFromPaste('<!-- debug: entry ref=Q7M2X9KD by u7731 -->'), "Q7M2X9KD");
  assert.strictEqual(codeFromPaste("ch_entry=K3M4N5P6; path=/"), "K3M4N5P6");
});

test("text with no code-shaped word is sent trimmed, as typed, for the server to judge", () => {
  assert.strictEqual(codeFromPaste(" q7m2x9kd "), "q7m2x9kd");
  assert.strictEqual(codeFromPaste("the butler"), "the butler");
});

test("an empty or blank paste sends nothing", () => {
  assert.strictEqual(codeFromPaste(""), null);
  assert.strictEqual(codeFromPaste("   \n\t"), null);
  assert.strictEqual(codeFromPaste(undefined), null);
});

// --- Answers ---

test("a saved code names the clue, and says so when it was already found", () => {
  assert.strictEqual(pasteSavedMessage("C1", false), "Clue C1 saved to your notebook.");
  assert.strictEqual(pasteSavedMessage("C1", true), "Already found: clue C1 is in your notebook.");
});

test("notEvidence says it plainly", () => {
  assert.strictEqual(pasteErrorMessage({ code: "notEvidence", message: "x" }), "That is not evidence.");
});

test("rateLimited uses Retry-After when the server sent it", () => {
  assert.strictEqual(
    pasteErrorMessage({ code: "rateLimited", retryAfter: 42 }),
    "Too many tries in a row. Wait 42 seconds, then try again.",
  );
  assert.strictEqual(
    pasteErrorMessage({ code: "rateLimited", retryAfter: 61 }),
    "Too many tries in a row. Wait 2 minutes, then try again.",
  );
});

test("rateLimited without Retry-After asks for a minute", () => {
  assert.strictEqual(
    pasteErrorMessage({ code: "rateLimited", retryAfter: null }),
    "Too many tries in a row. Wait a minute, then try again.",
  );
});

test("runClosed and network errors get their own words; anything else keeps the server's", () => {
  assert.match(pasteErrorMessage({ code: "runClosed" }), /This case is closed/);
  assert.match(pasteErrorMessage({ code: "network" }), /Can't reach the server/);
  assert.strictEqual(
    pasteErrorMessage({ code: "badBody", message: "token must be a string." }),
    "Couldn't check that code. token must be a string.",
  );
});

test("waitWords", () => {
  assert.strictEqual(waitWords(1), "1 second");
  assert.strictEqual(waitWords(59.2), "1 minute");
  assert.strictEqual(waitWords(60), "1 minute");
  assert.strictEqual(waitWords(0), null);
  assert.strictEqual(waitWords("soon"), null);
  assert.strictEqual(waitWords(null), null);
});
