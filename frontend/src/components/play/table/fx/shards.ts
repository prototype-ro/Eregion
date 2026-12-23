/*
 * A card cut into irregular pieces around a point, for the Shatter death (the game table's layer.ts and the effects
 * lab's stage). Each piece is the part of the card nearest one of a few scattered seeds. Points are in scene units
 * about the card's middle, x across the card, y up it.
 */

import * as THREE from "three";
import { CARD_H as CH, CARD_W as CW } from "@/lib/play/worlds";

export interface Piece { points: Array<[number, number]>; cx: number; cy: number }

const rand = (a: number, b: number) => a + Math.random() * (b - a);

export function cutCard(hx: number, hy: number, n: number): Piece[] {
  const seeds: Array<[number, number]> = [];
  const turnBy = Math.random() * Math.PI * 2;
  for (let i = 0; i < n; i += 1) {
    const a = turnBy + (i / n) * Math.PI * 2 + rand(-0.35, 0.35);
    const r = i === 0 ? 0.004 : rand(0.014, 0.05);
    seeds.push([Math.max(-CW * 0.46, Math.min(CW * 0.46, hx + Math.cos(a) * r)), Math.max(-CH * 0.46, Math.min(CH * 0.46, hy + Math.sin(a) * r * 1.3))]);
  }
  const pieces: Piece[] = [];
  seeds.forEach(([sx, sy], i) => {
    let poly: Array<[number, number]> = [[-CW / 2, -CH / 2], [CW / 2, -CH / 2], [CW / 2, CH / 2], [-CW / 2, CH / 2]];
    seeds.forEach(([ox, oy], j) => {
      if (i === j || poly.length < 3) return;
      // Keep the side of the line halfway between the two seeds that is nearer this one.
      const nx = ox - sx;
      const ny = oy - sy;
      const edge = (nx * (sx + ox) + ny * (sy + oy)) / 2;
      const next: Array<[number, number]> = [];
      for (let k = 0; k < poly.length; k += 1) {
        const a = poly[k];
        const b = poly[(k + 1) % poly.length];
        const da = nx * a[0] + ny * a[1] - edge;
        const db = nx * b[0] + ny * b[1] - edge;
        if (da <= 0) next.push(a);
        if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
          const t = da / (da - db);
          next.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        }
      }
      poly = next;
    });
    if (poly.length < 3) return;
    let cx = 0;
    let cy = 0;
    for (const [x, y] of poly) {
      cx += x;
      cy += y;
    }
    pieces.push({ points: poly, cx: cx / poly.length, cy: cy / poly.length });
  });
  return pieces;
}

/** A flat piece's geometry: its corners about its own middle, the card's picture mapped on, facing +z. */
export function pieceGeometry(piece: Piece): THREE.BufferGeometry {
  const n = piece.points.length;
  const at = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const normal = new Float32Array(n * 3);
  piece.points.forEach(([x, y], i) => {
    at[i * 3] = x - piece.cx;
    at[i * 3 + 1] = y - piece.cy;
    uv[i * 2] = x / CW + 0.5;
    uv[i * 2 + 1] = y / CH + 0.5;
    normal[i * 3 + 2] = 1;
  });
  const index: number[] = [];
  for (let i = 1; i < n - 1; i += 1) index.push(0, i, i + 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(at, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  geometry.setIndex(index);
  return geometry;
}
