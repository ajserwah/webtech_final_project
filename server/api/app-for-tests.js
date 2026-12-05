// Shared helpers for the API route tests (not a test file itself).
//
// DB-backed tests run only when TEST_DATABASE_URL is set. Point it at a
// scratch database that has had `npm run db:setup` run against it.
const path = require("path");
const fs = require("fs");
const express = require("express");
const { loadCases } = require("../engine/cases");

const TEST_DB = process.env.TEST_DATABASE_URL;
// The pool reads DATABASE_URL on first use, so set it before any query.
if (TEST_DB) process.env.DATABASE_URL = TEST_DB;
const SKIP_DB = TEST_DB ? false : "set TEST_DATABASE_URL to run database tests";

const { createSession } = require("./session");
const api = require("./index");

// Only the stub cases (folders starting with "_"). Real cases are left out so
// the unlock rule never locks the stub behind a real case with a lower number.
function loadTestCases() {
  const all = loadCases(path.join(__dirname, "..", "..", "cases"), { includeUnderscore: true });
  return new Map([...all].filter(([id]) => id.startsWith("_")));
}

// Starts a game-origin-like app (session + /api, with the stub case) on a free port.
// options.cases swaps in another cases Map (same shape as loadCases returns).
// options.locals adds to app.locals, e.g. { chatProvider } for suspect chat.
// options.store picks the session store (default: in-memory).
async function startApp(t, options = {}) {
  const app = express();
  app.locals.cases = options.cases ?? loadTestCases();
  Object.assign(app.locals, options.locals);
  app.use(createSession({ SESSION_SECRET: "test-secret" }, { store: options.store }));
  app.use("/api", api);
  const server = await new Promise((resolve) => {
    // Port 0 asks the OS for any free port, so test files can run in parallel.
    const s = app.listen(0, () => resolve(s));
  });
  t.after(() => server.close());
  return "http://127.0.0.1:" + server.address().port;
}

// A tiny cookie-keeping client: call(method, path, body) -> { status, body, cookie }.
function client(base) {
  let cookie = null;
  async function call(method, urlPath, body) {
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(base + "/api" + urlPath, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.getSetCookie().find((c) => c.startsWith("cc.sid="));
    if (setCookie) {
      const value = setCookie.split(";")[0];
      // An empty cc.sid is logout clearing the cookie: forget it, like a browser.
      cookie = value === "cc.sid=" ? null : value;
    }
    return { status: res.status, body: await res.json(), setCookie };
  }
  return { call, get cookie() { return cookie; } };
}

function fixture(name) {
  const file = path.join(__dirname, "..", "..", "fixtures", name + ".json");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

// Same keys, recursively (arrays compare their first item), values ignored.
function shape(value) {
  if (Array.isArray(value)) return value.length ? [shape(value[0])] : [];
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, shape(value[k])]));
  }
  return null;
}

// A fresh address per test so tests never collide on the unique email index.
// .invalid is a reserved domain, so these can never be real addresses.
function uniqueEmail(label) {
  return `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.invalid`;
}

module.exports = { TEST_DB, SKIP_DB, startApp, loadTestCases, client, fixture, shape, uniqueEmail };
