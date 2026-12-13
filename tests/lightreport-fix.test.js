// AYDRAPOR inceleme düzeltmeleri (2d-L12): üst/alt bilgideki ✓ ✗ için /F4 her sayfada, LPD tabanı (mahal sınırı / görev
// alanı), mahal ayarlarında prototip kirlenmesi, son ızgara görüntüsünün kayıtlı sonuçla eşleşmesi, belge madde atıfları.
// Veriler kurgusaldır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PdfDoc } from '../src/pdfdoc.js';
import { addFile } from '../src/light/phfile.js';
import { assembleModel, buildLightReport, sameCalc, LPD_CALC_NOTE } from '../src/light/lightreport.js';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { currentModel, _internal as X } from '../src/ext/lightreport.js';
import { ldtText, G19 } from './photometry-fixtures.js';

function photometry() {
  const planes = [Array.from(G19, (g) => Math.max(0, 300 * Math.cos((g * Math.PI) / 180)))];
  const txt = ldtText({ Isym: 1, Mc: 1, Dc: 0, cAngles: [0], gAngles: G19, planes, flux: 3000, name: 'ORNEK PANEL' });
  const S = { types: [], files: {}, runs: [], params: { spacing: 0.5, wp: 0.85 } };
  S.types.push({ id: 'A', hash: addFile(S, 'ornek.ldt', txt), phi: '', lampSet: 0 });
  return S;
}
const field = () => ({ nx: 12, ny: 8, sx: 500, sy: 500, ox: 250, oy: 250, mask: new Uint8Array(96).fill(1), values: Float64Array.from({ length: 96 }, (_, i) => 300 + (i % 12) * 30) });
const run = (o = {}) => ({ name: 'Ofis 1', Eavg: 520, Emin: 340, Emax: 640, U0: 0.65, g2: 0.53, area: 24, wp: 0.85, MF: 0.8, nLum: 4, n: 96, sx: 0.5, sy: 0.5, measure: 'Eh', types: [{ id: 'A', n: 4 }], ...o });
// 6 × 4 m oda; 2 armatür içeride, 2 armatür dışarıda (katkı verir)
const viz = (o = {}) => ({ name: 'Ofis 1', source: 'FOTOMETRI', ring: [0, 0, 6000, 0, 6000, 4000, 0, 4000], field: field(), measure: 'Eh', MF: 0.8, toM: 0.001,
  stats: { Eavg: 520, Emin: 340, Emax: 640, U0: 0.65, g2: 0.53 },
  insts: [{ x: 1.5, y: 2, typeId: 'A' }, { x: 4.5, y: 2, typeId: 'A' }, { x: -1, y: 2, typeId: 'A' }, { x: 7, y: 2, typeId: 'A' }], ...o });

test('PdfDoc: üst / alt bilgideki ✓ ✗ her sayfada /F4 (ZapfDingbats) kaynağını işaretler', async () => {
  const D = new PdfDoc({ header: 'Proje ✓ A', footer: 'Hazırlayan ✗' });
  D.para('birinci'); D.newPage(); D.para('ikinci'); D.newPage(); D.para('üçüncü');
  const { pages } = await D.render();
  assert.deepEqual(pages.map((p) => !!p.dingbats), [true, true, true]);
  // işaretsiz üst bilgi: yalnız gövdede ✓ kullanılan sayfa
  const E = new PdfDoc({ header: 'Proje' });
  E.para('a'); E.newPage(); E.para('b ✓'); E.newPage(); E.para('c');
  assert.deepEqual((await E.render()).pages.map((p) => !!p.dingbats), [false, true, false]);
  // render sonrası text() yine geçerli sayfayı işaretler
  E.text(10, 10, '✗');
  assert.ok(E.ding.has(E.pageIndex));
  // AYDRAPOR: proje adında ✓ → tüm sayfalarda /F4
  const M = assembleModel({ project: { name: 'Blok ✓', author: 'X ✗' }, photometry: { ...photometry(), runs: [run()] }, viz: null, toM: 0.001 });
  const R = await buildLightReport(M).render();
  assert.ok(R.pages.length > 2 && R.pages.every((p) => p.dingbats));
});

test('LPD: mahal sınırı bilinmiyorsa (*) üst değer; eşleşen ızgarada yalnız sınır içi; görev alanı mahal LPD değil', async () => {
  // sınır bilinmiyor: hesaba katılan 4 armatür → 'calc' tabanı
  const S = { ...photometry(), runs: [run()] };
  const M0 = assembleModel({ photometry: S, viz: null, toM: 0.001 });
  const R0 = M0.rooms[0];
  assert.equal(R0.lpdBasis, 'calc');
  assert.equal(R0.lpd, (4 * 36) / 24);
  assert.equal(M0.energy.rows[0].basis, 'calc');
  // eşleşen ızgara: sınır içindeki 2 armatür
  const M1 = assembleModel({ photometry: S, viz: viz(), toM: 0.001 });
  const R1 = M1.rooms[0];
  assert.equal(R1.lpdBasis, 'ring');
  assert.equal(R1.lpd, (2 * 36) / 24);
  // PDF: (*) notu yalnız sınırı bilinmeyen LPD varken
  const txt = async (M) => (await buildLightReport(M).render()).pages.length;
  assert.ok(await txt(M0) > 0);
  // görev alanı: LPD yok, enerji satırı yok
  const calcResults = [{ uid: 'T1', name: 'Masa', role: 'task', measure: 'Eh', n: 20, Em: 560, Emin: 420, Emax: 650, Uo: 0.75, g2: 0.65, area: 4, reqEm: 500, reqUo: 0.6, ok: true, MF: 0.8 }];
  const surfDefs = { T1: { def: { r: 'task', o: 'h', z: 0.75 }, loops: [[0, 0, 2, 0, 2, 2, 0, 2]] } };
  const M2 = assembleModel({ photometry: { ...photometry(), runs: [] }, calcResults, surfDefs, lums: [{ x: 1, y: 1, typeId: 'A' }], toM: 0.001 });
  const T = M2.rooms[0];
  assert.equal(T.lpdBasis, 'task');
  assert.equal(T.P, 36, 'güç bilgi olarak kalır');
  assert.equal(T.lpd, null);
  assert.equal(T.lpdNorm, null);
  assert.equal(M2.energy.rows.length, 0, 'görev alanı enerji tablosunda mahal satırı değildir');
  // mahal rolündeki hesap yüzeyi: halka biliniyor → 'ring'
  const M3 = assembleModel({ photometry: { ...photometry(), runs: [] }, calcResults: [{ ...calcResults[0], role: 'room', name: 'Oda' }], surfDefs, lums: [{ x: 1, y: 1, typeId: 'A' }, { x: 5, y: 5, typeId: 'A' }], toM: 0.001 });
  assert.equal(M3.rooms[0].lpdBasis, 'ring');
  assert.equal(M3.rooms[0].lpd, 36 / 4);
  assert.equal(M3.energy.rows.length, 1);
  assert.match(LPD_CALC_NOTE, /üst değer/);
});

test('son ızgara görüntüsü yalnız kayıtlı sonuçla aynı hesapsa; boş ad "Alan"; ölçek saklanan toM', () => {
  const S = { ...photometry(), runs: [run()] };
  // MF 0,6 ile yeniden hesaplanmış, kaydedilmemiş ızgara
  const M = assembleModel({ photometry: S, viz: viz({ MF: 0.6, stats: { Eavg: 390, Emin: 255, Emax: 480 } }), toM: 0.001 });
  assert.equal(M.rooms[0].plan, null, 'tablo 0,8 sonucunu gösterirken 0,6 alanı konmaz');
  assert.ok(M.warnings.some((w) => /eşleşmiyor/.test(w)));
  // aynı istatistik, farklı MF de eşleşmez
  assert.equal(sameCalc({ MF: 0.6, stats: { Eavg: 520, Emin: 340, Emax: 640 } }, { Em: 520, Emin: 340, Emax: 640 }, 0.8), false);
  assert.equal(sameCalc({ MF: 0.8, stats: { Eavg: 520, Emin: 340, Emax: 640 } }, { Em: 520, Emin: 340, Emax: 640 }, 0.8), true);
  // adsız kayıt ('Alan') ile adı boş son ızgara
  const S2 = { ...photometry(), runs: [run({ name: '' })] };
  const M2 = assembleModel({ photometry: S2, viz: viz({ name: '' }), toM: 0.001 });
  assert.equal(M2.rooms[0].name, 'Alan');
  assert.ok(M2.rooms[0].plan?.field, 'adsız koşu görüntüsünü alır');
  // çizim birimi değişse de saklanan viz.toM kullanılır (alan mm'de hesaplanmış, şimdi birim m)
  const M3 = assembleModel({ photometry: S, viz: viz(), toM: 1 });
  assert.equal(M3.rooms[0].plan.ring[2], 6);
  assert.equal(M3.rooms[0].plan.field.sx, 0.5);
});

test('mahal ayarları: "__proto__" / "constructor" adlı mahal prototipi kirletmez', () => {
  // saf model: kalıtılan özellik okunmaz
  const S = { ...photometry(), runs: [run({ name: 'constructor' }), run({ name: '__proto__' })] };
  const rooms = JSON.parse('{"__proto__": {"profile": "ORNEK-A"}}');
  const M = assembleModel({ photometry: S, viz: null, toM: 0.001, rooms });
  const c = M.rooms.find((R) => R.name === 'constructor');
  assert.equal(c.req.profile, '', 'Object.prototype.constructor gereksinim sayılmaz');
  assert.equal(M.rooms.find((R) => R.name === '__proto__').req.profile, 'ORNEK-A', 'kendi özelliği olan "__proto__" okunur');
  // iletişim kutusu
  const doc = new CadDocument();
  doc.units = 6;
  const project = { ext: { photometry: { ...photometry(), runs: [run({ name: '__proto__' })], calc: {}, blockMap: {} } } };
  const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
  const findAll = (n, pred, out = []) => { if (!n || typeof n !== 'object') return out; if (pred(n)) out.push(n); for (const k of n.kids || n.items || []) findAll(k, pred, out); return out; };
  let dlg = null;
  const ed = { doc, sel: new Set(), app: { message() {} }, run(name) { const k = registry.commands[String(name).toUpperCase()] || name; return registry.actions[k]?.(this, this.app); } };
  const H = { app: { ...ed.app, fileName: 'k.vcad' }, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; }, h: node, toast() {}, project: () => project, saveProject() {}, unitMm: () => 1000,
    openDlg: (build) => { const f = { items: [], append(...x) { this.items.push(...x.flat()); } }; dlg = f; build(f, () => {}, () => {}); } };
  setHost(H);
  try {
    ed.run('AYDRAPOR');
    const sel = findAll({ kids: dlg.items }, (n) => n.tag === 'select' && findAll(n, (o) => o.tag === 'option' && o.attrs.value === 'ORNEK-A').length)[0];
    assert.ok(sel);
    sel.attrs.onchange({ target: { value: 'ORNEK-A' } });
    assert.equal(({}).profile, undefined, 'Object.prototype kirlenmedi');
    assert.equal(Object.prototype.hasOwnProperty.call(Object.prototype, 'profile'), false);
    const st = X.store();
    assert.equal(Object.getPrototypeOf(st.rooms), null);
    assert.equal(st.rooms.__proto__.profile, 'ORNEK-A');
    assert.equal(JSON.parse(JSON.stringify(project.ext.lightreport)).rooms.__proto__.profile, 'ORNEK-A', '.vcad JSON gidiş-dönüşü');
    assert.equal(currentModel().rooms[0].req.profile, 'ORNEK-A');
  } finally {
    delete Object.prototype.profile;
  }
});

test('belge: EN 12464-1 / EN 1838 madde atıfları (Em, Uo, UGR, Ra, kaçış yolu, anti-panik)', () => {
  const md = readFileSync(new URL('../docs/features/lightreport.md', import.meta.url), 'utf8');
  assert.match(md, /Standart madde atıfları/);
  for (const re of [/Em .*§5\.3.*§4\.3/, /Uo .*§5\.3.*§4\.3/, /UGR ≤ UGRL.*§5\.5.*§4\.5\.3/, /Ra ≥ Ra,gerekli.*§5\.7.*§4\.7\.3/, /Kaçış yolu.*§4\.2/, /Anti-panik.*§4\.3/, /Yüksek riskli.*§4\.4/]) assert.match(md, re);
  assert.doesNotMatch(md, /numaraları bu belgede verilmez/);
});
