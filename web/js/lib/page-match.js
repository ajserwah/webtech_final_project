// Which listed case page an address belongs to, for the browser frame's tabs.
// No DOM here, so node:test can import it (page-match.test.mjs).
//
// matchPage(pages, address) -> { page, exact }
//   exact: the listed page the case site shows at this address, matched the
//          way the server's findPage does: same path and the same query in any
//          order ("/basket?id=2&x=1" is "/basket?x=1&id=2"). null otherwise.
//   page:  the tab to light: the exact page, else the one listed page with the
//          same path, else (several with that path) the one with no query,
//          else null.
// Only an exact match is the page for sure: for any other address the server
// may have an unlisted page (or a no-query fallback), so callers send no id.

export function matchPage(pages, address) {
  const asked = splitAddress(address);
  if (!asked) return { page: null, exact: null };

  const samePath = [];
  for (const page of pages ?? []) {
    const listed = splitAddress(page?.path);
    if (!listed || listed.path !== asked.path) continue;
    if (listed.query === asked.query) return { page, exact: page };
    samePath.push({ page, query: listed.query });
  }
  if (samePath.length === 1) return { page: samePath[0].page, exact: null };
  const plain = samePath.find((entry) => entry.query === "");
  return { page: plain?.page ?? null, exact: null };
}

// "/basket?id=2#top" -> { path: "/basket", query: "id=2" }, the query sorted
// by key then value like the server's normaliseQuery. null if not a path.
function splitAddress(address) {
  if (typeof address !== "string" || !address.startsWith("/")) return null;
  const noHash = address.split("#")[0];
  const at = noHash.indexOf("?");
  const path = at === -1 ? noHash : noHash.slice(0, at);
  const entries = [...new URLSearchParams(at === -1 ? "" : noHash.slice(at + 1))];
  entries.sort(([k1, v1], [k2, v2]) => compare(k1, k2) || compare(v1, v2));
  return { path, query: new URLSearchParams(entries).toString() };
}

function compare(a, b) {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}
