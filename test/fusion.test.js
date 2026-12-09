import test from 'node:test';
import assert from 'node:assert/strict';
import { splitFused, tiltToPast, osteotomyFaces } from '../src/cmc/fusion.js';
import { mergeEnclosed } from '../src/cmc/segment.js';
import { indexToWorld } from '../src/core/affine.js';

// a 1 mm grid with identity orientation; indexToWorld reads the grid's own affine
const grid = (n) => ({ dims: [n, n, n], voxel: 1, origin: [0, 0, 0], stepX: [1, 0, 0], stepY: [0, 1, 0], stepZ: [0, 0, 1] });

test('marrow enclosed by one bone is merged into it', () => {
  const n = 20, lab = new Int32Array(n ** 3);
  for (let z = 4; z < 16; z++) for (let y = 4; y < 16; y++) for (let x = 4; x < 16; x++) lab[x + n * (y + n * z)] = (x > 6 && x < 13 && y > 6 && y < 13 && z > 6 && z < 13) ? 2 : 1;
  // a separate bone across a gap stays separate
  for (let z = 4; z < 8; z++) for (let y = 4; y < 8; y++) for (let x = 17; x < 20; x++) lab[x + n * (y + n * z)] = 3;
  assert.equal(mergeEnclosed(lab, [n, n, n], 3), 1);
  assert.equal(lab.filter((v) => v === 2).length, 0);
  assert.ok(lab.some((v) => v === 3));
});

test('fused block splits at the cut, with a wafer removed', () => {
  const n = 30, g = grid(n), lab = new Int32Array(n ** 3);
  for (let z = 2; z < 28; z++) for (let y = 10; y < 20; y++) for (let x = 10; x < 20; x++) lab[x + n * (y + n * z)] = 5;
  const p0 = indexToWorld(g, 15, 15, 12), p1 = indexToWorld(g, 15, 15, 13);
  const nz = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], L = Math.hypot(...nz);
  const o = { p: indexToWorld(g, 15, 15, 12.5), n: nz.map((v) => v / L), gap: 3 };
  const sp = splitFused(lab, g, 5, 9, o);
  assert.equal(sp.trapVoxels, 10 * 10 * 11); // z 2..12
  assert.equal(sp.waferVoxels, 10 * 10 * 3); // z 13..15
  assert.equal(sp.m1Voxels, 10 * 10 * 12); // z 16..27
  const f = osteotomyFaces(sp.labels, g, { trapezium: 9, m1: 5 }, o);
  assert.ok(f.dast && f.m1base && f.dast.osteotomy);
});

test('cut tilts toward the PAST by the given share', () => {
  const o = { p: [0, 0, 0], n: [0, 0, 1], gap: 0 };
  const t = tiltToPast(o, [1, 0, 0], 0.5);
  assert.ok(Math.abs((Math.acos(t.n[2]) * 180) / Math.PI - 45) < 1e-6 && t.n[0] > 0 && t.pastW === 0.5);
  // a PAST normal pointing back toward the trapezium is turned round first: no tilt for an anti-parallel normal
  const u = tiltToPast(o, [0, 0, -1], 0.5);
  assert.ok(Math.abs(u.n[2] - 1) < 1e-9);
});
