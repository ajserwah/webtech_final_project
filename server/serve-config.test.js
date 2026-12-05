// Tests for serve-config.js: which app runs on which port for each SERVE
// value, which settings production insists on, and how origins are tidied.
const test = require("node:test");
const assert = require("node:assert");
const { serveConfig, missingEnv, publicOrigin } = require("./serve-config");

test("SERVE unset or both runs both apps on PORT_GAME and PORT_SITES", () => {
  for (const SERVE of [undefined, "", "both", " Both "]) {
    const config = serveConfig({ SERVE, PORT: "9999", PORT_GAME: "4000", PORT_SITES: "4001" });
    assert.deepStrictEqual(config, { role: "both", game: true, sites: true, portGame: "4000", portSites: "4001" });
  }
  const defaults = serveConfig({});
  assert.strictEqual(defaults.portGame, 3000);
  assert.strictEqual(defaults.portSites, 3001);
});

test("SERVE=game runs only the game, on PORT first", () => {
  const config = serveConfig({ SERVE: "game", PORT: "10000", PORT_GAME: "4000" });
  assert.strictEqual(config.role, "game");
  assert.strictEqual(config.game, true);
  assert.strictEqual(config.sites, false);
  assert.strictEqual(config.portGame, "10000");
  assert.strictEqual(serveConfig({ SERVE: "game", PORT_GAME: "4000" }).portGame, "4000");
  assert.strictEqual(serveConfig({ SERVE: "game" }).portGame, 3000);
});

test("SERVE=sites runs only the case sites, on PORT first", () => {
  const config = serveConfig({ SERVE: "sites", PORT: "10000", PORT_SITES: "4001" });
  assert.strictEqual(config.role, "sites");
  assert.strictEqual(config.game, false);
  assert.strictEqual(config.sites, true);
  assert.strictEqual(config.portSites, "10000");
  assert.strictEqual(serveConfig({ SERVE: "sites", PORT_SITES: "4001" }).portSites, "4001");
  assert.strictEqual(serveConfig({ SERVE: "sites" }).portSites, 3001);
});

test("an unknown SERVE stops the server", () => {
  assert.throws(() => serveConfig({ SERVE: "api" }), /SERVE="api" is not understood/);
});

test("production requires only what the role needs", () => {
  const prod = { NODE_ENV: "production" };
  assert.deepStrictEqual(missingEnv(serveConfig({ SERVE: "game" }), prod), [
    "DATABASE_URL",
    "SESSION_SECRET",
    "TOKEN_SECRET",
    "SITES_ORIGIN",
  ]);
  assert.deepStrictEqual(missingEnv(serveConfig({ SERVE: "sites" }), prod), [
    "DATABASE_URL",
    "TOKEN_SECRET",
    "GAME_ORIGIN",
  ]);
  assert.deepStrictEqual(missingEnv(serveConfig({}), prod), [
    "DATABASE_URL",
    "SESSION_SECRET",
    "TOKEN_SECRET",
    "SITES_ORIGIN",
    "GAME_ORIGIN",
  ]);
  const full = { ...prod, DATABASE_URL: "x", TOKEN_SECRET: "t", GAME_ORIGIN: "g" };
  assert.deepStrictEqual(missingEnv(serveConfig({ SERVE: "sites" }), full), []);
});

test("nothing is required outside production", () => {
  assert.deepStrictEqual(missingEnv(serveConfig({}), {}), []);
});

test("publicOrigin accepts full origins and bare hosts", () => {
  assert.strictEqual(publicOrigin("https://x.onrender.com", "f"), "https://x.onrender.com");
  assert.strictEqual(publicOrigin("https://x.onrender.com/", "f"), "https://x.onrender.com");
  assert.strictEqual(publicOrigin("http://localhost:3001", "f"), "http://localhost:3001");
  assert.strictEqual(publicOrigin("x.onrender.com", "f"), "https://x.onrender.com");
  assert.strictEqual(publicOrigin(" x.onrender.com ", "f"), "https://x.onrender.com");
  assert.strictEqual(publicOrigin("", "http://localhost:3000"), "http://localhost:3000");
  assert.strictEqual(publicOrigin(undefined, "http://localhost:3000"), "http://localhost:3000");
});
