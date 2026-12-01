// Case loader and validator.
//
// Reads every cases/<case-id>/ folder once at startup and refuses any broken
// package with an error that names the folder and the exact problem.
//
// A package is:
//   case.json    public, may reach the browser, must not hold anything that solves the case
//   secret.json  server only: { culprit, requiredClues: [ids], clues: [{ id, page,
//                location, notebookText, amaReaction, hints?: [strings] }],
//                accusation: { correct, noProof, wrong }, lessonCard: { title, parts: [strings] } }
//                accusation holds what Ama says for each accusation result; lessonCard
//                is shown when the case is solved.
//   site/        the case site's HTML pages
//
// Page path -> file mapping (relative to site/):
//   "/"           -> index.html
//   "/post/482"   -> post/482.html
//   "/forum/"     -> forum/index.html
// Paths must start with "/" and may only use letters, digits, "-", "_" and "/".
//
// Slots in site pages: {{token:C1}} marks where clue C1's token goes,
// {{decoy}} marks a look-alike element. Any other {{...}} slot is an error.

const fs = require("fs");
const path = require("path");

const THEMES = ["night", "dusk", "dawn", "storm", "midnight", "ember"];

const LOCATIONS = [
  "html-comment", "hidden-element", "alt-text", "url-param", "cookie",
  "local-storage", "console", "api-field", "metadata", "base64",
];

const SECRET_KEYS = ["culprit", "requiredClues", "clues", "accusation", "lessonCard"];

const SLOT_PATTERN = /\{\{\s*([^}]*?)\s*\}\}/g;

function loadCases(dir, options = {}) {
  const cases = new Map();
  if (!fs.existsSync(dir)) return cases;

  const folders = fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => options.includeUnderscore || !name.startsWith("_"))
    .sort();

  for (const folder of folders) {
    const loaded = loadCase(path.join(dir, folder), folder);
    cases.set(loaded.public.id, loaded);
  }
  return cases;
}

function loadCase(caseDir, folder) {
  const fail = (problem) => {
    throw new Error(`case "${folder}": ${problem}`);
  };

  const pub = readJson(path.join(caseDir, "case.json"), "case.json", fail);
  const secret = readJson(path.join(caseDir, "secret.json"), "secret.json", fail);

  checkPublic(pub, folder, fail);
  checkNoSecretKeys(pub, "case.json", fail);
  const pages = readPages(caseDir, pub.pages, fail);
  checkSecret(secret, pub, fail);
  checkSlots(pages, secret.clues, fail);

  return { public: pub, secret, pages };
}

function readJson(file, label, fail) {
  if (!fs.existsSync(file)) fail(`missing ${label}`);
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    return fail(`${label} is not valid JSON (${err.message})`);
  }
}

function isText(value) {
  return typeof value === "string" && value.trim() !== "";
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireText(obj, key, where, fail) {
  if (!isText(obj[key])) fail(`${where} needs a non-empty string "${key}"`);
}

function checkPublic(pub, folder, fail) {
  if (!isObject(pub)) fail("case.json must be an object");

  for (const key of ["id", "title", "concept", "label", "theme", "startPage"]) {
    requireText(pub, key, "case.json", fail);
  }
  if (pub.id !== folder) fail(`case.json id "${pub.id}" does not match the folder name`);
  if (!Number.isInteger(pub.number) || pub.number < 1) {
    fail('case.json needs a positive integer "number"');
  }
  if (!THEMES.includes(pub.theme)) {
    fail(`case.json theme "${pub.theme}" is not one of: ${THEMES.join(", ")}`);
  }
  if (!Array.isArray(pub.contentNotes) || !pub.contentNotes.every(isText)) {
    fail('case.json needs "contentNotes" as an array of strings');
  }
  if (!isObject(pub.story)) fail('case.json needs a "story" object');
  requireText(pub.story, "summary", "case.json story", fail);
  requireText(pub.story, "amaIntro", "case.json story", fail);
  if (!Number.isInteger(pub.clueCount) || pub.clueCount < 1) {
    fail('case.json needs a positive integer "clueCount"');
  }

  if (!Array.isArray(pub.suspects) || pub.suspects.length === 0) {
    fail('case.json needs a non-empty "suspects" array');
  }
  const suspectIds = new Set();
  pub.suspects.forEach((suspect, i) => {
    if (!isObject(suspect)) fail(`case.json suspects[${i}] must be an object`);
    for (const key of ["id", "name", "handle", "role"]) {
      requireText(suspect, key, `case.json suspects[${i}]`, fail);
    }
    if (suspectIds.has(suspect.id)) fail(`duplicate suspect id "${suspect.id}"`);
    suspectIds.add(suspect.id);
  });

  if (!Array.isArray(pub.pages) || pub.pages.length === 0) {
    fail('case.json needs a non-empty "pages" array');
  }
  const pageIds = new Set();
  const pagePaths = new Set();
  pub.pages.forEach((page, i) => {
    if (!isObject(page)) fail(`case.json pages[${i}] must be an object`);
    for (const key of ["id", "title", "path"]) {
      requireText(page, key, `case.json pages[${i}]`, fail);
    }
    if (pageIds.has(page.id)) fail(`duplicate page id "${page.id}"`);
    if (pagePaths.has(page.path)) fail(`duplicate page path "${page.path}"`);
    pageIds.add(page.id);
    pagePaths.add(page.path);
  });
  if (!pageIds.has(pub.startPage)) fail(`startPage "${pub.startPage}" is not a page in case.json`);
}

function checkNoSecretKeys(value, where, fail) {
  if (Array.isArray(value)) {
    value.forEach((item, i) => checkNoSecretKeys(item, `${where}[${i}]`, fail));
  } else if (isObject(value)) {
    for (const [key, inner] of Object.entries(value)) {
      if (SECRET_KEYS.includes(key)) fail(`${where} contains secret-only key "${key}"`);
      checkNoSecretKeys(inner, `${where}.${key}`, fail);
    }
  }
}

// Maps a page path to its file under site/ (see the header comment).
function pageFile(pagePath) {
  if (!/^\/[A-Za-z0-9_\-/]*$/.test(pagePath) || pagePath.includes("//")) return null;
  const rel = pagePath.slice(1);
  if (rel === "" || rel.endsWith("/")) return `${rel}index.html`;
  return `${rel}.html`;
}

function readPages(caseDir, pageList, fail) {
  const pages = new Map();
  for (const page of pageList) {
    const rel = pageFile(page.path);
    if (!rel) fail(`page "${page.id}" has an unsupported path "${page.path}"`);
    const file = path.join(caseDir, "site", rel);
    if (!fs.existsSync(file)) fail(`page "${page.id}" (${page.path}) has no file site/${rel}`);
    pages.set(page.id, fs.readFileSync(file, "utf8"));
  }
  return pages;
}

function checkSecret(secret, pub, fail) {
  if (!isObject(secret)) fail("secret.json must be an object");

  const suspectIds = pub.suspects.map((s) => s.id);
  if (!suspectIds.includes(secret.culprit)) {
    fail(`secret.json culprit "${secret.culprit}" is not a suspect in case.json`);
  }

  if (!Array.isArray(secret.clues) || secret.clues.length === 0) {
    fail('secret.json needs a non-empty "clues" array');
  }
  const pageIds = pub.pages.map((p) => p.id);
  const clueIds = new Set();
  secret.clues.forEach((clue, i) => {
    if (!isObject(clue)) fail(`secret.json clues[${i}] must be an object`);
    for (const key of ["id", "page", "location", "notebookText", "amaReaction"]) {
      requireText(clue, key, `secret.json clues[${i}]`, fail);
    }
    if (!/^C\d+$/.test(clue.id)) fail(`clue id "${clue.id}" must look like C1, C2, ...`);
    if (clueIds.has(clue.id)) fail(`duplicate clue id "${clue.id}"`);
    clueIds.add(clue.id);
    if (!pageIds.includes(clue.page)) fail(`clue ${clue.id} is on unknown page "${clue.page}"`);
    if (!LOCATIONS.includes(clue.location)) {
      fail(`clue ${clue.id} has unsupported location "${clue.location}"`);
    }
    if (clue.hints !== undefined && (!Array.isArray(clue.hints) || !clue.hints.every(isText))) {
      fail(`clue ${clue.id} "hints" must be an array of strings`);
    }
  });

  if (!Array.isArray(secret.requiredClues) || secret.requiredClues.length === 0) {
    fail('secret.json needs a non-empty "requiredClues" array');
  }
  for (const id of secret.requiredClues) {
    if (!clueIds.has(id)) fail(`required clue "${id}" is not in secret.json clues`);
  }

  if (!isObject(secret.accusation)) fail('secret.json needs an "accusation" object');
  for (const key of ["correct", "noProof", "wrong"]) {
    requireText(secret.accusation, key, "secret.json accusation", fail);
  }

  if (!isObject(secret.lessonCard)) fail('secret.json needs a "lessonCard" object');
  requireText(secret.lessonCard, "title", "secret.json lessonCard", fail);
  if (!Array.isArray(secret.lessonCard.parts) || secret.lessonCard.parts.length === 0
    || !secret.lessonCard.parts.every(isText)) {
    fail('secret.json lessonCard needs "parts" as a non-empty array of strings');
  }

  if (pub.clueCount !== secret.clues.length) {
    fail(`clueCount is ${pub.clueCount} but secret.json has ${secret.clues.length} clues`);
  }
}

function checkSlots(pages, clues, fail) {
  const cluePage = new Map(clues.map((c) => [c.id, c.page]));
  const seen = new Map();

  for (const [pageId, html] of pages) {
    for (const match of html.matchAll(SLOT_PATTERN)) {
      const slot = match[1];
      if (slot === "decoy") continue;
      const token = /^token:(\S+)$/.exec(slot);
      if (!token) fail(`page "${pageId}" has unknown slot "{{${slot}}}"`);
      const id = token[1];
      if (!cluePage.has(id)) fail(`page "${pageId}" has slot {{token:${id}}} but no clue ${id} in secret.json`);
      if (seen.has(id)) fail(`clue ${id} has more than one slot (pages "${seen.get(id)}" and "${pageId}")`);
      if (cluePage.get(id) !== pageId) {
        fail(`clue ${id} slot is on page "${pageId}" but secret.json says page "${cluePage.get(id)}"`);
      }
      seen.set(id, pageId);
    }
  }

  for (const id of cluePage.keys()) {
    if (!seen.has(id)) fail(`clue ${id} has no {{token:${id}}} slot in any site page`);
  }
}

module.exports = { loadCases, pageFile, THEMES, LOCATIONS };
