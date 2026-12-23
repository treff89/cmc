import torch, torch.nn as nn, torch.nn.functional as F
NK = 7  # PAST left/right end, DAST left/right end, canal centre at 8/16/24 mm
def cb(i, o, d=1): return nn.Sequential(nn.Conv2d(i, o, 3, padding=d, dilation=d, bias=False), nn.BatchNorm2d(o), nn.ReLU())
class Net(nn.Module):
    """Small U-Net with additive skips; output: one heat map per landmark (soft-argmax read-out)."""
    def __init__(s, b=16):
        super().__init__(); c = [b, 2 * b, 3 * b, 4 * b, 4 * b]; s.e = nn.ModuleList(); p = 1
        for q in c: s.e.append(nn.Sequential(cb(p, q), cb(q, q))); p = q
        s.r = nn.ModuleList([nn.Conv2d(c[k + 1], c[k], 1) for k in range(4)]); s.d = nn.ModuleList([cb(c[k], c[k]) for k in range(4)]); s.o = nn.Conv2d(b, NK, 1)
    def forward(s, x):
        sk = []
        for k, e in enumerate(s.e): x = e(x if k == 0 else F.max_pool2d(x, 2)); sk.append(x)
        for k in (3, 2, 1, 0): x = s.d[k](sk[k] + F.interpolate(s.r[k](x), scale_factor=2, mode='nearest'))
        return s.o(x)
def read(hm):
    B, K, H, W = hm.shape; p = hm.flatten(2).softmax(-1).view(B, K, H, W); X = torch.arange(W, dtype=hm.dtype); Y = torch.arange(H, dtype=hm.dtype); x = (p.sum(2) * X).sum(-1); y = (p.sum(3) * Y).sum(-1); return torch.stack([x, y], -1), p
