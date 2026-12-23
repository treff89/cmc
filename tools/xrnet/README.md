# Planning public hand CTs, and training the X-ray landmark networks

What produced `src/cmc/xrnet-weights.js` and the numbers under *Validation so far* in the main README.

| File | |
|---|---|
| `plan.mjs` | What the app does after a click on the thumb base, without the browser: crop, segmentation, anatomy, automatic plan. Writes measurements, pictures and the labelled volume. |
| `mip.mjs` | The scan preview, to choose the click (`pipeline.yml` holds the clicks used). |
| `drr.py` | Simulated radiographs from a labelled volume, with the true surfaces and canal projected into them. Random view (AP of the thumb to PA of the hand), shape, subluxation and joint narrowing. |
| `net.py`, `train.py` | The network (a small U-Net, one heat map per landmark) and its training, with the patients split into four folds. |
| `export.py` | Folds the batch norm in, rounds to int8 and writes the weight file. |
| `verified.txt` | The 17 hands whose bones were checked by eye before they were used for training. |

```
node tools/xrnet/plan.mjs DICOM_DIR g8 out data a:228:362 b:423:342
python tools/xrnet/train.py gen data views.pt 420 $(cat tools/xrnet/verified.txt)
python tools/xrnet/train.py fit nets -1 4 35 views.pt        # all patients; folds 0-3 leave a quarter out
python tools/xrnet/export.py src/cmc/xrnet-weights.js nets/net-1.pt nets/net0.pt nets/net1.pt nets/net2.pt nets/net3.pt
```

Data: *Dual-energy CT of the hand*, Zenodo record 14283402, CC BY 4.0. No other scans or radiographs went into the training.
