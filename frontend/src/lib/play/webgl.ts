/*
 * Whether this browser can draw the table in 3D. A browser with hardware acceleration turned off, a blocked graphics
 * driver or too many open 3D pages has no WebGL; the table then says so instead of failing to start.
 */

/** The part of a canvas element the probe uses, so it can be tested without a browser. */
export interface GlCanvas {
  getContext(kind: string): unknown;
}

/** True when a WebGL context can be made. The probe's own context is given back at once, as browsers allow few. */
export function webglWorks(make: () => GlCanvas | null): boolean {
  try {
    const canvas = make();
    if (!canvas) return false;
    const context = (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) as { getExtension?: (name: string) => { loseContext?: () => void } | null } | null;
    if (!context) return false;
    context.getExtension?.("WEBGL_lose_context")?.loseContext?.();
    return true;
  } catch {
    return false;
  }
}
