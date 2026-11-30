const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { loadCases } = require("../engine/cases");
const { createTokens, ALPHABET, TOKEN_LENGTH } = require("../engine/tokens");
const { renderPage, REPORTER_TAG } = require("./render");

const tokens = createTokens("render-test-secret");
const stub = loadCases(path.join(__dirname, "..", "..", "cases"), { includeUnderscore: true }).get("_test");
const CLUES = ["C1", "C2"];
const CODE = new RegExp(`^[${ALPHABET}]{${TOKEN_LENGTH}}$`);

function render(pageId, runId = "r_one") {
  return renderPage(stub, pageId, runId, tokens);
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
  const postDecoy = /<img src="\/img\/other.png" alt="([^"]*)">/.exec(render("post"))[1];
  for (const decoy of [homeDecoy, postDecoy]) {
    assert.match(decoy, CODE);
    assert.strictEqual(tokens.check("r_one", decoy, CLUES), null);
  }
  // Numbered across the whole case: home has decoy 0, post has decoy 1.
  assert.strictEqual(homeDecoy, tokens.decoy("r_one", 0));
  assert.strictEqual(postDecoy, tokens.decoy("r_one", 1));
});

test("output is deterministic", () => {
  for (const pageId of ["home", "post"]) {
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
    assert.strictEqual(html.split(REPORTER_TAG).length - 1, 1, pageId);
    assert.ok(html.includes(REPORTER_TAG + "</head>"), pageId);
  }
});

test("reporter goes at the top of body when there is no head", () => {
  const entry = {
    public: { id: "x", pages: [{ id: "p", path: "/" }] },
    pages: new Map([["p", "<html><body class=\"a\"><p>{{decoy}}</p></body></html>"]]),
  };
  const html = renderPage(entry, "p", "r_one", tokens);
  assert.ok(html.startsWith(`<html><body class="a">${REPORTER_TAG}<p>`));
});

test("unknown page throws", () => {
  assert.throws(() => render("nope"), /no page "nope"/);
});
