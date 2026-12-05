// Tests for suspect-colour.js: every suspect gets one of the four defined
// colours, and a fifth goes round again.
// .mjs because the frontend is ES modules and the repo's package.json isn't.
import test from "node:test";
import assert from "node:assert";
import { suspectColour, suspectClass } from "./suspect-colour.js";

test("the first four suspects get colours 1 to 4", () => {
  assert.deepStrictEqual([0, 1, 2, 3].map(suspectColour), [1, 2, 3, 4]);
});

test("a fifth suspect goes round again to colour 1", () => {
  assert.strictEqual(suspectColour(4), 1);
  assert.strictEqual(suspectColour(5), 2);
});

test("colour 1 needs no modifier class; 2 to 4 get cc-suspect--N", () => {
  assert.deepStrictEqual([0, 1, 2, 3, 4].map(suspectClass), ["", "cc-suspect--2", "cc-suspect--3", "cc-suspect--4", ""]);
});
