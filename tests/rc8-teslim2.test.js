// rc.8 teslim dalının bağımsız denetimi: ticarisiz kopyada bulut bağı, hesap raporundaki fiyatlı bölümler, şartnamede ayrışan
// nitelikler ve tahminden gelen poz, DEFPOINTS, Excel pano dağılımının büyük tutarda bağımsız (tam sayılı) hesapla karşılaştırması.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CadDocument } from '../src/document.js';
import { examplePanel } from '../src/panel.js';
import { runPrecheck } from '../src/precheck.js';
import { computeCost, defaultState } from '../src/boqcost.js';
import { costSheets } from '../src/costreport.js';
import { checkFormulas } from '../src/progress/xlsxf.js';
import { buildSpec, parseSpecForm, specText } from '../src/spec/sartname.js';
import { decodeVcad } from '../src/vcadfile.js';
import { setHost } from '../src/ext-api.js';
import { readPdf, allText } from './_pdfread.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const LINK = { server: 'https://ornek.test', projectId: 'p1', folderId: 'f1', baseRev: 3, name: 'Proje' };
const line = (layer) => ({ type: 'LINE', layer, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1000, y: 0, z: 0 } });
function world(ext) {
  const proj = { list: [{ ...examplePanel(), Ze: 0.2, Ik3: 5 }], cur: 0, meta: { project: 'Konut' }, source: null, ext }, doc = new CadDocument(), saved = [];
  doc.units = 4; doc.addEntities('l', [line('0')]);
  const vcadData = () => { const n = doc.toNative({ panels: proj }); n.docExt = { ...n.docExt, cloud: LINK, sakla: 1 }; return n; };
  setHost({ modelDoc: doc, doc, project: () => proj, vcadData, unitMm: () => 1, app: { fileName: 'k.dxf', message() {} }, toast() {}, saveBlob: async (n, d) => { saved.push([n, d]); return n; }, editor: { run() {} } });
  return { proj, saved };
}
const PRICED = () => ({
  boqcost: { ...defaultState(), report: true, lists: [{ id: 'L', name: 'L', currency: 'TRY', items: [{ poz: 'W', desc: 'Kablo', unit: 'm', price: 4321.5 }] }], map: { 'Ek kalemler|Ek kablo': { poz: 'W', list: 'L' } }, extra: [{ id: 'x', cat: 'Ek kalemler', item: 'Ek kablo', unit: 'm', qty: 10, panel: '' }] },
  progress: { v: 1, report: true, contract: { name: 'Sözleşme', currency: 'TRY', items: [{ id: 'c', desc: 'Hak kalemi', unit: 'm', qty: 10, price: 777 }], baseline: [] }, periods: [{ id: 'p1', no: 1 }] },
  losses: { report: true, price: 6.54, alternatives: [{ name: 'Teklif A', Sr: 400, P0: 1, Pk: 4, price: 98765 }], toc: { years: 20, rate: 8, beta: 0.5, price: 6.54 } },
});

test('başkasına giden .vcad bulut bağı taşımaz: kopyayı kaydeden, asıl bulut projesinin üzerine yazmaz', async () => {
  const { shareCopy, makePackage } = await import('../src/ext/projpack.js');
  const { unzipSync } = await import('three/examples/jsm/libs/fflate.module.js');
  for (const ext of [PRICED(), {}]) {
    const { saved } = world(ext);
    try {
      await shareCopy();
      const c = decodeVcad(saved[0][1]).obj; assert.equal(c.docExt.cloud, undefined); assert.equal(c.docExt.sakla, 1);
      for (const commercial of [false, true]) {
        const z = unzipSync((await makePackage({ keys: ['vcad'], combined: false, commercial })).zip), k = Object.keys(z).find((x) => /\.vcad$/.test(x));
        assert.equal(decodeVcad(z[k]).obj.docExt.cloud, undefined);
      }
    } finally { setHost(null); }
  }
});

test('PROJEPAKET: keşif bölümü seçilmeyince fiyatlar hesap raporuyla da gitmez; çıkarılan söylenir', async () => {
  const { makePackage } = await import('../src/ext/projpack.js');
  await import('../src/ext/boqcost.js'); await import('../src/ext/progress.js'); await import('../src/ext/losses.js');
  const { unzipSync } = await import('three/examples/jsm/libs/fflate.module.js');
  world(PRICED());
  try {
    const text = async (o) => { const r = await makePackage({ combined: false, ...o }), z = unzipSync(r.zip), k = Object.keys(z).find((x) => /hesap_raporu\.pdf$/.test(x)); return [allText(await readPdf(z[k])).replace(/\s+/g, ' '), r.warnings.join('\n')]; };
    const cost = /43\.215,00/, pay = /Sözleşme bedeli 7\.770,00/, offer = /Teklif A|98\.765/, energy = /6,54/;
    const [full, w0] = await text({ keys: ['elreport'], commercial: true });
    for (const re of [cost, pay, offer, energy]) assert.match(full, re);
    assert.doesNotMatch(w0, /hesap raporu/i);
    const [bare, w1] = await text({ keys: ['elreport'] });
    for (const re of [cost, pay, offer, energy]) assert.doesNotMatch(bare, re);
    assert.match(bare, /Kayıplar ve enerji verimliliği/, 'teknik bölüm kalır');
    assert.match(w1, /hesap raporu/i);
    // keşif bölümü seçiliyse maliyet bölümü raporda kalır; hak ediş yalnız açık istekle
    const [mid] = await text({ keys: ['elreport', 'cost'] });
    assert.match(mid, cost); assert.doesNotMatch(mid, pay);
  } finally { setHost(null); }
});

const SPEC = () => parseSpecForm(fs.readFileSync(new URL('../forms/sartname/teknik-sartname.vform', import.meta.url), 'utf8')).spec;
const KA = (id, kA, Ue, poz) => ({ id, kind: 'MCB', description: id, electrical: { In: [16], poles: 1, Icn_kA: kA, Ue }, trip: { kind: 'MCB', params: { curve: 'B' } }, commercial: { poz_no: poz } });
const ROW = (qty) => ({ key: 'Şalt|M', cat: 'Şalt', item: 'Otomatik sigorta (MCB) B16 A 1P', unit: 'adet', qty, byPanel: { A: qty } });
const linkOf = (key, u) => { const m = new Map([[key, u.map((x) => x[0])]]); m.uses = new Map([[key, u.map(([id, qty]) => ({ id, qty, byPanel: { A: qty } }))]]); return m; };
const spec = (row, recs, links) => buildSpec({ rows: [row], state: defaultState(), spec: SPEC(), links, lookup: (id) => recs.find((r) => r.id === id) || null, records: recs });

test('şartname: kaydı atanmamış bölüme seçilen kayıtların ayrışan niteliği sessizce yazılmaz', () => {
  const recs = [KA('a', 6, 230, ''), KA('b', 10, 400, '')], r = spec(ROW(3), recs, linkOf('Şalt|M', [['a', 1], ['b', 1]]));
  const g = r.items.find((x) => x.guess);
  assert.equal(g.qty, 1); assert.match(g.text, /en az 10 kA/); assert.doesNotMatch(g.text, /230|400/);
  assert.match(g.marks.join(), /230 V \/ 400 V/);
});
test('şartname: kesme kapasitesi olmayan kalemde çakışma uyarısı kesme kapasitesinden söz etmez', () => {
  const cab = (id, mat) => ({ id, kind: 'CABLE', series: 'NYM', description: id, electrical: { S_mm2: 2.5, cores: [3], mat } });
  const row = { key: 'Kablolar|K', cat: 'Kablolar', item: 'NYM 3x2,5', unit: 'm', qty: 10, byPanel: {} };
  const r = spec(row, [cab('cu', 'Cu'), cab('al', 'Al')], new Map([['Kablolar|K', ['cu', 'al']]]));
  assert.equal(r.items.length, 1); assert.doesNotMatch(specText(r), /en yüksek kesme/); assert.match(specText(r), /farklı nitelikte katalog kayıtları/);
});
test('şartname: tahmin adaylarının pozu ayrışıyorsa ilk adayın pozu yazılmaz', () => {
  const none = new Map();
  assert.equal(spec(ROW(1), [KA('a', 6, 230, 'P-1'), KA('b', 10, 230, 'P-2')], none).items[0].poz, '');
  assert.equal(spec(ROW(1), [KA('a', 6, 230, 'P-1'), KA('b', 10, 230, 'P-1')], none).items[0].poz, 'P-1');
});

test('ön kontrol: DEFPOINTS nesneleri bilgidir (bilerek çizdirilmez), uyarı değildir', () => {
  const d = new CadDocument(); d.units = 4;
  d.addLayer('Defpoints', '#ffffff'); d.addEntities('d', [line('Defpoints')]);
  const c = (doc) => runPrecheck({ doc, project: { list: [], meta: {} }, profile: 'genel' }).checks.find((x) => x.code === 'PRE.LAY.HIDDEN').status;
  assert.equal(c(d), 'info');
  d.addLayer('GIZLI', '#ffffff'); d.layers.get('GIZLI').plot = false; d.addEntities('g', [line('GIZLI')]);
  assert.equal(c(d), 'warn');
});

// ---------------- Excel pano dağılımı: tam sayılı bağımsız hesap
/** En büyük kalan, BigInt: ağırlıklar binde bir; eşit kalanlarda sıra bağımsız olduğundan küme olarak karşılaştırılır */
function exact(cents, w) {
  const W = w.reduce((a, b) => a + b, 0n), base = w.map((x) => (cents * x) / W), rem = w.map((x) => (cents * x) % W);
  return { base, rem, W, extra: Number(cents - base.reduce((a, b) => a + b, 0n)) };
}
test('MALIYETXLSX: fiyat değişince dağılım tam sayılı hesapla aynıdır (rastgele, 100 milyon TRY üstü tutarlar)', () => {
  let seed = 4242; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 250; i++) {
    const n = 2 + Math.floor(rnd() * 7), w = Array.from({ length: n }, () => 1 + Math.floor(rnd() * 5e5)), qty = w.reduce((a, b) => a + b, 0) / 1000;
    const st = defaultState(); st.lists = [{ id: 'L', name: 'L', currency: 'TRY', items: [{ poz: 'W', desc: 'K', unit: 'm', price: 0.01 }] }]; st.map = { 'Ek kalemler|K': { poz: 'W', list: 'L' } };
    const cost = computeCost([{ key: 'Ek kalemler|K', cat: 'Ek kalemler', item: 'K', unit: 'm', qty, byPanel: Object.fromEntries(w.map((x, k) => [`P${k}`, x / 1000])) }], st);
    const S = clone(costSheets(cost, st)), r = S[0].rows.findIndex((x) => x?.[1]?.v === 'K'), price = +(rnd() * 1e6).toFixed(2);
    S[0].rows[r][9].v = price;
    const D = S[S.length - 1]; D.rows[1].forEach((c) => { if (c?.f) c.v = -1; });
    const at = Object.fromEntries(checkFormulas(S).mismatches.filter((m) => m.sheet === D.name).map((m) => [m.ref, m.computed]));
    const got = w.map((_, k) => BigInt(Math.round(at[`${String.fromCharCode(66 + D.rows[0].slice(1, n + 1).findIndex((c) => (c.v ?? c) === `P${k}`))}2`] * 100)));
    const amount = BigInt(Math.round(Math.round((qty * price + Number.EPSILON) * 100))), E = exact(got.reduce((a, b) => a + b, 0n), w.map(BigInt));
    assert.ok(got.reduce((a, b) => a + b, 0n) - amount <= 1n && amount - got.reduce((a, b) => a + b, 0n) <= 1n, 'toplam');
    const plus = got.map((g, k) => g - E.base[k]);
    assert.ok(plus.every((x) => x === 0n || x === 1n), `${w} ${price}`); assert.equal(plus.filter((x) => x === 1n).length, E.extra);
    // kuruş alan her panonun kalanı almayanınkinden küçük değildir (4 basamak yuvarlama payı: 1e-4)
    const f = (k) => Number(E.rem[k]) / Number(E.W), up = plus.flatMap((x, k) => (x ? [f(k)] : [])), no = plus.flatMap((x, k) => (x ? [] : [f(k)]));
    if (up.length && no.length) assert.ok(Math.min(...up) >= Math.max(...no) - 2e-4, `${w} ${price}`);
  }
});
