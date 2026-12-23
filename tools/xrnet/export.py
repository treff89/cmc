"""export.py OUT.js net.pt... : fold batch norm into the convolutions, quantise to int8 per output channel, write the site's weight file"""
import sys, os, base64, json
import numpy as np, torch
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from net import Net
nets = []
for f in sys.argv[2:]:
    n = Net(); n.load_state_dict(torch.load(f, map_location='cpu')); n.eval(); L, Q = [], []
    def add(conv, bn=None):
        w = conv.weight.detach().double(); b = conv.bias.detach().double() if conv.bias is not None else torch.zeros(w.shape[0]).double()
        if bn is not None: g = bn.weight.detach().double() / torch.sqrt(bn.running_var.double() + bn.eps); b = bn.bias.detach().double() + (b - bn.running_mean.double()) * g; w = w * g[:, None, None, None]
        s = (w.abs().flatten(1).max(1)[0] / 127).clamp_min(1e-12); q = torch.round(w / s[:, None, None, None]).clamp(-127, 127).to(torch.int8)
        L.append(dict(i=w.shape[1], o=w.shape[0], k=w.shape[2], scale=[float(f'{v:.6g}') for v in s], bias=[float(f'{v:.6g}') for v in b])); Q.append(q.numpy().tobytes())
    for e in n.e: [add(c[0], c[1]) for c in e]
    for k in (3, 2, 1, 0): add(n.r[k]); add(n.d[k][0], n.d[k][1])
    add(n.o); nets.append(json.dumps(dict(layers=L, q=base64.b64encode(b''.join(Q)).decode()), separators=(',', ':'))); print(f, sum(map(len, Q)), 'weights')
open(sys.argv[1], 'w').write('''// Weights of the radiograph landmark networks (int8, per-channel scale): one trained on all ten patients, four on different
// three quarters of them. Made by tools/xrnet/export.py from simulated radiographs of the hand CTs of Zenodo record 14283402
// (Dual-energy CT of the hand, CC BY 4.0).
export default [
''' + ',\n'.join(nets) + '\n];\n')
