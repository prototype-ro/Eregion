/* The easing curves every motion in the effects lab goes through. Each takes and returns 0 to 1 (outBack overshoots). */

export const clamp01 = (k: number): number => (k < 0 ? 0 : k > 1 ? 1 : k);
export const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
export const linear = (k: number): number => k;
export const inQuad = (k: number): number => k * k;
export const outQuad = (k: number): number => 1 - (1 - k) * (1 - k);
export const inCubic = (k: number): number => k * k * k;
export const outCubic = (k: number): number => 1 - (1 - k) ** 3;
export const inOutCubic = (k: number): number => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
export const inPow = (k: number, n: number): number => k ** n;
export const outQuint = (k: number): number => 1 - (1 - k) ** 5;
/** Runs past the end and comes back; `over` is how far (1.7 is the classic value). */
export const outBack = (k: number, over = 1.7): number => 1 + (over + 1) * (k - 1) ** 3 + over * (k - 1) ** 2;
/** One swing out and back that dies away: starts and ends at 0. */
export const kick = (k: number): number => Math.sin(k * Math.PI * 2) * (1 - k) * (1 - k);
/** Up and down again: 0 at both ends, 1 in the middle. */
export const hump = (k: number): number => Math.sin(clamp01(k) * Math.PI);
/** How far a value moves towards its goal this frame, for a time constant in seconds. The same at any frame rate. */
export const toward = (dt: number, seconds: number): number => (seconds <= 0 ? 1 : 1 - Math.exp(-dt / seconds));
