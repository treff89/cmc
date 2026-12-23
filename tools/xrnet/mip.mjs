// mip.mjs DIR OUT.png : the app's own "click the thumb base" preview of a two-hand CT
import { loadDicomDir, writePNG } from './lib.mjs';
import { largeScanPreview } from '../../src/cmc/preview.js';
const { vol, info } = await loadDicomDir(process.argv[2], (s) => s.modality === 'CT' && /Mixed/i.test(s.description || ''));
const p = largeScanPreview(vol);
if (!p) { console.log('hand-sized, no preview'); process.exit(0); }
writePNG(process.argv[3], p.w, p.h, new Uint8Array(p.gray.buffer)); console.log('MIP', process.argv[2], p.w, p.h, 'extent', p.extentMm.join('x'), 'spacing', vol.spacing.map((v) => v.toFixed(2)).join('/'), 'dims', vol.dims.join('/'), info.description);
