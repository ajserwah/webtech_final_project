// Everything under /api on the game origin. // Mounted by server/index.js.
const express = require("express");
const { notFound, errorHandler } = require("./errors");

const api = express.Router();

// Parse JSON request bodies (express's default 100kb limit; bigger bodies get
// a 413 "tooLarge" from errors.js).
api.use(express.json());

// Each file below owns one area of the API. Files that export { router } also
// export helpers that tests or other routes use.
// Routes go here, e.g. api.use("/runs", require("./runs"));
api.use(require("./health"));
api.use(require("./auth").router);
api.use(require("./cases").router);
api.use(require("./runs").router);
api.use(require("./clues"));
api.use(require("./links"));
api.use(require("./hints").router);
api.use(require("./source"));
api.use(require("./accusation").router);
api.use(require("./chat").router);

// Keep these two last.
// notFound turns any unmatched /api path into a JSON 404 (not Express's HTML
// page), and errorHandler turns every thrown error into the JSON error shape.
api.use(notFound);
api.use(errorHandler);

module.exports = api;
