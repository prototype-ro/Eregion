import assert from "node:assert/strict";
import { test } from "node:test";
import { angleOf, GUESS, guidesFromPlate, labWorld, LIGHT_GUESS, plateFromGuides, sampleLight, sunFrom, worldKey, worldLiteral } from "./worldLab.ts";
import { project, ROW_Z, solve, WORLDS } from "./worlds.ts";

test("guides and plates are each other's inverse for every painting in use", () => {
  for (const world of WORLDS) {
    for (const plate of world.plates) {
      const back = plateFromGuides(guidesFromPlate(plate), plate.key, plate.plate, plate.name);
      assert.ok(Math.abs(back.pitch - plate.pitch) < 0.6, `${world.key} ${plate.key} pitch ${back.pitch} for ${plate.pitch}`);
      assert.ok(Math.abs(back.centre[1] - plate.centre[1]) <= 2, `${world.key} ${plate.key} centre ${back.centre[1]}`);
      assert.ok(Math.abs(back.width - plate.width) <= 4, `${world.key} ${plate.key} width ${back.width}`);
      assert.equal(back.wall, plate.wall);
    }
  }
});

test("the solved camera puts the rows on the guides", () => {
  const guides = { farY: 300, nearY: 560, nearW: 1040, centreX: 700, focal: 1000, fire: [50, 60] as [number, number], wall: null };
  const view = solve(plateFromGuides(guides, "above", "x"));
  const far = project(view, 0, 0, view.z0 + ROW_Z.far);
  const near = project(view, 0, 0, view.z0 + ROW_Z.near);
  const left = project(view, -0.4, 0, view.z0 + ROW_Z.near);
  const right = project(view, 0.4, 0, view.z0 + ROW_Z.near);
  assert.ok(Math.abs(far[1] - 300) < 3, `far ${far[1]}`);
  assert.ok(Math.abs(near[1] - 560) < 3, `near ${near[1]}`);
  assert.ok(Math.abs(right[0] - left[0] - 1040) < 5, `width ${right[0] - left[0]}`);
  assert.ok(Math.abs(far[0] - 700) < 2);
});

test("guides no camera can satisfy still give a usable plate", () => {
  const plate = plateFromGuides({ ...GUESS.above, farY: 10, nearY: 800, nearW: 300 }, "above", "x");
  assert.ok(Number.isFinite(plate.pitch) && plate.pitch >= 4 && plate.pitch <= 90);
  assert.ok(Number.isFinite(plate.width) && Number.isFinite(plate.centre[1]));
  const flat = plateFromGuides({ ...GUESS.above, farY: 400, nearY: 400 }, "above", "x");
  assert.ok(Number.isFinite(solve(flat).height));
});

test("the guesses are a steep view and a low one", () => {
  assert.ok(plateFromGuides(GUESS.above, "above", "x").pitch > 70);
  const across = plateFromGuides(GUESS.across, "across", "x");
  assert.ok(across.pitch < 35);
  assert.equal(across.wall, 345);
});

test("a light's angle and direction agree", () => {
  for (const angle of [-150, -90, -20, 0, 45, 90, 180]) assert.equal(angleOf(sunFrom(angle)), angle);
  assert.deepEqual(sunFrom(0), [0, 0.8, -0.95]);
  assert.deepEqual(sunFrom(90), [0.95, 0.8, 0]);
});

test("sampling reads the light, its side, the hue and the shadow from the pixels", () => {
  // A dark blue-green picture with a bright warm patch at the top left.
  const width = 20;
  const height = 10;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const lamp = x < 4 && y < 3;
      const shade = y > 7;
      const rgb = lamp ? [255, 200, 120] : shade ? [4, 8, 10] : [30, 110, 120];
      pixels.set([...rgb, 255], at);
    }
  }
  const light = sampleLight(pixels, width, height);
  assert.ok(light.angle < -20 && light.angle > -90, `angle ${light.angle}`);
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(light.accent.slice(at, at + 2), 16));
  assert.ok(b > r && g > r, `accent ${light.accent}`);
  const [hr, , hb] = [1, 3, 5].map((at) => parseInt(light.hot.slice(at, at + 2), 16));
  assert.ok(hr > hb, `hot ${light.hot}`);
  const deep = [1, 3, 5].map((at) => parseInt(light.deep.slice(at, at + 2), 16));
  assert.ok(Math.max(...deep) <= 18, `deep ${light.deep}`);
  assert.deepEqual(sampleLight(new Uint8ClampedArray(0), 0, 0), LIGHT_GUESS);
});

test("the literal is what worlds.ts holds", () => {
  const plates = [plateFromGuides(GUESS.above, "above", "blob:abc"), plateFromGuides(GUESS.across, "across", "blob:def")];
  const text = worldLiteral(labWorld(worldKey("Grey Havens!"), "Grey Havens!", plates, LIGHT_GUESS));
  assert.match(text, /key: "grey-havens",/);
  assert.match(text, /plate: at\("grey-havens", "above\.jpg"\), focal: 1100, pitch: 78(\.\d)?, centre: \[728, 415\], width: 1000, fire: \[110, 60\] \},/);
  assert.match(text, /plate: at\("grey-havens", "across\.jpg"\).*wall: 345 \},/);
  assert.match(text, /sun: \{ color: "#e8e2d4", power: 2\.3, from: \[-0\.32, 0\.8, -0\.89\] \},/);
  assert.match(text, /deep: \[10, 12, 14\],/);
  assert.ok(!text.includes("blob:"));
  // It is a World: evaluating it gives the same object back.
  const at = (world: string, file: string) => `/play/worlds/${world}/${file}`;
  const made = new Function("at", `return [${text}][0];`)(at);
  assert.equal(made.plates[0].plate, "/play/worlds/grey-havens/above.jpg");
  assert.equal(made.plates.length, 2);
});
