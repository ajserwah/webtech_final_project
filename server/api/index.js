// Everything under /api on the game origin.
const express = require("express");
const { notFound, errorHandler } = require("./errors");

const api = express.Router();

api.use(express.json());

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
api.use(notFound);
api.use(errorHandler);

module.exports = api;
