/**
 * Characters to pick for a proxy card, by race or kind. The Lord of the Rings and The Hobbit (books and films) first; the last
 * group reaches beyond the films into the Silmarillion and the Second Age, each with a note saying who they are. The deck's
 * own character library is added on top.
 */
export interface CharacterGroup {
  race: string;
  characters: string[];
}

export const BEYOND_THE_FILMS = "Beyond the films (Silmarillion and Second Age)";

export const LOTR_CHARACTERS: CharacterGroup[] = [
  { race: "Hobbits", characters: ["Frodo Baggins", "Samwise Gamgee", "Bilbo Baggins", "Merry Brandybuck", "Pippin Took", "Gollum (Sméagol)"] },
  { race: "Elves", characters: ["Galadriel", "Elrond", "Arwen", "Legolas", "Thranduil", "Celeborn", "Haldir", "Glorfindel", "Tauriel"] },
  {
    race: "Men",
    characters: [
      "Aragorn",
      "Boromir",
      "Faramir",
      "Denethor",
      "Théoden",
      "Éowyn",
      "Éomer",
      "Gríma Wormtongue",
      "Isildur",
      "Bard the Bowman",
      "The Mouth of Sauron",
      "The King of the Dead",
      "An Easterling soldier",
      "The Corsairs of Umbar",
    ],
  },
  { race: "Dwarves", characters: ["Gimli", "Thorin Oakenshield", "Balin", "Dáin Ironfoot", "Thráin"] },
  { race: "Wizards", characters: ["Gandalf", "Saruman", "Saruman of Many Colours", "Radagast"] },
  { race: "Ringwraiths", characters: ["The Witch-king of Angmar", "A Nazgûl", "The Nine", "The Nine as living kings", "The Nazgûl in the wraith-world"] },
  { race: "Dark powers", characters: ["Sauron", "The Eye of Sauron", "The Necromancer", "The Balrog", "Shelob"] },
  {
    race: "Dragons, giants and beasts",
    characters: ["Smaug", "The Stone-giants", "A fell beast", "A Warg", "Azog's white Warg", "The Watcher in the Water", "The Crebain", "An Oliphaunt"],
  },
  { race: "Trolls", characters: ["An Olog-hai", "The trolls of Grond", "The cave troll of Moria"] },
  { race: "Orcs and goblins", characters: ["Azog", "Bolg", "Gothmog", "Lurtz", "The Great Goblin", "Uglúk", "Shagrat", "An Uruk-hai"] },
  { race: "Ents and the old forest", characters: ["Treebeard", "Quickbeam", "Old Man Willow", "A Barrow-wight"] },
  { race: "Others", characters: ["Tom Bombadil", "Beorn", "Gwaihir the Windlord"] },
  {
    race: BEYOND_THE_FILMS,
    characters: [
      "Morgoth",
      "Ungoliant",
      "Glaurung",
      "Ancalagon the Black",
      "Gothmog, Lord of Balrogs",
      "Carcharoth",
      "Thuringwethil",
      "Sauron as a werewolf",
      "Ulmo",
      "Túrin Turambar",
      "Fëanor",
      "Annatar",
    ],
  },
];

/** Who a less familiar pick is, in one line, shown under the picker and sent with the request so the engine reads it right. */
export const CHARACTER_NOTES: Record<string, string> = {
  "Saruman of Many Colours": "Saruman as he breaks with the White Council, his robe shimmering with every colour",
  "The Nine as living kings": "the Nazgûl before they fell: kings of Men in crowns, receiving their rings",
  "The Nazgûl in the wraith-world":
    "the Nine as Frodo sees them through the Ring on Weathertop: pale ghostly kings, white and translucent, gaunt grey faces, long white hair, crowns and drawn blades, the Witch-king crowned among them, in a washed-out world of white mist and howling wind",
  "The Necromancer": "Sauron's shadow form at Dol Guldur: a silhouette of smoke and embers hardening into the armoured Dark Lord",
  "The Stone-giants": "mountain-sized beings of rock that fight in the thunderstorms of the Misty Mountains",
  "An Olog-hai": "Sauron's armoured war-troll, with plated jaws and a great blade",
  "The trolls of Grond": "the armoured trolls that push the battering ram Grond against the gate of Minas Tirith",
  "The cave troll of Moria": "the chained cave troll in Balin's tomb",
  "An Easterling soldier": "a soldier of the East in black-and-gold lacquered armour with a masked face",
  "The Corsairs of Umbar": "pirate ships under black sails, crewed by Sauron's allies of the South",
  "Azog's white Warg": "the scarred white giant wolf that Azog rides",
  Lurtz: "the first Uruk-hai, with a white handprint across his face",
  Beorn: "the skin-changer, in his huge black bear form",
  Morgoth:
    "Sauron's master, the first Dark Lord: a giant king in black armour, an iron crown set with three burning jewels that blackened his hands, the war hammer Grond",
  Ungoliant: "a primordial spider made of living darkness that drank the light of the Two Trees",
  Glaurung: "the first dragon: wingless, golden, his gaze freezes those who meet it",
  "Ancalagon the Black": "the greatest of the winged dragons, as large as a mountain range",
  "Gothmog, Lord of Balrogs": "the captain of the Balrogs, a fire-demon with a whip of flame and a black axe, not the orc Gothmog of the films",
  Carcharoth: "a giant wolf with a holy jewel burning inside its belly",
  Thuringwethil: "Sauron's vampire messenger, a woman with great bat wings",
  "Sauron as a werewolf": "Sauron in his First Age shape, a monstrous wolf, master of werewolves",
  Ulmo: "the Lord of Waters rising from the sea in mail of fish-scales, blowing a great horn of white shell",
  "Túrin Turambar": "a cursed hero in a dragon-crested helm, wielding a talking black sword",
  Fëanor: "the fiery elf king who made the three shining jewels, the Silmarils",
  Annatar: "the Lord of Gifts, Sauron's beautiful disguise when he deceived the elven smiths",
};

/** The character as sent to the engine: the name, with its note when it has one. */
export function characterForRequest(name: string): string {
  const note = CHARACTER_NOTES[name];
  return note ? `${name} — ${note}` : name;
}

/**
 * The groups to pick from: the deck's own library first (its characters already have a locked design), then the catalog with any
 * library character it lacks added to its race.
 */
export function characterGroups(library: { name: string; race: string | null }[]): CharacterGroup[] {
  const groups = LOTR_CHARACTERS.map((group) => ({ race: group.race, characters: [...group.characters] }));
  const known = new Set(groups.flatMap((group) => group.characters.map((name) => name.toLowerCase())));
  const extra: string[] = [];
  for (const character of library) {
    if (known.has(character.name.toLowerCase())) continue;
    const group = character.race ? groups.find((g) => g.race.toLowerCase() === character.race!.toLowerCase()) : undefined;
    if (group) group.characters.push(character.name);
    else extra.push(character.name);
  }
  const lib = library.map((character) => character.name);
  return [...(lib.length ? [{ race: "Deck library (locked designs)", characters: lib }] : []), ...groups, ...(extra.length ? [{ race: "Other library", characters: extra }] : [])];
}
