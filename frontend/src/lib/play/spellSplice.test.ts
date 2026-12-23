import assert from "node:assert/strict";
import { test } from "node:test";
import { ShaderLib } from "three";
import { FACE_GLOW_AFTER, spliceSpellText } from "../../components/play/table/fx/spellFace.ts";
import { SOAK_LAST, soakText } from "../../components/play/table/soakShader.ts";

const physical = ShaderLib.physical.fragmentShader;

test("the spell layer splices into the table's soaked card face with every anchor found", () => {
  const { text, missing } = spliceSpellText(soakText(physical), SOAK_LAST);
  assert.deepEqual(missing, []);
  assert.ok(text.includes(`${SOAK_LAST}\n  gl_FragColor.rgb += spGlow;`), "the spell light follows the face's last colour line");
  assert.ok(text.includes("uniform float uDim;"), "the face's own uniforms are kept");
  assert.equal(text.split("void main() {").length - 1, 1);
});

test("a face whose last line changed still gets the spell light, before tone mapping, and says what it missed", () => {
  const { text, missing } = spliceSpellText(soakText(physical), "gl_FragColor.rgb = somethingElse;");
  assert.deepEqual(missing, ["gl_FragColor.rgb = somethingElse;"]);
  assert.ok(text.includes("gl_FragColor.rgb += spGlow;\n#include <tonemapping_fragment>"));
});

test("the dying face's anchor is its own line, which the plain physical shader lacks", () => {
  assert.deepEqual(spliceSpellText(physical, FACE_GLOW_AFTER).missing, [FACE_GLOW_AFTER]);
});
