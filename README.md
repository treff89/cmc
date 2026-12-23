# CMC Planner

3D and 2D planning for thumb carpometacarpal (trapeziometacarpal, CMC1) replacement. It is built around the Keri Medical **TOUCH®** dual-mobility prosthesis and also includes TOUCH® PLUS, Lépine MAÏA® and Osteotec ELiS.

**Live site:** https://treff89.github.io/cmc/

Everything runs in your browser. Scans are never uploaded: the page's Content-Security-Policy forbids network connections (`connect-src 'none'`), and all processing happens in a Web Worker on your machine.

> Planning aid for research and education. **Not a medical device.** Verify every result against the images and the manufacturer's templates.

## What it does

### From a hand/wrist CT (DICOM)

1. **Segmentation.** Bones are separated automatically (valley detection plus a watershed with shape-aware merging and splitting). The tool then identifies M1, the trapezium, M2, M3, the trapezoid and the scaphoid, and the side. *Fix bones* lets you re-assign M1 or trapezium pieces by clicking. The tool asks rather than plans when the result is not a plausible thumb:
   - M1 longer than 62 mm or shorter than 33 mm;
   - M1 more than 0.92 of M2's length;
   - a "trapezium" touching neither the scaphoid nor the trapezoid. Without this check, a fused thumb's finger ray was taken for it.

   A metacarpal shaft that came out in two pieces (split along its length, or across the middle) is put together again, and a trapezium stuck to its neighbours is cut free when the piece that comes off is a real bone.

   The scaphoid (which gives the PAST) is the trapezium's neighbour that meets the radius. Otherwise it is the most proximal carpal neighbour that touches no metacarpal: the trapezoid meets M2 and the capitate M3. Its contact is often larger than the scaphoid's, and ranking by contact size used to give a PAST from the wrong bone.
2. **Anatomy.** The tool finds the distal and proximal articular surfaces of the trapezium and the M2 facet. It measures the joint gap, pre-op M1 subluxation and the M1 canal profile every 1 mm.
   - **Plausibility:** the two trapezial surfaces normally differ by 2–32° and lie 8–14 mm apart. Outside 38°, 7 mm or 15.5 mm the plan says so, because the trapezium is then probably outlined wrongly.
   - **Side and palm:** the palm is found from the skin (the metacarpals lie right under the back of the hand). Without a second metacarpal the side is left blank rather than guessed.
   - **Cortex and canal:** 72 rays from the centre of each cross-section follow the HU profile. The endosteal and periosteal edges are where it falls to half the local cortical peak (between peak and marrow inside, between peak and soft tissue outside). This holds up where a global threshold fails: thin or porotic cortex, the metaphysis, and a bone the segmentation left hollow or split. The older threshold canal is the fallback when fewer than 70% of the rays show a cortex.
   - **Bone quality screen:** the cancellous HU of the capitate (median ≥ 2 mm inside the bone) and the second metacarpal cortical percentage (2MCP: cortex over total width at mid-diaphysis, radio-ulnar, from the rays). A **red card** appears below 307 HU (Johnson 2016, sens 86% / spec 94% vs DXA) or below 50% 2MCP (Schreiber 2017); an amber one when 2MCP is below 60%. The trapezium HU (the cup bed) is shown too. Case 1 screens osteoporotic on both (262 HU, 44%) and case 2 normal on both (402 HU, 68%). HU depend on the scanner and kernel, so this is a prompt for DXA, not a diagnosis.
3. **Automatic plan (TOUCH defaults).**
   - Cup: 9 mm conical, centred in the trapezium, **parallel to the proximal (scaphotrapezial) articular surface** (PAST): Brauns 2019, Knappe 2024, Athlani 2026. Bone cover is found by moving the cup (radially, or a less deep cut; Van Royen 2025), not by tilting it off the PAST. A tilt costs as much as 0.5% of the cup outside the bone per degree. The trapezial cut is placed to keep the cup inside the bone, and the cup rim is left 1 mm proud of the cut (0.5 mm for spherical cups).
     - Before December 2026 the aim blended in 20% of the distal-surface normal and penalised tilt weakly. Cases 1 and 2 then came out 12–16° radial to the PAST; they are now parallel with the same or better cover.
     - After a fusion takedown the distal face is a saw cut 50–60° off the PAST. The aim used to fall back to that face and tilted the cup ~55° off the PAST.
   - Stem: the largest size that fills ≤ 91% of the canal (width and depth, ray-measured canal), seated flush with the M1 cut. Its axis is fitted to the canal centreline (midway between the endosteal walls) over the stem's length, not to the whole-bone axis, so it sits centred in the canal.
   - Neck: 15° offset, with the length that comes closest to the length target.
   - Length target: taken from the M1–M2 arch, thumb by thumb. It is how far the M1 has sunk below the arch, less the 1.5 mm that joints without wear also show, and between 0 and 2 mm. The cap is there because healthy thumbs differ by about ±3 mm on the arch, and because case 1, with a deficit of about 7 mm, was lengthened by only 1.3 mm at surgery. The target can be typed over.
   - Resection: the M1 base cut perpendicular to its axis, 2.5 mm beyond the centre of the articular surface (2.0 mm before 23 December 2026), plus a volar beak cut. If even the shortest neck lengthens more than 1.5 mm beyond the target, a note says how much more resection would meet it.
4. **Manual adjustment.**
   - Implant system, cup, stem, neck and neck rotation.
   - Cup tilts and shift.
   - Trapezial resection depth, separately from how proud the cup stands above the cut.
   - The M1 resection level, separately from how proud the stem stands above it.
   - The beak cut.

   - Stem shift, tip tilt and rotation away from the fitted canal axis (*Centre in canal* undoes them).

   The 3D view updates live and shows the removed bone as a ghost. Bones start see-through, so the implant shows against the cortices (toggle *See-through bones*). **Click a component** (cup, stem or neck) to get handles in the view: drag an arrow to move it or a ring to turn it; the component follows the mouse and the plan updates on release. The stem has six handles (three shifts, two tilts, rotation), the cup five (it is symmetric about its axis), the neck one (offset rotation). The same adjustments are available as buttons in the menu that opens.
5. **CT sections.** Four oblique CT slices, shown in the side panel and the PDF:
   - the cup in the trapezium, along the cup axis (AP and lateral);
   - the stem in the M1, along the stem (AP and lateral).

   The planned cuts are drawn on them. Surgeons can check bone stock, screw tracks and stem fit as on a film. A wrong identification is also obvious at a glance.
6. **Checks.** *Plan at a glance*, at the top of the panel, sums them up: cup against the PAST, cup in bone, stem in the canal, thumb length, and whatever needs a look.
   - Cup containment and the thinnest bone wall.
   - Trapezium remaining under the cup pole.
   - Canal fill, and how far the stem runs from the middle of the canal (mean and worst).
   - TRAST angle: how far the trapezoid facet leans in under the cup, from the normal of the PAST (Van Royen 2024: mean 33°, perforation likelier from 35°). Before 23 December 2026 the tool measured it from the plane of the PAST, i.e. 90° minus the published angle, and so warned about the roomy trapeziums. In 3D, 27 of 35 healthy wrists reach 35°, so it is mentioned as a note only when the planned cup is also short of bone.
   - Cup tilt relative to the scaphotrapezial surface.
   - Lengthening versus the target, with warnings.
7. **Dynamic impingement.** The thumb is taken through radial × palmar abduction, with pronation coupled to opposition. Every pose is tested for:
   - bone-on-bone impingement;
   - implant-on-bone impingement;
   - neck-on-cup contact (the mobility cone).

   The map shows which bone blocks each position, how much of an editable functional envelope is free, and where the contacts are. Opening the Motion tab plays the thumb automatically: a loop around the functional envelope, then a wider loop toward the limits, with contacts shown live. Click the map to stop at a position.
8. **Osteophytes.** Remove bone with a brush, or let *auto-trim* remove exactly what blocks the functional envelope.
9. **Length.**
   - Post-op lengthening of the thumb column, with a warning beyond +2 mm of the target.
   - Pre-op shortening from the M1–M2 arch (Duché & Trabelsi 2022) and the Ledoux M1/M2 ratio, measured on a **simulated AP radiograph**. Before projecting, the CT thumb is moved rigidly to the radiographic position: 45° radial abduction, in the plane of the palm (adjustable). The rotations follow the joint's two axes (Hollister 1992), so a collapsed or subluxed M1 base stays where the CT shows it. All landmarks, including the four arch points, are placed automatically and can be dragged.

### From a radiograph only (DICOM, PNG or JPEG)

- **Calibrate the image** in one of three ways:
  - DICOM pixel spacing, with magnification correction. The default magnification is **1.03**: on the post-op films of known 9 mm cups the rim projects at 9.2–9.5 mm (1.02–1.05), which fits a hand lying on the detector. 1.20 would need the thumb about 17 cm above the detector.
  - Two points on a known length.
  - For a PNG/JPEG with no marker, an estimate from the M2 length (66 mm assumed, ±7%), flagged as approximate.
- **Two clicks: the M1 head (MCP joint line) and the M1 base (CMC joint line).** The landmark assistant then does the rest:
  - It straightens the image along M1, re-fits the axis to the shaft edges, and snaps both ends to the joint gaps.
  - It places the canal walls at the isthmus (the endosteal radius is where each cortical band is brightest).
  - **Trapezium:** five small neural networks (268,000 weights each) read the two trapezial surfaces, distal (DAST) and proximal (PAST), and the middle of the canal. They run in the browser like everything else. Each looks at the joint twice, slightly shifted, turned or mirrored. The median counts, and the scatter says how far to trust it.
  - They learned from simulated radiographs of hand CTs, where the true surfaces are known, not from hand-drawn lines.
  - When their own answer says that the clicks were off, they look again from the corrected place. They also decide whether an image is inverted (bone dark); a manual toggle stays available.
  - **Guided check:** PAST, canal, DAST, one after the other, each zoomed in. Points can be dragged with a magnifier, nudged with the arrow keys and undone. The plan is marked provisional until the check is done.
  - Points it placed are marked *auto*. A point you move stays put, and the rest follow when an M1 point moves.
  - It warns when the PAST readings scatter by more than 5°, when the two surfaces differ by more than 40° or lie less than 6 mm or more than 18 mm apart, when two readings of the canal disagree, and when M1's length or width is implausible.
  - M2 and the arch points stay optional clicks.
- The tool templates the cup, stem and neck and reports lengthening, stem fill, residual trapezium, the arch deficit and the Ledoux ratio.
- **Defaults** from the TOUCH technique and post-op series:
  - M1 resection 5.5 mm from the base joint line.
  - Neck length closest to the target. The target is 0 until the four optional arch points are placed; then it follows the arch, up to 2 mm.
  - Cup parallel to the PAST, as in the CT plan, centred on the DAST, 2 mm below the surface.
  - Stem on the middle of the canal, not on the line between the two M1 clicks.
  - The cup's 0.5–1 mm countersink is in its proud setting.

### Export

- **PDF report**: implant, positions, length, checks, 3D views, the impingement map and the CT-derived radiograph.
- **Plan JSON**: reload it later on the same scan to continue where you left off.

Both are generated locally.

## Implant data

See [research/implant-dimensions.md](research/implant-dimensions.md). Each dimension is tagged *published*, *measured* or *estimated*, and the app shows the tag.

10. **CMC1 fusion takedown** (tick *CMC1 fusion* on the first page).
   - The fused M1 + trapezium block is found: it is the long bone carrying the fixation hardware, or it can be clicked.
   - Osteotomy 1 (trapezium side) goes through the old joint line. The line is found where the block's cross-section falls fastest from the trapezium to the M1 base.
   - The M1 is usually fused at an angle to the trapezium (65° to the PAST in case 4). So the cut is first squared to the M1 shaft, then turned halfway toward parallel with the PAST. This lets the cup sit parallel to the PAST without losing much M1.
   - Osteotomy 2 (M1 side) is the usual M1 resection, square to the shaft just past the oblique face.
   - An optional wafer takes out more fusion mass when the thumb would be too long.
   - The cut faces become the joint surfaces for the plan. Lengthening is measured against the fused thumb.
   - Click the cut plane (or *Place in 3D*) to move or tilt it with handles or buttons. This is done on the fused pre-op bones with the old hardware shown.
     - The plane moves at once. The bone is re-cut 0.8 s after the last click, and the controls never lock.
     - Changes made during a re-cut are sent as one follow-up with the latest cut. The implant choices are kept.
     - A re-cut only scans the fused block's box and reuses the other bones' statistics and contacts. It no longer re-meshes the hardware.
   - Each cut gets a **cutting guide**: where osteotomy 1 leaves the dorsal, palmar, radial and ulnar cortex, measured from the MP joint (the tip of the M1 head). The guide also gives the M1 left after osteotomy 2. These references can be found in theatre; the old joint line cannot.
   - Old screw tracks within 1 mm of the cup bed or the stem are flagged as a share of the cup or stem surface.
   - The PDF adds a pre-op view of the fused bones with the cut plane and hardware, and a takedown sequence built from the plan.
   - A CMC1 that looks fused or fixed is detected when planned without the tickbox: hardware at the thumb base, or bones that cannot be identified in a scan with metal. A card then offers to re-plan it as a takedown.
11. **Metal** (tick *Remove metal*; ticked automatically with a fusion).
    - Metal (≥ 2600 HU) never belongs to a bone.
    - The bright halo round plates and screws (blooming, partial volume) would otherwise stay on the bone as a crust in the shape of the plate. It is cut out to 0.7 mm, then given back wherever it continues the bone outside the halo (a conditional dilation, no further than the halo is wide).
    - Bone up to a screw thread is kept, but a plate's halo in soft tissue is not. Fixed-margin removal takes away the bone next to the screws as well.
    - The metal is shown as hardware in the pre-op view. Metal found without the option ticked gives a warning.
    - In case 4 this cut 184 mm³ of halo away and kept 355 mm³ of bone touching the metal.

## Implant survival

The **Implant survival** button in the header (or `#survival`) opens a meta-analysis of survival free of revision for every thumb CMC1 implant with published results: dual-mobility (TOUCH, Moovis, MAÏA DM), uncemented single-mobility and reverse (MAÏA, ARPE, Ivory, Isis, CarpoFit, Roseland, Rubis II, Elektra, Motec, Moje, Ledoux), cemented (de la Caffinière, GUEPAR, SR TMC), hemiarthroplasty and interposition implants. Click implants (up to three) for a scatter of their series: one marker per cohort at its longest follow-up, sized by thumbs, with its earlier Kaplan–Meier points. **Combine studies** draws a pooled line and 95% band per implant.

- **Sources:** PubMed search of 2026-12-19 (1,760 records screened; open-access full text where the abstract lacked figures) and the Norwegian Arthroplasty Register's brand-level report (Krukhaug 2014). No other national register publishes CMC1 survival by implant, so the data lean on publications, with their biases (designer and high-volume centres).
- **One cohort counts once:** reports of the same group's patients share a cohort key in `tools/survival/studies.py`; only the longest follow-up is pooled and the others are listed, greyed, under it.
- **Pooling** (`src/survival/meta.js`, tested in `test/survival.test.js`): at each whole year, every series reaching that year contributes its survival there (Kaplan–Meier where published, else the crude proportion unrevised at mean follow-up, linear from 100%). Freeman–Tukey double-arcsine transform, DerSimonian–Laird random effects, I²; the line is non-increasing and drawn only where at least two series reach. Revisions per 100 component-years are pooled on the log scale.
- **Refresh:** add or edit entries in `tools/survival/studies.py` (fields documented at its top; catalogue and the screened-but-unusable list in `implants.py`), then `python3 -I tools/survival/build.py src/survival/data.json` and `npm test`.

## Validation so far

Three de-identified cases with known TOUCH implants (not distributed). Cases 1 and 2 have pre-op CT, pre-op radiographs and post-op radiographs. Case 3 has pre-op radiographs, a pre-op wrist MR and post-op radiographs.

| Case | Implanted | Auto plan |
|---|---|---|
| 1 | C9 cup, stem 0, S 15° neck | C9, stem 0, S 15° |
| 2 | C9 cup, stem XS, M 15° neck | C9, stem XS, M 15° (+2.9 mm for an arch target of 2 mm; S would give +1.0 mm, so the choice between the two is close) |
| 3 | C9 cup (measured), stem 4 | X-ray mode on the pre-op AP: stem 3–4, depending on the canal reading |
| 4 | CMC1 fusion (plate and screws), takedown planned | C9 cup, stem XS, 7.4 mm M1 squaring cut, −0.7 mm net length vs the fused thumb; cup parallel to the PAST after the default cut (18° radial if the cut is moved 4 mm distally, with a note to turn the cut); old screw tracks under 56% of the cup bed (graft warning) |

### Public hand CTs, planned as in the app (December 2026)

23 thumbs of 12 patients from the gout hand dual-energy CTs of Zenodo record 14283402 (CC BY 4.0): scan preview, a click on the thumb base, segmentation, automatic plan. These are gouty hands with erosions and tophi, and some have thin cortices.

| | Before 23 Dec 2026 | Now |
|---|---|---|
| Planned | 12 of 23, several on a wrong bone | 21 of 23 |
| Cup parallel to the PAST | | 18 of 21 at 0°; the others 6°, 6° and 21° (the last one with a warning) |
| Stem to canal centreline | | 0.54 mm on average (0.32–0.79 per thumb), 0.94 mm at the worst level |
| Stem outside bone | | 0% |

- The two thumbs not planned belong to one patient: the trapezium, trapezoid and M2 come out as one bone there, and the app says so.
- In four of the 21 the plan warns that the trapezium is probably outlined wrongly (surfaces too far apart or too steep against each other). In one of them the capitate had been taken for the scaphoid.
- With the M1 cut 0.5 mm deeper and the target from the arch, the default plan lengthens these thumbs by a median 1.5 mm (−0.3 to +2.8), against 2.0 mm (0.2 to 2.5) before. One is lengthened by more than 2 mm, against nine before. Because the stem then sits 0.5 mm deeper in a tapering canal, it is one size smaller in 6 of the 21. Cup direction and stem centring did not change.

### Wrists with a known PAST

Synthetic CT voxelised from the Brown University carpal surface meshes (CC BY-NC 4.0, 19 subjects, 37 wrists with a usable reference; the PAST is taken from the mesh contact with the scaphoid): the planned cup is 2.4° from the true PAST on average (median 1.8°, worst 7.3°). Before it was 3.8° on average and 51° in the worst wrist, where the scaphoid had been taken for M2.

SimTK cmc-ssm (healthy thumb metacarpal and trapezium surfaces, Schneider 2018; 16 subjects, no scaphoid, so no PAST): the distal trapezial surface is found 4.6° (0.3–9.6°) and 0.6 mm from its mesh contact; cup C9 in all, 0.2% outside the trapezium on average.

When no scaphoid is identified (out of the scan, merged with the trapezium in STT arthritis, not recognised), the PAST is estimated from the trapezium's own shape: the mean outward normal of the surface facing away from the distal facet, without what faces M1, M2 or the trapezoid, then a flat-facet fit. With the scaphoid hidden, 36 Brown wrists came out 5.6° on average and 19° at worst from the mesh PAST (the distal facet normal: 12.9° and 34°). The plan marks the PAST as estimated and asks to check the cup tilt against the scan.

### X-ray mode, after two clicks

On simulated radiographs the true PAST is known. 64 films (37 AP of the thumb, 27 PA of the hand) were made from the Brown wrists, which the networks never saw in training, with both clicks up to 2 mm off:

| | Before 23 Dec 2026 | Now |
|---|---|---|
| Planned | 52 of 64 | 64 of 64 |
| Cup to true PAST, median | 27° | 5.2° |
| 90th percentile | 42° | 13° |
| Within 10° | 13% | 81% |
| Stem to canal centreline, mean (same 52 films) | 0.6 mm | 0.75 mm |
| Its worst level, 90th percentile | 3.5 mm | 2.7 mm |

- The old cup followed the distal surface, which is why it was so far off. The stem was already near the canal line and did not gain on these films.
- The app marks 17 of the 64 as uncertain. Among the 47 it does not mark, the cup is a median 4.9° off, 11° at the 90th percentile and **19° at worst**. So the PAST line has to be checked on every film; the guided check starts with it.
- On simulated films of gout patients left out of the training, the PAST came out a median 3° off, 12–14° at the 90th percentile.
- 65 real wrist radiographs of GRAZPEDWRI-DX (children and adolescents, no reference measurements): the marks lie on the joint surfaces by eye in all of them except one wrist with destroyed carpal bones, which the app marks as uncertain. Moving both clicks by up to 2 mm turned the PAST by a median 0.4°, by 1–2° at the 90th percentile and by less than 3° in every film.
- The 15 films used earlier (8 pre-op views of cases 1–3, 7 figures from papers) are harder: laterals, plates, printed letters. There the PAST turns by a median 1.3° and by 9° at the 90th percentile, and 6 of the 15 are marked as uncertain.
- 40 thumbs from 20 hand films of NHANES III (US National Center for Health Statistics; adults of 60 and over, several with thumb-base arthritis), drawn at random: all 40 were planned. The PAST line was a median 4.5° from a line marked by eye beforehand, within 10° in 36 of 40, and 18° at worst; part of that is the curve of the surface, which has no single angle. In subluxed, arthritic joints the **distal** surface came out up to 25° too steep. It sets where the cup is centred, not its tilt, so check it there.
- 266 whole-hand films of the RAM-H1200 test set (adults with rheumatoid arthritis, four Japanese hospitals, every bone outlined; Yang 2026, [arXiv 2605.05616](https://arxiv.org/abs/2605.05616), CC BY-NC-SA 4.0, used for testing only): all 266 were planned from two clicks up to 2 mm off.
  - The cup was a median 4.6° from the PAST taken from the outlines, 11° at the 90th percentile, within 10° in 234 (88%) and 22° at worst.
  - The stem ran a median 0.5 mm from the middle of the bone, 0.8 mm at the 90th percentile.
  - About 4° of this is a constant lean of the reference: the outline includes the rim of the trapezium that overlaps the scaphoid. On the simulated films, where the surface is known in 3D, there is no such lean.
  - Only 4 films were marked as uncertain, and only 1 of the 32 that were more than 10° off. The absence of a warning does not mean that the PAST line is right.
- These films showed that about one in ten ordinary radiographs had been taken for a negative. The networks now decide that.
- The networks learned from ten patients only. Severe collapse, metal and an excised trapezium were not among them.

### M1–M2 arch

M1–M2 arch, simulated AP view from CT vs the real pre-op radiograph, read by eye: case 1 +7.5 mm vs +6.0 to +7.6 mm; case 2 +2.2 mm vs +0.5 to +1.9 mm. In the CT scan position the automatic arch hit its ±8 mm search limit on case 1.

The arch is a rough guide. On 17 healthy Brown wrists it read +1.9 mm at the median with a spread of ±3.3 mm (one standard deviation), and left and right of the same person differed by 1.6 mm. That is why the plan subtracts 1.5 mm and never asks for more than 2 mm. On the public CTs 7 of 20 readings were outside −5 to +10 mm; the app then says that an arch point is probably misplaced. Check the four points on the X-ray view.

On the post-op films of cases 1 and 2 the M1 had been cut 8.7 and 9.5 mm from its base, against 8.1 and 5.9 mm in the earlier default plan, and the thumbs came out about 1.3 mm and 0–2.5 mm longer.

## Testing

- **Unit tests** (`npm test`): X-ray landmark assistant on a synthetic radiograph and, with the networks, on a simulated one with known truth; split metacarpal shafts, the scaphoid after a fusion takedown, cup parallel to the PAST, stem centring, scanner table removal, implant catalogue and provenance, cup profiles, stem taper, neck geometry, 2D templating arithmetic, angle round-trips, arch deficit, cup cavity distance, and PDF structure (xref offsets).
- **End-to-end** in headless Chromium:
  - Both reference cases: segmentation, identification, auto plan, motion map, CT-derived radiograph, PDF, plan JSON save and reload.
  - Real pre-op radiographs in X-ray mode: on case 2 the automatic stem was XS, matching the implant used.
- **Edge cases** (public CTs from the NCI Imaging Data Commons; TCIA collections Soft-tissue-Sarcoma, CMB-MML, EAY131; not redistributed here):
  - Large scans trigger the thumb picker: both hands above the head on a PET/CT, both feet, a femur.
  - On the coarse 3.3 mm PET/CT the app falls back to manual bone identification.
  - A deliberately picked first metatarsal is rejected as "unlike a thumb".
- **Input errors:** non-DICOM files, a truncated DICOM, a 3-slice series, a foreign JSON, a PNG without calibration (two-point calibration), and degenerate landmark placement.
- **X-ray landmark assistant:**
  - **Synthetic radiograph** (unit test): a tubular M1 with a canal, joint gaps, a trapezium and a scaphoid. Joints are found within 1.2 mm from clicks 2–3 mm off. All points agree within 1 mm between two different click pairs. Inverted grey scale is detected, and clicks on soft tissue give warnings.
  - **Real films, two clicks:** the 8 pre-op views of cases 1–3 plus 7 hand figures from open-access papers (PMC).
  - **Click error:** see *X-ray mode, after two clicks* above.
  - **Stem size:** on the 5 pre-op views with a sound canal reading the automatic stem was within one size of the implanted one, and equal to it in 2 (case 1: 0 and XS vs 0; case 2: 0 and 0 vs XS; case 3: 4 vs 4). On a sixth view (case 2, bones overlapping) the canal was misread as 2.2 mm; the app then takes the smallest stem and says that it is wider than the canal. The size is read at the proximal end of the narrow stretch of the canal, where a tapering stem is thickest.
  - **Lateral views:** the canal is not read on the lateral view of case 3, so size the stem on the AP.
  - **Not handled:** a trapezium already excised (LRTI) gives a meaningless DAST, and fully automatic M1 detection with no clicks is not reliable yet. A classical shaft detector picked the right bone in 0 of 15 labelled films, so it is not used in the app.
- **Implant geometry check:** a published post-operative case with known sizes (stem 1, M 15° neck, C9 cup; CC BY 4.0) confirmed the stem-1 length to within 1 mm.

## Large scans

When the bony region is larger than a single hand (two hands, a whole arm, feet...), the app shows a bone projection and asks you to click the thumb base. Only a 150 mm cube around that point is analysed, which keeps the analysis fast and picks the right thumb. The scanner table is removed first. *Other thumb* in the plan view goes back to the picture, to plan the other hand or click again without opening the files a second time.

## Development

```
npm ci
npm run dev     # http://localhost:8080, rebuilds on change
npm test        # unit tests (node:test)
npm run build   # dist/ (deployed to GitHub Pages by the workflow)
```

- `src/cmc/`: segmentation, anatomy, planning, kinematics, meshing, implant catalogue, 2D templating, X-ray landmark assistant (`xrauto.js`, image kit `xrimg.js`, networks `xrnet.js` and `xrnet-weights.js`).
- `src/dicom/`: DICOM loader (CT series and radiographs; JPEG/JPEG-LS/JPEG 2000 via WASM codecs).
- `src/worker/`: the analysis worker.
- `src/app/`: the user interface (three.js viewer, 2D image editor, impingement map, PDF writer).

## Licence

[GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0). Third-party parts keep their own licences: three.js (MIT), Cornerstone codecs (MIT/BSD).
