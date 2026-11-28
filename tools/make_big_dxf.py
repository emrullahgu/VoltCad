"""Büyük dosya performans ölçümü için karma sentetik DXF üretir (ezdxf gerekir).

Kullanım:
  python3 tools/make_big_dxf.py [çıktı.dxf] [nesne_sayısı] [tohum]
  python3 tools/make_big_dxf.py /tmp/voltcad-big.dxf 300000

Varsayılan: /tmp/voltcad-big.dxf, 300000 nesne, tohum 1. Üretilen dosya ~100 MB
olabilir; depoya EKLENMEZ. Aynı tohum aynı dosyayı üretir (ölçümler tekrarlanabilir).

İçerik (yaklaşık oranlar): LINE %38, LWPOLYLINE %12 (yaylı/kapalı), CIRCLE %8, ARC %8,
TEXT %10, MTEXT %2, INSERT %10 (öznitelikli 6 blok), HATCH %2 (dolu + ANSI31),
ELLIPSE %1, SPLINE %1, POINT %2, SOLID %1, DIMENSION %1 (ezdxf blok üretir),
geri kalanı LINE. 24 katman; bazıları kesikli çizgi tipli. Nesneler bir kat planını
andıran hücrelere (oda ızgarası) yayılır, böylece görünüm kırpma / ızgara sorguları
gerçekçi yoğunlukta sınanır.
"""
import random
import sys
import time

import ezdxf
from ezdxf.enums import TextEntityAlignment

OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/voltcad-big.dxf'
N = int(sys.argv[2]) if len(sys.argv) > 2 else 300000
SEED = int(sys.argv[3]) if len(sys.argv) > 3 else 1

t0 = time.time()
rnd = random.Random(SEED)
doc = ezdxf.new('R2010', setup=True)  # setup: standart çizgi tipleri ve yazı stilleri
doc.header['$INSUNITS'] = 4  # mm
msp = doc.modelspace()

# ---- katmanlar ----
LAYERS = []
ltypes = ['Continuous', 'DASHED', 'CENTER', 'HIDDEN', 'DASHDOT']
for i in range(24):
    name = f'E-{i:02d}' if i < 16 else f'A-{i:02d}'
    lt = ltypes[i % len(ltypes)] if i % 3 == 0 else 'Continuous'
    doc.layers.add(name, color=1 + (i * 7) % 254, linetype=lt)
    LAYERS.append(name)


def layer():
    return LAYERS[rnd.randrange(len(LAYERS))]


# ---- bloklar (sembol benzeri, öznitelikli) ----
BLOCKS = []
for b in range(6):
    name = f'SYM_{b}'
    blk = doc.blocks.new(name=name, base_point=(0, 0))
    r = 150 + b * 25
    blk.add_circle((0, 0), r, dxfattribs={'layer': '0'})
    blk.add_line((-r, 0), (r, 0), dxfattribs={'layer': '0'})
    blk.add_line((0, -r), (0, r), dxfattribs={'layer': '0'})
    if b % 2:
        blk.add_lwpolyline([(-r, -r), (r, -r), (r, r), (-r, r)], close=True, dxfattribs={'layer': '0'})
    if b % 3 == 0:
        blk.add_arc((0, 0), r * 0.6, 0, 180, dxfattribs={'layer': '0'})
    blk.add_text(f'S{b}', height=60, dxfattribs={'layer': '0'}).set_placement((r + 20, -30))
    blk.add_attdef('ETIKET', (r + 20, -120), dxfattribs={'height': 50, 'layer': '0'})
    BLOCKS.append(name)

# ---- yerleşim: oda ızgarası ----
CELL = 4000.0  # mm
cols = max(10, int((N / 40) ** 0.5 * 1.3))
rows = max(8, int(N / 40 / cols) + 1)
W, H = cols * CELL, rows * CELL


def pt():
    return (rnd.uniform(0, W), rnd.uniform(0, H))


def near(p, d):
    return (p[0] + rnd.uniform(-d, d), p[1] + rnd.uniform(-d, d))


WORDS = ['PRİZ', 'AYDINLATMA', 'TALİ PANO', 'NYM 3x2,5', 'NYY 5x16', 'W1', 'L-3', 'C16', 'B25', 'TOPRAKLAMA', 'ZAYIF AKIM', 'DATA', 'ACİL', 'Kat 2', 'Oda 214']

# oda duvarları (kapalı LWPOLYLINE) — sayıma dahil
count = 0
walls = min(N // 20, cols * rows)
for i in range(walls):
    c, r = i % cols, i // cols
    x0, y0 = c * CELL, r * CELL
    msp.add_lwpolyline([(x0, y0), (x0 + CELL, y0), (x0 + CELL, y0 + CELL), (x0, y0 + CELL)], close=True, dxfattribs={'layer': 'A-16'})
    count += 1

kinds = [('LINE', 38), ('LWPOLYLINE', 12), ('CIRCLE', 8), ('ARC', 8), ('TEXT', 10), ('MTEXT', 2), ('INSERT', 10), ('HATCH', 2),
         ('ELLIPSE', 1), ('SPLINE', 1), ('POINT', 2), ('SOLID', 1), ('DIMENSION', 1)]
total_w = sum(w for _, w in kinds)
plan = []
rest = N - count
for k, w in kinds:
    plan += [k] * int(rest * w / total_w)
plan += ['LINE'] * (rest - len(plan))
rnd.shuffle(plan)

for k in plan:
    lay = layer()
    a = {'layer': lay}
    if rnd.random() < 0.15:
        a['color'] = rnd.randrange(1, 255)
    p = pt()
    if k == 'LINE':
        msp.add_line(p, near(p, 1500), dxfattribs=a)
    elif k == 'LWPOLYLINE':
        n = rnd.randrange(3, 12)
        pts = [p]
        for _ in range(n - 1):
            pts.append(near(pts[-1], 800))
        bul = rnd.random() < 0.3
        msp.add_lwpolyline([(x, y, 0, 0, (rnd.uniform(-0.8, 0.8) if bul and rnd.random() < 0.4 else 0)) for x, y in pts],
                           format='xyseb', close=rnd.random() < 0.3, dxfattribs=a)
    elif k == 'CIRCLE':
        msp.add_circle(p, rnd.uniform(20, 600), dxfattribs=a)
    elif k == 'ARC':
        s = rnd.uniform(0, 360)
        msp.add_arc(p, rnd.uniform(30, 800), s, s + rnd.uniform(20, 300), dxfattribs=a)
    elif k == 'TEXT':
        t = msp.add_text(f'{rnd.choice(WORDS)} {rnd.randrange(1000)}', height=rnd.choice([50, 100, 150, 250]), rotation=rnd.choice([0, 0, 0, 90, 30]), dxfattribs=a)
        if rnd.random() < 0.3:
            t.set_placement(p, align=TextEntityAlignment.MIDDLE_CENTER)
        else:
            t.set_placement(p)
    elif k == 'MTEXT':
        words = ' '.join(rnd.choice(WORDS) for _ in range(rnd.randrange(3, 14)))
        a.update({'char_height': rnd.choice([80, 120]), 'width': rnd.choice([0, 1500, 2500]), 'insert': p})
        msp.add_mtext(words.replace('ACİL', 'ACİL\\P'), dxfattribs=a)
    elif k == 'INSERT':
        s = rnd.choice([0.5, 1, 1, 2])
        ins = msp.add_blockref(rnd.choice(BLOCKS), p, dxfattribs={**a, 'xscale': s, 'yscale': s, 'rotation': rnd.choice([0, 90, 180, 45])})
        if rnd.random() < 0.5:
            ins.add_auto_attribs({'ETIKET': f'D{rnd.randrange(100)}'})
    elif k == 'HATCH':
        h = msp.add_hatch(color=rnd.randrange(1, 255), dxfattribs={'layer': lay})
        w, hh = rnd.uniform(200, 1500), rnd.uniform(200, 1500)
        if rnd.random() < 0.5:
            h.set_pattern_fill('ANSI31', scale=rnd.choice([10, 20, 50]))
        h.paths.add_polyline_path([p, (p[0] + w, p[1]), (p[0] + w, p[1] + hh), (p[0], p[1] + hh)], is_closed=True)
    elif k == 'ELLIPSE':
        msp.add_ellipse(p, major_axis=(rnd.uniform(100, 800), rnd.uniform(-200, 200)), ratio=rnd.uniform(0.2, 0.9), dxfattribs=a)
    elif k == 'SPLINE':
        pts = [p]
        for _ in range(rnd.randrange(4, 9)):
            pts.append(near(pts[-1], 600))
        msp.add_spline(pts, dxfattribs=a)
    elif k == 'POINT':
        msp.add_point(p, dxfattribs=a)
    elif k == 'SOLID':
        msp.add_solid([p, near(p, 300), near(p, 300), near(p, 300)], dxfattribs=a)
    elif k == 'DIMENSION':
        q = (p[0] + rnd.uniform(500, 3000), p[1])
        dim = msp.add_linear_dim(base=(p[0], p[1] + 400), p1=p, p2=q, dxfattribs={'layer': lay})
        dim.render()
    count += 1

doc.saveas(OUT)
print(f'{OUT}: {count} model alanı nesnesi, {cols}x{rows} hücre ({W / 1000:.0f} x {H / 1000:.0f} m), {time.time() - t0:.1f} sn')
