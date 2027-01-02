// Başkasına giden dosyada para yok: PROJEPAKET (varsayılan seçim) ve TICARISIZKOPYA. Her para alanına ayrı, işaretli bir değer yazılır ve
// çıkan dosyanın bütün baytları (iç içe ZIP / XLSX / DOCX, .vcad, sıkıştırılmış PDF akışı, PDF yazısı) bu değerler için aranır.
// YENİ PARA ALANI: PARA tablosuna bir satır ekleyin; yeni proje ek anahtarı EK tablosunda sınıflandırılmadan test geçmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { CadDocument } from '../src/document.js';
import { examplePanel } from '../src/panel.js';
import { defaultState } from '../src/boqcost.js';
import { DEFAULT_TABLE } from '../src/reactivepenalty.js';
import { decodeVcad } from '../src/vcadfile.js';
import { registry, setHost } from '../src/ext-api.js';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { readPdf, allText } from './_pdfread.js';
import { makePackage, shareCopy, packContext, packParts } from '../src/ext/projpack.js';
import { makeLayouts, setBuiltinForms, allForms } from '../src/ext/reports.js';
import '../src/ext/reactivepenalty.js';
import '../src/ext/progress.js';
import '../src/ext/losses.js';
import '../src/ext/boqcost.js';

const rd = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
setBuiltinForms(Object.fromEntries(fs.readdirSync(new URL('../forms/', import.meta.url)).filter((f) => f.endsWith('.vform')).map((f) => [f, rd('forms/' + f)])));

// ---------------------------------------------------------------- para girilebilen her yer: [ad, proje ekindeki yol, değer]
const PARA = [
  ['fiyat listesi: birim fiyat', 'boqcost.lists.0.items.0.price', 73101.11],
  ['fiyat listesi: tedarikçi notu', 'boqcost.lists.0.items.0.note', 'GIZLINOTBIR'],
  ['fiyat listesi: liste adı', 'boqcost.lists.0.name', 'GIZLITEDARIKCI'],
  ['keşif: kur', 'boqcost.rates.EUR', 73103.13],
  ['keşif: öbür para birimindeki kur', 'boqcost.ratesBy.USD.EUR', 73104.14],
  ['fiyat listesi sütun eşlemesi', 'budget.profiles.imza.name', 'GIZLIPROFIL'],
  ['katalog: fiyat', 'catalog.items.0.commercial.price', 73105.15],
  ['katalog: kademeli fiyat (liste)', 'catalog.items.0.commercial.prices', [73106.16]],
  ['kayıp: enerji tarifesi', 'losses.price', 73107.17],
  ['kayıp: TOC enerji fiyatı', 'losses.toc.price', 73108.18],
  ['kayıp: iskonto oranı', 'losses.toc.rate', 73.10919],
  ['trafo teklifi: fiyat', 'losses.alternatives.0.price', 73110.21],
  ['trafo teklifi: tedarikçi', 'losses.alternatives.0.name', 'GIZLITEKLIF'],
  ['reaktif: fatura enerjisi', 'reactive.rows.0.Wa', 73111.22],
  ['reaktif: endüktif birim fiyat', 'reactive.rows.0.priceInd', 73112.23],
  ['reaktif: kapasitif birim fiyat', 'reactive.rows.0.priceCap', 73113.24],
  ['reaktif: tarife tablosu', 'reactive.table.groups.0.priceInd', 73114.25],
  ['reaktif: yatırım (kvar başına)', 'reactive.sizing.costPerKvar', 73115.26],
  ['sözleşme: birim fiyat', 'progress.contract.items.0.price', 73116.27],
  ['sözleşme: adı', 'progress.contract.name', 'GIZLISOZLESME'],
  ['hak ediş: kesinti oranı', 'progress.template.deductions.0.rate', 73.11728],
  ['hak ediş: dönem kesintisi', 'progress.periods.0.ded.d1', 73118.29],
  ['hak ediş: yüklenici', 'progress.meta.contractor', 'GIZLIYUKLENICI'],
  ['rapor şablonu: hak ediş raporuna yazılan bedel', 'reports.forms.hakedis-ozel.title', 'GIZLIBASLIK'],
  ['eklenti verisi: bilinmeyen anahtardaki tutar', 'baskaeklenti.birimFiyat', 73119.31],
];
const koy = (o, yol, v) => { const k = yol.split('.'), s = k.pop(); let x = o; k.forEach((a, i) => { x = x[a] ??= /^\d+$/.test(k[i + 1] ?? s) ? [] : {}; }); x[s] = v; };
const HAK = { id: 'hakedis-ozel', name: 'Hak ediş özeti', title: 'x', source: 'progress', columns: [{ field: 'desc', header: 'İş', w: 40 }, { field: 'price', header: 'Birim fiyat', w: 30 }, { field: 'amountCum', header: 'Tutar', w: 30 }] };
function proje() {
  const p = { ...examplePanel(), Ze: 0.2, Ik3: 5 }, ext = {
    boqcost: { ...defaultState(), linear: false, report: true, lists: [{ id: 'L', name: '', currency: 'EUR', items: [{ poz: 'K1', desc: 'Kablo', unit: 'm', currency: 'EUR' }] }], map: { 'Ek kalemler|Kablo': { poz: 'K1', list: 'L' } }, extra: [{ id: 'e', cat: 'Ek kalemler', item: 'Kablo', unit: 'm', qty: 1, panel: '' }] },
    budget: { template: 'teknik-sartname', forms: {}, profiles: { imza: {} } },
    catalog: { schema: 'voltcad.catalog/1', items: [{ id: 'u1', kind: 'MCB', description: 'X', electrical: { In: [16], poles: 1, Icn_kA: 6 }, commercial: { maker: 'M', orderNo: '5', currency: 'EUR' } }] },
    losses: { report: true, price: '', toc: { years: 20, rate: 8 }, sel: { criterion: 'toc', load: 'manual', loadKVA: 300 }, alternatives: [{ name: '', Sr: 400, P0: 0.43, Pk: 4.6 }] },
    reactive: { rows: [{ period: 'Ocak', Wri: 40000, Wrc: 100 }], table: structuredClone(DEFAULT_TABLE), group: 'ag', sizing: { auto: true } },
    progress: { v: 1, report: true, contract: { name: '', currency: 'TRY', items: [{ id: 'c', desc: 'Kablo', item: 'Kablo', unit: 'm', qty: 1 }], baseline: [] }, periods: [{ id: 'p1', no: 1, rows: [{ id: 'r', item: 'c', qty: 1, kind: 'manual' }], ded: {} }], template: { deductions: [{ id: 'd1', label: 'Kesinti', kind: 'pct' }] }, meta: {} },
    reports: { selected: ['hakedis-ozel', 'cihaz-listesi'], picked: true, toc: true, revisions: [], forms: { 'hakedis-ozel': structuredClone(HAK) } },
    precheck: { base: 'edas' },
  };
  for (const [, yol, v] of PARA) koy(ext, yol, v);
  return { list: [p], cur: 0, meta: { project: 'Konut', location: 'Ada 1', owner: 'B', author: 'Müh. A' }, source: null, ext };
}
function cizim() {
  const d = new CadDocument(); d.units = 4;
  d.addEntities('t', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 9000, y: 0, z: 0 } }]);
  d.layouts.push({ name: 'Pafta1', tab: 1, entities: [{ type: 'TEXT', layer: '0', text: 'NORMALPAFTA', textHeight: 5, startPoint: { x: 20, y: 20, z: 0 }, endPoint: { x: 20, y: 20, z: 0 } }], viewports: [] });
  return d;
}
function kur(d = cizim(), P = proje(), raporPafta = true) {
  const saved = [], msgs = [];
  const H = {
    modelDoc: d, doc: d, project: () => P, unitMm: () => 1, app: { fileName: 'test.dxf', message: (s) => msgs.push(s) }, toast: (s) => msgs.push(s),
    vcadData: () => d.toNative({ panels: P, panel: P.list[0], app: 'VoltCAD' }), saveBlob: async (n, x) => { saved.push([n, x]); return n; }, editor: { run() {} }, saveProject() {},
  };
  setHost(H);
  if (raporPafta) makeLayouts(H, [allForms().get('hakedis-ozel')]);
  return { H, d, P, saved, msgs };
}

// ---------------------------------------------------------------- derin arama
const u8 = (x) => (typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(x));
/** Dosyadaki bütün metin katmanları: [yol, yazı] */
async function katman(ad, veri, out = []) {
  const b = u8(veri); out.push([ad, b.toString('utf8')], [ad + ' (latin1)', b.toString('latin1')], [ad + ' (utf16)', b.toString('utf16le')]);
  if (b[0] === 0x50 && b[1] === 0x4b) { const z = unzipSync(new Uint8Array(b)); for (const [k, v] of Object.entries(z)) await katman(`${ad}!${k}`, v, out); return out; }
  if (/\.vcad$/.test(ad)) out.push([ad + ' (açık)', JSON.stringify(decodeVcad(new Uint8Array(b)).obj)]);
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') {
    const s = b.toString('latin1');
    for (let i = s.indexOf('stream\n'); i >= 0; i = s.indexOf('stream\n', i + 7)) { if (s.slice(i - 3, i) === 'end') continue; try { out.push([`${ad} akış@${i}`, zlib.inflateSync(b.subarray(i + 7), { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString('latin1')]); } catch { /* sıkıştırılmamış */ } }
    const r = await readPdf(b); out.push([ad + ' (yazı)', allText(r)], [ad + ' (künye)', `${r.title || ''} ${JSON.stringify(r.outline || '')}`]);
  }
  return out;
}
/** Sayı her yazılışıyla aranır: 73101.11 · 73101,11 · 73.101,11 · 73 101,11 (kuruşsuz yazılış da) */
const izler = (v) => (Array.isArray(v) ? v.flatMap(izler) : typeof v === 'number' ? [new RegExp(String(v).replace(/^(\d{2})(\d{3})\./, '$1[.,\\s  ]?$2.').replace(/\.(\d+)$/, '[.,]$1')), ...(v > 1000 ? [new RegExp(`(?<![\\d.,])${String(Math.floor(v)).replace(/^(\d{2})/, '$1[.,\\s  ]')}(?!\\d)`)] : [])] : [new RegExp(v)]);
const sizan = (kat) => PARA.flatMap(([ad, , v]) => { const k = kat.find(([, s]) => izler(v).some((re) => re.test(s))); return k ? [`${ad} → ${k[0]}`] : []; });

test('PROJEPAKET varsayılan seçimle: hiçbir belgede, üst veride ve iç içe .vcad dosyasında para yok', async () => {
  const { msgs } = kur(); void msgs;
  const r = await makePackage({});
  const kat = [...await katman('paket.zip', r.zip), ...await katman('birlesik.pdf', r.pdf), ['manifest', JSON.stringify(r.manifest)], ['satırlar', JSON.stringify(r.rows)], ['iletiler', r.warnings.join('\n')]];
  for (const re of [/\.vcad$/, /\.dxf$/, /paftalar\.pdf$/, /hesap_raporu\.pdf$/, /metraj\.xlsx$/]) assert.ok(kat.some(([k]) => re.test(k)), `pakette var: ${re}`);
  assert.ok(kat.some(([, s]) => /NORMALPAFTA/.test(s)), 'öbür paftalar yerinde');
  assert.deepEqual(sizan(kat), []); assert.deepEqual(r.priced, []);
});
test('PROJEPAKET: hatırlanan rapor kitabı da para taşımaz; yazılmayan rapor ve paftalar adıyla söylenir', async () => {
  const { d } = kur();
  const keys = packParts(packContext()).filter((x) => x.ok && !x.part.money).map((x) => x.part.key); assert.ok(keys.includes('book'));
  const r = await makePackage({ keys });
  const kat = [...await katman('paket.zip', r.zip), ...await katman('birlesik.pdf', r.pdf)];
  assert.ok(kat.some(([k]) => /raporlar\.pdf/.test(k))); assert.deepEqual(sizan(kat), []);
  const w = r.warnings.join('\n'); assert.match(w, /raporlar yazılmadı: Hak ediş özeti/); assert.match(w, /paftaları pakete girmedi: RAPOR HAKEDIS-OZEL/);
  assert.ok(d.layouts.some((L) => L._vcReport === 'hakedis-ozel'), 'açık çizim değişmez');
});
test('TICARISIZKOPYA: kopyada para yok, açık proje aynen kalır', async () => {
  const { P, saved, msgs, d } = kur(), once = JSON.stringify(P), n = d.layouts.length;
  assert.equal(await shareCopy(), true);
  assert.deepEqual(sizan(await katman(saved[0][0], saved[0][1])), []);
  assert.equal(JSON.stringify(P), once); assert.equal(d.layouts.length, n);
  assert.match(msgs.join('\n'), /trafo teklifleri/); assert.match(msgs.join('\n'), /fatura verisi/); assert.match(msgs.join('\n'), /rapor şablonları/);
  const o = decodeVcad(saved[0][1]).obj; assert.deepEqual(o.panels.list, JSON.parse(JSON.stringify(P.list))); assert.equal(o.panels.ext.losses.sel.loadKVA, 300); assert.equal(o.panels.ext.catalog.items[0].electrical.Icn_kA, 6);
});
test('DXF ten açılan (işaretsiz, yamalı yazılan) çizimde fiyatlı rapor paftası paketten çıkar', async () => {
  const { writeDxf2004 } = await import('../src/dxf2004.js'); await import('../src/ext/dxfpatch.js');
  const A = kur(), txt = writeDxf2004(A.d); assert.ok(sizan([['x', typeof txt === 'string' ? txt : u8(txt).toString('utf8')]]).length, 'DXF paftayı taşır');
  const d = openDocument(await createEnv(), 'k.dxf', typeof txt === 'string' ? new TextEncoder().encode(txt) : txt).doc; assert.ok(d._srcDxf?.text, 'yama kaynağı var');
  kur(d, proje(), false);
  const r = await makePackage({ keys: ['dxf', 'sheets', 'vcad'] });
  assert.ok(sizan([...await katman('paket.zip', r.zip), ...await katman('b.pdf', r.pdf)]).length === 0, sizan(await katman('paket.zip', r.zip)).join('\n'));
});
test('DXF şablon görünümünde fiyatlı rapor paftası yoktur; yeni ve DXF ten açılan çizimde', async () => {
  const { writeDxf2004 } = await import('../src/dxf2004.js'), { withoutMoneySheets } = await import('../src/commercial.js'), yazi = (x) => (typeof x === 'string' ? x : u8(x).toString('utf8'));
  const A = kur(), ham = yazi(writeDxf2004(A.d)); assert.ok(sizan([['ham', ham]]).length);
  const d = openDocument(await createEnv(), 'k.dxf', new TextEncoder().encode(ham)).doc;
  for (const x of [A.d, d]) { const w = withoutMoneySheets(x, A.P.ext), s = yazi(writeDxf2004(w.doc)); assert.equal(w.cut.length, 1); assert.deepEqual(sizan([['şablon', s]]), []); assert.match(s, /NORMALPAFTA/); assert.ok(x.layouts.includes(w.cut[0]), 'çizim aynen kalır'); }
});
test('isteyen alır: fiyatlı bölümler seçilince girer ve adıyla sayılır; varsayılan kapalıdır, hatırlanmaz', async () => {
  kur();
  const parts = packParts(packContext()), para = parts.filter((x) => x.part.money);
  assert.deepEqual(para.map((x) => x.part.key).sort(), ['cost', 'reactive']); assert.ok(para.every((x) => x.ok && x.part.defaultOn === false));
  const r = await makePackage({ keys: parts.filter((x) => x.ok).map((x) => x.part.key), commercial: true });
  for (const re of [/reaktif_ceza/, /kesif_maliyet\.xlsx/, /hesap_raporu/, /raporlar\.pdf/, /\.vcad$/, /\.dxf$/, /paftalar\.pdf/]) assert.ok(r.priced.some((n) => re.test(n)), `${re}: ${r.priced}`);
  // işaretler gerçekten aranıyor: tam pakette her para alanı bulunur
  const kat = [...await katman('paket.zip', r.zip), ...await katman('b.pdf', r.pdf)]; assert.deepEqual(PARA.map((p) => p[0]).filter((ad) => !sizan(kat).some((s) => s.startsWith(ad + ' → '))), []);
});
test('hesap raporu fiyatsızken trafo gücü tam rapordakiyle aynıdır, teklif adı yazılmaz', async () => {
  const { reportSection } = await import('../src/ext/losses.js'), { P } = kur();
  P.ext.losses.alternatives = [{ name: 'GIZLITEKLIF', Sr: 630, P0: 0.6, Pk: 6.5, price: 1000 }, { name: 'B', Sr: 400, P0: 0.43, Pk: 4.6, price: 9e6 }]; P.ext.losses.toc = { years: 20, rate: 8 };
  const yaz = (meta) => { let s = ''; const D = new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : (...a) => { s += JSON.stringify(a) + '\n'; }) }); reportSection(D, { list: P.list, meta, issues: [], unchecked: [], findings: [] }); return s; };
  const tam = yaz({}), cik = yaz({ noPrices: true }); assert.match(tam, /→ 630 kVA.*GIZLITEKLIF/); assert.match(cik, /→ 630 kVA/); assert.doesNotMatch(cik, /GIZLITEKLIF|en düşük TOC/);
});

// ---------------------------------------------------------------- mandal: korumasız yeni para alanı eklenemez
/** Proje ek anahtarları. para: PARA tablosunda satırı olmalı; teknik: para taşımaz */
const EK = {
  para: ['boqcost', 'budget', 'catalog', 'losses', 'progress', 'reactive', 'reports'],
  teknik: [
    'agtasarim', 'arcflash', 'busbar', 'busway', 'cabinet', 'cabviews', 'crosscheck', 'datagrid', 'dcsys', 'demand', 'dimension', 'dwginplace',
    'dwgout', 'earthgrid', 'earthing', 'faultsim', 'fields', 'fire', 'flicker', 'geomap', 'gldf', 'gridconn', 'harmflow', 'harmonics', 'lightcalc',
    'lightenergy', 'lightning', 'lightreport', 'lightviz', 'loadflow', 'maint', 'motordyn', 'motorstart', 'mvprot', 'netsolver', 'outdoor',
    'photometry', 'precheck', 'publish', 'pvcomm', 'pvelec', 'pvlayout', 'pvstrings', 'pvterrain', 'pvweather', 'pvyield', 'radiosity', 'room',
    'rules', 'standards', 'tcc', 'thermal', 'thermeq', 'ugr', 'unbal', 'vwire',
  ],
};
const kaynak = () => { const out = []; const w = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { if (!['locales', 'legal'].includes(f.name)) w(p); } else if (p.endsWith('.js')) out.push([path.relative('.', p).replace(/\\/g, '/'), fs.readFileSync(p, 'utf8')]); } }; w('src'); return out; };
test('proje ek anahtarlarının tümü sınıflandırılmıştır; para taşıyanların işaretli satırı vardır', () => {
  const S = kaynak(), sabit = new Map(); // ad → değerler
  for (const [f, s] of S) for (const m of s.matchAll(/const (\w*KEY) = '([\w.-]+)'|, (F?KEY) = '([\w.-]+)'/g)) { const n = m[1] || m[3], v = m[2] || m[4]; sabit.set(`${f}:${n}`, v); if (n !== 'KEY') sabit.set(n, v); }
  for (const [, s] of S) for (const m of s.matchAll(/(\w*KEY) as (\w*KEY)[^}]*\} from '[^']*?([\w-]+\/)?([\w-]+\.js)'/g)) { const v = [...sabit].find(([k]) => k.endsWith(`/${m[4]}:${m[1]}`) && (!m[3] || k.includes(m[3]))); if (v) sabit.set(m[2], v[1]); }
  const var_ = new Map();
  const KUL = /\bextData\(\s*(?:'([\w.-]+)'|(\w*KEY)\b)|\bregisterExtBlank\(\s*(?:'([\w.-]+)'|(\w*KEY)\b)|\bext(?:\?\.)?\[(\w*KEY)\]|\b(?:P|p|project\(\)|project|proj|panels)\??\.ext\??\.([a-z]\w*)/g;
  for (const [f, s] of S) for (const m of s.matchAll(KUL)) { const n = m[2] || m[4] || m[5], v = m[1] || m[3] || m[6] || sabit.get(`${f}:${n}`) || sabit.get(n); assert.ok(v, `${f}: ${m[0]} çözülemedi`); var_.set(v, f); }
  const bil = new Set([...EK.para, ...EK.teknik]);
  assert.deepEqual([...var_].filter(([k]) => !bil.has(k)).map(([k, f]) => `${k} (${f})`), [], 'yeni ek anahtarı: para taşıyorsa PARA tablosuna ve src/commercial.js kuralına, taşımıyorsa EK.teknik listesine ekleyin');
  for (const k of EK.para) assert.ok(PARA.some((p) => p[1].startsWith(k + '.')), k);
});
test('para anlamlı her alan adı ya otomatik silinir ya da bilerek ayrılmıştır', async () => {
  const { isMoneyKey } = await import('../src/commercial.js');
  const GENIS = /^(price|cost|fiyat|tutar|bedel|maliyet|tarife|tariff|amount|invoice|fatura|ucret|discount|iskonto|teklif|offer|npv|payback|invest|salary|fees?$|money|budget|butce|expense|gider$|kazanc|profit|masraf|odeme|payment|kesinti|deduction|avans)/;
  // ad → neden para olarak silinmez
  const AYRI = {
    budget: 'belirteç / süre bütçesi', budgetMB: 'bellek', budgetSource: 'bellek', gider: 'çeviri / lisans metni', money: 'bölüm işareti ve biçim', moneyB: 'hücre biçimi', totalMoney: 'hücre biçimi', noPayments: 'rapor bayrağı',
    deductions: 'progress içinde: bütünüyle çıkar',
  };
  const bul = new Map();
  for (const [f, s] of kaynak()) for (const m of s.matchAll(/(?<![.\w$'"-])([A-Za-z_]\w*)\s*:|\.([A-Za-z_]\w*)\s*(?:=(?![=>])|\?\?=|\|\|=)/g)) {
    const k = m[1] || m[2], ws = k.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[\s_]+/);
    if (ws.some((w) => GENIS.test(w)) && !isMoneyKey(k)) (bul.get(k) || bul.set(k, new Set()).get(k)).add(f);
  }
  assert.deepEqual([...bul].filter(([k]) => !(k in AYRI)).map(([k, f]) => `${k}: ${[...f].slice(0, 3)}`), []);
  // fiyat anlamlı teknik ad çakışması yok
  for (const k of ['elevationPoint', 'rateTo', 'costas', 'priceless', 'Pk', 'feeder', 'feederS']) assert.equal(isMoneyKey(k), false, k);
  for (const k of ['price', 'unitPrice', 'costPerKvar', 'birimFiyat', 'tutar', 'amounts', 'tarifeKwh', 'invoice_total', 'PRICE']) assert.equal(isMoneyKey(k), true, k);
});
test('yerleşik rapor şablonları para göstermez; listesi forms klasörüyle aynıdır', async () => {
  const { isMoneyForm } = await import('../src/commercial.js');
  const src = rd('src/commercial.js'), ids = fs.readdirSync(new URL('../forms/', import.meta.url)).filter((f) => f.endsWith('.vform')).map((f) => JSON.parse(rd('forms/' + f)));
  for (const f of ids) { assert.equal(isMoneyForm(f), false, f.id); assert.ok(src.includes(`'${f.id}'`), f.id); }
  void registry;
});
