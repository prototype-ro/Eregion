/**
 * The soaked card face's own lines in the physical shader (painted.ts, cardFace): the painting's light on the card,
 * its readability settings, summoning sickness and its hit flash. A pure module so the effects' splice into the same
 * face (fx/spellFace.ts) is tested against exactly this text (lib/play/spellSplice.test.ts).
 */

/** The face's last colour line: the spell layer adds its own light after it. */
export const SOAK_LAST = "gl_FragColor.rgb = gl_FragColor.rgb * uDim + uHitC * uHitK;";

const SOAK_PARS = "uniform sampler2D uGlow;\nuniform vec2 uOrigin;\nuniform vec2 uSize;\nuniform vec3 uMean;\nuniform float uSoak;\nuniform float uSick;\nuniform float uDim;\nuniform vec3 uHitC;\nuniform float uHitK;\nuniform vec2 uClamp;\nuniform float uBright;\nuniform float uAmbient;\nvoid main() {";

const SOAK_OPAQUE = `#include <opaque_fragment>
  vec3 plateLight = clamp(texture2D(uGlow, clamp((gl_FragCoord.xy - uOrigin) / uSize, 0.0, 1.0)).rgb / uMean, uClamp.x, uClamp.y);
  gl_FragColor.rgb *= max(mix(vec3(1.0), plateLight, uSoak), vec3(0.12)) * uBright;
  gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722))), uSick * 0.55) * (1.0 - uSick * 0.22);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, max(gl_FragColor.rgb, diffuseColor.rgb), uAmbient);
  ${SOAK_LAST}`;

/** The soaked face's replacements in a physical material's fragment shader. */
export function soakText(fragment: string): string {
  return fragment.replace("void main() {", SOAK_PARS).replace("#include <opaque_fragment>", SOAK_OPAQUE);
}
