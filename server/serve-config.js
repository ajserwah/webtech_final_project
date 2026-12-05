// Which app(s) this process runs, on which port, and what production needs.
//
// SERVE picks the role:
//   (unset) or both  the game and the case sites, on PORT_GAME and PORT_SITES
//                    (local development, or one server behind a proxy)
//   game             only the game origin, on PORT (else PORT_GAME, else 3000)
//   sites            only the case-sites origin, on PORT (else PORT_SITES, else 3001)
// A host like Render gives each service one port in PORT, so it runs two
// services from this repo, one with SERVE=game and one with SERVE=sites.

const ROLES = ["both", "game", "sites"];

function serveConfig(env = process.env) {
  const role = (env.SERVE || "both").trim().toLowerCase() || "both";
  if (!ROLES.includes(role)) {
    throw new Error(`SERVE="${env.SERVE}" is not understood. Use game, sites or both (or leave it empty).`);
  }
  // PORT only counts when one app runs: two apps can't share one port.
  const single = role !== "both";
  return {
    role,
    game: role !== "sites",
    sites: role !== "game",
    portGame: (single && env.PORT) || env.PORT_GAME || 3000,
    portSites: (single && env.PORT) || env.PORT_SITES || 3001,
  };
}

// The settings each app cannot run without in production. The game needs the
// sites address to hand out case-site links; the sites need the game address
// for frame-ancestors. Both look up runs in the database and sign clue tokens.
const REQUIRED = {
  game: ["DATABASE_URL", "SESSION_SECRET", "TOKEN_SECRET", "SITES_ORIGIN"],
  sites: ["DATABASE_URL", "TOKEN_SECRET", "GAME_ORIGIN"],
};

// Names of the required settings that are missing (empty outside production).
function missingEnv(config, env = process.env) {
  if (env.NODE_ENV !== "production") return [];
  const needed = new Set([...(config.game ? REQUIRED.game : []), ...(config.sites ? REQUIRED.sites : [])]);
  return [...needed].filter((name) => !env[name]);
}

// GAME_ORIGIN / SITES_ORIGIN as an origin: "https://x.onrender.com" stays as
// it is, a bare host such as "x.onrender.com" gets https://, and a trailing
// slash is dropped. Empty gives the fallback.
function publicOrigin(value, fallback) {
  const text = (value || "").trim().replace(/\/+$/, ""); // drop trailing slashes
  if (!text) return fallback;
  // Already starts with http:// or https:// (any case)? Keep it as written.
  return /^https?:\/\//i.test(text) ? text : `https://${text}`;
}

module.exports = { serveConfig, missingEnv, publicOrigin };
