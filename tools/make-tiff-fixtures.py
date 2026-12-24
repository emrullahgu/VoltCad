"""tests/fixtures/tiff-ornekleri.json uretir: Pillow (libtiff) ile sikistirilmis sentetik TIFF'ler + beklenen pikseller.
Kullanim: python tools/make-tiff-fixtures.py tests/fixtures/tiff-ornekleri.json"""
import base64, hashlib, io, json, random, sys
from PIL import Image, ImageDraw

random.seed(7)
W, H = 211, 97
im = Image.new('RGB', (W, H), 'white')
d = ImageDraw.Draw(im)
for i in range(14):
    d.line([random.randrange(W), random.randrange(H), random.randrange(W), random.randrange(H)], fill=tuple(random.randrange(256) for _ in range(3)), width=random.randrange(1, 5))
d.ellipse([20, 10, 120, 80], outline='black', width=2)
d.rectangle([130, 40, 205, 90], fill='black')
d.text((30, 40), 'KAT PLANI 1/50', fill='navy')
big = Image.new('1', (3100, 60), 1)
ImageDraw.Draw(big).rectangle([5, 10, 3000, 30], fill=0)
cases = []
def add(name, img, comp, **kw):
    b = io.BytesIO()
    img.save(b, 'TIFF', compression=comp, **kw)
    cases.append({'name': name, 'w': img.width, 'h': img.height, 'tif': base64.b64encode(b.getvalue()).decode(), 'rgbaSha256': hashlib.sha256(img.convert('RGBA').tobytes()).hexdigest()})
add('raw-rgb', im, 'raw'); add('lzw-rgb', im, 'tiff_lzw'); add('deflate-rgb', im, 'tiff_adobe_deflate'); add('packbits-rgb', im, 'packbits')
add('lzw-pred2', im, 'tiff_lzw', tiffinfo={317: 2})
add('g4', im.convert('L').point(lambda v: 255 if v > 160 else 0).convert('1'), 'group4'); add('g4-uzun', big, 'group4')
add('lzw-gri', im.convert('L'), 'tiff_lzw'); add('lzw-palet', im.quantize(16), 'tiff_lzw'); add('deflate-rgba', im.convert('RGBA'), 'tiff_adobe_deflate')
add('raw-1bit', big, 'raw')
json.dump(cases, open(sys.argv[1], 'w'), indent=0)
print([(c['name'], len(c['tif'])) for c in cases])
