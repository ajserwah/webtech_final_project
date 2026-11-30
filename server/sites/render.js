// Renders one case page for one run.
//
// PURE and deterministic: the output depends only on the case package, the
// page id, the run id and TOKEN_SECRET. Nothing is read from or written to the
// database, and rendered HTML is never stored. The source-tab endpoint calls
// renderPage again and must get byte-identical output to what the case site
// served, so keep this function free of dates, randomness and request data.
//
// Slots (checked by the loader in server/engine/cases.js):
//   {{token:C1}}  -> token(runId, "C1")
//   {{decoy}}     -> decoy(runId, n), where n counts decoys across the whole
//                    case: pages in case.json order, then position in the page.
//                    So the same run always gets the same decoys on a page.

const defaultTokens = require("../engine/tokens");

// Same pattern as the loader, so both agree on what a slot is.
const SLOT_PATTERN = /\{\{\s*([^}]*?)\s*\}\}/g;

const REPORTER_TAG = '<script src="/reporter.js" defer></script>';

function countDecoys(html) {
  let count = 0;
  for (const match of html.matchAll(SLOT_PATTERN)) {
    if (match[1] === "decoy") count++;
  }
  return count;
}

// Number of decoys on the pages before pageId (case.json order).
function decoyOffset(caseEntry, pageId) {
  let offset = 0;
  for (const page of caseEntry.public.pages) {
    if (page.id === pageId) return offset;
    offset += countDecoys(caseEntry.pages.get(page.id));
  }
  throw new Error(`case "${caseEntry.public.id}" has no page "${pageId}"`);
}

function fillSlots(html, runId, offset, tokens) {
  let n = offset;
  return html.replace(SLOT_PATTERN, (whole, slot) => {
    if (slot === "decoy") return tokens.decoy(runId, n++);
    const token = /^token:(\S+)$/.exec(slot);
    if (token) return tokens.token(runId, token[1]);
    throw new Error(`unknown slot "${whole}"`);
  });
}

// Before </head>, else right after <body ...>, else at the very top.
function injectReporter(html) {
  const head = html.search(/<\/head\s*>/i);
  if (head !== -1) return html.slice(0, head) + REPORTER_TAG + html.slice(head);
  const body = /<body\b[^>]*>/i.exec(html);
  if (body) {
    const at = body.index + body[0].length;
    return html.slice(0, at) + REPORTER_TAG + html.slice(at);
  }
  return REPORTER_TAG + html;
}

// caseEntry: one value from loadCases(). tokens is only for tests (defaults
// to the TOKEN_SECRET instance).
function renderPage(caseEntry, pageId, runId, tokens = defaultTokens) {
  const html = caseEntry.pages.get(pageId);
  if (html === undefined) throw new Error(`case "${caseEntry.public.id}" has no page "${pageId}"`);
  const offset = decoyOffset(caseEntry, pageId);
  return injectReporter(fillSlots(html, runId, offset, tokens));
}

module.exports = { renderPage, REPORTER_TAG };
