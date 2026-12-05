// Tests for rendering a case page: slots filled, decoy numbering, link
// rewriting (comments untouched), the reporter tag, and cookie values.
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { loadCases } = require("../engine/cases");
const { createTokens, ALPHABET, TOKEN_LENGTH } = require("../engine/tokens");
const { renderPage, renderCookies, reporterTag } = require("./render");

const tokens = createTokens("render-test-secret");
const stub = loadCases(path.join(__dirname, "..", "..", "cases"), { includeUnderscore: true }).get("_test");
const CLUES = ["C1", "C2"];
const KEY = "k3yK3yk3yK3yk3yK3yk3yK";
const CODE = new RegExp(`^[${ALPHABET}]{${TOKEN_LENGTH}}$`);

function render(pageId, runId = "r_one") {
  return renderPage(stub, pageId, { runId, siteKey: KEY }, tokens);
}

test("tokens are filled and validate with check()", () => {
  const home = render("home");
  const post = render("post");
  const c1 = tokens.token("r_one", "C1");
  const c2 = tokens.token("r_one", "C2");
  assert.ok(home.includes(`<!-- deployed by ben ${c1} -->`));
  assert.ok(post.includes(`alt="photo by ben ${c2}"`));
  assert.strictEqual(tokens.check("r_one", c1, CLUES), "C1");
  assert.strictEqual(tokens.check("r_one", c2, CLUES), "C2");
});

test("decoys look like tokens but never validate", () => {
  const homeDecoy = /<p class="note">([^<]*)<\/p>/.exec(render("home"))[1];
  const postDecoy = /<img src="[^"]*\/img\/other.png" alt="([^"]*)">/.exec(render("post"))[1];
  for (const decoy of [homeDecoy, postDecoy]) {
    assert.match(decoy, CODE);
    assert.strictEqual(tokens.check("r_one", decoy, CLUES), null);
  }
  // Numbered across the whole case: home has decoy 0, post has decoy 1.
  assert.strictEqual(homeDecoy, tokens.decoy("r_one", 0));
  assert.strictEqual(postDecoy, tokens.decoy("r_one", 1));
});

test("decoys on unlisted pages count on after the listed pages", () => {
  // home has decoy 0, post decoy 1, then the unlisted event-7 has decoy 2.
  const eventDecoy = /<p class="entry">([^<]*)<\/p>/.exec(render("event-7"))[1];
  assert.strictEqual(eventDecoy, tokens.decoy("r_one", 2));
  assert.strictEqual(tokens.check("r_one", eventDecoy, CLUES), null);
  assert.strictEqual(render("event-7"), render("event-7"));
  assert.notStrictEqual(render("event-7", "r_one"), render("event-7", "r_two"));
  assert.ok(render("event-7").includes(`<a href="/r/${KEY}/post/482">`));
});

test("decoy offsets follow allPages, else the listed pages", () => {
  const listed = [{ id: "a", path: "/" }, { id: "b", path: "/b" }];
  const html = new Map([
    ["a", "<p>{{decoy}}</p>"],
    ["hidden", "<p>{{decoy}}{{decoy}}</p>"],
    ["b", "<p>{{decoy}}</p>"],
  ]);
  const run = { runId: "r_one", siteKey: KEY };
  const withHidden = {
    public: { id: "x", pages: listed },
    allPages: [...listed, { id: "hidden", path: "/h?x=1", file: "h.html" }],
    pages: html,
  };
  // Listed pages keep their numbers; the unlisted page comes after them.
  assert.ok(renderPage(withHidden, "b", run, tokens).includes(`<p>${tokens.decoy("r_one", 1)}</p>`));
  assert.ok(renderPage(withHidden, "hidden", run, tokens)
    .includes(`<p>${tokens.decoy("r_one", 2)}${tokens.decoy("r_one", 3)}</p>`));
  // A hand-built entry without allPages only knows its listed pages.
  const listedOnly = { public: { id: "x", pages: listed }, pages: html };
  assert.ok(renderPage(listedOnly, "b", run, tokens).includes(`<p>${tokens.decoy("r_one", 1)}</p>`));
  assert.throws(() => renderPage(listedOnly, "hidden", run, tokens), /no page "hidden"/);
});

test("output is deterministic", () => {
  for (const pageId of ["home", "post", "event-7"]) {
    assert.strictEqual(render(pageId), render(pageId));
  }
});

test("two runs get different pages", () => {
  assert.notStrictEqual(render("home", "r_one"), render("home", "r_two"));
  assert.notStrictEqual(render("post", "r_one"), render("post", "r_two"));
});

test("no slots are left", () => {
  for (const pageId of ["home", "post"]) {
    assert.ok(!render(pageId).includes("{{"), pageId);
  }
});

test("reporter script is injected once, before </head>", () => {
  for (const pageId of ["home", "post"]) {
    const html = render(pageId);
    assert.strictEqual(html.split("/reporter.js").length - 1, 1, pageId);
    assert.ok(html.includes(`<script src="/reporter.js" data-page="${pageId}" defer></script></head>`), pageId);
  }
});

test("the reporter tag's page id is escaped", () => {
  assert.strictEqual(reporterTag('a"b<c>&d'), '<script src="/reporter.js" data-page="a&quot;b&lt;c&gt;&amp;d" defer></script>');
});

test("reporter goes at the top of body when there is no head", () => {
  const entry = {
    public: { id: "x", pages: [{ id: "p", path: "/" }] },
    pages: new Map([["p", "<html><body class=\"a\"><p>{{decoy}}</p></body></html>"]]),
  };
  const html = renderPage(entry, "p", { runId: "r_one", siteKey: KEY }, tokens);
  assert.ok(html.startsWith(`<html><body class="a">${reporterTag("p")}<p>`));
});

test("unknown page throws", () => {
  assert.throws(() => render("nope"), /no page "nope"/);
});

test("root-relative links point inside the run's site", () => {
  const entry = {
    public: { id: "x", pages: [{ id: "p", path: "/" }] },
    pages: new Map([["p", [
      "<head></head>",
      '<a href="/post/482">a</a>',
      "<img src='/img/a.png'>",
      "<form action=/search><button formaction=\"/go\">b</button></form>",
      '<a HREF = "/caps">c</a>',
      '<a href="//cdn.example/x">d</a>',
      '<a href="https://example.com/">e</a>',
      '<a href="post/1">f</a>',
      '<!-- old link: <a href="/admin">admin</a> -->',
    ].join("\n")]]),
  };
  const html = renderPage(entry, "p", { runId: "r_one", siteKey: KEY }, tokens);
  for (const want of [
    `href="/r/${KEY}/post/482"`,
    `src='/r/${KEY}/img/a.png'`,
    `action=/r/${KEY}/search`,
    `formaction="/r/${KEY}/go"`,
    `HREF = "/r/${KEY}/caps"`,
    'href="//cdn.example/x"',
    'href="https://example.com/"',
    'href="post/1"',
    '<!-- old link: <a href="/admin">admin</a> -->',
  ]) {
    assert.ok(html.includes(want), want);
  }
  // The reporter tag is added after rewriting, so it keeps its own path.
  assert.ok(html.includes(reporterTag("p")));
});

test("stub home page link is rewritten", () => {
  assert.ok(render("home").includes(`<a href="/r/${KEY}/post/482">`));
});

test("rendering without a site key throws", () => {
  assert.throws(() => renderPage(stub, "home", { runId: "r_one" }, tokens), /siteKey/);
});

// --- Cookies a page sets ---

test("renderCookies fills cookie slots, after the page's own decoys", () => {
  // home 0, post 1, event-7 2; session-1 has no decoys in its HTML, so its
  // two cookie decoys are 3 and 4.
  const cookies = renderCookies(stub, "session-1", { runId: "r_one", siteKey: KEY }, tokens);
  assert.deepStrictEqual(cookies, [
    { name: "ch_session", value: `ben.D-1001.${tokens.decoy("r_one", 3)}`, expires: "2026-11-27T22:40:00Z", path: "/" },
    { name: "ch_entry", value: tokens.decoy("r_one", 4), expires: "2099-12-31T23:59:59Z", path: "/door" },
  ]);
  assert.strictEqual(tokens.check("r_one", cookies[1].value, CLUES), null);
  assert.notDeepStrictEqual(cookies, renderCookies(stub, "session-1", { runId: "r_two", siteKey: KEY }, tokens));
});

test("a page that sets no cookies gives an empty list", () => {
  assert.deepStrictEqual(renderCookies(stub, "home", { runId: "r_one", siteKey: KEY }, tokens), []);
  assert.throws(() => renderCookies(stub, "nope", { runId: "r_one" }, tokens), /no page "nope"/);
});

test("cookie decoys move the next pages' decoys on, and tokens in cookies validate", () => {
  const entry = {
    public: { id: "x", pages: [{ id: "a", path: "/" }, { id: "b", path: "/b" }] },
    secret: { cookies: { a: [{ name: "one", value: "{{decoy}}" }, { name: "two", value: "u.{{token:C1}}", expires: "2026-11-27T20:50:00Z" }] } },
    pages: new Map([["a", "<p>{{decoy}}</p>"], ["b", "<p>{{decoy}}</p>"]]),
  };
  const run = { runId: "r_one", siteKey: KEY };
  // a: HTML decoy 0, cookie decoy 1; b: decoy 2.
  assert.ok(renderPage(entry, "b", run, tokens).includes(`<p>${tokens.decoy("r_one", 2)}</p>`));
  const [one, two] = renderCookies(entry, "a", run, tokens);
  assert.strictEqual(one.value, tokens.decoy("r_one", 1));
  assert.strictEqual(two.value, `u.${tokens.token("r_one", "C1")}`);
  assert.strictEqual(tokens.check("r_one", two.value.slice(2), CLUES), "C1");
  assert.strictEqual(one.expires, null);
});
