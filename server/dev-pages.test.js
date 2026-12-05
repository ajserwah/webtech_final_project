// Tests for dev-pages.js: the development chat page is served in development
// and turned away (404) in production, with the real web/ folder behind it.
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const express = require("express");
const { devPagesGuard } = require("./dev-pages");

const WEB = path.join(__dirname, "..", "web");

// Same static setup as the game origin in server/index.js, on a free port.
async function start(t, env) {
  const app = express();
  app.use(devPagesGuard(env));
  app.use(express.static(path.join(WEB, "pages")));
  app.use(express.static(WEB));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  t.after(() => server.close());
  return "http://127.0.0.1:" + server.address().port;
}

const DEV_PATHS = ["/dev-chat.html", "/pages/dev-chat.html", "/js/pages/dev-chat.js"];

test("development serves the dev chat page and its script", async (t) => {
  const base = await start(t, { NODE_ENV: "development" });
  for (const urlPath of DEV_PATHS) {
    const res = await fetch(base + urlPath);
    assert.strictEqual(res.status, 200, urlPath);
  }
});

test("production answers 404 for the dev chat page and its script", async (t) => {
  const base = await start(t, { NODE_ENV: "production" });
  for (const urlPath of [...DEV_PATHS, "/DEV-CHAT.html", "/dev%2Dchat.html"]) {
    const res = await fetch(base + urlPath);
    assert.strictEqual(res.status, 404, urlPath);
  }
});

test("production still serves the game's own pages", async (t) => {
  const base = await start(t, { NODE_ENV: "production" });
  for (const urlPath of ["/play.html", "/js/play.js"]) {
    const res = await fetch(base + urlPath);
    assert.strictEqual(res.status, 200, urlPath);
  }
});
