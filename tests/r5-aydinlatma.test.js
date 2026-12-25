// Aydınlatma — bağımsız yeniden hesap (motorun formülleri çağrılmadan, kapalı biçim / sayısal integral) ve bozuk dosya senaryoları.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLdt, parseIes, luminousFlux, fmtLux } from '../src/photometry.js';
import { parsePhotometryEx, emitDims } from '../src/light/phfile.js';
import { writeIes } from '../src/light/ieswrite.js';
import { buildRoom, utilisationFactor } from '../src/light/room.js';
import { lumenCalc } from '../src/lighting.js';
import { antiPanic, toFindings } from '../src/light/emergency.js';
import { prepareScene, eHoriz, eVert } from '../src/light/illum.js';
import { ugrAt, ugrTable, tableAxis, luminousGeometry } from '../src/light/glare.js';
import { foFromFA } from '../src/light/energy.js';
import { setLang, setOutLang } from '../src/i18n.js';
import { ldtText, iesText, G19, C24 } from './photometry-fixtures.js';

const D = Math.PI / 180;
const rel = (a, b, r, m = '') => assert.ok(Math.abs(a - b) <= Math.abs(b) * r, `${m} beklenen ${b}, bulunan ${a}`);
const G181 = Array.from({ length: 181 }, (_, i) => i);
const lambert = (I0) => parseIes(iesText({ lm: -1, v: G181, hz: [0], cd: [G181.map((g) => (g < 90 ? I0 * Math.cos(g * D) : 0))] }));
const isoIes = (I) => parseIes(iesText({ lm: -1, v: [0, 90, 180], hz: [0], cd: [[I, I, I]] }));

test('ters kare ve kosinüs: E = I·cosθ/d²; mesafe iki katına çıkınca dörtte bire iner', () => {
  const type = { id: 'A', ph: isoIes(1000) };
  const at = (z) => prepareScene([{ x: 0, y: 0, z, typeId: 'A', type }], [type]);
  rel(eHoriz(at(2), [0, 0, 0]), 250, 1e-9); rel(eHoriz(at(4), [0, 0, 0]), 62.5, 1e-9);
  for (const x of [1, 3, 7]) { const d = Math.hypot(x, 3); rel(eHoriz(at(3), [x, 0, 0]), (1000 * 3) / d ** 3, 1e-9); rel(eVert(at(3), [x, 0, 0], 180), (1000 * x) / d ** 3, 1e-9); }
  rel(luminousFlux(type.ph), 4 * Math.PI * 1000, 1e-3, 'izotrop akı 4πI');
});

test('düzgün parıltılı tavan (küre bağıntısı E = π·L·sin²α): Lambert armatür dizisi disk kaynağa yakınsar', () => {
  // yarıçap R, yükseklik h disk; L = 100 cd/m²; her ΔA parçası I = L·ΔA·cosγ
  const R = 5, h = 3, L = 100, s = 0.25, type = { id: 'A', ph: lambert(L * s * s) };
  const lum = [];
  for (let x = -R + s / 2; x < R; x += s) for (let y = -R + s / 2; y < R; y += s) if (Math.hypot(x, y) <= R) lum.push({ x, y, z: h, typeId: 'A', type });
  const area = lum.length * s * s;
  rel(area, Math.PI * R * R, 0.01);
  rel(eHoriz(prepareScene(lum, [type]), [0, 0, 0]), (Math.PI * L * R * R) / (R * R + h * h), 0.01);
});

test('enerjinin korunumu: Lambert armatürün geniş düzleme gönderdiği akı = Φ', () => {
  const type = { id: 'A', ph: lambert(1000 / Math.PI) }, S = prepareScene([{ x: 0, y: 0, z: 1, typeId: 'A', type }], [type]);
  let F = 0; const n = 4000, rMax = 60; // halka integrali; kalan kesir h²/(h²+r²)
  for (let i = 0; i < n; i++) { const r = ((i + 0.5) * rMax) / n; F += eHoriz(S, [r, 0, 0]) * 2 * Math.PI * r * (rMax / n); }
  rel(F, 1000 * (1 - 1 / (1 + rMax ** 2)), 2e-3);
});

test('IES: ondalık virgüllü dosya aynı değerleri verir ve uyarır; virgül ayraçlı geçerli dosya bozulmaz', () => {
  const ref = iesText({ lm: 1000.5, v: [0, 45, 90], hz: [0], cd: [[500.5, 300.25, 0]] });
  const [head, body] = [ref.slice(0, ref.indexOf('TILT=NONE') + 10), ref.slice(ref.indexOf('TILT=NONE') + 10)];
  const a = parsePhotometryEx(ref, 'a.ies'), b = parsePhotometryEx(head + body.replace(/(\d)\.(\d)/g, '$1,$2'), 'b.ies');
  assert.deepEqual([...b.planes[0].v], [...a.planes[0].v]);
  assert.ok(b.warnings.some((w) => /ondalık virgül/.test(w)));
  assert.ok(!a.warnings.some((w) => /ondalık virgül/.test(w)));
  const c = parsePhotometryEx(head + body.replace(/ /g, ', '), 'c.ies');
  assert.deepEqual([...c.planes[0].v], [...a.planes[0].v]);
});

test('bozuk dosyalar: eksik / kesik veri açık hata verir, bilgi alanındaki bozukluk dosyayı reddetmez', () => {
  const ok = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map(() => 100)], flux: 2000 });
  const cut = ok.split('\r\n').slice(0, -8).join('\r\n');
  assert.throws(() => parseLdt(cut));
  assert.throws(() => parsePhotometryEx('', 'x.ldt')); assert.throws(() => parsePhotometryEx('merhaba', 'x.ies'));
  assert.throws(() => parseIes(iesText({ v: [0, 90], hz: [0], cd: [[1]] })));
  const L = ok.split('\r\n'); L[22] = ''; L[23] = 'n/a'; // LORL, dönüşüm çarpanı satırları (bilgi) / boş
  L[21] = 'yok';
  let p; try { p = parseLdt(L.map((x, i) => (i === 23 ? ok.split('\r\n')[23] : x)).join('\r\n')); } catch (e) { assert.fail(`bilgi alanı yüzünden reddedildi: ${e.message}`); }
  assert.equal(p.planes[0].v[0], parseLdt(ok).planes[0].v[0]);
  const neg = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g > 90 ? -5 : 100))], flux: 2000 });
  const q = parsePhotometryEx(neg, 'n.ldt');
  assert.ok(q.planes[0].v.every((v) => v >= 0)); assert.ok(q.warnings.some((w) => /negatif/.test(w)));
});

test('UGR elle: tek Lambert panel, H/R = 0,5; UGR = 8·log10(0,25/Lb·L²ω/p²)', () => {
  const I0 = 1000, a = 0.6, type = { id: 'P', ph: lambert(I0), emitL: a, emitW: a };
  const S = prepareScene([{ x: 4, y: 0, z: 3.2, typeId: 'P', type }], [type]);
  const r = ugrAt(S, { x: 0, y: 0, z: 1.2 }, 0, { Lb: 40, detail: true });
  const d2 = 16 + 4, cg = 2 / Math.sqrt(d2), sg0 = 4 / Math.sqrt(d2), A = a * a * cg + a * 0.05 * sg0 /* IES'te 0,05 m ışıklı yükseklik: yan yüz de görünür */, L = (I0 * cg) / A, w = A / d2;
  // Guth: τ = 0, σ = atan(0,5) = 26,565° → ln p = (35,2 − 0,31889τ − 1,22e^(−2τ/9))·1e-3σ + (21 + 0,26667τ − 0,002963τ²)·1e-5σ²
  const sg = Math.atan(0.5) / D, p = Math.exp((35.2 - 1.22) * 1e-3 * sg + 21e-5 * sg * sg);
  assert.ok(Math.abs(r.UGR - 8 * Math.log10(((0.25 / 40) * L * L * w) / (p * p))) < 0.01, `${r.UGR}`);
});

test('UGR tablosu her arayüz dilinde aynı uyarı sayısını verir', () => {
  const type = { id: 'P', ph: lambert(1000), emitL: 0.6, emitW: 0.6 };
  const n = (l) => { setLang(l, { persist: false }); try { return ugrTable(type).warnings.length; } finally { setLang('tr', { persist: false }); } };
  assert.equal(n('en'), n('tr'));
});

test('çizim etiketi ondalık ayracı çıktı dilinde; doluluk katsayısı eksiye düşmez', () => {
  setOutLang('en'); assert.equal(fmtLux(1.25 + 1e-9), '1.3'); setOutLang('tr'); assert.equal(fmtLux(1.3), '1,3'); setOutLang(null);
  assert.ok(Number.isNaN(foFromFA(0.4, 0.95))); // geçerlik alanı dışı: 0 değil, kontrol edilemedi
  assert.ok(Math.abs(foFromFA(0.8, 0.5) - 0.5) < 1e-12); assert.ok(Math.abs(foFromFA(0.8, 0.1) - 0.9) < 1e-12);
});

test('ışık yayan alan doğrultusu: EULUMDAT boyu C90, IES boyu C0 doğrultusunda; UGR tablosunun ekseni buna göre', () => {
  const lines = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g < 90 ? 300 * Math.cos(g * D) : 0))], flux: 4000 }).split('\r\n');
  lines[15] = '1200'; lines[16] = '100';
  const L = parsePhotometryEx(lines.join('\r\n'), 'a.ldt');
  assert.deepEqual(emitDims(L), { L: 0.1, W: 1.2 });
  assert.equal(tableAxis({ ph: L, emitL: 0.1, emitW: 1.2 }), 'C90');
  const I = { format: 'IES', info: { utype: 2, dims: { width: 0.1, length: 1.2, height: 0 } } };
  assert.deepEqual(emitDims(I), { L: 1.2, W: 0.1 });
  // yuvarlak: yalnız bir ölçü negatif verilse de çap iki yönde; biri eksi biri artı (yatay silindir) yuvarlak değildir
  assert.deepEqual(emitDims({ format: 'IES', info: { utype: 2, dims: { width: 0, length: -0.2, height: 0 } } }), { L: 0.2, W: 0.2 });
  assert.equal(luminousGeometry({ ph: { format: 'IES', info: { utype: 2, dims: { width: -0.03, length: 1.2, height: -0.03 } } }, emitL: 1.2, emitW: 0.03 }).shape, 'rect');
  // LDT → IES → aynı yerel ölçüler
  const back = parsePhotometryEx(writeIes(L).text, 'a.ies');
  rel(emitDims(back).L, 0.1, 1e-9); rel(emitDims(back).W, 1.2, 1e-9);
});

test('kullanım faktörü ρ = 0: çalışma düzlemine doğrudan düşen akı oranı (bağımsız sayısal integral)', () => {
  const type = { id: 'A', ph: lambert(1000 / Math.PI) };
  const S = prepareScene([{ x: 3, y: 2, z: 2.85, typeId: 'A', type }], [type]);
  const { room } = buildRoom({ ring: [0, 0, 6, 0, 6, 4, 0, 4], def: { H: 2.85, wp: 0.85, rc: 0, rw: 0, rf: 0 } });
  let F = 0; const n = 600, h = 2;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const x = ((i + 0.5) * 6) / n - 3, y = ((j + 0.5) * 4) / n - 2; F += ((h * h) / (Math.PI * (x * x + y * y + h * h) ** 2)) * (24 / (n * n)); }
  rel(utilisationFactor(room, S, { dC: 2, dG: 1 }).UF, F, 0.02, 'UF');
});

test('lümen yöntemi: L biçimli odada oda indeksi 2A/(hm·P); armatür çalışma düzleminin altındaysa sonuç geçersiz', () => {
  const o = { toM: 1, H: 2.85, wp: 0.85, susp: 0, E: 500, phi: 4000, P: 36, UF: 0.6, MF: 0.8 };
  const ring = [0, 0, 8, 0, 8, 3, 3, 3, 3, 8, 0, 8]; // A = 39, P = 32
  const r = lumenCalc({ ...o, ring });
  rel(r.A, 39, 1e-12); rel(r.k, (2 * 39) / (2 * 32), 1e-12); rel(r.Nreq, (500 * 39) / (4000 * 0.6 * 0.8), 1e-12); assert.deepEqual(r.errors, []);
  for (const [bad, re] of [[{ H: 0.8 }, /çalışma düzleminin üstünde/], [{ UF: 0 }, /UF/]]) {
    const b = lumenCalc({ ...o, ring, ...bad });
    assert.equal(b.N, null); assert.equal(b.Eavg, null); assert.equal(b.points.length, 0); assert.match(b.errors.join(), re);
  }
});

test('acil aydınlatma: anti-panik bulguları rapor dilinde tek dilli; kamaşma azimutu yuvarlanır', () => {
  const scene = prepareScene([{ x: 1, y: 1, z: 2.5, typeId: 'A', type: { id: 'A', ph: isoIes(100) } }], [{ id: 'A', ph: isoIes(100) }]);
  const a = antiPanic(scene, { ring: [0, 0, 3, 0, 3, 3, 0, 3], label: 'X' });
  assert.ok(a.small && a.note && a.noteOut);
  setOutLang('en');
  try {
    const b = antiPanic(scene, { ring: [0, 0, 3, 0, 3, 3, 0, 3], label: 'X' });
    assert.ok(b.note.includes('9')); // arayüz metni ayrı tutulur
    const m = toFindings([b], { out: true }).find((f) => f.code === 'EM.ANTIPANIK.ALAN').message;
    assert.ok(m.includes(b.noteOut));
  } finally { setOutLang('tr'); }
  const g = toFindings([{ kind: 'glare', ok: false, typeId: 'A', h: 2.5, gamma: 60, az: 123.45678901, Imax: 900, limit: 500, clause: '' }])[0].message;
  assert.ok(g.includes('123°') && !g.includes('123.4'));
});
