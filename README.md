# CMC Planner

3D and 2D planning for thumb carpometacarpal (trapeziometacarpal, CMC1) replacement. It is built around the Keri Medical **TOUCH®** dual-mobility prosthesis and also includes TOUCH® PLUS, Lépine MAÏA® and Osteotec ELiS.

**Live site:** https://treff89.github.io/cmc/

Everything runs in your browser. Scans are never uploaded: the page's Content-Security-Policy forbids network connections (`connect-src 'none'`), and all processing happens in a Web Worker on your machine.

> Planning aid for research and education. **Not a medical device.** Verify every result against the images and the manufacturer's templates.

## What it does

### From a hand/wrist CT (DICOM)

1. **Segmentation.** Bones are separated automatically (valley detection plus a watershed with shape-aware merging and splitting). The tool then identifies M1, the trapezium, M2, M3, the trapezoid and the scaphoid, and the side. *Fix bones* lets you re-assign M1 or trapezium pieces by clicking.
2. **Anatomy.** The tool finds the distal and proximal articular surfaces of the trapezium and the M2 facet. It measures the joint gap, pre-op M1 subluxation and the M1 canal profile (cortical inner width every 1 mm).
3. **Automatic plan (TOUCH defaults).**
   - Cup: 9 mm conical, centred in the trapezium, oriented per Brauns 2019, at a depth that keeps it inside the bone.
   - Stem: the largest size that fills ≤ 79% of the canal.
   - Neck: 15° offset, with its length chosen for the length target.
   - Resection: the M1 base cut perpendicular to its axis, plus a volar beak cut.
4. **Manual adjustment.**
   - Implant system, cup, stem, neck and neck rotation.
   - Cup tilts, shift and depth.
   - The M1 resection level.
   - The beak cut.

   The 3D view updates live and shows the removed bone as a ghost.
5. **Checks.**
   - Cup containment and the thinnest bone wall.
   - Trapezium remaining under the cup pole.
   - Canal fill.
   - Cup tilt relative to the scaphotrapezial surface.
   - Lengthening versus the target, with warnings.
6. **Dynamic impingement.** The thumb is taken through radial × palmar abduction, with pronation coupled to opposition. Every pose is tested for:
   - bone-on-bone impingement;
   - implant-on-bone impingement;
   - neck-on-cup contact (the mobility cone).

   The map shows which bone blocks each position, how much of an editable functional envelope is free, and where the contacts are. *Play circumduction* animates the thumb.
7. **Osteophytes.** Remove bone with a brush, or let *auto-trim* remove exactly what blocks the functional envelope.
8. **Length.**
   - Post-op lengthening of the thumb column, with a warning beyond +2 mm of the target.
   - Pre-op shortening from the M1–M2 arch (Duché & Trabelsi 2022) and the Ledoux M1/M2 ratio, measured on a CT-derived radiograph. The landmarks are placed automatically and can be dragged.

### From a radiograph only (DICOM, PNG or JPEG)

- Calibrate the image, from DICOM pixel spacing with magnification correction or from two points on a known length.
- Click the landmarks: M1 head and base, canal walls at the isthmus, both edges of the distal trapezial surface, the STT joint, and optionally M2 and the arch.
- The tool templates the cup, stem and neck and reports lengthening, stem fill, residual trapezium, the arch deficit and the Ledoux ratio.

### Export

- **PDF report**: implant, positions, length, checks, 3D views, the impingement map and the CT-derived radiograph.
- **Plan JSON**: reload it later on the same scan to continue where you left off.

Both are generated locally.

## Implant data

See [research/implant-dimensions.md](research/implant-dimensions.md). Each dimension is tagged *published*, *measured* or *estimated*, and the app shows the tag.

## Validation so far

Two de-identified cases with known TOUCH implants, each with pre-op CT, pre-op radiographs and post-op radiographs (not distributed):

| Case | Implanted | Auto plan |
|---|---|---|
| 1 | C9 cup, stem 0, S 15° neck | C9, stem 0, S 15° |
| 2 | C9 cup, stem XS, M 15° neck | C9, stem XS, S 15° (M = +2 mm, i.e. lengthening ~3 mm; the arch suggests a pre-op shortening) |

## Development

```
npm ci
npm run dev     # http://localhost:8080, rebuilds on change
npm test        # unit tests (node:test)
npm run build   # dist/ (deployed to GitHub Pages by the workflow)
```

- `src/cmc/`: segmentation, anatomy, planning, kinematics, meshing, implant catalogue, 2D templating.
- `src/dicom/`: DICOM loader (CT series and radiographs; JPEG/JPEG-LS/JPEG 2000 via WASM codecs).
- `src/worker/`: the analysis worker.
- `src/app/`: the user interface (three.js viewer, 2D image editor, impingement map, PDF writer).

## Licence

MIT. Third-party: three.js (MIT), Cornerstone codecs (MIT/BSD).
