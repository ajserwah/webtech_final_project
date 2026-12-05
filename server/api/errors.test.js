// Tests for the JSON error shape: unknown routes, bad JSON, and that a crash
// never leaks a stack trace.
const test = require("node:test");
const assert = require("node:assert");
const express = require("express");
const api = require("./index");
const { ApiError, errorHandler } = require("./errors");

// Starts the app on a free port and returns its base URL.
async function start(t, app) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  t.after(() => server.close());
  return "http://127.0.0.1:" + server.address().port;
}

test("unknown /api route returns 404 in the error shape", async (t) => {
  const app = express();
  app.use("/api", api);
  const base = await start(t, app);

  const res = await fetch(base + "/api/nope");
  assert.strictEqual(res.status, 404);
  const body = await res.json();
  assert.strictEqual(body.error.code, "notFound");
  assert.strictEqual(typeof body.error.message, "string");
  assert.deepStrictEqual(Object.keys(body), ["error"]);
});

test("malformed JSON body returns 400 badJson", async (t) => {
  const app = express();
  app.use("/api", api);
  const base = await start(t, app);

  const res = await fetch(base + "/api/anything", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{ not json",
  });
  assert.strictEqual(res.status, 400);
  const body = await res.json();
  assert.deepStrictEqual(body, {
    error: { code: "badJson", message: "The request body is not valid JSON." },
  });
});

test("unexpected errors return 500 without a stack trace", async (t) => {
  const app = express();
  app.get("/sync", () => {
    throw new Error("secret detail");
  });
  app.get("/async", async () => {
    throw new Error("secret detail");
  });
  app.use(errorHandler);
  const base = await start(t, app);

  // Keep the expected server-side log out of the test output.
  t.mock.method(console, "error", () => {});

  for (const path of ["/sync", "/async"]) {
    const res = await fetch(base + path);
    assert.strictEqual(res.status, 500);
    const text = await res.text();
    assert.deepStrictEqual(JSON.parse(text), {
      error: { code: "server", message: "Something went wrong. Try again." },
    });
    assert.ok(!text.includes("secret detail"));
    assert.ok(!text.includes("at "));
  }
});

test("ApiError keeps its status, code and message", async (t) => {
  const app = express();
  app.get("/gone", () => {
    throw new ApiError(410, "gone", "That run has closed.");
  });
  app.use(errorHandler);
  const base = await start(t, app);

  const res = await fetch(base + "/gone");
  assert.strictEqual(res.status, 410);
  assert.deepStrictEqual(await res.json(), {
    error: { code: "gone", message: "That run has closed." },
  });
});
