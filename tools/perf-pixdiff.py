"""İki ekran görüntüsünün piksel farkı (Pillow + numpy).

Kullanım: python3 tools/perf-pixdiff.py önce.png sonra.png [fark.png]
Çıktı: farklı piksel sayısı/oranı (herhangi bir kanalda > 0 ve > 32 fark) ve en büyük kanal farkı.
Fark görüntüsü verilirse farklı pikseller kırmızı işaretlenir.
"""
import sys

import numpy as np
from PIL import Image

a = np.asarray(Image.open(sys.argv[1]).convert('RGB')).astype(np.int16)
b = np.asarray(Image.open(sys.argv[2]).convert('RGB')).astype(np.int16)
if a.shape != b.shape:
    print(f'boyut farklı: {a.shape} / {b.shape}')
    sys.exit(2)
d = np.abs(a - b).max(axis=2)
n = d.size
any_ = int((d > 0).sum())
big = int((d > 32).sum())
print(f'{sys.argv[2]}: farklı piksel {any_} / {n} (%{100 * any_ / n:.4f}), belirgin (>32) {big} (%{100 * big / n:.4f}), en büyük fark {int(d.max())}')
if len(sys.argv) > 3:
    img = (a * 0.35).astype(np.uint8)
    img[d > 0] = [255, 0, 0]
    Image.fromarray(img).save(sys.argv[3])
