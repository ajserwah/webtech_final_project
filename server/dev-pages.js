// Development-only pages in web/ that the game must not serve in production.
// express.static serves everything in web/pages (and web/ itself), so these
// are turned away before it. dev-chat.html mounts suspect chat on its own
// page for working on the chat piece; it is not part of the game.
const DEV_ONLY = new Set([
  "/dev-chat.html",
  "/pages/dev-chat.html", // web/ is served too, so web/pages is reachable as /pages
  "/js/pages/dev-chat.js",
]);

// Middleware: 404 for the pages above when NODE_ENV=production, else nothing.
// The path is decoded and lowercased first, the way the static server would
// find the file (macOS disks ignore case), so another spelling can't slip by.
function devPagesGuard(env = process.env) {
  return (req, res, next) => {
    if (env.NODE_ENV !== "production") return next();
    let name;
    try {
      name = decodeURIComponent(req.path).toLowerCase();
    } catch {
      return next(); // a malformed path matches no file; static gives its own error
    }
    if (DEV_ONLY.has(name)) return res.status(404).send("Not found");
    next();
  };
}

module.exports = { devPagesGuard, DEV_ONLY };
