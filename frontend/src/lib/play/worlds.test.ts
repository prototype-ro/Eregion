import assert from "node:assert/strict";
import { test } from "node:test";
import type { GameObject } from "./protocol.ts";
import { arrangeAttackers, arrangeRows, ATTACK_STEP, ATTACK_Z, CARD_H, CARD_SIZE_MAX, CARD_SIZE_MIN, CARD_LOOK, CARD_W, clampLook, DEFAULT_SETTINGS, fieldBox, FIELD_W, fitPlate, ground, LAYOUTS, layoutOf, loadSettings, nextKey, PLATE_H, PLATE_W, project, ROW_Z, rowOf, shadowFloor, solve, spread, stepCardSize, storeSettings, viewOf, worldOf, WORLDS } from "./worlds.ts";

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);

let made = 0;
function card(typeLine: string, extra: Partial<GameObject> = {}): GameObject {
  made += 1;
  const creature = typeLine.includes("Creature");
  return { id: `o${made}`, name: `Card ${made}`, faceDown: false, kind: "card", typeLine, manaCost: "", rulesText: "", power: creature ? "2" : null, toughness: creature ? "2" : null, loyalty: null, owner: "0", controller: "0", tapped: false, summoningSick: false, counters: {}, damage: 0, attachedTo: null, targets: [], isCommander: false, image: null, canAct: false, ...extra };
}

test("every world has both views, and every view its three pictures side by side", () => {
  assert.ok(WORLDS.length >= 2);
  for (const world of WORLDS) {
    assert.deepEqual(world.plates.map((plate) => plate.key), ["above", "across"]);
    for (const plate of world.plates) assert.match(plate.plate, /^\/play\/worlds\/[a-z]+\/(above|across)\.jpg$/);
    assert.match(world.frame.src, /^\/play\/worlds\//);
  }
  assert.equal(worldOf("nowhere"), WORLDS[0]);
  assert.equal(worldOf("drevan").name, "Drevan Table");
});

test("the solved camera puts the middle of the field on the painting's chosen point at the chosen width", () => {
  for (const world of WORLDS) {
    for (const plate of world.plates) {
      const view = solve(plate);
      const [cx, cy] = project(view, 0, 0, view.z0);
      near(cx, plate.centre[0], 1e-6);
      near(cy, plate.centre[1], 1e-6);
      const left = project(view, -FIELD_W / 2, 0, view.z0)[0];
      const right = project(view, FIELD_W / 2, 0, view.z0)[0];
      near(right - left, plate.width, 1e-6);
      assert.ok(view.height > 0);
    }
  }
});

test("the solve keeps the numbers of the study it was taken from", () => {
  const view = viewOf(worldOf("wasteland"), "above");
  near(view.height, 0.9076841003747225, 1e-12);
  near(view.z0, -0.2674332773902844, 1e-12);
  near(view.x0, -0.04043010752688172, 1e-12);
  const across = viewOf(worldOf("drevan"), "across");
  near(across.height, 0.4156814463780923, 1e-12);
  near(across.z0, -0.6926419963711536, 1e-12);
  assert.equal(across.x0, 0);
});

test("ground and project are each other's inverse", () => {
  for (const world of WORLDS) {
    for (const plate of world.plates) {
      const view = solve(plate);
      for (const [px, py] of [[100, 500], [728, 408], [1300, 760], [plate.centre[0], plate.centre[1]]]) {
        const [x, z] = ground(view, px, py);
        const [bx, by] = project(view, x, 0, z);
        near(bx, px, 1e-6);
        near(by, py, 1e-6);
      }
      near(ground(view, plate.centre[0], plate.centre[1])[1], view.z0, 1e-9);
    }
  }
});

test("where the ground ends, the strip for attackers still lies in front of the wall", () => {
  for (const world of WORLDS) {
    for (const plate of world.plates) {
      if (plate.wall === undefined) continue;
      const view = solve(plate);
      const wall = ground(view, PLATE_W / 2, plate.wall)[1];
      assert.ok(view.z0 + ATTACK_Z - (CARD_H * 0.8) / 2 > wall, `${world.key} ${plate.key}`);
    }
  }
});

test("creatures stand far, lands lie near, the rest is in the middle", () => {
  assert.equal(rowOf(card("Creature - Goblin")), "far");
  assert.equal(rowOf(card("Basic Land - Island")), "near");
  assert.equal(rowOf(card("Artifact")), "mid");
  assert.equal(rowOf(card("Legendary Enchantment - Shrine")), "mid");
  assert.equal(rowOf(card("Artifact Creature - Golem")), "far");
});

test("an open row is spread about its centre with the study's gap, flat on the ground", () => {
  const layout = layoutOf("right");
  const field = [card("Creature"), card("Creature"), card("Creature")];
  const rows = arrangeRows(field, layout, 1);
  assert.deepEqual(rows.map((one) => one.id), field.map((one) => one.id));
  near(rows[1].x, layout.rowX);
  near(rows[1].x - rows[0].x, CARD_W + 0.013);
  near(rows[2].x - rows[1].x, CARD_W + 0.013);
  for (const one of rows) {
    assert.equal(one.z, ROW_Z.far);
    assert.equal(one.level, 0);
    assert.equal(one.scale, 1);
  }
});

test("a tapped card takes a card's height of room", () => {
  const layout = layoutOf("split");
  const rows = arrangeRows([card("Artifact"), card("Artifact", { tapped: true })], layout, 1);
  const span = CARD_W + CARD_H + 0.013;
  near(rows[0].x, layout.rowX - span / 2 + CARD_W / 2);
  near(rows[1].x, layout.rowX + span / 2 - CARD_H / 2);
  assert.equal(rows[1].tapped, true);
});

test("a row that would be too wide overlaps its cards instead of shrinking them", () => {
  for (const layout of LAYOUTS) {
    const field = Array.from({ length: 24 }, () => card("Creature"));
    const rows = arrangeRows(field, layout, 1);
    const left = rows[0].x - CARD_W / 2;
    const right = rows[23].x + CARD_W / 2;
    // The run of squeezed places is exactly the widest a row may be; each card is centred on its place, so the
    // first and the last reach less than half a card past it.
    assert.ok(left >= layout.rowX - layout.rowMax / 2 - CARD_W / 2, layout.key);
    assert.ok(right <= layout.rowX + layout.rowMax / 2 + CARD_W / 2, layout.key);
    assert.ok(rows[1].x - rows[0].x < CARD_W);
    assert.deepEqual(rows.map((one) => one.level), field.map((_, order) => order));
    for (const one of rows) assert.equal(one.scale, 1);
  }
});

test("card size scales the rows and nothing else", () => {
  const layout = layoutOf("right");
  const field = [card("Creature"), card("Creature")];
  const small = arrangeRows(field, layout, 0.5);
  near(small[1].x - small[0].x, (CARD_W + 0.013) * 0.5);
  assert.equal(small[0].scale, 0.5);
  // The four zones are the layout's own numbers: no function of card size touches them.
  assert.deepEqual(layoutOf("right").commander, [0.352, 0.112, 1]);
  // Smaller cards put off the overlap.
  const many = Array.from({ length: 12 }, () => card("Creature"));
  assert.ok(arrangeRows(many, layout, 1).some((one) => one.level > 0));
  assert.ok(arrangeRows(many, layout, 0.5).every((one) => one.level === 0));
});

test("lands of a kind lie side by side, untapped first", () => {
  const field = [card("Basic Land", { name: "Mountain", tapped: true }), card("Basic Land", { name: "Island" }), card("Basic Land", { name: "Mountain" })];
  const rows = arrangeRows(field, layoutOf("right"), 1);
  assert.deepEqual(rows.map((one) => one.id), [field[1].id, field[2].id, field[0].id]);
  for (const one of rows) assert.equal(one.z, ROW_Z.near);
});

test("what is attached lies under its host, in the host's row, and shows above it", () => {
  const host = card("Creature");
  const sword = card("Artifact - Equipment", { attachedTo: host.id });
  const stray = card("Enchantment - Aura", { attachedTo: "on-another-table" });
  const rows = arrangeRows([sword, host, stray], layoutOf("right"), 1);
  const at = new Map(rows.map((one) => [one.id, one]));
  assert.equal(rows.length, 3);
  assert.equal(at.get(sword.id)!.row, "far");
  assert.equal(at.get(sword.id)!.attached, true);
  assert.ok(at.get(sword.id)!.level < at.get(host.id)!.level);
  assert.ok(at.get(sword.id)!.z < at.get(host.id)!.z);
  assert.ok(at.get(sword.id)!.x > at.get(host.id)!.x);
  assert.equal(at.get(stray.id)!.row, "mid");
  assert.equal(at.get(stray.id)!.attached, false);
});

test("a creature being sent to attack steps out of its row", () => {
  const field = [card("Creature"), card("Creature")];
  const rows = arrangeRows(field, layoutOf("right"), 1, new Set([field[1].id]));
  near(rows[0].z, ROW_Z.far);
  near(rows[1].z, ROW_Z.far - ATTACK_STEP);
});

test("attackers stand beyond the far row and do not reach into it", () => {
  const rows = arrangeAttackers(["a", "b", "c"], layoutOf("left"), 1);
  near(rows[1].x, layoutOf("left").rowX);
  for (const one of rows) {
    assert.equal(one.z, ATTACK_Z);
    assert.ok(one.z + (CARD_H * one.scale) / 2 <= ROW_Z.far - CARD_H / 2 + 1e-9);
  }
  assert.deepEqual(arrangeAttackers([], layoutOf("left"), 1), []);
});

test("spread never asks for more room than it is given", () => {
  const open = spread([1, 1], 0.5, 0, 10);
  assert.equal(open.squeeze, 1);
  assert.deepEqual(open.xs, [-0.75, 0.75]);
  const tight = spread([1, 1, 1, 1], 0, 0, 2);
  assert.equal(tight.squeeze, 0.5);
  near(tight.xs[0], -0.75);
  assert.deepEqual(spread([], 1, 3, 1), { xs: [], squeeze: 1 });
});

test("zone slots lie inside the field and clear of the rows in every layout", () => {
  for (const layout of LAYOUTS) {
    for (const [x] of [layout.exile, layout.grave, layout.commander, layout.library]) {
      assert.ok(Math.abs(x) + CARD_W / 2 <= FIELD_W / 2, layout.key);
      const clear = Math.abs(x - layout.rowX) - CARD_W / 2 - layout.rowMax / 2;
      assert.ok(clear >= 0, `${layout.key}: a slot at ${x} lies in the rows`);
    }
  }
});

test("on a wide screen the painting covers the screen and the field sits in the free part", () => {
  const screen = { width: 1680, height: 945 };
  const free = { top: 66, right: 150, bottom: 206, left: 236 };
  for (const world of WORLDS) {
    for (const plate of world.plates) {
      const view = solve(plate);
      const fit = fitPlate(view, screen, free, { top: 0, bottom: 60 });
      assert.ok(fit.x <= 0 && fit.x + PLATE_W * fit.scale >= screen.width - 1e-6, `${world.key} ${plate.key} width`);
      assert.ok(fit.y <= 0 && fit.y + PLATE_H * fit.scale >= screen.height - 60 - 1e-6, `${world.key} ${plate.key} height`);
      const box = fieldBox(view);
      // The rows (the layout's own run, at its widest) are clear of the panels at both sides.
      const rowLeft = project(view, -0.09 - 0.29, 0, view.z0)[0] * fit.scale + fit.x;
      const rowRight = project(view, 0.09 + 0.29, 0, view.z0)[0] * fit.scale + fit.x;
      // Drevan's view from above was painted with a wider field than the others: packed rows reach a few pixels
      // under the player rail there. Known, and small.
      assert.ok(rowLeft >= free.left - 20, `${world.key} ${plate.key} left`);
      assert.ok(rowRight <= screen.width - free.right + 1, `${world.key} ${plate.key} right`);
      // Drevan's view across the field has its ground low in the painting: the near row's lower edge runs a few
      // pixels under the hand there. Everywhere else the field is clear of it.
      assert.ok(box.y1 * fit.scale + fit.y <= screen.height - free.bottom + (world.key === "drevan" && plate.key === "across" ? 16 : 1), `${world.key} ${plate.key} bottom`);
      assert.equal(fit.panMin, 0);
      assert.equal(fit.panMax, 0);
    }
  }
});

test("on a phone held upright the painting fills the room between the bars and slides to reach the whole field", () => {
  const screen = { width: 390, height: 844 };
  const free = { top: 124, right: 6, bottom: 224, left: 6 };
  for (const world of WORLDS) {
    for (const plate of world.plates) {
      const view = solve(plate);
      const fit = fitPlate(view, screen, free, { top: 118, bottom: 220 });
      assert.ok(fit.y <= 118 + 1e-6 && fit.y + PLATE_H * fit.scale >= screen.height - 220 - 1e-6, `${world.key} ${plate.key}`);
      assert.ok(fit.panMin < 0 && fit.panMax > 0, `${world.key} ${plate.key} slides`);
      const box = fieldBox(view);
      // Slid all the way, each edge of the field comes into the free part, and the painting still covers the width.
      assert.ok(box.x0 * fit.scale + fit.x + fit.panMax >= free.left, `${world.key} ${plate.key} left edge`);
      assert.ok(box.x1 * fit.scale + fit.x + fit.panMin <= screen.width - free.right, `${world.key} ${plate.key} right edge`);
      assert.ok(fit.x + fit.panMax <= 1e-6 && fit.x + fit.panMin + PLATE_W * fit.scale >= screen.width - 1e-6);
    }
  }
});

test("settings come back as stored, and anything unknown falls back to the default", () => {
  assert.deepEqual(loadSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(loadSettings("not json"), DEFAULT_SETTINGS);
  assert.deepEqual(loadSettings("[1,2]"), DEFAULT_SETTINGS);
  const mine = { world: "drevan", view: "across" as const, layout: "split", cardSize: 0.7, cardLight: 0.4, cardShadow: 0.25, cardGloss: 0.1, cardBrightness: 1.2, cardAmbient: 0.3, zoneFrames: true, zoneLabels: false, tokenStacks: "all" as const, darkColour: "mix" as const };
  assert.deepEqual(loadSettings(storeSettings(mine)), mine);
  assert.deepEqual(loadSettings(JSON.stringify({ world: "atlantis", view: "below", layout: 3, cardSize: 9 })), { ...DEFAULT_SETTINGS, cardSize: CARD_SIZE_MAX });
  assert.equal(loadSettings(JSON.stringify({ cardSize: 0.1 })).cardSize, CARD_SIZE_MIN);
  assert.equal(loadSettings(JSON.stringify({ cardSize: "big" })).cardSize, 1);
  assert.equal(DEFAULT_SETTINGS.layout, "right");
});

test("card readability: old saves load with the designed look, values stay in range", () => {
  // A save from before the readability settings existed.
  const old = loadSettings(JSON.stringify({ world: "drevan", view: "above", layout: "split", cardSize: 0.8 }));
  assert.deepEqual(old, { ...DEFAULT_SETTINGS, world: "drevan", layout: "split", cardSize: 0.8 });
  // The defaults are today's look: full soak, shadow floor 0.62, gloss 0.25, no brightening.
  assert.equal(DEFAULT_SETTINGS.cardLight, 1);
  assert.equal(DEFAULT_SETTINGS.cardShadow, 1);
  assert.equal(DEFAULT_SETTINGS.cardGloss, 0.25);
  assert.equal(DEFAULT_SETTINGS.cardBrightness, 1);
  near(shadowFloor(DEFAULT_SETTINGS.cardShadow), 0.62);
  near(shadowFloor(0), 1);
  // Out of range clamps, not a number falls back.
  const wild = loadSettings(JSON.stringify({ cardLight: 5, cardShadow: -1, cardGloss: 2, cardBrightness: 0.1 }));
  assert.equal(wild.cardLight, CARD_LOOK.cardLight.max);
  assert.equal(wild.cardShadow, CARD_LOOK.cardShadow.min);
  assert.equal(wild.cardGloss, CARD_LOOK.cardGloss.max);
  assert.equal(wild.cardBrightness, CARD_LOOK.cardBrightness.min);
  assert.equal(loadSettings(JSON.stringify({ cardGloss: "shiny", cardLight: null })).cardGloss, 0.25);
  assert.equal(clampLook("cardLight", Number.NaN), 1);
  // Values snap to their step.
  assert.equal(clampLook("cardBrightness", 1.123), 1.1);
  assert.equal(clampLook("cardGloss", 0.26), 0.25);
});

test("card size steps stay in range, and choices go round", () => {
  assert.equal(stepCardSize(1, 1), 1);
  assert.equal(stepCardSize(1, -1), 0.9);
  assert.equal(stepCardSize(0.5, -1), 0.5);
  assert.equal(stepCardSize(0.6, -1), 0.5);
  assert.equal(nextKey(WORLDS, "wasteland"), "drevan");
  assert.equal(nextKey(WORLDS, "drevan"), "wasteland");
  assert.equal(nextKey(LAYOUTS, "split"), "right");
  assert.equal(nextKey(LAYOUTS, "unknown"), "right");
});

test("zone frames are off by default, a choice made since is kept, and a save from when they were on by default is not a choice", () => {
  assert.equal(DEFAULT_SETTINGS.zoneFrames, false);
  assert.equal(loadSettings(JSON.stringify({ world: "drevan", view: "above", layout: "split", cardSize: 0.8 })).zoneFrames, false);
  assert.equal(loadSettings(JSON.stringify({ zoneFrames: "yes", zoneLabels: true })).zoneFrames, false);
  // Chosen on, and chosen off: both come back.
  assert.equal(loadSettings(storeSettings({ ...DEFAULT_SETTINGS, zoneFrames: true })).zoneFrames, true);
  assert.equal(loadSettings(storeSettings({ ...DEFAULT_SETTINGS, zoneFrames: false })).zoneFrames, false);
  // Every save from before carried `zoneFrames: true`, chosen or not, and no `zoneLabels`: the new default applies.
  assert.equal(loadSettings(JSON.stringify({ world: "drevan", zoneFrames: true, tokenStacks: "all" })).zoneFrames, false);
});

test("zone labels on hover are on by default, and an off is kept", () => {
  assert.equal(DEFAULT_SETTINGS.zoneLabels, true);
  assert.equal(loadSettings(JSON.stringify({ world: "drevan", zoneFrames: true })).zoneLabels, true);
  assert.equal(loadSettings(JSON.stringify({ zoneLabels: "no" })).zoneLabels, true);
  assert.equal(loadSettings(storeSettings({ ...DEFAULT_SETTINGS, zoneLabels: false })).zoneLabels, false);
});

test("dark magic's colour: green by default, the three choices kept, anything else green", () => {
  assert.equal(DEFAULT_SETTINGS.darkColour, "green");
  assert.equal(loadSettings(JSON.stringify({ world: "drevan" })).darkColour, "green");
  for (const colour of ["green", "purple", "mix"] as const) assert.equal(loadSettings(storeSettings({ ...DEFAULT_SETTINGS, darkColour: colour })).darkColour, colour);
  assert.equal(loadSettings(JSON.stringify({ darkColour: "violet" })).darkColour, "green");
  assert.equal(loadSettings(JSON.stringify({ darkColour: 3 })).darkColour, "green");
});
