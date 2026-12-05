// Renders one case page for one run.
//
// PURE and deterministic: the output depends only on the case package, the
// page id, the run (id and site key) and TOKEN_SECRET. Nothing is read from or written to the
// database, and rendered HTML is never stored. The source-tab endpoint calls
// renderPage again and must get byte-identical output to what the case site
// served, so keep this function free of dates, randomness and request data.
//
// Slots (checked by the loader in server/engine/cases.js):
//   {{token:C1}}  -> token(runId, "C1")
//   {{decoy}}     -> decoy(runId, n), where n counts decoys across the whole
//                    case: pages in allPages order (listed pages in case.json
//                    order, then unlisted pages in secret.json order), and within
//                    a page its HTML first, then the values of the cookies it sets
//                    (secret.json "cookies"), in order. So the same run always gets
//                    the same decoys on a page. Entries without allPages (hand-built
//                    in tests) count over public.pages.
//
// renderCookies fills the slots in the cookies a page sets, the same way, for
// the case site's Set-Cookie headers and the Cookie jar's API.
//
// The page is chosen by id. Which page a request path shows (query strings,
// fallbacks) is findPage's job in server/engine/cases.js, not this file's.
//
// Links: case pages are served under /r/<siteKey>/, but case writers write
// links the natural way (href="/post/482"). Every href, src, action and
// formaction that starts with a single "/" gets "/r/<siteKey>" put in front.
// Protocol-relative ("//...") and full URLs are left alone, and so is text
// inside HTML comments, so a clue hidden in a comment stays exactly as written.
// Links built in JavaScript or CSS url() are not rewritten: case pages should
// use relative paths there.

const defaultTokens = require("../engine/tokens");

// Same pattern as the loader, so both agree on what a slot is.
const SLOT_PATTERN = /\{\{\s*([^}]*?)\s*\}\}/g;

// The reporter script, told which page it is on (reporter.js reads data-page
// and sends it in its "ready" message). Escaped, as page ids are free text.
function reporterTag(pageId) {
  const id = String(pageId).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<script src="/reporter.js" data-page="${id}" defer></script>`;
}

// An HTML comment, shortest match. The capture group makes split() keep the
// comments in its output, so they can be put back untouched.
const COMMENT_PATTERN = /(<!--[\s\S]*?-->)/;
// href=, src=, action= or formaction= (any case, optional quote) followed by
// one "/" that isn't the start of "//". $1 keeps the attribute part; the "/"
// is swapped for the run's prefix.
const LINK_ATTR_PATTERN = /(\s(?:href|src|action|formaction)\s*=\s*["']?)\/(?!\/)/gi;

// How many {{decoy}} slots a piece of text holds.
function countDecoys(html) {
  let count = 0;
  for (const match of html.matchAll(SLOT_PATTERN)) {
    if (match[1] === "decoy") count++;
  }
  return count;
}

function pageCookies(caseEntry, pageId) {
  return caseEntry.secret?.cookies?.[pageId] ?? [];
}

// Decoys in a page's HTML and in the cookies it sets.
function pageDecoys(caseEntry, pageId) {
  return countDecoys(caseEntry.pages.get(pageId))
    + pageCookies(caseEntry, pageId).reduce((sum, cookie) => sum + countDecoys(cookie.value), 0);
}

// Number of decoys on the pages before pageId (allPages order).
function decoyOffset(caseEntry, pageId) {
  let offset = 0;
  for (const page of caseEntry.allPages ?? caseEntry.public.pages) {
    if (page.id === pageId) return offset;
    offset += pageDecoys(caseEntry, page.id);
  }
  throw new Error(`case "${caseEntry.public.id}" has no page "${pageId}"`);
}

// Swap each slot for its code. Decoys are numbered from offset, so each one in
// the case gets its own number, and so its own code.
function fillSlots(html, runId, offset, tokens) {
  let n = offset;
  return html.replace(SLOT_PATTERN, (whole, slot) => {
    if (slot === "decoy") return tokens.decoy(runId, n++);
    const token = /^token:(\S+)$/.exec(slot);
    if (token) return tokens.token(runId, token[1]);
    throw new Error(`unknown slot "${whole}"`);
  });
}

function rewriteLinks(html, siteKey) {
  const prefix = `/r/${siteKey}/`;
  return html
    .split(COMMENT_PATTERN)
    .map((part) => (part.startsWith("<!--") ? part : part.replace(LINK_ATTR_PATTERN, `$1${prefix}`)))
    .join("");
}

// Before </head>, else right after <body ...>, else at the very top.
function injectReporter(html, pageId) {
  const tag = reporterTag(pageId);
  const head = html.search(/<\/head\s*>/i);
  if (head !== -1) return html.slice(0, head) + tag + html.slice(head);
  const body = /<body\b[^>]*>/i.exec(html);
  if (body) {
    const at = body.index + body[0].length;
    return html.slice(0, at) + tag + html.slice(at);
  }
  return tag + html;
}

// caseEntry: one value from loadCases(). run: { runId, siteKey }. tokens is
// only for tests (defaults to the TOKEN_SECRET instance). The reporter tag is
// added last so its own "/reporter.js" is never rewritten.
function renderPage(caseEntry, pageId, { runId, siteKey }, tokens = defaultTokens) {
  const html = caseEntry.pages.get(pageId);
  if (html === undefined) throw new Error(`case "${caseEntry.public.id}" has no page "${pageId}"`);
  if (!siteKey) throw new Error("renderPage needs the run's siteKey");
  const offset = decoyOffset(caseEntry, pageId);
  return injectReporter(rewriteLinks(fillSlots(html, runId, offset, tokens), siteKey), pageId);
}

// The cookies the page sets for this run, slots filled:
// [ { name, value, expires (string or null), path } ], path "/" when not given.
// Pure, like renderPage.
function renderCookies(caseEntry, pageId, { runId }, tokens = defaultTokens) {
  const html = caseEntry.pages.get(pageId);
  if (html === undefined) throw new Error(`case "${caseEntry.public.id}" has no page "${pageId}"`);
  let offset = decoyOffset(caseEntry, pageId) + countDecoys(html);
  return pageCookies(caseEntry, pageId).map((cookie) => {
    const value = fillSlots(cookie.value, runId, offset, tokens);
    offset += countDecoys(cookie.value);
    return { name: cookie.name, value, expires: cookie.expires ?? null, path: cookie.path ?? "/" };
  });
}

module.exports = { renderPage, renderCookies, reporterTag };
