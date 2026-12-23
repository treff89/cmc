"""Simulated radiograph patches of the thumb base with exact 3D truth, made from segmented hand CTs (plan.mjs output).
Each sample: random projection (AP of the thumb ... PA of the hand), random shape change of the hand, the metacarpal moved
on the trapezium (subluxation, joint narrowing, flexion/abduction), then a patch in the click frame: origin = M1 base,
up = towards the M1 head, 0.5 mm pixels."""
import gzip, json, math, os
import numpy as np, torch
import torch.nn.functional as F
PX = 0.5; W, H = 96, 112; T_UP = 26.0  # patch: v -24..24 mm, t from +26 (top row) to -30 mm
MARG = 12  # margin (px) around the patch for the 2D augmentation
def unit(v): return v / np.linalg.norm(v)
def perp(v, a): a = unit(a); return v - a * np.dot(v, a)
def rot(axis, deg):
    a = unit(np.asarray(axis, float)); t = math.radians(deg); K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + math.sin(t) * K + (1 - math.cos(t)) * K @ K
class Hand:
    """HU volume around the thumb base, split into the metacarpal's bone excess and everything else."""
    def __init__(s, pref, half=62.0):
        m = json.load(open(pref + '.json')); s.m = m; nx, ny, nz = m['dims']
        hu = np.frombuffer(gzip.open(pref + '.hu.gz').read(), np.int16).reshape(nz, ny, nx).astype(np.float32); lab = np.frombuffer(gzip.open(pref + '.lab.gz').read(), np.uint8).reshape(nz, ny, nx)
        A = np.stack([m['stepX'], m['stepY'], m['stepZ']], 1); s.org = np.array(m['origin']); s.Ainv = np.linalg.inv(A)
        s.O = np.array(m['trapC']); c = s.Ainv @ (s.O - s.org); r = np.ceil(half / np.linalg.norm(A, axis=0)).astype(int)
        lo = np.maximum(0, np.floor(c - r)).astype(int); hi = np.minimum([nx, ny, nz], np.ceil(c + r)).astype(int)
        hu = hu[lo[2]:hi[2], lo[1]:hi[1], lo[0]:hi[0]]; lab = lab[lo[2]:hi[2], lo[1]:hi[1], lo[0]:hi[0]]; s.lo = lo; s.dim = hi - lo
        m1 = torch.from_numpy((lab == m['ids']['m1']).astype(np.float32))[None, None]; m1 = F.max_pool3d(m1, 3, 1, 1)[0, 0].numpy()  # with its partial-volume rim
        other = torch.from_numpy(((lab > 0) & (lab != m['ids']['m1'])).astype(np.float32))[None, None]; m1 = m1 * (1 - other[0, 0].numpy())
        soft = 60.0; base = np.where(m1 > 0, np.minimum(hu, soft), hu)
        s.bone_k = None; s.rest = torch.from_numpy(np.clip(base, -1000, 3000) + 1000)[None, None]; s.m1 = torch.from_numpy(np.where(m1 > 0, np.maximum(hu - soft, 0), 0).astype(np.float32))[None, None]
        g = lambda k: np.array(m[k]['c']); s.dast = (g('dast'), unit(np.array(m['dast']['n'])), np.array(m['dast']['pts'])); s.past = (g('past'), unit(np.array(m['past']['n'])), np.array(m['past']['pts']))
        s.ax = np.array(m['M1']['axis']); s.base = 0.5 * (np.array(m['m1base']) + s.dast[0]); s.head = np.array(m['M1']['head']); s.can = np.array([q['c'] for q in m['canal']]); s.canT = np.array([q['t'] for q in m['canal']])
        for k in ('dast', 'past'):
            c_, n_, p_ = getattr(s, k); n_ = n_ if np.dot(n_, s.ax) > 0 else -n_; setattr(s, k, (c_, n_, p_))
        s.pal = np.array(m['frame']['palmar']); s.dis = np.array(m['frame']['distal']); s.d = np.array(m['dDir'])
        if np.dot(s.d, s.pal) < 0: s.d = -s.d
    def view(s, rng, aug=True, which=None):
        """-> image (H+2M, W+2M), dict of 2D points in patch mm (v, t)"""
        n = rng.standard_normal; u = rng.uniform
        # shape change of the whole hand (about the trapezium) and the metacarpal's own motion
        G = np.eye(3); R = np.eye(3); tr = np.zeros(3)
        if aug:
            G = np.diag(np.exp(0.07 * n(3))) + 0.06 * n((3, 3)) * (1 - np.eye(3)); G = rot(n(3), u(0, 180)) @ np.eye(3) @ G if False else G
            rad = unit(np.cross(s.dast[1], s.pal)); R = rot(rad, 7 * n()) @ rot(s.pal, 7 * n()); tr = rad * 1.5 * n() + unit(perp(s.pal, s.dast[1])) * 1.0 * n() + s.dast[1] * u(-1.3, 1.0)
        piv = s.dast[0]; rest = lambda p: (p - s.O) @ G.T + s.O; met = lambda p: rest((p - piv) @ R.T + piv + tr); Gi = np.linalg.inv(G)
        f = u(-0.15, 1.1) if which is None else (0.0 if which == 'ap' else 1.0)
        ang = math.degrees(math.acos(np.clip(np.dot(unit(perp(s.d, s.ax)), unit(perp(s.pal, s.ax))), -1, 1))); sg = np.sign(np.dot(np.cross(unit(perp(s.d, s.ax)), unit(perp(s.pal, s.ax))), s.ax)) or 1
        w = rot(s.ax, sg * ang * f) @ unit(perp(s.d, s.ax)); w = w * (1 - max(0, min(1, f))) + s.pal * max(0, min(1, f)); w = unit(w)  # thumb AP -> hand PA
        w = rot(s.ax, 8 * n()) @ w; w = rot(np.cross(w, s.ax), 7 * n()) @ w; w = unit(w)
        if u() < 0.5 and which is None: w = -w
        # patch axes: from the projected M1 base to the projected head
        B, He = met(s.base[None])[0], met(s.head[None])[0]; B = 0.5 * (B + rest(s.dast[0][None])[0]) ; y = unit(perp(He - B, w)); x = unit(np.cross(y, w))
        nW, nH = W + 2 * MARG, H + 2 * MARG; jj, ii = np.mgrid[0:nH, 0:nW]; vv = (ii + 0.5 - nW / 2) * PX; tt = T_UP - (jj + 0.5 - MARG) * PX
        st = 0.8; ks = np.arange(-55, 55, st); P = B + vv[..., None] * x + tt[..., None] * y; o = (P.reshape(-1, 3) - B); mid = np.dot(s.O - B, w)
        def smp(vol, inv):  # inv: world point -> undeformed point (affine): p0 = M p + q
            M, q = inv; Mi = s.Ainv @ M; qi = s.Ainv @ (q - s.org) - s.lo; a = (P @ Mi.T + qi).astype(np.float32); d = (Mi @ w).astype(np.float32)
            g = torch.from_numpy(a)[None] + torch.from_numpy(((ks + mid)[:, None] * d).astype(np.float32))[:, None, None]; g = 2 * g / torch.tensor((s.dim - 1).astype(np.float32)) - 1
            return F.grid_sample(vol, g[None], mode='bilinear', align_corners=True)[0, 0]
        A0 = (Gi, s.O - Gi @ s.O); rR = R.T @ Gi; A1 = (rR, R.T @ (s.O - Gi @ s.O - piv - tr) + piv)
        kb = u(0.4, 1.2) if aug else 0.7; a = smp(s.rest, A0); b = smp(s.m1, A1); img = ((a + kb * F.relu(a - 1150)).sum(0) + (1 + kb) * b.sum(0)) * st / 1000
        pr = lambda p: np.stack([(p - B) @ x, (p - B) @ y], -1)
        def facet(fc, tf, nT):
            c_, n_, p_ = fc; nn = unit(nT @ n_); q = pr(tf(p_)); n2 = np.array([nn @ x, nn @ y]); ip = np.linalg.norm(n2); n2 = n2 / ip; t2 = np.array([n2[1], -n2[0]]); t2 = t2 if t2[0] > 0 else -t2; c2 = pr(tf(c_[None]))[0]; e = (q - c2) @ t2; return c2 + t2 * np.quantile(e, .03), c2 + t2 * np.quantile(e, .97), ip
        nT = np.linalg.inv(G).T; p0, p1, ipP = facet(s.past, rest, nT); d0, d1, ipD = facet(s.dast, rest, nT)
        cp = pr(met(s.can)); can = [np.array([np.interp(t, cp[:, 1], cp[:, 0]) if cp[:, 1].min() - 1 <= t <= cp[:, 1].max() + 1 else np.nan, t]) for t in (8.0, 16.0, 24.0)]
        return img, np.array([p0, p1, d0, d1, *can]), min(ipP, ipD)
def to_px(p):  # patch mm (v, t) -> patch px (col, row)
    return np.stack([p[..., 0] / PX + W / 2 - 0.5, (T_UP - p[..., 1]) / PX - 0.5], -1)
