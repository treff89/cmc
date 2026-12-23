# Implant dimensions and where they come from

Every dimension in `src/cmc/implants.js` carries a provenance tag, which the app shows next to the value:

- **published**: printed in a manufacturer document listed below.
- **measured**: measured on calibrated post-operative radiographs of known components (two cases used to develop this project; not distributed).
- **estimated**: not published. These are reasoned guesses, flagged *est.* in the app. Verify them against the manufacturer's templates.

## Keri Medical TOUCH® (dual mobility)

| Component | Sizes | Dimensions | Provenance |
|---|---|---|---|
| Cup, conical (press-fit, HA-coated) | Ø9 (CTO109), Ø10 (CTO110) | height 5.0 / 5.5 mm | published (SSCP §C.1.1) |
| Cup, spherical | Ø9 (CTO09), Ø10 (CTO10) | height 5.2 / 5.7 mm | published (SSCP §C.1.1) |
| Neck, straight or 15° offset | S / M / L | 6 / 8 / 10 mm | published (IFU) |
| Head | one size | Ø4 mm | published (brochure) |
| Dual-mobility liner | one size | outer Ø7 mm, inner Ø4 mm | published (brochure) |
| Mobility cone | — | 116° | published (Keri product information) |
| Stem | XS, 0, 4 | length 22.9 / 24.8 / 28.1 mm; proximal width 6.9 / 7.1 / 9.8 mm | measured (see below) |
| Stem | 1, 2, 3 | length 25.6 / 26.5 / 27.3 mm; width 7.8 / 8.5 / 9.1 mm | interpolated between 0 and 4 |
| Stem depth (dorso-palmar) | all | ≈ 1.03 × the width | measured (lateral vs AP views) |
| Effective neck length | all | nominal − 0.8 mm (head seated in the liner, cone engagement) | measured |
| Collar | — | Ø6.5 × 1.0 mm | measured |

**How the stems were measured.** Three post-operative radiograph sets of known components were used: stem 0, stem XS and stem 4, each with a 9 mm conical cup and three views.

- **What is measured.** Length runs from the tip to the notch where the modular neck seats. The notch is checked against the neck: from the notch to the cup rim projects 5.2 mm, consistent with a 6 mm S neck whose head centre sits 0.8 mm inside the cup.
  - The notch is visible on AP and oblique views only.
  - On lateral views the stem runs straight into the collar, so a lateral reading is the collar end. It sits 1.6 mm higher on the case where both are visible, and is corrected by that amount.
  - The metal outline is taken at 40, 50 and 60% between the bone and metal levels. Edge positions changed by ≤ 0.3 mm.
- **Magnification.** Each view is calibrated by the cup's largest projected diameter, which equals the rim diameter × magnification. The size-4 case's cup measured 9.2–9.5 mm, which only fits the 9 mm cup.
- **Out-of-plane tilt.** The three views look at the stem from different angles about the long axis of the hand or thumb. A projected length is the true length × √(1 − (stem·beam)²). Three views give three equations for the true length and the two angles of the stem.
- **Sensitivity sweep** (magnification 1.015–1.035, collar correction 1.2–2.0 mm, oblique beam ±30–60°):

| Stem | Length | Spread |
|---|---|---|
| 0 | 24.8 mm | 24.6–25.0 |
| XS | 22.7 mm | 22.6–22.9 |
| 4 | 28.1 mm | 27.4–28.9 |

  The size-4 stem was tilted about 20° out of the film plane on the hand views. The earlier single-view measurements of XS and 0 (23.1 / 24.7 mm) agree.
- **Why the MR didn't help.** That patient's pre-op MR is a wrist study (90 mm field of view) that doesn't include the M1 head, so it could not give a true M1 length for calibration.
- **A published size-1 case.** It reads longer than the interpolation: Arch Orthop Trauma Surg 2025, [doi:10.1007/s00402-025-05751-w](https://doi.org/10.1007/s00402-025-05751-w), Fig. 4 (CC BY 4.0), with an M 15° neck and a 9 mm conical cup. Its stem measured 26.2–27.3 mm on the published (JPEG) figures, about 1 mm above the interpolated 25.6 mm. Sizes 1–3 therefore remain estimates.

**Sources**

- TOUCH CMC 1 Prosthesis IFU 110-21B004.02 and US surgical technique 110-32E007.00. Both are part of the FDA PMA P240020 labelling (2025).
- Summary of Safety and Clinical Performance, RCSPC 110-32C005.02 (Keri Medical), §C.1.1.
- TOUCH brochure SB_110-002.02 (2025); TOUCH Range catalogue CB 110_74.00 (2026).

**Still missing (help wanted)**

- The TOUCH stem table (lengths and widths of sizes 1–3 in particular). It isn't in the IFU, the SSCP or the brochure; the instrument/implant catalogue probably has it.
- Patent drawings that might give proportions: CZ25733U1, CZ2015793A3, FR3027213A1, FR3027214A1, EP2276427B1. Some patent pages (Justia) sit behind a Cloudflare check.

## TOUCH® PLUS

Launched in the EU in 2026. The brochure states that the liner carries about 35% more polyethylene than TOUCH STANDARD. No other geometry is published, so the app uses the TOUCH cup/stem/neck envelope.

## Groupe Lépine MAÏA® (dual mobility)

- Cup Ø8 / 9 / 10: published (surgical technique). Cup heights are estimated as d/2 + 0.5.
- Stems 7S / 8S / 9S / 10, lengths 24 / 26 / 28 / 30 mm: published. Widths are estimated.
- Necks M / L / XL: lengths 7 / 9 / 11 mm are estimated (the surgical technique names the sizes but gives no lengths).
- The technique resects 5 mm of the M1 base. It recommends the cup at 30° to the M2 axis in both planes.
- Theoretical range of motion 137°: Raskin et al., Acta Orthop Belg 2025;91:309.

## Osteotec / Beznoska ELiS

Source: the ELiS TMC replacement manual (Beznoska), catalogue section.

| Component | Sizes | Dimensions | Provenance |
|---|---|---|---|
| Cementless stem (CC, Ti + HA) | 1, 1+, 2, 2+, 3, 4, 5, 5+ | length L 26 / 26 / 27 / 27 / 29 / 30 / 32 / 32 mm; top width A 7 / 8 / 8 / 9 / 9 / 10 / 11 / 12 mm | published |
| DM cup, Konos (conical) or Sphere | Ø9, Ø10 | heights not given (estimated) | published Ø |
| DM neck, straight / valgus 15° / valgus 15° ante-L/R | L 12, 14, 16, 18 mm | L runs from the bottom of the taper to the head centre; DM head (polyethylene) Ø7.7 mm | published |
| Neck above the stem top | — | L − 5.6 mm (the taper sits in the stem; taper length estimated from the catalogue drawings) | estimated |

The app uses the DM range: Konos and Sphere cups, and straight and 15° DM necks. Single-mobility necks (head Ø5 mm) and the cemented/T-III cups are not modelled.

## Planning rules used (and their basis)

| Rule | Value | Basis |
|---|---|---|
| Stem choice (CT) | largest stem whose width and depth fill ≤ 91% of the canal at every level (the middle one of three neighbouring readings) | calibrated on the two CT cases, with the canal measured by rays |
| Stem choice (radiograph) | largest stem whose width fills ≤ 79% of the canal width at the isthmus | calibrated on case 2 (XS); case 3 (stem 4) gives 3–4 |
| Cup seating | trapezial flat cut; cup rim 1 mm proud of it (conical), 0.5 mm (spherical) | surgeon's practice; adjustable separately from the cut depth |
| Stem seating | flush with the M1 cut (0 mm proud) | adjustable separately from the resection level |
| Cup position | rim at the 30th percentile height of the distal trapezial surface; centred on it; tilt ≤ 20° radial/ulnar, no dorsal tilt | Brauns et al. 2019 (cup orientation vs the proximal trapezial surface) |
| M1 resection (CT) | 2.5 mm beyond the centre of the M1 articular surface | surgeon's preference (2.0 before 23 Dec 2026); on the post-op films cases 1 and 2 were cut 8.7 and 9.5 mm from the base |
| M1 resection (radiograph) | 5.5 mm from the base joint line | TOUCH technique (about 5 mm) plus the same 0.5 mm |
| Neck | 15° offset family; length closest to the length target | technique |
| Length target | shortening read from the M1–M2 arch, minus 1.5 mm when the points were placed automatically; 0 to 2 mm, in steps of 0.5; 0 after a fusion takedown | healthy wrists read +1.9 mm (SD 3.3); case 1, deficit about 7 mm, was lengthened by 1.3 mm |
| Lengthening warning | > 2 mm beyond the target | over-tensioning (stiffness, wear). De Quervain tenosynovitis: linked to lengthening in Decroix 2026 (53 cases), no link in other series |
| Arch | circle through the M2 radial border and the M1 ulnar border; an M1 below the circle = shortening | Duché & Trabelsi, Hand Surg Rehabil 2022 |
| Ledoux ratio | (STT joint → M1 head) / M2 length | reported pre → post 0.70 → 0.78 |
