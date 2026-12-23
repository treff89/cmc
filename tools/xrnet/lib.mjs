// Shared helpers of the validation jobs (Node): DICOM folder -> volume, thumb-base crop -> segmentation, small PNG writer.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
import { StudyLoader } from '../../src/dicom/index.js';
export async function loadDicomDir(dir, pick) {
  const files = [];
  (function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f), st = fs.statSync(p); if (st.isDirectory()) walk(p); else files.push({ name: path.relative(dir, p), size: st.size, read: async () => { const b = fs.readFileSync(p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); } }); } })(dir);
  const L = new StudyLoader(), r = await L.scan(files, () => {});
  console.log(r.series.map((s) => `${s.modality} "${s.description}" ${s.numSlices}`).join(' | '));
  let ser = pick ? r.series.filter(pick) : r.series; if (!ser.length) ser = r.series.filter((s) => s.modality === 'CT');
  const s = ser.sort((a, b) => (b.numSlices || 0) - (a.numSlices || 0))[0];
  return { vol: await L.buildVolume(s.id, () => {}), info: s };
}
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/** Write 8-bit grey (ch 1) or RGB (ch 3) pixels as PNG. */
export function writePNG(file, w, h, px, ch = 1) {
  const raw = Buffer.alloc(h * (w * ch + 1)); for (let y = 0; y < h; y++) Buffer.from(px.buffer, px.byteOffset + y * w * ch, w * ch).copy(raw, y * (w * ch + 1) + 1);
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(8 + d.length + 4); o.writeUInt32BE(d.length, 0); b.copy(o, 4); o.writeUInt32BE(crc(b), 8 + d.length); return o; };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = ch === 3 ? 2 : 0;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
