// Which suspect colour a suspect gets, from their place in case.json's list.
// Every piece that colours a suspect (case page list, crime board, accusation,
// chat) uses this, so a suspect looks the same everywhere.
//
//   import { suspectColour, suspectClass } from "/js/lib/suspect-colour.js";
//   el("span", { class: `cc-suspect ${suspectClass(index)}` }, name);
//
// tokens.css only has --suspect-1 to --suspect-4, so a fifth suspect (case 3)
// goes round again and shares suspect-1's colour.

const COLOURS = 4;

// 1 to 4 for index 0, 1, 2, ... then round again.
export function suspectColour(index) {
  return (index % COLOURS) + 1;
}

// The modifier class for that colour. suspect-1 is the base cc-suspect
// colour, so it needs none; 2 to 4 are cc-suspect--2 to cc-suspect--4.
export function suspectClass(index) {
  const n = suspectColour(index);
  return n === 1 ? "" : `cc-suspect--${n}`;
}
