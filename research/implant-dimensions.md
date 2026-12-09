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
| Stem | XS, 0 | length 23 / 25 mm; proximal width 6.9 / 7.1 mm | measured |
| Stem | 1 | length 27 mm (measured 26.2–27.3 mm on two views, scaled by the 9 mm cup) | measured on a published case* |
| Stem | 2, 3, 4 | length 29 / 31 / 33 mm; width 7.9–8.7 mm (size 1 width 7.5 mm also estimated) | estimated (2 mm length step) |
| Effective neck length | all | nominal − 0.8 mm (head seated in the liner, cone engagement) | measured |
| Collar | — | Ø6.5 × 1.0 mm | measured |

\* Post-operative radiographs of a scaphometacarpal TOUCH with a size-1 stem, M 15° neck and 9 mm conical cup: Arch Orthop Trauma Surg 2025, [doi:10.1007/s00402-025-05751-w](https://doi.org/10.1007/s00402-025-05751-w), Fig. 4 (CC BY 4.0). On the same images the size-1 stem's proximal width measured 6.6–6.7 mm, too close to XS/0 to resolve at this resolution, so the width table stays estimated.

**Sources**

- TOUCH CMC 1 Prosthesis IFU 110-21B004.02 and US surgical technique 110-32E007.00. Both are part of the FDA PMA P240020 labelling (2025).
- Summary of Safety and Clinical Performance, RCSPC 110-32C005.02 (Keri Medical), §C.1.1.
- TOUCH brochure SB_110-002.02 (2025); TOUCH Range catalogue CB 110_74.00 (2026).

**Still missing (help wanted)**

- The TOUCH stem length table. It isn't in the IFU, the SSCP or the brochure; the instrument/implant catalogue probably has it.
- Patent drawings that might give proportions: CZ25733U1, CZ2015793A3, FR3027213A1, FR3027214A1, EP2276427B1. Some patent pages (Justia) sit behind a Cloudflare check.

## TOUCH® PLUS

Launched in the EU in 2026. The brochure states that the liner carries about 35% more polyethylene than TOUCH STANDARD. No other geometry is published, so the app uses the TOUCH cup/stem/neck envelope.

## Groupe Lépine MAÏA® (dual mobility)

- Cup Ø8 / 9 / 10: published (surgical technique). Cup heights are estimated as d/2 + 0.5.
- Stems 7S / 8S / 9S / 10, lengths 24 / 26 / 28 / 30 mm: published. Widths are estimated.
- Necks M / L / XL: lengths 7 / 9 / 11 mm are estimated.
- The technique resects 5 mm of the M1 base. It recommends the cup at 30° to the M2 axis in both planes.
- Theoretical range of motion 137°: Raskin et al., Acta Orthop Belg 2025;91:309.

## Osteotec / Beznoska ELiS

No dimensions are published. The app offers generic geometry (conical/hemispherical cups Ø9/10, stems 1–5, S/M/L straight and offset necks) for orientation only. All of it is marked estimated.

## Planning rules used (and their basis)

| Rule | Value | Basis |
|---|---|---|
| Stem choice | largest stem whose width fills ≤ 79% of the cortical canal at the same level | calibrated on the two reference cases (size 0 and XS) |
| Cup position | rim at the 30th percentile height of the distal trapezial surface; centred on it; tilt ≤ 20° radial/ulnar, no dorsal tilt | Brauns et al. 2019 (cup orientation vs the proximal trapezial surface) |
| Neck | 15° offset family; length closest to the length target | technique; target 0 = iso-length |
| Lengthening warning | > 2 mm beyond the target | over-tensioning (stiffness, de Quervain tenosynovitis, wear) |
| Arch | circle through the M2 radial border and the M1 ulnar border; an M1 below the circle = shortening | Duché & Trabelsi, Hand Surg Rehabil 2022 |
| Ledoux ratio | (STT joint → M1 head) / M2 length | reported pre → post 0.70 → 0.78 |
