// PDF'te hiçbir metin yazı tipi görüntüleyicinin yedeğine bırakılmaz: Liberation Sans alt kümesi, sistem yazı tipi ya da tuvalden Type 3 gömülür
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CadDocument } from '../src/document.js';
import { plotPdf } from '../src/pdf.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { resetAutoFont } from '../src/ext/plotfont.js';
import { canvasEnv } from '../src/plot/canvasfont.js';
import { scanBase, setBaseFonts } from '../src/plot/basefont.js';
import { classifyAsset } from '../src/pwa/plan.js';
import { readPdf, checkXref } from './fixtures/pdfread.mjs';

const latin = (b) => Buffer.from(b).toString('latin1');
const TITLE = { project: 'İSTANBUL ŞEBEKESİ ğı', drawing: 'Щит ЩР-1', date: '25.12.2026', author: 'Çağrı' };
const doc = (s = 'TARİH ĞÜŞİÖÇ ΔU ≤ 5 Ω ϕ') => { const d = new CadDocument(); d.addEntities('a', [{ type: 'TEXT', layer: '0', text: s, startPoint: { x: 20, y: 60, z: 0 }, endPoint: { x: 0, y: 0, z: 0 }, textHeight: 5, rotation: 0 }]); return d; };
const O = (title = TITLE, x = {}) => ({ window: [0, 0, 180, 200], paper: 'A4', scaleN: 1, color: 'mono', title, lineMm: 0.25, margins: 10, ...x });
const text = async (b) => (await readPdf(b)).pages[0].text;
/** Belgedeki her yazı tipi nesnesi gömülü mü */
const embedded = (b) => {
  const s = latin(b);
  assert.doesNotMatch(s, /\/Subtype \/Type1\b/);
  for (const [f] of s.matchAll(/<< \/Type \/Font \/Subtype \/TrueType[^\n]*/g)) assert.match(f, /\/BaseFont \/[A-Z]{6}\+Liberation.*\/FontDescriptor \d+ 0 R \/ToUnicode \d+ 0 R/);
  assert.equal((s.match(/\/FontFile2 \d+ 0 R/g) || []).length, (s.match(/\/Type \/FontDescriptor/g) || []).length);
};
/** Dikdörtgen çizen sahte tuval: genişlik karaktere göre; "yok" kutusu 0x10fffe ile aynı */
function fakeCanvas(known) {
  return (w, h) => {
    let ch = '';
    const code = (c) => (known.test(c) ? 20 + (c.codePointAt(0) % 60) : 11);
    const ctx = { clearRect() { ch = ''; }, fillText(s) { ch = s; }, measureText: () => ({ width: 160 }), getImageData() { const data = new Uint8ClampedArray(w * h * 4); for (let y = 60; y < 100; y++) for (let x = 80; x < 80 + code(ch); x++) data[(y * w + x) * 4 + 3] = 255; return { data }; } };
    return { getContext: () => ctx };
  };
}

test('PLOT: Türkçe, Kiril ve simge karakterleri gömülü yazı tipiyle basılır ve aranır', async () => {
  resetAutoFont();
  let miss = '';
  const { bytes } = await plotPdf(doc(), O(TITLE, { onMissing: (m) => { miss = m; } }));
  assert.equal(miss, ''); embedded(bytes); checkXref(bytes);
  const t = await text(bytes);
  for (const s of ['TARİH ĞÜŞİÖÇ', 'Ω', 'ϕ', '≤', 'PAFTA / ÇİZİM', 'İSTANBUL ŞEBEKESİ ğı', 'Щит ЩР-1', 'Çağrı']) assert.ok(t.includes(s), `${s} ← ${t}`);
  assert.ok(bytes.length < 80000, `alt küme: ${bytes.length}`);
});

test('Web: Arapça ve Çince antet yazısı tuvalden Type 3 olarak gömülür, aranır; çizilemeyen karakter bildirilir', async () => {
  resetAutoFont();
  const make = canvasEnv.make; canvasEnv.make = fakeCanvas(/[\u0600-\u06ff\ufb50-\ufeff\u4e00-\u9fff]/);
  try {
    let miss = '';
    const { bytes } = await plotPdf(doc('A'), O({ ...TITLE, drawing: '配电箱 لوحة \u{1f9ff}' }, { onMissing: (m) => { miss = m; } }));
    assert.equal(miss, '\u{1f9ff}'); embedded(bytes); checkXref(bytes);
    const s = latin(bytes), t = await text(bytes);
    assert.match(s, /\/Subtype \/Type3 .*\/FontMatrix \[0\.001 0 0 0\.001 0 0\]/);
    assert.ok(t.includes('配电箱'), t);
    for (const ch of 'لوحة') assert.ok(t.normalize('NFKC').includes(ch), t);
    assert.ok((s.match(/\/g\d+ \d+ 0 R/g) || []).length >= 7, 'her karakterin çizimi');
  } finally { canvasEnv.make = make; }
});

test('Rapor PDF\'i de gömülüdür; dosya okunamazsa eski Helvetica çıktısı sürer', async () => {
  const mk = async () => { const D = new PdfDoc({ title: 'İ' }); D.text(20, 200, 'İletken ΔU Ω', 10, {}); D.text(20, 190, 'KALIN İ', 10, { bold: true }); const r = await D.build(); return r.bytes || r; };
  const a = await mk(); embedded(a); assert.match(latin(a), /LiberationSans-Bold/); { const x = await text(a); assert.ok(x.includes('İletken'), x); }
  setBaseFonts(Promise.resolve(null));
  try { const b = await mk(); assert.match(latin(b), /\/BaseFont \/Helvetica /); checkXref(b); } finally { setBaseFonts(null); }
});

test('scanBase kaçışları çözer; tanımadığı yazımda null döner', () => {
  const u = scanBase('/F1 5 Tf (A\\)\\335) Tj /F2 5 Tf (W) Tj');
  assert.deepEqual([[...u.F1], [...u.F2], [...u.F3]], [[65, 41, 0o335], [87], []]);
  assert.equal(scanBase('/F1 5 Tf [(A)] TJ'), null);
});

test('Yazı tipi dosyaları değiştirilmemiş dağıtılır, lisansı pakettedir; açılışta indirilmez', () => {
  for (const n of ['Regular', 'Bold']) assert.ok(fs.readFileSync(new URL(`../src/plot/fonts/LiberationSans-${n}.ttf`, import.meta.url)).equals(fs.readFileSync(new URL(`../node_modules/pdfjs-dist/standard_fonts/LiberationSans-${n}.ttf`, import.meta.url))));
  assert.match(fs.readFileSync(new URL('../public/legal/LICENSE_LIBERATION.txt', import.meta.url), 'utf8'), /embed this font/);
  assert.match(fs.readFileSync(new URL('../NOTICE', import.meta.url), 'utf8'), /Liberation Sans/);
  assert.equal(classifyAsset({ fileName: 'assets/LiberationSans-Regular-abc123.ttf' }).tier, 'lazy');
});
