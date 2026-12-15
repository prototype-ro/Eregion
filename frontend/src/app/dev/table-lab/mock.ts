/* Made-up board for the table lab: public Scryfall card images, no player data. */
export type LabKind = "land" | "creature" | "other" | "hand";
export interface LabCard { name: string; kind: LabKind; pt: string | null; full: string; art: string }

export const CARDS: LabCard[] = [
  {
    "name": "Island",
    "kind": "land",
    "pt": null,
    "full": "https://cards.scryfall.io/normal/front/1/3/1335d293-3dd2-4f13-bd2c-22181f4528ee.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/1/3/1335d293-3dd2-4f13-bd2c-22181f4528ee.jpg"
  },
  {
    "name": "Mountain",
    "kind": "land",
    "pt": null,
    "full": "https://cards.scryfall.io/normal/front/8/5/85177bd7-6c50-48da-b692-ae5fe7bd357c.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/8/5/85177bd7-6c50-48da-b692-ae5fe7bd357c.jpg"
  },
  {
    "name": "Plains",
    "kind": "land",
    "pt": null,
    "full": "https://cards.scryfall.io/normal/front/0/9/09ac862f-0a51-44dd-b86f-9412b8218b13.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/0/9/09ac862f-0a51-44dd-b86f-9412b8218b13.jpg"
  },
  {
    "name": "Swamp",
    "kind": "land",
    "pt": null,
    "full": "https://cards.scryfall.io/normal/front/b/2/b233b117-9369-45c1-80c5-cc857386b6be.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/b/2/b233b117-9369-45c1-80c5-cc857386b6be.jpg"
  },
  {
    "name": "Forest",
    "kind": "land",
    "pt": null,
    "full": "https://cards.scryfall.io/normal/front/2/e/2e781bfd-f8cb-4d20-b977-4359f3a21311.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/2/e/2e781bfd-f8cb-4d20-b977-4359f3a21311.jpg"
  },
  {
    "name": "Command Tower",
    "kind": "land",
    "pt": null,
    "full": "https://cards.scryfall.io/normal/front/a/7/a73297d2-580c-4174-a427-265f6916d09f.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/a/7/a73297d2-580c-4174-a427-265f6916d09f.jpg"
  },
  {
    "name": "Serra Angel",
    "kind": "creature",
    "pt": "4/4",
    "full": "https://cards.scryfall.io/normal/front/b/8/b8c5e74c-96e7-4a1f-93b7-14d776fe4b2d.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/b/8/b8c5e74c-96e7-4a1f-93b7-14d776fe4b2d.jpg"
  },
  {
    "name": "Shivan Dragon",
    "kind": "creature",
    "pt": "5/5",
    "full": "https://cards.scryfall.io/normal/front/7/0/702c4781-670b-49ae-b511-90ed119841b0.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/7/0/702c4781-670b-49ae-b511-90ed119841b0.jpg"
  },
  {
    "name": "Llanowar Elves",
    "kind": "creature",
    "pt": "1/1",
    "full": "https://cards.scryfall.io/normal/front/6/a/6a0b230b-d391-4998-a3f7-7b158a0ec2cd.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/6/a/6a0b230b-d391-4998-a3f7-7b158a0ec2cd.jpg"
  },
  {
    "name": "Grizzly Bears",
    "kind": "creature",
    "pt": "2/2",
    "full": "https://cards.scryfall.io/normal/front/4/0/409f9b88-f03e-40b6-9883-68c14c37c0de.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/4/0/409f9b88-f03e-40b6-9883-68c14c37c0de.jpg"
  },
  {
    "name": "Wind Drake",
    "kind": "creature",
    "pt": "2/2",
    "full": "https://cards.scryfall.io/normal/front/5/e/5e227a63-abea-494e-9d66-6ff0a3da14ca.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/5/e/5e227a63-abea-494e-9d66-6ff0a3da14ca.jpg"
  },
  {
    "name": "Goblin Piker",
    "kind": "creature",
    "pt": "2/1",
    "full": "https://cards.scryfall.io/normal/front/0/8/083ec3e7-950c-4e9d-aba5-02ed13d723f0.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/0/8/083ec3e7-950c-4e9d-aba5-02ed13d723f0.jpg"
  },
  {
    "name": "Baneslayer Angel",
    "kind": "creature",
    "pt": "5/5",
    "full": "https://cards.scryfall.io/normal/front/4/b/4bd3014b-94bb-4a9f-92cf-239a2dcc7e97.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/4/b/4bd3014b-94bb-4a9f-92cf-239a2dcc7e97.jpg"
  },
  {
    "name": "Solemn Simulacrum",
    "kind": "creature",
    "pt": "2/2",
    "full": "https://cards.scryfall.io/normal/front/d/a/daafd816-f7c1-4630-9e5c-a1e5db570a35.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/d/a/daafd816-f7c1-4630-9e5c-a1e5db570a35.jpg"
  },
  {
    "name": "Sol Ring",
    "kind": "other",
    "pt": null,
    "full": "https://cards.scryfall.io/normal/front/f/c/fc817e07-c1f3-469f-9cf7-0945dea7400f.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/f/c/fc817e07-c1f3-469f-9cf7-0945dea7400f.jpg"
  },
  {
    "name": "Arcane Signet",
    "kind": "other",
    "pt": null,
    "full": "https://cards.scryfall.io/normal/front/7/9/795df2ee-fbfc-4961-852c-e3ec50cc52da.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/7/9/795df2ee-fbfc-4961-852c-e3ec50cc52da.jpg"
  },
  {
    "name": "Rhystic Study",
    "kind": "other",
    "pt": null,
    "full": "https://cards.scryfall.io/normal/front/9/f/9f37c5b6-a59c-45cd-9a99-e9357fe9ea1b.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/9/f/9f37c5b6-a59c-45cd-9a99-e9357fe9ea1b.jpg"
  },
  {
    "name": "Smothering Tithe",
    "kind": "other",
    "pt": null,
    "full": "https://cards.scryfall.io/normal/front/8/6/861b5889-0183-4bee-afeb-a4b2aa700a8e.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/8/6/861b5889-0183-4bee-afeb-a4b2aa700a8e.jpg"
  },
  {
    "name": "Lightning Greaves",
    "kind": "other",
    "pt": null,
    "full": "https://cards.scryfall.io/normal/front/6/5/659ef698-96ea-4fa9-b63c-0da93a2d1e78.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/6/5/659ef698-96ea-4fa9-b63c-0da93a2d1e78.jpg"
  },
  {
    "name": "Swiftfoot Boots",
    "kind": "other",
    "pt": null,
    "full": "https://cards.scryfall.io/normal/front/3/b/3b69b12e-ef29-455c-8939-eacf44c6c3f6.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/3/b/3b69b12e-ef29-455c-8939-eacf44c6c3f6.jpg"
  },
  {
    "name": "Lightning Bolt",
    "kind": "hand",
    "pt": null,
    "full": "https://cards.scryfall.io/normal/front/7/6/7673784e-db4b-43a1-8d55-1bb9fc1e284f.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/7/6/7673784e-db4b-43a1-8d55-1bb9fc1e284f.jpg"
  },
  {
    "name": "Counterspell",
    "kind": "hand",
    "pt": null,
    "full": "https://cards.scryfall.io/normal/front/4/f/4f616706-ec97-4923-bb1e-11a69fbaa1f8.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/4/f/4f616706-ec97-4923-bb1e-11a69fbaa1f8.jpg"
  },
  {
    "name": "Swords to Plowshares",
    "kind": "hand",
    "pt": null,
    "full": "https://cards.scryfall.io/normal/front/f/7/f7e12477-d59f-442b-a678-1be746d0b7be.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/f/7/f7e12477-d59f-442b-a678-1be746d0b7be.jpg"
  },
  {
    "name": "Cultivate",
    "kind": "hand",
    "pt": null,
    "full": "https://cards.scryfall.io/normal/front/a/7/a78f5d3f-74d6-4ec1-89c4-e24639d3f4ba.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/a/7/a78f5d3f-74d6-4ec1-89c4-e24639d3f4ba.jpg"
  },
  {
    "name": "Kaalia of the Vast",
    "kind": "hand",
    "pt": "2/2",
    "full": "https://cards.scryfall.io/normal/front/e/7/e71c8c39-3fbb-4a42-9cf6-b3224f5a56fc.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/e/7/e71c8c39-3fbb-4a42-9cf6-b3224f5a56fc.jpg"
  },
  {
    "name": "Demonic Tutor",
    "kind": "hand",
    "pt": null,
    "full": "https://cards.scryfall.io/normal/front/a/2/a24b4cb6-cebb-428b-8654-74347a6a8d63.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/a/2/a24b4cb6-cebb-428b-8654-74347a6a8d63.jpg"
  },
  {
    "name": "Wrath of God",
    "kind": "hand",
    "pt": null,
    "full": "https://cards.scryfall.io/normal/front/1/e/1eac116d-bc78-4585-8b97-2775c3d0bdb4.jpg",
    "art": "https://cards.scryfall.io/art_crop/front/1/e/1eac116d-bc78-4585-8b97-2775c3d0bdb4.jpg"
  }
];
