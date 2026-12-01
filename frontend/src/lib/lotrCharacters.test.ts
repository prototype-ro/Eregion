import { strict as assert } from "node:assert";
import { test } from "node:test";
import { BEYOND_THE_FILMS, characterForRequest, characterGroups, CHARACTER_NOTES, LOTR_CHARACTERS } from "./lotrCharacters.ts";

test("without a library the catalog is offered as it is", () => {
  assert.deepEqual(
    characterGroups([]).map((g) => g.race),
    LOTR_CHARACTERS.map((g) => g.race),
  );
});

test("library characters come first, and an unknown one joins its race", () => {
  const groups = characterGroups([
    { name: "Thranduil", race: "Elves" },
    { name: "Círdan", race: "Elves" },
    { name: "Grishnákh", race: null },
  ]);
  assert.equal(groups[0].race, "Deck library (locked designs)");
  assert.deepEqual(groups[0].characters, ["Thranduil", "Círdan", "Grishnákh"]);
  const elves = groups.find((g) => g.race === "Elves")!;
  assert.ok(elves.characters.includes("Círdan"));
  assert.equal(elves.characters.filter((c) => c === "Thranduil").length, 1);
  assert.deepEqual(groups.at(-1), { race: "Other library", characters: ["Grishnákh"] });
});

test("a less familiar pick is sent with its note, a familiar one by name alone", () => {
  assert.match(characterForRequest("Gothmog, Lord of Balrogs"), /^Gothmog, Lord of Balrogs — .*not the orc Gothmog of the films$/);
  assert.equal(characterForRequest("Frodo Baggins"), "Frodo Baggins");
});

test("every character beyond the films has a note saying who they are", () => {
  const beyond = LOTR_CHARACTERS.find((g) => g.race === BEYOND_THE_FILMS)!;
  for (const name of beyond.characters) assert.ok(CHARACTER_NOTES[name], name);
});
