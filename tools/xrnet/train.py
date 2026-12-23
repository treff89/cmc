"""train.py gen DATADIR OUT.pt NVIEWS [ids...]  |  train.py fit OUTDIR FOLD NFOLD MINUTES views*.pt   (FOLD -1 = all hands)"""
import sys, os, glob, json, math, time
import numpy as np, torch, torch.nn.functional as F
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from drr import Hand, W, H, MARG, PX, to_px
from net import Net, read, NK
torch.manual_seed(1)
def gen(data, out, nv, only=()):
    imgs, pts, ids, kind = [], [], [], []
    for j in sorted(glob.glob(data + '/*.json')):
        i = os.path.basename(j)[:-5]
        if only and i not in only: continue
        m = json.load(open(j))
        if m.get('pastEst') or not m.get('past') or not m.get('dast'): print(i, 'no measured PAST, skipped'); continue
        h = Hand(j[:-5]); rng = np.random.default_rng(abs(hash(i)) % 2**31 if False else sum(map(ord, i)) * 7919); t0 = time.time(); k = 0
        for q in range(nv + 40):
            wh = None if q < nv else ('ap' if q % 2 else 'pa'); im, p, ip = h.view(rng, aug=q < nv, which=wh)
            if ip < 0.6: continue  # facet seen too obliquely to have a line on the film
            imgs.append(im.half()); pts.append(torch.tensor(p, dtype=torch.float32)); ids.append(i); kind.append(0 if q < nv else (1 if wh == 'ap' else 2)); k += 1
        print(i, k, 'views', f'{time.time() - t0:.0f}s', flush=True)
    torch.save(dict(img=torch.stack(imgs), pts=torch.stack(pts), ids=ids, kind=torch.tensor(kind)), out)
def augment(img, pts, rng_on=True, jit=1.0):
    """click jitter + scale error + mirror as one affine resampling, then exposure / film look; patch-standardised"""
    B = len(img); n = torch.randn; u = torch.rand
    a = n(B) * 0.07 * jit if rng_on else torch.zeros(B); s = torch.exp(n(B) * 0.08) if rng_on else torch.ones(B); fl = torch.where(u(B) < .5, -1., 1.) if rng_on else torch.ones(B)
    sh = (n(B, 2) * 1.6 * jit if rng_on else torch.zeros(B, 2))  # mm
    ca, sa = torch.cos(a) * s, torch.sin(a) * s
    # output patch point q (mm) samples input at M q + sh ;  input point p maps to q = M^-1 (p - sh)
    M = torch.stack([torch.stack([ca * fl, -sa], -1), torch.stack([sa * fl, ca], -1)], 1)
    jj, ii = torch.meshgrid(torch.arange(H), torch.arange(W), indexing='ij'); q = torch.stack([(ii + .5 - W / 2) * PX, 26.0 - (jj + .5) * PX], -1).float()
    p = torch.einsum('bij,hwj->bhwi', M, q) + sh[:, None, None]
    nW, nH = W + 2 * MARG, H + 2 * MARG; g = torch.stack([(p[..., 0] / PX + nW / 2 - .5) / (nW - 1) * 2 - 1, ((26.0 - p[..., 1]) / PX - .5 + MARG) / (nH - 1) * 2 - 1], -1)
    x = F.grid_sample(img.float()[:, None], g, align_corners=True, padding_mode='border'); P = torch.einsum('bij,bkj->bki', torch.linalg.inv(M), pts - sh[:, None])
    m = fl < 0  # mirrored: swap left/right ends
    P[m] = P[m][:, [1, 0, 3, 2, 4, 5, 6]]
    lo = x.flatten(1).quantile(.01, 1)[:, None, None, None]; hi = x.flatten(1).quantile(.995, 1)[:, None, None, None]; x = ((x - lo) / (hi - lo)).clamp(0, 1.15)
    if rng_on:
        x = x ** torch.exp(n(B, 1, 1, 1) * .35); k = u(B, 1, 1, 1) * 5; x = torch.where(u(B, 1, 1, 1) < .5, torch.sigmoid(k * (x - .55)), x)
        k5 = torch.tensor([1., 4, 6, 4, 1]) / 16; K = (k5[:, None] * k5)[None, None]; bl = F.conv2d(F.pad(x, (2,) * 4, mode='replicate'), K); bl2 = F.conv2d(F.pad(bl, (2,) * 4, mode='replicate'), K)
        w = u(B, 1, 1, 1) * 2.6 - 1.0; x = x + w * (x - torch.where(u(B, 1, 1, 1) < .5, bl, bl2))  # blur (w < 0) ... edge-enhanced film (w > 0)
        x = x + F.interpolate(n(B, 1, 3, 3), size=(H, W), mode='bicubic') * .12 * u(B, 1, 1, 1); x = x + n(x.shape) * .06 * u(B, 1, 1, 1) * x.std((1, 2, 3), keepdim=True) * 4
        for b in torch.nonzero(u(B) < .15)[:, 0]:  # markers, jewellery, collimation edges
            r, c = int(u(1) * H), int(u(1) * W); x[b, :, r:r + int(4 + u(1) * 14), c:c + int(4 + u(1) * 14)] = float(u(1) * 1.4)
    x = (x - x.mean((1, 2, 3), keepdim=True)) / (x.std((1, 2, 3), keepdim=True) + 1e-3)
    return x, P
def line_ang(p):  # tilt of the line left->right end, deg (rows grow downwards)
    d = p[..., 1, :] - p[..., 0, :]; return torch.atan2(-d[..., 1], d[..., 0]) * 180 / math.pi
def loss_fn(hm, P):
    q = to_px_t(P); ok = torch.isfinite(q).all(-1) & (q[..., 0] > 0) & (q[..., 0] < W - 1) & (q[..., 1] > 0) & (q[..., 1] < H - 1); q0 = torch.nan_to_num(q)
    r, pr = read(hm); Y, X = torch.meshgrid(torch.arange(H), torch.arange(W), indexing='ij'); g = torch.exp(-((X - q0[..., 0, None, None]) ** 2 + (Y - q0[..., 1, None, None]) ** 2) / (2 * 2.0 ** 2)); g = g / g.sum((-1, -2), keepdim=True).clamp_min(1e-9)
    kl = -(g * torch.log(pr.clamp_min(1e-9))).sum((-1, -2)); co = F.smooth_l1_loss(r, q0, reduction='none', beta=1.0).sum(-1); l = ((kl + .5 * co) * ok).sum() / ok.sum().clamp_min(1)
    for a in (0, 2):
        k = ok[:, a] & ok[:, a + 1]
        if k.any(): d = r[k][:, a + 1] - r[k][:, a]; e = q0[k][:, a + 1] - q0[k][:, a]; c = (d[:, 0] * e[:, 1] - d[:, 1] * e[:, 0]) / (d.norm(dim=-1) * e.norm(dim=-1)).clamp_min(1e-3); l = l + 6 * F.smooth_l1_loss(c, torch.zeros_like(c), beta=.1)
    return l
def to_px_t(p): return torch.stack([p[..., 0] / PX + W / 2 - .5, (26.0 - p[..., 1]) / PX - .5], -1)
def tta(net, img, pts, n=6):
    """mean over jittered crops, as the site does; -> angle estimates (n, B, 2), points"""
    A, Ptrue, Pp = [], None, []
    for k in range(n):
        x, P = augment(img, pts, False) if k == 0 else jitter(img, pts)
        with torch.no_grad(): r, _ = read(net(x))
        A.append(torch.stack([line_ang(r[:, 0:2]) - line_ang(to_px_t(P)[:, 0:2]), line_ang(r[:, 2:4]) - line_ang(to_px_t(P)[:, 2:4])], -1)); Pp.append((r - to_px_t(P)).norm(dim=-1) * PX)
    return torch.stack(A), torch.stack(Pp)
def jitter(img, pts):  # geometric part of augment only
    import types; B = len(img); s0 = torch.get_rng_state(); x, P = augment(img, pts, 'geo'); return x, P
def q(a, p): a = a[torch.isfinite(a)]; return float(a.quantile(p)) if len(a) else float('nan')
def evaluate(net, D, idx, tag):
    net.eval(); E, Pp, S = [], [], []
    for b in idx.split(64):
        torch.manual_seed(5); x, P = augment(D['img'][b], D['pts'][b], False)
        with torch.no_grad(): r, _ = read(net(x)); x2, P2 = augment(torch.flip(D['img'][b], [2]), D['pts'][b][:, [1, 0, 3, 2, 4, 5, 6]] * torch.tensor([-1., 1]), False); r2, _ = read(net(x2))
        r2 = torch.stack([W - 1 - r2[..., 0], r2[..., 1]], -1)[:, [1, 0, 3, 2, 4, 5, 6]]; m = .5 * (r + r2); t = to_px_t(P)
        E.append(torch.stack([line_ang(m[:, 0:2]) - line_ang(t[:, 0:2]), line_ang(m[:, 2:4]) - line_ang(t[:, 2:4])], -1)); S.append((line_ang(r[:, 0:2]) - line_ang(r2[:, 0:2])).abs()); Pp.append((m - t).norm(dim=-1) * PX)
    E, Pp, S = torch.cat(E).abs(), torch.cat(Pp), torch.cat(S); net.train()
    s = f"{tag} n={len(E)} PAST deg med {q(E[:,0],.5):.1f} p90 {q(E[:,0],.9):.1f} <=5 {float((E[:,0]<=5).float().mean()):.2f} <=10 {float((E[:,0]<=10).float().mean()):.2f} | DAST med {q(E[:,1],.5):.1f} p90 {q(E[:,1],.9):.1f} | pts mm " + ' '.join(f'{q(Pp[:,k],.5):.1f}' for k in range(NK))
    return s, E, S
def fit(out, fold, nf, minutes, files):
    os.makedirs(out, exist_ok=True); L = [torch.load(f) for f in files]; D = dict(img=torch.cat([d['img'] for d in L]), pts=torch.cat([d['pts'] for d in L]), ids=sum([d['ids'] for d in L], []), kind=torch.cat([d['kind'] for d in L]))
    pat = [i.rstrip('LRab') for i in D['ids']]; P = sorted(set(pat)); held = set(P[fold::nf]) if fold >= 0 else set(); te = torch.tensor([p in held for p in pat]); tr = torch.nonzero(~te & (D['kind'] == 0))[:, 0]
    print('patients', len(P), 'held out', sorted(held), 'train views', len(tr), flush=True); net = Net(); print('params', sum(p.numel() for p in net.parameters()))
    opt = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=1e-4); t0 = time.time(); it = 0; run = 0; BS = 32; lim = minutes * 60; ema = {k: v.clone() for k, v in net.state_dict().items()}; log = 0
    while time.time() - t0 < lim:
        fr = (time.time() - t0) / lim; lr = 2e-3 * min(1, it / 200) * (.5 + .5 * math.cos(math.pi * fr)) + 1e-5
        for g in opt.param_groups: g['lr'] = lr
        b = tr[torch.randint(len(tr), (BS,))]; x, y = augment(D['img'][b], D['pts'][b]); l = loss_fn(net(x), y); opt.zero_grad(); l.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(), 5.); opt.step(); it += 1; run = .98 * run + .02 * float(l)
        for k, v in net.state_dict().items(): ema[k] = v.clone() if not v.is_floating_point() else ema[k] * .998 + v * .002
        if time.time() - t0 > log: print(f'{(time.time() - t0) / 60:.1f} min it {it} loss {run:.3f} lr {lr:.5f}', flush=True); log += lim / 12
    net.load_state_dict(ema); torch.save(net.state_dict(), f'{out}/net{fold}.pt'); R = {}
    if fold >= 0:
        for k, nme in ((1, 'AP plain'), (2, 'PA plain'), (0, 'varied')):
            idx = torch.nonzero(te & (D['kind'] == k))[:, 0]
            if len(idx): s, E, S = evaluate(net, D, idx, f'fold{fold} {nme}'); print(s, flush=True); R[nme] = dict(s=s, past=E[:, 0].tolist(), dast=E[:, 1].tolist(), spread=S.tolist(), ids=[D['ids'][i] for i in idx.tolist()])
        json.dump(R, open(f'{out}/fold{fold}.json', 'w')); open(f'{out}/fold{fold}.txt', 'w').write('\n'.join(v['s'] for v in R.values()) + '\n')
if __name__ == '__main__':
    a = sys.argv[1:]
    if a[0] == 'gen': gen(a[1], a[2], int(a[3]), a[4:])
    else: fit(a[1], int(a[2]), int(a[3]), float(a[4]), a[5:])
