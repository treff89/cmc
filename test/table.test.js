import test from 'node:test';
import assert from 'node:assert/strict';
import { removeTable } from '../src/core/table.js';

function scene({ nz = 120, table = true } = {}) {
  const nx = 160, ny = 100, d = new Int16Array(nx * ny * nz).fill(-1000); let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const q = x + nx * (y + ny * z), cy = 85 - ((x - 80) / 40) ** 2;
    if (table && Math.abs(y - cy) < 1.5) d[q] = 450 + 80 * rnd();
    const r = Math.hypot(x - 60, y - 50), body = Math.hypot((x - 60) / 40, (y - 50) / 26);
    if (body < 1) d[q] = 45 + 40 * rnd(); // forearm muscle along the slices, resting on the table
    if (r < 9) d[q] = (z % 45 < 3 ? 40 : r > 6 ? 1300 : 250) + 60 * rnd(); // bones end to end, along the slices
  }
  return { dims: [nx, ny, nz], data: d, stepX: [0.7, 0, 0], stepY: [0, 0.7, 0], stepZ: [0, 0, 0.8] };
}
test('the scanner table is erased; bone and soft tissue lying along the slices are not', () => {
  const v = scene(), before = v.data.slice(), r = removeTable(v), nx = 160, ny = 100;
  assert.ok(r.voxels > 0);
  const at = (x, y, z) => v.data[x + nx * (y + ny * z)];
  assert.equal(at(80, 85, 60), -1000); assert.equal(at(20, 83, 10), -1000);
  for (const [x, y] of [[60, 50], [52, 50], [60, 65], [30, 50]]) for (const z of [5, 60, 110]) assert.equal(at(x, y, z), before[x + nx * (y + ny * z)]);
});
test('a scan without a table is left alone', () => {
  const v = scene({ table: false }), before = v.data.slice();
  assert.equal(removeTable(v).voxels, 0); assert.deepEqual(v.data, before);
});
