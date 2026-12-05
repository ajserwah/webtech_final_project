// Case loader and validator.
//
// Reads every cases/<case-id>/ folder once at startup and refuses any broken
// package with an error that names the folder and the exact problem.
//
// A package is:
//   case.json    public, may reach the browser, must not hold anything that solves the case.
//                Its "pages" are the listed pages: [{ id, title, path, file? }].
//   secret.json  server only: { culprit, requiredClues: [ids], clues: [{ id, page,
//                location, notebookText, amaReaction, hints?: [strings] }],
//                accusation: { correct, noProof, wrong }, lessonCard: { title, parts: [strings] },
//                unlistedPages?: [{ id, title, path, file? }] }
//                accusation holds what Ama says for each accusation result. "wrong" is
//                either one line for every wrong suspect, or an object with a line for
//                each suspect who is not the culprit: { "<suspect id>": "line", ... }
//                (every non-culprit suspect, not the culprit, no unknown ids, no empty
//                lines). lessonCard is shown when the case is solved.
//                unlistedPages are served by the case site and may hold clue slots, but
//                never appear in case.json or the case-file API: the player has to find
//                them (a link, a form, an address in a clue). Same rules as listed pages;
//                ids, paths and files must be unique across both lists.
//                cookies (optional) are cookies the case site sets when it serves a
//                page: { "<page id>": [ { name, value, expires?, path? } ] }. name is
//                letters, digits, "_" and "-". value may hold {{token:Cn}} and {{decoy}}
//                slots; the rest of it is letters, digits, ".", "_" and "-". expires is
//                when the cookie runs out in the story, as "YYYY-MM-DDTHH:MM:SSZ".
//                path is the cookie's path as the case site's own address ("/" if left
//                out). Names are unique per page. The Cookie jar reads them through the
//                API (a browser never tells a page a cookie's expiry).
//                personas (optional) are what each suspect knows when the player chats
//                with them: { "<suspect id>": { hiding, slipTrigger, slip } }, all three
//                non-empty strings. hiding is what they keep back, slipTrigger is the kind
//                of question that makes them slip, slip is what they let out. A suspect
//                with no persona can't be chatted with; a case with no personas has no
//                chat. Keys must be suspect ids. Only the server reads them, and each
//                suspect's chat prompt gets its own persona only.
//   site/        the case site's HTML pages
//
// Page path -> file mapping (relative to site/), when the page gives no "file":
//   "/"           -> index.html
//   "/post/482"   -> post/482.html
//   "/forum/"     -> forum/index.html
// The pathname must start with "/" and may only use letters, digits, "-", "_" and "/".
//
// A path may end in a query string: "/event?basket=2&event=7". Such a page must
// give "file" (relative to site/, ending in .html, only letters, digits, "_", "-",
// "/" and ".", no "..", no leading "/"). Any page may give "file" to override the
// mapping above. Queries are compared normalised (normaliseQuery): parsed the way
// a form submission is (so "%3A" == ":"), entries sorted by key then value. So
// "/event?event=7&basket=2" is the same page as "/event?basket=2&event=7".
// Refused: two pages with the same pathname (per pageFile) and the same normalised
// query, and two pages that resolve to the same file.
//
// Requests are matched with findPage(caseEntry, pathname, search): an exact match
// on pathname (per pageFile) plus normalised query, else the page with that
// pathname and no query (so "/line?time=09:00" shows "/line", "/post/482?ref=x"
// shows "/post/482"), else null. An empty query ("/line?") counts as no query.
//
// loadCase returns { public, secret, pages, allPages }: pages maps every page id,
// listed and unlisted, to its raw HTML; allPages is the listed pages in case.json
// order, then the unlisted pages in secret.json order.
//
// Slots in site pages: {{token:C1}} marks where clue C1's token goes,
// {{decoy}} marks a look-alike element. Any other {{...}} slot is an error.
// A clue's "page" may be a listed or an unlisted page id. A slot in one of a
// page's cookies (secret.json "cookies") counts as on that page.

// Called once by server/index.js; the result is app.locals.cases, a Map from
// case id to its loaded package, read by every API route and the case sites.
// Every check below fails with fail("..."), which throws, so the first problem
// found stops the load.
const fs = require("fs");
const path = require("path");

// The colour themes the frontend has styles for (web/css/tokens.css).
const THEMES = ["night", "dusk", "dawn", "storm", "midnight", "ember"];

// The kinds of place a clue can hide on a case site (an HTML comment, an alt
// text, a cookie, ...). A clue with any other location is refused.
const LOCATIONS = [
  "html-comment", "hidden-element", "alt-text", "url-param", "cookie",
  "local-storage", "console", "api-field", "metadata", "base64",
];

// Keys that belong only in secret.json. Finding one anywhere in case.json
// fails the load, so an answer can't leak to the browser by mistake.
const SECRET_KEYS = [
  "culprit", "requiredClues", "clues", "accusation", "lessonCard", "unlistedPages", "personas", "cookies",
];

// Cookie rules from the header comment, as patterns. COOKIE_EXPIRES is the
// exact "YYYY-MM-DDTHH:MM:SSZ" shape; COOKIE_PATH starts with "/".
const COOKIE_NAME = /^[A-Za-z0-9_-]+$/;
const COOKIE_VALUE = /^[A-Za-z0-9._-]*$/; // once its slots are taken out
const COOKIE_EXPIRES = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const COOKIE_PATH = /^\/[A-Za-z0-9_\-/]*$/;

const PERSONA_FIELDS = ["hiding", "slipTrigger", "slip"];

// What a page's "file" may look like (see the header comment).
const FILE_PATTERN = /^[A-Za-z0-9_\-/.]+\.html$/;

// {{ anything without "}" }}, spaces trimmed; group 1 is the slot's name.
// server/sites/render.js uses the same pattern.
const SLOT_PATTERN = /\{\{\s*([^}]*?)\s*\}\}/g;

// Every folder in dir is one case. Folders starting with "_" (test stubs) are
// skipped unless options.includeUnderscore. Sorted so loading order is stable.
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

// Loads and checks one package, in order: both JSON files, the public part,
// the pages (listed then unlisted), the secret part, and the slots.
function loadCase(caseDir, folder) {
  const fail = (problem) => {
    throw new Error(`case "${folder}": ${problem}`);
  };

  const pub = readJson(path.join(caseDir, "case.json"), "case.json", fail);
  const secret = readJson(path.join(caseDir, "secret.json"), "secret.json", fail);

  checkPublic(pub, folder, fail);
  checkNoSecretKeys(pub, "case.json", fail);
  if (!isObject(secret)) fail("secret.json must be an object");
  const unlisted = secret.unlistedPages ?? [];
  if (!Array.isArray(unlisted)) fail('secret.json "unlistedPages" must be an array');
  checkPageEntries(unlisted, "secret.json unlistedPages", fail);
  const allPages = [...pub.pages, ...unlisted];
  checkPages(allPages, fail);
  const pages = readPages(caseDir, allPages, fail);
  checkSecret(secret, pub, allPages, fail);
  checkSlots(pages, secret.clues, secret.cookies ?? {}, fail);

  return { public: pub, secret, pages, allPages };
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

// case.json: required fields, suspects with unique ids, and a startPage that
// is one of its listed pages.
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
    if (suspect.statement !== undefined) requireText(suspect, "statement", `case.json suspects[${i}]`, fail);
    if (suspectIds.has(suspect.id)) fail(`duplicate suspect id "${suspect.id}"`);
    suspectIds.add(suspect.id);
  });

  checkOptionalPublic(pub, fail);

  if (!Array.isArray(pub.pages) || pub.pages.length === 0) {
    fail('case.json needs a non-empty "pages" array');
  }
  checkPageEntries(pub.pages, "case.json pages", fail);
  if (!pub.pages.some((page) => page.id === pub.startPage)) {
    fail(`startPage "${pub.startPage}" is not a page in case.json`);
  }
}

// Optional case-file fields the frontend shows: witnesses, the Toolkit tabs a
// case unlocks, and Ama's tutorial lines. Each is checked only when present.
function checkOptionalPublic(pub, fail) {
  if (pub.witnesses !== undefined) {
    if (!Array.isArray(pub.witnesses)) fail('case.json "witnesses" must be an array');
    pub.witnesses.forEach((witness, i) => {
      if (!isObject(witness)) fail(`case.json witnesses[${i}] must be an object`);
      for (const key of ["name", "role", "statement"]) {
        requireText(witness, key, `case.json witnesses[${i}]`, fail);
      }
    });
  }
  if (pub.tools !== undefined && (!Array.isArray(pub.tools) || !pub.tools.every(isText))) {
    fail('case.json "tools" must be an array of strings');
  }
  if (pub.ama !== undefined) {
    if (!isObject(pub.ama)) fail('case.json "ama" must be an object');
    const { tutorial } = pub.ama;
    if (!Array.isArray(tutorial) || tutorial.length === 0 || !tutorial.every(isText)) {
      fail('case.json ama needs "tutorial" as a non-empty array of strings');
    }
  }
}

// Walks the whole of case.json, nested objects and arrays included.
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

// Each entry is an object with text id, title and path, and text "file" if given.
function checkPageEntries(list, where, fail) {
  list.forEach((page, i) => {
    if (!isObject(page)) fail(`${where}[${i}] must be an object`);
    for (const key of ["id", "title", "path"]) {
      requireText(page, key, `${where}[${i}]`, fail);
    }
    if (page.file !== undefined) requireText(page, "file", `${where}[${i}]`, fail);
  });
}

// Rules across every page, listed and unlisted (see the header comment).
function checkPages(allPages, fail) {
  const ids = new Set();
  const paths = new Map();
  const files = new Map();
  for (const page of allPages) {
    if (ids.has(page.id)) fail(`duplicate page id "${page.id}"`);
    ids.add(page.id);

    const parsed = parsePagePath(page.path);
    if (!parsed) fail(`page "${page.id}" has an unsupported path "${page.path}"`);
    if (page.file !== undefined && !isSafeFile(page.file)) {
      fail(`page "${page.id}" has an unsupported file "${page.file}" (it must end in .html, `
        + 'use only letters, digits, "_", "-", "/" and ".", and stay inside site/)');
    }
    if (parsed.query !== "" && page.file === undefined) {
      fail(`page "${page.id}" has a query in its path "${page.path}", so it needs a "file"`);
    }

    const key = `${parsed.file}?${parsed.query}`;
    if (paths.has(key)) fail(`duplicate page path "${page.path}" (same page as "${paths.get(key)}")`);
    paths.set(key, page.id);

    const file = page.file ?? parsed.file;
    if (files.has(file)) fail(`pages "${files.get(file)}" and "${page.id}" both use site/${file}`);
    files.set(file, page.id);
  }
}

// No absolute paths, no "..", no "//": a page file can't point outside site/.
function isSafeFile(file) {
  return FILE_PATTERN.test(file) && !file.startsWith("/") && !file.includes("..") && !file.includes("//");
}

// Maps a page pathname to its file under site/ (see the header comment).
function pageFile(pagePath) {
  // Starts with "/", then only letters, digits, "_", "-" and "/", no "//".
  if (!/^\/[A-Za-z0-9_\-/]*$/.test(pagePath) || pagePath.includes("//")) return null;
  const rel = pagePath.slice(1);
  if (rel === "" || rel.endsWith("/")) return `${rel}index.html`;
  return `${rel}.html`;
}

// A query string (with or without the leading "?") in canonical form: parsed
// the way a form submission is, entries sorted by key then value. "" for none.
function normaliseQuery(search) {
  const entries = [...new URLSearchParams(search ?? "")];
  entries.sort(([k1, v1], [k2, v2]) => compare(k1, k2) || compare(v1, v2));
  return new URLSearchParams(entries).toString();
}

// Plain code-point order, so sorting gives the same result on every machine
// (localeCompare could differ).
function compare(a, b) {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

// A page entry's path -> { file (per pageFile), query (normalised) }, or null
// if its pathname is unsupported. "/line?" has an empty query.
function parsePagePath(pagePath) {
  if (typeof pagePath !== "string" || pagePath.includes("#")) return null;
  const at = pagePath.indexOf("?");
  const file = pageFile(at === -1 ? pagePath : pagePath.slice(0, at));
  if (!file) return null;
  return { file, query: at === -1 ? "" : normaliseQuery(pagePath.slice(at + 1)) };
}

// The page that a request for pathname + search shows: the exact match on
// pathname (per pageFile, so "/forum/" and "/forum/index" agree) and normalised
// query, else the page with that pathname and no query, else null. search is
// the raw query string, with or without its "?". Looks at every page, listed
// and unlisted (caseEntry.allPages; an entry without it uses public.pages).
function findPage(caseEntry, pathname, search = "") {
  const file = pageFile(pathname);
  if (!file) return null;
  const query = normaliseQuery(search);
  let fallback = null;
  for (const page of caseEntry.allPages ?? caseEntry.public.pages) {
    const parsed = parsePagePath(page.path);
    if (!parsed || parsed.file !== file) continue;
    if (parsed.query === query) return page;
    if (parsed.query === "") fallback = page;
  }
  return fallback;
}

// Reads every page's HTML once into memory: page id -> HTML.
function readPages(caseDir, pageList, fail) {
  const pages = new Map();
  for (const page of pageList) {
    const rel = page.file ?? parsePagePath(page.path).file;
    const file = path.join(caseDir, "site", rel);
    if (!fs.existsSync(file)) fail(`page "${page.id}" (${page.path}) has no file site/${rel}`);
    pages.set(page.id, fs.readFileSync(file, "utf8"));
  }
  return pages;
}

// secret.json: a culprit who is a suspect, clues with known pages and
// locations, required clues that exist, Ama's accusation lines, the lesson card,
// and a clue count that matches case.json's clueCount.
function checkSecret(secret, pub, allPages, fail) {
  const suspectIds = pub.suspects.map((s) => s.id);
  if (!suspectIds.includes(secret.culprit)) {
    fail(`secret.json culprit "${secret.culprit}" is not a suspect in case.json`);
  }

  if (!Array.isArray(secret.clues) || secret.clues.length === 0) {
    fail('secret.json needs a non-empty "clues" array');
  }
  const pageIds = allPages.map((p) => p.id);
  const clueIds = new Set();
  secret.clues.forEach((clue, i) => {
    if (!isObject(clue)) fail(`secret.json clues[${i}] must be an object`);
    for (const key of ["id", "page", "location", "notebookText", "amaReaction"]) {
      requireText(clue, key, `secret.json clues[${i}]`, fail);
    }
    // C followed by digits only.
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
  for (const key of ["correct", "noProof"]) {
    requireText(secret.accusation, key, "secret.json accusation", fail);
  }
  if (isObject(secret.accusation.wrong)) {
    checkWrongLines(secret.accusation.wrong, suspectIds, secret.culprit, fail);
  } else {
    requireText(secret.accusation, "wrong", "secret.json accusation", fail);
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

  if (secret.personas !== undefined) checkPersonas(secret.personas, suspectIds, fail);
  if (secret.cookies !== undefined) checkCookies(secret.cookies, pageIds, fail);
}

// cookies: optional, the cookies each page sets (see the header comment).
function checkCookies(cookies, pageIds, fail) {
  if (!isObject(cookies)) fail('secret.json "cookies" must be an object');
  for (const [pageId, list] of Object.entries(cookies)) {
    const where = `secret.json cookies "${pageId}"`;
    if (!pageIds.includes(pageId)) fail(`${where} is for an unknown page`);
    if (!Array.isArray(list) || list.length === 0) fail(`${where} must be a non-empty array`);
    const names = new Set();
    list.forEach((cookie, i) => {
      const at = `${where}[${i}]`;
      if (!isObject(cookie)) fail(`${at} must be an object`);
      if (typeof cookie.name !== "string" || !COOKIE_NAME.test(cookie.name)) {
        fail(`${at} needs a "name" of letters, digits, "_" and "-"`);
      }
      if (names.has(cookie.name)) fail(`${where} sets "${cookie.name}" twice`);
      names.add(cookie.name);
      // Slots are taken out first, as they hold "{", ":" and "}".
      if (typeof cookie.value !== "string" || !COOKIE_VALUE.test(cookie.value.replace(SLOT_PATTERN, ""))) {
        fail(`${at} needs a "value" of letters, digits, ".", "_" and "-" (and slots)`);
      }
      if (cookie.expires !== undefined
        && (typeof cookie.expires !== "string" || !COOKIE_EXPIRES.test(cookie.expires)
          || Number.isNaN(Date.parse(cookie.expires)))) {
        fail(`${at} "expires" must look like 2026-11-27T22:40:00Z`);
      }
      if (cookie.path !== undefined && (typeof cookie.path !== "string" || !COOKIE_PATH.test(cookie.path))) {
        fail(`${at} "path" must start with "/" and use only letters, digits, "_", "-" and "/"`);
      }
    });
  }
}

// personas: optional, one entry per suspect who can be chatted with (see the header comment).
function checkPersonas(personas, suspectIds, fail) {
  if (!isObject(personas)) fail('secret.json "personas" must be an object');
  for (const [id, persona] of Object.entries(personas)) {
    if (!suspectIds.includes(id)) fail(`secret.json personas has a persona for unknown suspect "${id}"`);
    if (!isObject(persona)) fail(`secret.json personas "${id}" must be an object`);
    for (const key of PERSONA_FIELDS) {
      requireText(persona, key, `secret.json personas "${id}"`, fail);
    }
  }
}

// accusation.wrong as an object: one non-empty line per suspect who is not the culprit.
function checkWrongLines(wrong, suspectIds, culprit, fail) {
  for (const [id, line] of Object.entries(wrong)) {
    if (id === culprit) fail(`secret.json accusation.wrong has a line for the culprit "${id}"`);
    if (!suspectIds.includes(id)) fail(`secret.json accusation.wrong has a line for unknown suspect "${id}"`);
    if (!isText(line)) fail(`secret.json accusation.wrong needs a non-empty line for "${id}"`);
  }
  for (const id of suspectIds) {
    if (id !== culprit && !Object.hasOwn(wrong, id)) {
      fail(`secret.json accusation.wrong has no line for suspect "${id}"`);
    }
  }
}

// Every text that can hold slots, as [pageId, text]: each page's HTML, then
// the values of the cookies it sets.
function slotTexts(pages, cookies) {
  const texts = [];
  for (const [pageId, html] of pages) {
    texts.push([pageId, html]);
    const list = Array.isArray(cookies[pageId]) ? cookies[pageId] : [];
    for (const cookie of list) texts.push([pageId, String(cookie?.value ?? "")]);
  }
  return texts;
}

// Every clue has exactly one {{token:Cn}} slot, on the page secret.json names;
// no unknown slots. Decoys can appear anywhere, any number of times.
function checkSlots(pages, clues, cookies, fail) {
  const cluePage = new Map(clues.map((c) => [c.id, c.page]));
  const seen = new Map();

  for (const [pageId, html] of slotTexts(pages, cookies)) {
    for (const match of html.matchAll(SLOT_PATTERN)) {
      const slot = match[1];
      if (slot === "decoy") continue;
      const token = /^token:(\S+)$/.exec(slot);
      if (!token) fail(`page "${pageId}" has unknown slot "{{${slot}}}"`);
      const id = token[1];
      if (!cluePage.has(id)) fail(`page "${pageId}" has slot {{token:${id}}} but no clue ${id} in secret.json`);
      if (seen.has(id)) fail(`clue ${id} has more than one slot (on pages "${seen.get(id)}" and "${pageId}")`);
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

module.exports = { loadCases, pageFile, normaliseQuery, findPage, THEMES, LOCATIONS };
