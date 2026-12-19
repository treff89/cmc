"""Builds src/survival/data.json from studies.py: thumb CMC1 implant survival from published series and registers.
usage: python3 -I build.py ../../src/survival/data.json

One cohort counts once: publications sharing a cohort key (same group, same patients) are collapsed to the one with
the longest follow-up (last reported time point; ties -> more thumbs). The others are kept as 'superseded' so the page
can list them. Each study is reduced to survival points (t years, S %, lo, hi): its own Kaplan-Meier estimates when
published, otherwise the crude proportion unrevised at the mean (or minimum) follow-up. Pooling happens in the page
(src/survival/meta.js) so it can be checked and tested in one place."""
import sys, os, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from studies import S                      # noqa: E402
from implants import GROUPS, IMPLANTS, EXCLUDED, SEARCH  # noqa: E402


def points(st):
    if st.get('km'):
        return [[float(t), float(s), lo, hi] for t, s, lo, hi in st['km']]
    t = st.get('fu') or st.get('mn')
    if t and st.get('n') and st.get('rev') is not None:
        return [[float(t), round(100 * (1 - st['rev'] / st['n']), 2), None, None]]
    return []


def main(out):
    ims = {i['id']: i for i in IMPLANTS}
    rows = []
    for k, st in enumerate(S):
        assert st['im'] in ims, st
        pts = points(st)
        r = {'id': f"{st['pmid']}-{st['im']}", 'pmid': st['pmid'], 'au': st['au'], 'yr': st['yr'], 'im': st['im'], 'co': st['co'],
             'n': st.get('n'), 'fu': st.get('fu'), 'mn': st.get('mn'), 'rev': st.get('rev'), 'pts': pts,
             'kind': 'km' if st.get('km') else 'crude', 'dx': st.get('dx', 'OA'), 'ds': st.get('ds', ''),
             'note': st.get('note', ''), 'src': st.get('src', 'abstract')}
        if st.get('skip') and st['skip'] not in ('superseded', 'subset'):
            r['excluded'] = st['skip']
        elif not pts or not r['n']:
            r['excluded'] = 'no usable survival figure or cohort size'
        rows.append(r)
    # one entry per cohort: longest follow-up wins. Reports of the same cohort with no figures of their own (or marked
    # skip='superseded'/'subset') point at the kept report instead of being listed as unusable.
    by = {}
    for r in rows:
        if not r.get('excluded'):
            by.setdefault((r['im'], r['co']), []).append(r)
    keepOf = {}
    for key, rs in by.items():
        rs.sort(key=lambda r: (r['pts'][-1][0], r['n'] or 0, r['yr']), reverse=True)
        keep = keepOf[key] = rs[0]
        for r in rs[1:]:
            r['supersededBy'] = keep['id']
            keep.setdefault('also', []).append(f"{r['au']} {r['yr']}")
    for r, st in zip(rows, S):
        k = keepOf.get((r['im'], r['co']))
        if k is None or k is r or r.get('supersededBy'):
            continue
        if st.get('skip') in ('superseded', 'subset') or r.get('excluded') == 'no usable survival figure or cohort size':
            r.pop('excluded', None)
            r['supersededBy'] = k['id']
            k.setdefault('also', []).append(f"{r['au']} {r['yr']}")
    for r, st in zip(rows, S):
        if st.get('skip') in ('superseded', 'subset') and not r.get('supersededBy') and not r.get('excluded'):
            r['excluded'] = 'subset of a larger report' if st['skip'] == 'subset' else 'superseded by a report not in this list'
    used = {r['im'] for r in rows if not r.get('excluded') and not r.get('supersededBy')}
    data = {
        'generated': '2026-12-19',
        'search': SEARCH,
        'groups': GROUPS,
        'implants': [dict(i, k=sum(1 for r in rows if r['im'] == i['id'] and not r.get('excluded') and not r.get('supersededBy'))) for i in IMPLANTS],
        'studies': rows,
        'excluded': EXCLUDED,
    }
    for i in data['implants']:
        if i['k'] == 0 and i['id'] in used:
            raise SystemExit(i)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    json.dump(data, open(out, 'w'), ensure_ascii=False, indent=1)
    inc = [r for r in rows if not r.get('excluded') and not r.get('supersededBy')]
    print(f"{len(rows)} publications, {len(inc)} cohorts pooled, {sum(r['n'] for r in inc)} thumbs; "
          f"{sum(1 for r in rows if r.get('supersededBy'))} superseded, {sum(1 for r in rows if r.get('excluded'))} excluded")


if __name__ == '__main__':
    main(sys.argv[1])
