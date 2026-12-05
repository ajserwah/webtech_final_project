// Server entry point (npm start / npm run dev).
//
// The game runs on two separate web origins so that case sites can never read
// the player's login cookie or call the game API:
//   game origin   the game itself: pages in web/, the JSON API in server/api,
//                 login sessions and suspect chat
//   sites origin  the fake websites players investigate inside the browser
//                 frame (server/sites), with no session at all
// One process can run either or both, picked by SERVE (server/serve-config.js).
// On Render each origin is its own service (render.yaml).

const fs = require("fs");
const path = require("path");

// Read .env if there is one (built into Node, no dotenv needed).
const ENV_FILE = path.join(__dirname, "..", ".env");
if (fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const { serveConfig, missingEnv } = require("./serve-config");

// SERVE=game, SERVE=sites, or both (the default). See server/serve-config.js.
// An unknown value stops the server.
const config = serveConfig();

// Some settings are only read on first use (TOKEN_SECRET when the first clue
// token is made), so in production check now that everything this role needs
// is there: the server must never start without it.
const missing = missingEnv(config);
if (missing.length) {
  throw new Error(`${missing.join(", ")} not set. Required in production for SERVE=${config.role} (see .env.example).`);
}

const express = require("express");
const http = require("http");
const { loadCases } = require("./engine/cases");

// Load and validate every case package once. A broken package stops the server.
// secret.json stays in memory only: no route serves the cases/ folder.
// INCLUDE_TEST_CASES=1 also loads cases/_test (local development only).
const cases = loadCases(path.join(__dirname, "..", "cases"), {
  includeUnderscore: process.env.INCLUDE_TEST_CASES === "1",
});
console.log(`Loaded ${cases.size} case(s)`);

// GAME ORIGIN (Socket.io and the chat provider only when it runs)
if (config.game) {
  const { Server } = require("socket.io");
  const { createSession } = require("./api/session");
  const { createChatProvider } = require("./chat/provider");

  const gameApp = express();
  gameApp.locals.cases = cases;

  // In production the app runs behind the host's proxy (HTTPS ends there), so
  // trust its X-Forwarded-* headers. Without this, secure cookies are never sent.
  if (process.env.NODE_ENV === "production") gameApp.set("trust proxy", 1);

  // Suspect chat's AI, from AI_PROVIDER in .env (empty means chat is off).
  // A setting it doesn't understand stops the server, like a broken case does.
  const chatProvider = createChatProvider();
  gameApp.locals.chatProvider = chatProvider;
  console.log(chatProvider ? `Suspect chat: ${chatProvider.name}` : "Suspect chat: off (set AI_PROVIDER in .env)");

  const WEB = path.join(__dirname, "..", "web");

  // Login sessions (cookie cc.sid). Game origin only: case sites never see it.
  gameApp.use(createSession());

  // JSON API: body parsing, routes, 404 and error responses all live in server/api.
  gameApp.use("/api", require("./api"));

  // Development-only pages (dev-chat.html) are a 404 in production. Before the
  // static folders, which would otherwise serve them. See server/dev-pages.js.
  gameApp.use(require("./dev-pages").devPagesGuard());

  // Pages live in web/pages but are served from the root: /play.html, /cases.html
  gameApp.use(express.static(path.join(WEB, "pages")));
  // CSS and JS: /css/..., /js/...
  gameApp.use(express.static(WEB));

  // Example API responses, used by api.js when a page is opened with ?fake.
  // Development only: never served in production.
  if (process.env.NODE_ENV !== "production") {
    gameApp.use("/fixtures", express.static(path.join(__dirname, "..", "fixtures")));
  }

  const gameServer = http.createServer(gameApp);

  // Initialize Socket.io on the game origin. Nothing listens on it yet: suspect
  // chat uses plain HTTP (server/api/chat.js). Kept so live features can be
  // added later without changing how the server starts.
  const io = new Server(gameServer);

  gameServer.listen(config.portGame, () => {
    console.log(`Game origin running on port ${config.portGame}`);
  });
}

// SITES ORIGIN
if (config.sites) {
  const sitesApp = express();
  sitesApp.locals.cases = cases;

  // Case pages: /r/<siteKey>/<page path>, plus /reporter.js. No session here.
  sitesApp.use(require("./sites"));

  // Placeholder page at the bare sites address, so a health check or a person
  // opening the root sees the service is up. Real case pages live under /r/.
  sitesApp.get("/", (req, res) => {
    res.send(`
      <!DOCTYPE html>
      <html lang="en">
        <head>
          <meta charset="UTF-8">
          <title>Case Closed - Case Site</title>
        </head>
        <body>
          <h1>Case Closed</h1>
          <p>Placeholder case website is running.</p>
        </body>
      </html>
    `);
  });

  sitesApp.listen(config.portSites, () => {
    console.log(`Sites origin running on port ${config.portSites}`);
  });
}
