// Tests for the request body validator.
const test = require("node:test");
const assert = require("node:assert");
const { validate } = require("./validate");
const { ApiError } = require("./errors");

const rules = { token: "string", mode: ["story", "timed", "hard"] };

// Asserts that fn throws a 400 badBody error whose message mentions the field.
function assertBadBody(fn, field) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof ApiError);
    assert.strictEqual(err.status, 400);
    assert.strictEqual(err.code, "badBody");
    assert.ok(err.message.startsWith(field), err.message);
    return true;
  });
}

test("accepts a valid body and returns it", () => {
  const body = { token: "abc", mode: "timed" };
  assert.strictEqual(validate(body, rules), body);
});

test("rejects a missing field", () => {
  assertBadBody(() => validate({ token: "abc" }, rules), "mode");
});

test("rejects an unknown field", () => {
  assertBadBody(() => validate({ token: "abc", mode: "story", admin: true }, rules), "admin");
});

test("rejects a value outside the allowed list", () => {
  assertBadBody(() => validate({ token: "abc", mode: "easy" }, rules), "mode");
});

test("rejects wrong types and empty strings", () => {
  assertBadBody(() => validate({ token: 42, mode: "story" }, rules), "token");
  assertBadBody(() => validate({ token: "  ", mode: "story" }, rules), "token");
  assertBadBody(() => validate({ level: "2" }, { level: "integer" }), "level");
  assertBadBody(() => validate({ level: 1.5 }, { level: "integer" }), "level");
  assertBadBody(() => validate({ on: "yes" }, { on: "boolean" }), "on");
  assertBadBody(() => validate({ n: "1" }, { n: "number" }), "n");
});

test("optional fields may be left out but are still checked", () => {
  assert.deepStrictEqual(validate({}, { note: "string?" }), {});
  assertBadBody(() => validate({ note: 5 }, { note: "string?" }), "note");
});

test("missing body counts as empty, non-object body is rejected", () => {
  assertBadBody(() => validate(undefined, rules), "token");
  assertBadBody(() => validate([], rules), "The request body");
});
