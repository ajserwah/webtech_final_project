// Tests for GET /api/health, with and without a database.
const test = require("node:test");
const assert = require("node:assert");
const { TEST_DB, startApp, client } = require("./app-for-tests");

test("GET /api/health is 200 { ok: true }", async (t) => {
  if (TEST_DB) t.after(() => require("../db/pool").getPool().end());
  const api = client(await startApp(t));
  const res = await api.call("GET", "/health");
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(res.body, { ok: true });
});
