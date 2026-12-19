"""Curated thumb CMC1 implant survival studies (PubMed abstracts / full text), one dict per publication.

Fields
  pmid, au (first author), yr, im (implant id, see IMPLANTS in build.py), co (cohort key: same group + same patients),
  n (thumbs/implants at baseline), fu (mean or median follow-up, years), mn (minimum follow-up, years),
  rev (implants revised: component removal/exchange or conversion to another procedure),
  km  [[t, S%, lo, hi], ...] Kaplan–Meier survival with revision as end point when published (lo/hi None if not given),
  dx  'OA' unless stated, ds design (retro/prosp/RCT/registry/multicentre), note (free text, shown on hover),
  src 'abstract' | 'full text' (where the numbers were read).
Publications sharing a cohort key describe the same patients; build.py keeps the one with the longest follow-up."""

S = []
def s(**k): S.append(k)

# ── de la Caffinière (cemented, constrained ball-and-socket) ──
s(pmid='6747426', au='August', yr=1984, im='caffiniere', co='dlc-august', n=21, fu=1.25, rev=5, ds='retro', note='24% revised for cup loosening at a mean of 15 months')
s(pmid='2723373', au='Boeckstyns', yr=1989, im='caffiniere', co='dlc-hillerod', n=31, fu=4.0, rev=4, ds='retro')
s(pmid='1779159', au='Søndergaard', yr=1991, im='caffiniere', co='dlc-hillerod', n=22, fu=9.0, rev=3, ds='retro', note='median follow-up 9 years; 18 of 22 original prostheses in place')
s(pmid='9457567', au='Chakrabarti', yr=1997, im='caffiniere', co='dlc-norwich', n=93, fu=10.0, mn=6, rev=11, km=[[16, 89, None, None]], ds='retro')
s(pmid='22190568', au='Johnston', yr=2012, im='caffiniere', co='dlc-norwich', n=93, fu=19.0, mn=16, km=[[16, 89, None, None], [26, 73.9, 61.2, 86.6]], ds='retro', note='16-year point from the 1997 report of the same cohort (Chakrabarti); 26-year survival free of re-operation')
s(pmid='9460967', au='Wachtl', yr=1998, im='caffiniere', co='dlc-stgallen', n=43, fu=5.25, km=[[5.67, 66.4, None, None]], ds='retro')
s(pmid='10357524', au='van Cappelle', yr=1999, im='caffiniere', co='dlc-deventer', n=77, fu=8.5, mn=2, km=[[16, 72, None, None]], ds='retro', note='44% loosened, half of them revised')
s(pmid='12685112', au='Amillo', yr=2002, im='caffiniere', co='dlc-navarra', n=13, fu=8.0, rev=0, ds='retro', note='no revision reported')
s(pmid='15936128', au='Skyttä', yr=2005, im='caffiniere', co='dlc-heinola', n=57, fu=None, km=[[10, 87, 73, 94]], dx='inflammatory', ds='retro', note='rheumatoid and other inflammatory arthritis; follow-up length read from the 10-year estimate')
# ── Ledoux (uncemented, constrained) ──
s(pmid='8836072', au='Wachtl', yr=1996, im='ledoux', co='ledoux-stgallen', n=43, fu=2.1, km=[[1, 62, None, None], [1.33, 59, None, None]], ds='retro')
s(pmid='9460967', au='Wachtl', yr=1998, im='ledoux', co='ledoux-stgallen', n=45, fu=2.1, km=[[1, 62, None, None], [1.33, 58.9, None, None]], ds='retro', note='12-month point from the 1996 report')
# ── GUEPAR (cemented) ──
s(pmid='7688239', au='Alnot', yr=1993, im='guepar', co='guepar-bichat', n=36, fu=3.5, rev=5, ds='retro', note='first-generation GUEPAR; 5 failures (cup unsealing, trapezial fracture)')
s(pmid='12723307', au='Masmejean', yr=2003, im='guepar', co='guepar-hegp', n=63, fu=2.4, rev=1, ds='retro', note='anatomical (second-generation) stem')
s(pmid='19251239', au='Lemoine', yr=2009, im='guepar', co='guepar-lille', n=84, fu=4.2, rev=1, ds='retro', note='GUEPAR II, two centres')
# ── SR TMC (cemented surface replacement, Avanta/SBI) ──
s(pmid='14642506', au='Pérez-Ubeda', yr=2003, im='srtmc', co='sr-madrid', n=20, fu=2.75, mn=2, rev=4, ds='retro', note='55% loosened, 15% ankylosed')
s(pmid='19786406', au='Pendse', yr=2009, im='srtmc', co='sr-rotherham', n=62, fu=3.0, rev=7, km=[[3, 91, None, None]], ds='retro')
s(pmid='20185250', au='van Rijn', yr=2010, im='srtmc', co='sr-tilburg', n=15, fu=3.0, rev=1, ds='retro')
s(pmid='26852245', au='ten Brinke', yr=2016, im='srtmc', co='sr-delft', n=10, fu=5.0, rev=2, ds='prosp RSA')
s(pmid='33546653', au='ten Brinke', yr=2021, im='srtmc', co='sr-delft', n=10, fu=10.0, rev=2, km=[[5, 80, None, None], [10, 80, None, None]], ds='prosp RSA', note='two early revisions; two more loose implants in situ at 10 years')
# ── ARPE (uncemented, single mobility; Biomet/Zimmer) ──
s(pmid='15754707', au='Jacoulet', yr=2005, im='arpe', co='arpe-castres', n=37, fu=3.0, rev=3, ds='retro')
s(pmid='17524698', au='Apard', yr=2007, im='arpe', co='arpe-angers', n=43, fu=5.0, mn=5, rev=7, km=[[5, 85, None, None]], ds='retro')
s(pmid='32157942', au='Dumartinet-Gibaud', yr=2020, im='arpe', co='arpe-angers', n=80, fu=None, mn=10, rev=21, km=[[10, 85, None, None], [15, 80, None, None]], ds='retro', note='27 of 80 lost to follow-up; 8 revisions in the first year (learning curve)')
s(pmid='23409567', au='Vanden Eecken', yr=2012, im='arpe', co='arpe-ghent', n=49, fu=6.0, mn=3, rev=4, km=[[5, 97, None, None]], ds='retro')
s(pmid='24334554', au='Martin-Ferrero', yr=2014, im='arpe', co='arpe-valladolid', n=69, fu=10.0, mn=10, km=[[10, 93.9, 82.3, 97.9]], ds='prosp')
s(pmid='31495260', au='Martin-Ferrero', yr=2020, im='arpe', co='arpe-valladolid', n=216, fu=None, mn=10, rev=16, km=[[10, 93, None, None]], ds='prosp')
s(pmid='34209613', au='Martin-Ferrero', yr=2021, im='arpe', co='arpe-valladolid', n=None, fu=None, mn=10, km=[[10, 92.2, 89.1, 96.1]], ds='prosp', note='patients over 65 years')
s(pmid='39271493', au='Simón-Pérez', yr=2024, im='arpe', co='arpe-valladolid', n=221, fu=11.4, km=[[5.33, 96.8, None, None], [10, 93.96, None, None], [20, 89.01, None, None]], ds='prosp', src='full text', note='consecutive Arpe implants 1999–2008; Kaplan–Meier 96.8% at 64, 94.0% at 120 and 89.0% at 240 months')
s(pmid='28666676', au='Cootjans', yr=2017, im='arpe', co='arpe-kortrijk', n=166, fu=6.7, mn=5, rev=5, km=[[6.7, 96, 91, 98]], ds='prosp')
s(pmid='31910169', au='Gómez-Garrido', yr=2019, im='arpe', co='arpe-gomez', n=137, fu=5.0, rev=9, km=[[5, 92.7, None, None]], ds='retro')
s(pmid='32490784', au='De Smet', yr=2020, im='arpe', co='arpe-leuven', n=66, fu=10.0, km=[[10, 87, None, None]], ds='retro', note='87% free of removal; 82% counting cup revision, 80% counting neck exchange')
s(pmid='38114074', au='Druel', yr=2024, im='arpe', co='arpe-lyon', n=41, fu=None, km=[[5, 83, None, None], [30, 50, None, None]], ds='retro')
s(pmid='29117844', au='Craik', yr=2017, im='arpe', co='arpe-epsom', n=110, fu=2.0, km=[[2, 95, None, None]], ds='retro', note='14% had further surgery')
s(pmid='38389259', au='Van Geel', yr=2025, im='arpe', co='arpe-roeselare', n=43, fu=16.4, mn=15, rev=7, km=[[16.5, 84, None, None]], ds='retro', note='5 of 7 failures in the first 3 years')
# ── Ivory (Memometal/Stryker; uncemented, single mobility) ──
s(pmid='23677958', au='Goubau', yr=2013, im='ivory', co='ivory-bruges', n=22, fu=5.6, mn=5, rev=1, km=[[5, 95, None, None]], ds='prosp')
s(pmid='30227766', au='Vissers', yr=2019, im='ivory', co='ivory-bruges', n=26, fu=10.8, mn=10, rev=4, km=[[5, 95, None, None]], ds='prosp', note='5-year point from Goubau 2013 (same cohort)')
s(pmid='32697106', au='Vanmierlo', yr=2022, im='ivory', co='ivory-bruges-men', n=14, fu=5.4, rev=3, ds='retro', note='men only: 7 of 14 failed, 3 revised (the rest left in situ as spacers)')
s(pmid='27104079', au='Spaans', yr=2016, im='ivory', co='ivory-nieuwegein', n=20, fu=3.1, rev=3, ds='retro', note='revision surgery in 3 of 20 (one open reduction)')
s(pmid='30295600', au='Závodský', yr=2018, im='ivory', co='ivory-karvina', n=48, fu=4.3, mn=3, rev=4, km=[[3, 97.9, None, None]], ds='retro', note='median follow-up 52 months')
s(pmid='31992116', au='Tchurukdichian', yr=2020, im='ivory', co='ivory-tchuruk', n=110, fu=None, mn=10, rev=6, km=[[10, 95, None, None]], ds='prosp')
s(pmid='32295633', au='Froschauer', yr=2020, im='ivory', co='ivory-linz', n=29, fu=4.5, mn=2, km=[[4.5, 93.1, None, None]], ds='retro')
# ── Isis (Evolutis; cemented or screwed cup) ──
s(pmid='23352564', au='Seng', yr=2013, im='isis', co='isis-lille', n=30, fu=2.5, rev=1, km=[[3.5, 93, None, None]], ds='retro', note='90% cemented cups')
s(pmid='36165407', au='Fauquette', yr=2023, im='isis', co='isis-lille', n=77, fu=9.0, mn=5, rev=5, km=[[9, 94, 85, 97]], ds='retro', note='cemented cups loosened more often than screwed cups')
s(pmid='34148810', au='Sánchez-Crespo', yr=2021, im='isis', co='isis-madrid', n=51, fu=2.1, mn=1, rev=0, ds='prosp', note='screwed conical cups')
s(pmid='35533879', au='Buffet', yr=2022, im='isis', co='isis-besancon', n=23, fu=6.3, km=[[9.25, 94, None, None]], ds='retro', note='men only; median follow-up 76 months; 2 reoperations for ossification without implant revision')
# ── Roseland (HA-coated, single mobility) ──
s(pmid='11291324', au='Schuhl', yr=2001, im='roseland', co='roseland-rouen', n=45, fu=1.17, rev=8, ds='retro', note='8 re-operations, mostly cemented trapezial components')
s(pmid='20346724', au='Guardia', yr=2010, im='roseland', co='roseland-marseille', n=79, fu=3.65, ds='prosp', note='no revision count in the abstract', skip='no revision figure')
s(pmid='25769771', au='Semere', yr=2015, im='roseland', co='roseland-grenoble', n=64, fu=12.5, km=[[12.5, 91, None, None]], ds='retro', note='25% complications, 70% abnormal radiographs (mostly asymptomatic)')
# ── Rubis II (reverse ball-and-socket) ──
s(pmid='21075665', au='Maes', yr=2010, im='rubis', co='rubis-stquentin', n=118, fu=7.3, mn=5, rev=9, km=[[5, 93, None, None]], ds='retro')
s(pmid='28166695', au='Dehl', yr=2017, im='rubis', co='rubis-stquentin', n=115, fu=10.0, rev=11, km=[[5, 93, None, None], [10, 89, None, None]], ds='retro', note='115 of 253 implants reviewed; 5-year point from Maes 2010 (same centre); 13% dislocated, mostly after injury')
# ── Elektra (metal-on-metal, single mobility) ──
s(pmid='16928416', au='Regnard', yr=2006, im='elektra', co='elektra-dijon', n=100, fu=4.5, ds='retro', note='15 trapezial cups not osseointegrated, 7 dislocations; revisions not counted in the abstract', skip='no revision figure')
s(pmid='18991176', au='Hansen', yr=2008, im='elektra', co='elektra-holstebro', n=17, fu=2.9, rev=6, ds='retro')
s(pmid='22491000', au='Klahn', yr=2012, im='elektra', co='elektra-gentofte', n=38, fu=4.0, rev=17, km=[[3, 76, None, None], [6, 56, None, None]], ds='prosp', note='cumulative revision 24% at 36 and 44% at 72 months; includes 3 rheumatoid thumbs')
s(pmid='21768213', au='Hernández-Cortés', yr=2012, im='elektra', co='elektra-granada', n=19, fu=2.4, rev=3, ds='prosp', note='9 of 19 painful with osteolysis')
s(pmid='31510855', au='Froschauer', yr=2020, im='elektra', co='elektra-linz', n=37, fu=13.3, rev=17, ds='retro', note='metallosis at 15 of 17 revisions')
s(pmid='38664698', au='Frey', yr=2024, im='elektra', co='elektra-heidelberg', n=10, fu=6.2, rev=3, km=[[7.9, 68.6, None, None]], ds='retro')
# ── Moje Acamo (ceramic, bioactive coating) ──
s(pmid='18694921', au='Hansen', yr=2008, im='moje', co='moje-aarhus', n=9, fu=1.0, rev=3, ds='retro')
s(pmid='22791610', au='Kaszap', yr=2012, im='moje', co='moje-heidelberg', n=12, fu=4.2, rev=5, ds='retro', note='all loosened, migrated or tilted')
s(pmid='28103747', au='Kollig', yr=2017, im='moje', co='moje-kollig', n=29, fu=2.75, rev=15, ds='retro', note='uncemented ceramic-on-ceramic reverse design with bioactive coating (brand not named in the abstract)')
# ── Motec (metal-on-metal or cemented PE cup, screw-fixed) ──
s(pmid='26170338', au='Thillemann', yr=2016, im='motec', co='motec-aarhus', n=42, fu=2.2, rev=17, km=[[2, 58, 40, 72]], ds='retro', note='metal-on-metal; 2-year cumulative revision 42% (28–60)')
s(pmid='42713984', au='Rautio', yr=2026, im='motec', co='motec-holstebro', n=69, fu=10.0, rev=25, ds='prosp RSA', note='22 cementless metal-on-metal screw cups (10 revised) and 47 cemented polyethylene cups (15 revised)')
# ── MAÏA (Lépine; HA-coated, single mobility) ──
s(pmid='23286684', au='Kubát', yr=2012, im='maia', co='maia-havlbrod', n=36, fu=3.5, mn=3.1, rev=1, ds='retro')
s(pmid='27740461', au='Bricout', yr=2016, im='maia', co='maia-lyon', n=156, fu=None, rev=12, km=[[5.2, 90.8, None, None]], ds='retro', note='18 re-operations, implant removed in 12')
s(pmid='28711157', au='Toffoli', yr=2017, im='maia', co='maia-montpellier', n=96, fu=6.3, mn=5, rev=4, km=[[6, 93, 87, 98]], ds='retro')
s(pmid='36329561', au='Chiche', yr=2023, im='maia', co='maia-montpellier', n=191, fu=None, km=[[11.7, 88, None, None]], ds='retro', note='2001–2016 implants from the same centre as Toffoli (overlapping patients)')
s(pmid='38935000', au='Toffoli', yr=2024, im='maia', co='maia-montpellier', n=92, fu=11.2, mn=10, rev=8, km=[[5, 93, 87, 98], [10, 88, 84, 93]], ds='retro')
s(pmid='29132240', au='Caekebeke', yr=2018, im='maia', co='maia-genk', n=50, fu=5.4, mn=4.7, rev=2, km=[[5.4, 96, 85, 99]], ds='retro', note='unconstrained cups, guideline-based cup placement')
s(pmid='30951876', au='Andrzejewski', yr=2019, im='maia', co='maia-baudour', n=113, fu=5.0, km=[[5, 92.2, None, None]], ds='retro', note='12.4% re-operated (mostly for periprosthetic ossification)')
s(pmid='33928853', au='Seaourt', yr=2021, im='maia', co='maia-seaourt', n=48, fu=9.0, mn=8, rev=0, ds='retro')
s(pmid='41681081', au='Cuenca-Llavall', yr=2026, im='maia', co='maia-althaia', n=217, fu=3.6, rev=8, km=[[3, 96.4, None, None]], ds='retro', note='median follow-up 3.6 years')
# ── MAÏA dual mobility ──
s(pmid='41692415', au='Dass', yr=2026, im='maia-dm', co='maiadm-oswestry', n=106, fu=4.4, rev=2, km=[[4.4, 97, None, None]], ds='retro', note='2 cups revised for loosening; maximum follow-up 6 years')
# ── TOUCH (KeriMedical; dual mobility) ──
s(pmid='34575201', au='Froschauer', yr=2021, im='touch', co='touch-linz', n=40, fu=1.0, ds='prosp', note='one dislocation; revisions not counted', skip='superseded')
s(pmid='42658123', au='Froschauer', yr=2026, im='touch', co='touch-linz', n=113, fu=2.0, rev=4, km=[[2, 97.3, 94.3, 100]], ds='prosp', note='single surgeon, dual-mobility prosthesis (Linz Touch series); 11 re-operations, 4 revisions')
s(pmid='34419623', au='Gonzalez-Espino', yr=2021, im='touch', co='touch-bouge', n=92, fu=1.33, rev=0, ds='retro', note='no dislocation, fracture or loosening')
s(pmid='37310049', au='Herren', yr=2023, im='touch', co='touch-schulthess', n=130, fu=2.0, rev=4, km=[[2, 96, 90, 99]], ds='registry (single centre)')
s(pmid='42499243', au='Herren', yr=2026, im='touch', co='touch-schulthess', n=125, fu=5.0, rev=5, km=[[2, 96, 90, 99], [5, 96, 92, 100]], ds='registry (single centre)', note='Schulthess Klinik registry, dual-mobility prosthesis; 2-year point from Herren 2023')
s(pmid='37690041', au='Filuś', yr=2023, im='touch', co='touch-karvina', n=56, fu=2.0, mn=2, rev=0, ds='retro', note='no dislocation or loosening')
s(pmid='40402313', au='Frey', yr=2025, im='touch', co='touch-heidelberg', n=88, fu=2.0, rev=4, km=[[2, 96, None, None]], ds='retro')
s(pmid='40381841', au='Falaise', yr=2025, im='touch', co='touch-stchamond', n=61, fu=6.5, mn=5, rev=1, ds='prosp', note='one cup revised for loosening at 7 years')
s(pmid='34162273', au='Lussiez', yr=2021, im='touch', co='touch-monaco', n=107, fu=None, mn=3, rev=5, ds='prosp', note='4.6% complications needing revision (cup loosening, polyethylene wear); no dislocation')
s(pmid='36855785', au='Falkner', yr=2023, im='touch', co='touch-ludwigshafen', n=55, fu=2.1, mn=1, rev=0, ds='prosp')
s(pmid='41015915', au='Reyniers', yr=2026, im='touch', co='touch-antwerp', n=184, fu=2.6, km=[[2.6, 97, None, None]], ds='retro', note='single surgeon; consecutive Arpe (2018–2020) then Touch (2021–2022)')
s(pmid='41015915', au='Reyniers', yr=2026, im='arpe', co='arpe-antwerp', n=168, fu=2.2, km=[[2.2, 96, None, None]], ds='retro', note='single surgeon; 4.2% dislocated')
# ── Moovis (Stryker; dual mobility, conical press-fit cup) ──
s(pmid='31964213', au='Martins', yr=2020, im='moovis', co='moovis-clermont', n=46, fu=5.0, mn=2, rev=0, ds='retro')
s(pmid='32397782', au='Dremstrup', yr=2021, im='moovis', co='moovis-denmark', n=200, fu=2.0, ds='prosp', skip='superseded', note='early complications of the first 200')
s(pmid='42484002', au='Stilling', yr=2026, im='moovis', co='moovis-denmark', n=484, fu=5.0, km=[[9, 87, None, None]], ds='prosp RSA', note='9-year survival 98% for cup removal for aseptic loosening, 87% for removal/exchange of any component; earlier report of the first 200: Dremstrup 2021')
s(pmid='38664698', au='Frey', yr=2024, im='moovis', co='moovis-heidelberg', n=21, fu=3.5, rev=1, km=[[3.5, 95.2, None, None]], ds='retro', note='one neck exchange for restricted movement')
# ── randomised trials (prosthesis arm) ──
s(pmid='31271330', au='Thorkildsen', yr=2019, im='elektra', co='nar-elektra', n=20, fu=2.0, rev=5, ds='RCT', note='prosthesis arm of an RCT against LRTI (Oslo); 5 component revisions. Norwegian patients of this era are also in the national register, so the register estimate (longer follow-up) is used instead')
s(pmid='37140370', au='Klim', yr=2023, im='moovis', co='moovis-graz-rct', n=82, fu=1.0, rev=3, km=[[1, 96, None, None]], ds='RCT', note='prosthesis arm of an RCT against Epping resection-suspension')
s(pmid='37459139', au='de Jong', yr=2023, im='maia', co='maia-zwolle-rct', n=31, fu=1.0, ds='RCT', skip='superseded')
s(pmid='40653881', au='Bonhof-Jansen', yr=2026, im='maia', co='maia-zwolle-rct', n=31, fu=5.0, km=[[5, 93, None, None]], ds='RCT', note='prosthesis arm of an RCT against trapeziectomy (women ≥ 40); 28 of the arm followed to 5 years')
s(pmid='30016903', au='Cebrian-Gomez', yr=2019, im='ivory', co='ivory-elda', n=84, fu=4.0, mn=2, rev=3, ds='prosp comparative', note='revisions: two dislocations and one cup loosening')
# ── national registers ──
NAR = 'Norwegian Arthroplasty Register 1994–2011 (Table 2 of the paper); revision for any reason'
s(pmid='24784114', au='Krukhaug (NAR)', yr=2014, im='silicone', co='nar-silicone', n=326, fu=7.9, km=[[5, 90, 86, 93], [10, 89, 85, 93]], ds='registry', src='full text', note=NAR + '; median follow-up 7.9 years; osteoarthritis and inflammatory arthritis')
s(pmid='24784114', au='Krukhaug (NAR)', yr=2014, im='swansonti', co='nar-swansonti', n=71, fu=11.7, km=[[5, 94, 89, 100], [10, 94, 89, 100]], ds='registry', src='full text', note=NAR + '; median follow-up 11.7 years')
s(pmid='24784114', au='Krukhaug (NAR)', yr=2014, im='elektra', co='nar-elektra', n=29, fu=2.0, km=[[5, 90, 75, 100]], ds='registry', src='full text', note=NAR + '; median follow-up 2.0 years')
s(pmid='24784114', au='Krukhaug (NAR)', yr=2014, im='motec', co='nar-motec', n=53, fu=1.9, km=[[3, 91, 81, 100]], ds='registry', src='full text', note=NAR + '; median follow-up 1.9 years; 3-year estimate (too few at risk for 5)')
s(pmid='23343372', au='Hansen', yr=2013, im='elektra', co='elektra-holstebro-rct', n=16, fu=2.0, rev=2, ds='RCT (RSA)', note='uncemented Elektra screw-cup arm of an RSA trial against a cemented cup')
# ── CarpoFit (Implantcast) ──
s(pmid='39169762', au='Joosten', yr=2025, im='carpofit', co='carpofit-osnabrueck', n=292, fu=10.0, km=[[10, 95, None, None]], ds='prosp')
s(pmid='39669852', au='Shintaku', yr=2024, im='srtmc', co='sr-tokyo', n=4, fu=20.6, rev=0, ds='case series', note='four Avanta implants, all radiographically loose but unrevised')
s(pmid='39624562', au='Correia', yr=2024, im='maia', co='maia-braga', n=22, fu=4.7, mn=3, rev=3, km=[[5, 86.4, 78.3, 93.3]], ds='retro')
# ── Pyrocardan (Wright/Stryker; pyrocarbon interposition, trapezium-sparing) ──
s(pmid='27890249', au='Lauwers', yr=2016, im='pyrocardan', co='pyrocardan-maastricht', n=27, fu=2.0, rev=5, ds='retro', note='5 re-operations (pain, grinding, dislocation); early-stage (Eaton I–II) osteoarthritis')
s(pmid='33282537', au='Logan', yr=2020, im='pyrocardan', co='pyrocardan-brisbane', n=40, fu=2.4, mn=1, rev=0, ds='prosp')
s(pmid='32961291', au='Gerace', yr=2020, im='pyrocardan', co='pyrocardan-nantes', n=103, fu=None, mn=5, rev=4, km=[[5, 96.2, None, None]], ds='prosp', skip='superseded')
s(pmid='40750078', au='Sos', yr=2025, im='pyrocardan', co='pyrocardan-nantes', n=56, fu=4.25, km=[[4.25, 93, None, None]], ds='retro', note='patients aged 50 or younger', skip='subset')
s(pmid='39736465', au='Chiarella', yr=2025, im='pyrocardan', co='pyrocardan-nantes', n=199, fu=11.4, mn=10, rev=6, km=[[5, 96.2, None, None], [11.4, 94.3, None, None]], ds='retro', note='designer centre; 89 of 199 implants lost to follow-up; 5-year point from Gerace 2020 (same centre, prospective series)')
s(pmid='35676598', au='Smeraglia', yr=2022, im='pyrocardan', co='pyrocardan-naples', n=119, fu=5.2, mn=4, km=[[2, 99, None, None], [4, 98, None, None], [7, 95, None, None]], ds='prosp')
s(pmid='37564623', au='Jørgensen', yr=2023, im='pyrocardan', co='pyrocardan-copenhagen', n=30, fu=1.0, rev=3, ds='prosp')
s(pmid='39160423', au="O'Halloran", yr=2024, im='pyrocardan', co='pyrocardan-dublin', n=40, fu=2.5, rev=1, km=[[2.5, 97.5, None, None]], ds='retro')
s(pmid='43039190', au='Hodé', yr=2026, im='pyrocardan', co='pyrocardan-nantes-z', n=15, fu=2.1, rev=0, ds='retro', note='Z-deformity > 30° (2020–2024 patients)')
s(pmid='25750903', au='Odella', yr=2014, im='pyrocardan', co='pyrocardan-milan', n=25, fu=1.0, rev=3, ds='retro')
# ── PyroDisk (Integra; pyrocarbon disc after partial trapeziectomy) ──
s(pmid='25750903', au='Odella', yr=2014, im='pyrodisk', co='pyrodisk-milan', n=36, fu=3.5, rev=1, ds='retro')
s(pmid='25218138', au='Barrera-Ochoa', yr=2014, im='pyrodisk', co='pyrodisk-dexeus', n=19, fu=5.7, mn=5, rev=2, km=[[5, 90, None, None]], ds='retro')
s(pmid='33191035', au='van Laarhoven', yr=2021, im='pyrodisk', co='pyrodisk-nl', n=164, fu=7.0, mn=5, km=[[7, 91, None, None]], ds='cross-sectional', note='mean follow-up 7 years (5–12) per the authors\' technique paper; the same thumbs are reported by Ottenhoff 2023 and van Laarhoven 2024 (8 converted to LRTI)')
s(pmid='24509425', au='Mariconda', yr=2014, im='pyrodisk', co='pyrodisk-naples', n=27, fu=2.8, rev=0, ds='prosp', note='the group\'s 8-year report (Smeraglia 2020, 46 thumbs) gives no revision count in the abstract')
s(pmid='38642741', au='Choupina', yr=2024, im='pyrodisk', co='pyrodisk-gaia', n=20, fu=13.5, mn=12, rev=2, km=[[13.5, 88.9, None, None]], ds='retro', note='7 of 24 patients lost to follow-up')
s(pmid='29475781', au='Cuenca-Llavall', yr=2018, im='pyrodisk', co='pyrodisk-corachan', n=16, fu=2.9, rev=6, ds='retro comparative')
# ── Pi2 (pyrocarbon spacer after total trapeziectomy) ──
s(pmid='27781988', au='Agout', yr=2016, im='pi2', co='pi2-nantes', n=42, fu=10.5, mn=10, rev=0, ds='prosp', note='29 of 42 followed to 10 years; 2 dislocations not revised')
s(pmid='27281160', au='van Aaken', yr=2016, im='pi2', co='pi2-geneva', n=45, fu=2.4, rev=12, ds='retro', note='12 of 45 removed at a median of 10 months')
s(pmid='22223584', au='Maru', yr=2012, im='pi2', co='pi2-sunderland', n=18, fu=1.7, rev=6, ds='retro comparative', note='6 of 18 had further operations, mostly for dislocation or subluxation')
# ── pyrocarbon and metal hemiarthroplasty ──
s(pmid='19181221', au='Martinez de Aragon', yr=2009, im='pyrohemi', co='pyrohemi-mayo', n=54, fu=1.8, km=[[1.8, 80, None, None]], ds='retro', skip='superseded', note='early Mayo cohort')
s(pmid='43116339', au='Rode', yr=2026, im='pyrohemi', co='pyrohemi-mayo', n=106, fu=6.1, mn=1, km=[[2, 85, None, None], [5, 81, None, None], [10, 81, None, None]], ds='retro', note='implant removal 15/19/19% at 2/5/10 years (re-operation 18/21/21%); median follow-up 6.1 years; earlier report of this institution: Martinez de Aragon 2009')
s(pmid='30428807', au='Caudwell', yr=2018, im='pyrohemi', co='pyrohemi-geelong', n=None, fu=6.5, ds='prosp', skip='count of thumbs not in abstract', note='under 65; one revision after trapezium fracture')
s(pmid='22585348', au='Pritchett', yr=2012, im='biopro', co='biopro-seattle', n=159, fu=6.0, mn=2.9, km=[[6, 94, None, None]], ds='retro', note='implant designer\'s series (identified as BioPro by Evans 2025)')
s(pmid='40487143', au='Evans', yr=2025, im='biopro', co='biopro-cleveland', n=34, fu=12.0, km=[[1.9, 38.5, None, None], [12, 32, None, None]], ds='retro', src='full text', note='16 of the first 26 thumbs revised within a mean 22.5 months; 23 of 34 (68%) failed by the final review at about 12 years')
s(pmid='37747076', au='Chung', yr=2024, im='biopro', co='biopro-miami', n=11, fu=1.9, rev=1, ds='retro', note='BioPro modular press-fit hemiarthroplasty')
s(pmid='12531675', au='Phaltankar', yr=2003, im='swansonti', co='swti-guildford', n=19, fu=2.8, rev=1, ds='retro', note='Swanson titanium hemiarthroplasty')
s(pmid='16713839', au='Naidu', yr=2006, im='swansonti', co='swti-hershey', n=50, fu=2.0, rev=10, ds='retro', note='titanium basal joint implant; 10 failed before 9 months')
# ── spacers: Artelon, RegJoint, Tie-in ──
s(pmid='15781363', au='Nilsson', yr=2005, im='artelon', co='artelon-pilot', n=10, fu=3.0, rev=0, ds='RCT pilot')
s(pmid='20180717', au='Nilsson', yr=2010, im='artelon', co='artelon-rct', n=72, fu=1.0, rev=6, ds='RCT (multicentre)')
s(pmid='19683881', au='Jörheim', yr=2009, im='artelon', co='artelon-hassleholm', n=13, fu=1.1, rev=2, ds='matched cohort')
s(pmid='28975848', au='Mattila', yr=2018, im='regjoint', co='regjoint-helsinki-partial', n=23, fu=3.3, rev=3, ds='retro', note='after partial trapeziectomy; adverse tissue reactions')
s(pmid='31722641', au='Mattila', yr=2020, im='regjoint', co='regjoint-helsinki-total', n=38, fu=2.75, rev=1, ds='retro', note='after total trapeziectomy; one revision scheduled; osteolysis in 24 on CT')
s(pmid='40821165', au='Faiz', yr=2025, im='regjoint', co='regjoint-warwick', n=25, fu=3.5, mn=2, rev=0, ds='retro')
s(pmid='26050205', au='Avisar', yr=2015, im='tiein', co='tiein-zerifin', n=28, fu=1.5, mn=1, rev=2, ds='retro', note='with Weilby FCR sling; 2 removed for dislocation')
# ── silicone trapezium implants (Swanson type) ──
s(pmid='12015714', au='Bezwada', yr=2002, im='silicone', co='silicone-philadelphia', n=62, fu=16.4, mn=10, rev=4, ds='retro', note='62 of 90 implants followed; 6% implant fracture needing revision; osteoarthritis and inflammatory arthritis')
s(pmid='12691346', au='MacDermid', yr=2003, im='silicone', co='silicone-london-on', n=30, fu=6.5, rev=6, ds='retro', note='26 patients; 6 revisions (20%)')
s(pmid='22072464', au='Jewell', yr=2011, im='silicone', co='silicone-redditch', n=86, fu=3.8, rev=1, ds='retro')
s(pmid='11023051', au='Oka', yr=2000, im='silicone', co='silicone-tokai', n=16, fu=4.5, rev=1, ds='retro', note='Ashworth silastic interposition')
