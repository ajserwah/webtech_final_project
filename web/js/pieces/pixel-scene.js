// The pixel-art landscape along the bottom of the loud screens (home, case
// picker, case file). Follows the design system's PixelScene: a 240 × 72 grid,
// scaled up with crisp edges and cropped from the sides on narrow screens.
//
//   const scene = mount(root, { layer: "case-1" });
//   scene.setLayer("case-2"); // cross-fades the case layer (instant under reduced motion)
//   scene.setLayer(null);     // base layer only
//
// The base layer (sky bands, stars, moon, hills, ground) and every case layer
// are coloured only through the cc-scene__* classes in components.css, which
// read the theme's scene-* tokens. The scene is decorative: aria-hidden.
// Set the height from page CSS (e.g. .home-scene .cc-scene { height: ... }).
// Mounted by home.js, cases.js (which swaps layers on caseSelected) and
// case.js. Only case-1 has a drawn layer so far (CASE_LAYERS at the bottom).

import { clear } from "/js/lib/dom.js";

const SVG = "http://www.w3.org/2000/svg";
const FADE = { duration: 350, easing: "cubic-bezier(.4,0,.2,1)" };

export function mount(root, { layer = null } = {}) {
  const svg = svgEl("svg", {
    class: "cc-scene",
    "aria-hidden": "true",
    focusable: "false",
    viewBox: "0 0 240 72",
    // slice: fill the box and crop what overflows; xMidYMax: keep it centred
    // and pinned to the bottom, so narrow screens lose the sides, not the ground.
    preserveAspectRatio: "xMidYMax slice",
  });

  for (const [name, rects] of BASE_BACK) svg.append(path(name, rects));
  // The case layer sits between the far hills and the ground strip
  const caseSlot = svgEl("g", {});
  svg.append(caseSlot);
  for (const [name, rects] of BASE_FRONT) svg.append(path(name, rects));

  clear(root).append(svg);

  let current = null;
  let currentId = null;

  // Swap the case layer: the new one fades in while the old one fades out and
  // is then removed.
  function setLayer(id) {
    if (id === currentId) return;
    currentId = id;
    const old = current;
    current = id && CASE_LAYERS[id] ? drawLayer(CASE_LAYERS[id]) : null;
    if (current) caseSlot.append(current);

    if (reducedMotion() || typeof caseSlot.animate !== "function") {
      old?.remove();
      return;
    }
    if (current) current.animate([{ opacity: 0 }, { opacity: 1 }], FADE);
    if (old) old.animate([{ opacity: 1 }, { opacity: 0 }], FADE).finished.then(() => old.remove(), () => old.remove());
  }

  // First draw: no fade
  if (layer && CASE_LAYERS[layer]) {
    currentId = layer;
    current = drawLayer(CASE_LAYERS[layer]);
    caseSlot.append(current);
  }

  return { setLayer };
}

// ---------- Drawing helpers ----------

function svgEl(tag, attributes) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

// rects: [x, y, w, h] in grid pixels → one path, so each colour is one element
function path(name, rects) {
  // Each rectangle as "move to the corner, right w, down h, back left w, close".
  const d = rects.map(([x, y, w, h]) => `M${x} ${y}h${w}v${h}h-${w}z`).join("");
  return svgEl("path", { class: `cc-scene__${name}`, d });
}

function drawLayer(spec) {
  const group = svgEl("g", {});
  for (const [name, rects] of spec) group.append(path(name, rects));
  return group;
}

function reducedMotion() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

// Shorthands: px turns points into 1x1 pixels, rows turns [x, y, width]
// into one-pixel-tall rows.
const px = (points) => points.map(([x, y]) => [x, y, 1, 1]);
const rows = (list) => list.map(([x, y, w]) => [x, y, w, 1]);

// A sky band: a solid block with a two-row dither above it
// (every other pixel on the row just above, every fourth on the row above that).
function band(top, height) {
  const rects = [[0, top, 240, height]];
  for (let x = 0; x < 240; x += 2) rects.push([x, top - 1, 1, 1]);
  for (let x = 1; x < 240; x += 4) rects.push([x, top - 2, 1, 1]);
  return rects;
}

// ---------- Base layer (from docs/design-system/PixelScene/preview.html) ----------

const STARS = px([
  [82, 10], [101, 4], [18, 35], [24, 24], [149, 4], [232, 33], [54, 3], [22, 28], [107, 5], [61, 6],
  [141, 28], [15, 37], [31, 15], [161, 38], [149, 26], [12, 15], [11, 36], [219, 9], [74, 27],
  [36, 35], [30, 37], [78, 36], [208, 12], [26, 38], [146, 13], [95, 7], [140, 5], [144, 4], [158, 14],
  [127, 35], [109, 21], [119, 38], [236, 30], [92, 20], [63, 12], [178, 16], [20, 37], [76, 34], [126, 22],
]);

const GLINTS = px([[186, 16], [73, 21], [18, 5], [131, 15], [42, 26], [87, 6], [238, 17], [107, 3]]);

const MOON = rows([
  [198, 8, 1], [195, 9, 7], [194, 10, 9], [193, 11, 11], [193, 12, 11], [193, 13, 11],
  [193, 14, 11], [193, 15, 11], [194, 16, 9], [195, 17, 7], [198, 18, 1],
]);

const FAR_HILLS = rows([
  [29, 66, 23], [30, 65, 21], [30, 64, 21], [30, 63, 21], [30, 62, 21], [31, 61, 19], [31, 60, 19],
  [32, 59, 17], [33, 58, 15], [34, 57, 13], [36, 56, 9], [40, 55, 1],
  [66, 66, 17], [67, 65, 15], [67, 64, 15], [67, 63, 15], [68, 62, 13], [68, 61, 13], [69, 60, 11],
  [71, 59, 7], [74, 58, 1],
  [113, 66, 15], [114, 65, 13], [114, 64, 13], [114, 63, 13], [115, 62, 11], [116, 61, 9], [117, 60, 7],
  [120, 59, 1],
  [150, 66, 21], [151, 65, 19], [151, 64, 19], [151, 63, 19], [151, 62, 19], [152, 61, 17], [152, 60, 17],
  [153, 59, 15], [154, 58, 13], [156, 57, 9], [160, 56, 1],
  [214, 66, 25], [215, 65, 23], [215, 64, 23], [215, 63, 23], [215, 62, 23], [216, 61, 21], [216, 60, 21],
  [217, 59, 19], [218, 58, 17], [219, 57, 15], [220, 56, 13], [222, 55, 9], [226, 54, 1],
  [189, 66, 15], [190, 65, 13], [190, 64, 13], [190, 63, 13], [191, 62, 11], [192, 61, 9], [193, 60, 7],
  [196, 59, 1],
]);

const ROAD_DASHES = [];
// A dash 3 pixels long every 6 pixels along the road.
for (let x = 0; x < 240; x += 6) ROAD_DASHES.push([x, 69, 3, 1]);

const BASE_BACK = [
  ["sky-1", band(30, 14)],
  ["sky-2", band(44, 12)],
  ["sky-3", band(56, 10)],
  ["star", STARS],
  ["glint", GLINTS],
  ["moon", MOON],
  ["far", FAR_HILLS],
];

const BASE_FRONT = [
  ["near", [[0, 66, 240, 6]]],
  ["sky-3", ROAD_DASHES],
];

// ---------- Case layers ----------
// One per case, keyed by case id. Shapes only: no text, no faces.
// Silhouettes use the near (ground) colour, lit windows the moon colour and
// dark windows the lowest sky band, so a case layer follows its theme too.

// One w x h rectangle at every (x, y) pair: rows of windows.
const grid = (xs, ys, w, h) => xs.flatMap((x) => ys.map((y) => [x, y, w, h]));

// A palm tree: trunk from top to the ground (y 66), fronds spreading out.
function palm(x, top) {
  return [
    [x, top + 2, 1, 66 - top - 2], // trunk
    [x - 2, top, 5, 1],
    [x - 4, top + 1, 9, 1],
    [x - 6, top + 2, 3, 1], [x + 4, top + 2, 3, 1],
    [x - 7, top + 3, 2, 1], [x + 6, top + 3, 2, 1],
    [x - 7, top + 4, 1, 1], [x + 7, top + 4, 1, 1],
  ];
}

function lampPost(x) {
  return [[x - 1, 55, 3, 1], [x, 58, 1, 8]];
}
const lampLight = (x) => [x - 1, 56, 3, 2];

// Case 1, "The leaked secret.": the campus at night. Hostel, palms, the
// library, the clock tower, lamps along the path, a lecture hall.
const CASE_1 = [
  ["near", [
    // Hostel
    [10, 41, 42, 1], [12, 42, 38, 24],
    ...palm(58, 45),
    // Library: steps, body, entablature, pediment
    [66, 63, 56, 3], [68, 61, 52, 2], [70, 48, 48, 13], [68, 46, 52, 2],
    [70, 45, 48, 1], [74, 44, 40, 1], [80, 43, 28, 1], [86, 42, 16, 1], [92, 41, 4, 1],
    // Clock tower: shaft, cornice, spire
    [124, 26, 12, 40], [123, 25, 14, 1], [125, 23, 10, 2], [127, 21, 6, 2], [129, 17, 2, 4],
    ...palm(146, 47),
    ...lampPost(156), ...lampPost(170), ...lampPost(184),
    // Lecture hall
    [194, 51, 38, 1], [196, 52, 34, 14],
  ]],
  ["moon", [
    // Hostel: some rooms still awake
    [15, 45, 2, 3], [27, 45, 2, 3], [45, 45, 2, 3],
    [21, 51, 2, 3], [33, 51, 2, 3], [39, 51, 2, 3],
    [15, 57, 2, 3], [27, 57, 2, 3], [45, 57, 2, 3],
    // Library: tall windows between the columns
    ...grid([74, 80, 86, 98, 104, 110], [50], 2, 9),
    [91, 52, 6, 9], // open door
    // Clock face and tower window
    [128, 29, 4, 1], [127, 30, 6, 4], [128, 34, 4, 1],
    [129, 41, 2, 4],
    lampLight(156), lampLight(170), lampLight(184),
    // Lecture hall
    [199, 56, 3, 3], [211, 56, 3, 3], [223, 56, 3, 3],
  ]],
  ["sky-3", [
    [21, 45, 2, 3], [33, 45, 2, 3], [39, 45, 2, 3],
    [15, 51, 2, 3], [27, 51, 2, 3], [45, 51, 2, 3],
    [21, 57, 2, 3], [33, 57, 2, 3], [39, 57, 2, 3],
    [205, 56, 3, 3], [217, 56, 3, 3],
  ]],
  // Clock hands, drawn over the face
  ["near", [[130, 30, 1, 3], [131, 32, 1, 1]]],
];

// Add a case's layer here by its case id; cases without one show the base only.
const CASE_LAYERS = {
  "case-1": CASE_1,
};
