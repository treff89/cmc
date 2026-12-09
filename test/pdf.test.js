import test from 'node:test';
import assert from 'node:assert/strict';
import { PdfDoc } from '../src/app/pdf.js';

test('PDF writer produces a well-formed file with a valid xref', async () => {
  globalThis.atob ??= (b) => Buffer.from(b, 'base64').toString('binary');
  const doc = new PdfDoc();
  doc.heading('Plan — test');
  doc.para('Lengthening ≥ 2 mm · 15° neck (é, ü)');
  doc.table([['Cup', 'conical 9 mm'], ['Lengthening', '+1.0 mm', 'warn']]);
  const bytes = new Uint8Array(await doc.build().arrayBuffer());
  const s = Buffer.from(bytes).toString('latin1');
  assert.ok(s.startsWith('%PDF-1.4'));
  const start = Number(/startxref\n(\d+)/.exec(s)[1]);
  assert.equal(s.slice(start, start + 4), 'xref');
  const offs = [...s.slice(start).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
  for (const [i, o] of offs.entries()) assert.equal(s.slice(o, o + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`);
});
