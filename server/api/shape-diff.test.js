// Tests for shape-diff.js, the helper the contract tests rely on.
const test = require("node:test");
const assert = require("node:assert");
const { shapeDiff, typeOf } = require("./shape-diff");

test("typeOf names the six JSON types", () => {
  assert.deepStrictEqual(
    ["a", 1, true, null, {}, []].map(typeOf),
    ["string", "number", "boolean", "null", "object", "array"],
  );
});

test("same keys and types match, whatever the values", () => {
  const fixture = { player: { id: 42, displayName: "Kofi", email: "k@example.com" }, badges: [] };
  const response = { player: { email: "a@b.c", id: 7, displayName: "Ama" }, badges: [] };
  assert.deepStrictEqual(shapeDiff(response, fixture), []);
});

test("missing and extra keys are reported at every level", () => {
  const fixture = { player: { id: 1, email: "e" }, ok: true };
  const response = { player: { id: 1, name: "n" }, ok: true, extra: 1 };
  assert.deepStrictEqual(shapeDiff(response, fixture), [
    '(top level): response has extra key "extra"',
    'player: response is missing key "email"',
    'player: response has extra key "name"',
  ]);
});

test("a different type is reported with its path", () => {
  assert.deepStrictEqual(shapeDiff({ level: "1" }, { level: 1 }), ["level: fixture has number, response has string"]);
  assert.deepStrictEqual(shapeDiff({ a: [] }, { a: {} }), ["a: fixture has object, response has array"]);
  assert.deepStrictEqual(shapeDiff([], {}), ["(top level): fixture has object, response has array"]);
});

test("null against a value is a difference unless the path is nullable", () => {
  const nullable = { score: "number" };
  assert.deepStrictEqual(shapeDiff({ score: 90 }, { score: null }), ["score: fixture has null, response has number"]);
  assert.deepStrictEqual(shapeDiff({ score: 90 }, { score: null }, { nullable }), []);
  assert.deepStrictEqual(shapeDiff({ score: null }, { score: 90 }, { nullable }), []);
  assert.deepStrictEqual(shapeDiff({ score: null }, { score: null }, { nullable }), []);
  // Nullable allows null or the named type, nothing else, on either side.
  assert.deepStrictEqual(
    shapeDiff({ score: "90" }, { score: null }, { nullable }),
    ["score: expected null or number, response has string"],
  );
  assert.deepStrictEqual(
    shapeDiff({ score: null }, { score: "90" }, { nullable }),
    ["score: expected null or number, fixture has string"],
  );
});

test("a nullable object is still compared key by key when neither side is null", () => {
  const nullable = { lessonCard: "object" };
  assert.deepStrictEqual(shapeDiff({ lessonCard: null }, { lessonCard: { title: "t" } }, { nullable }), []);
  assert.deepStrictEqual(
    shapeDiff({ lessonCard: { name: "t" } }, { lessonCard: { title: "t" } }, { nullable }),
    ['lessonCard: response is missing key "title"', 'lessonCard: response has extra key "name"'],
  );
});

test("every response array item is compared with the fixture's first item", () => {
  const fixture = { cases: [{ id: "case-1", title: "T" }, { id: "case-2", title: null }] };
  const ok = { cases: [{ id: "a", title: "A" }, { id: "b", title: "B" }] };
  assert.deepStrictEqual(shapeDiff(ok, fixture), []);

  const locked = { cases: [{ id: "a", title: "A" }, { id: "b", title: null }] };
  assert.deepStrictEqual(shapeDiff(locked, fixture), ["cases[].title: fixture has string, response has null"]);
  assert.deepStrictEqual(shapeDiff(locked, fixture, { nullable: { "cases[].title": "string" } }), []);

  // The same problem in several items is reported once.
  const bad = { cases: [{ id: "a" }, { id: "b" }] };
  assert.deepStrictEqual(shapeDiff(bad, fixture), ['cases[]: response is missing key "title"']);
});

test("arrays of arrays and of primitives use the same rule", () => {
  assert.deepStrictEqual(shapeDiff({ parts: ["x", "y"] }, { parts: ["a"] }), []);
  assert.deepStrictEqual(shapeDiff({ parts: ["x", 2] }, { parts: ["a"] }), ["parts[]: fixture has string, response has number"]);
  assert.deepStrictEqual(shapeDiff([[{ a: 1 }]], [[{ a: 2 }]]), []);
  assert.deepStrictEqual(shapeDiff([[{ b: 1 }]], [[{ a: 2 }]]), [
    '[][]: response is missing key "a"',
    '[][]: response has extra key "b"',
  ]);
});

test("empty arrays: both empty match, one empty is a difference unless allowed", () => {
  assert.deepStrictEqual(shapeDiff({ badges: [] }, { badges: [] }), []);
  assert.deepStrictEqual(
    shapeDiff({ notes: [] }, { notes: ["Online harassment"] }),
    ["notes: can't compare items, fixture has 1, response has 0"],
  );
  assert.deepStrictEqual(
    shapeDiff({ notes: ["x"] }, { notes: [] }),
    ["notes: can't compare items, fixture has 0, response has 1"],
  );
  assert.deepStrictEqual(shapeDiff({ notes: [] }, { notes: ["x"] }, { emptyArrays: ["notes"] }), []);
});
