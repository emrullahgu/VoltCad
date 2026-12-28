// Düz zeminli GES projelerinin altın değerleri (docs/features/pvterrain.md): rc.7'nin çıktıları, arazi kodu yazılmadan önce alındı.
// Arazi seçilmemiş yerleşimde hesap, çizim nesneleri, metraj, iz, rapor metni ve verim bayt bayt aynı kalmalıdır; kayda eklenen null alan bile yakalanır.
// Buradaki değerler arazi işi için DEĞİŞTİRİLMEZ. Düz hesap bilerek değiştirilirse nedeni işleme iletisine yazılır.
// rc.9: şeritten şeride köprü kablosu planda değil masa boyunca ölçülür (tests/rc9-kopru-egik.test.js el hesabı); yalnız köprü boyu, ona bağlı toplamlar ve
// ardışık modüller arasındaki en büyük uzaklık değişti (köprü sayısı, konnektör ve ana hat aynı). Köprü [m]: elle adım 65,8197 → 66,3318; çatı 41,7288 → 41,8152; STRING 141,1823 → 142,3800.
// Her parçada: iskelet = sayılar dışında her şeyin özeti (alan adları, metinler, sıra), n = sayı adedi, top = sayıların mutlak toplamı, tam = tam özet.
// tam yalnız işlemcinin sin / tan / exp … son basamakları kaydı alan bilgisayarla aynıysa karşılaştırılır; öteki üçü her yerde.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { packWeather } from '../src/pv/weather.js';
import { sunPosition } from '../src/pv/sun.js';
import * as PL from '../src/ext/pvlayout.js';
import * as PY from '../src/ext/pvyield.js';
import { yieldReportModel } from '../src/pv/yieldreport.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';

const oz = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);
/** Değerin tam yazımı: NaN, sonsuz, Map ve sayı dizileri kaybolmaz; undefined alan ve işlev yazılmaz (kayıtta da yer almaz) */
function yaz(v, num) {
  if (typeof v === 'number') return num(v);
  if (v === null || typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return JSON.stringify(v);
  if (v instanceof Map) return `Map${yaz([...v], num)}`;
  if (v instanceof Set) return `Set${yaz([...v], num)}`;
  if (Array.isArray(v) || ArrayBuffer.isView(v)) return `[${Array.from(v, (x) => (x === undefined || typeof x === 'function' ? 'null' : yaz(x, num))).join(',')}]`;
  return `{${Object.keys(v).filter((k) => v[k] !== undefined && typeof v[k] !== 'function').map((k) => `${JSON.stringify(k)}:${yaz(v[k], num)}`).join(',')}}`;
}
function parca(v) {
  let n = 0, top = 0;
  const iskelet = yaz(v, (x) => { n++; if (Number.isFinite(x)) { top += Math.abs(x); return '#'; } return String(x); });
  return { iskelet: oz(iskelet), n, top, tam: oz(yaz(v, (x) => (Object.is(x, -0) ? '-0' : String(x)))) };
}
const ISLEMCI = (() => {
  const a = [];
  for (let i = 1; i <= 2000; i++) { const x = i * 0.0031 * (i % 2 ? 1 : -1), y = i / 2001; a.push(Math.sin(x), Math.cos(x), Math.tan(x), Math.atan2(x, y), Math.asin(y), Math.acos(y), Math.atan(x), Math.exp(x), Math.log(y), Math.pow(y, 1.37), Math.hypot(x, y)); }
  return oz(a.join());
})();

const dik = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const cizgi = (pts, uid, closed = true) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), uid });
function iklim() {
  const lat = 39.9, lon = 32.85, tz = 3, n = 8760, bos = () => new Float64Array(n).fill(NaN);
  const w = { source: 'csv', meta: { lat, lon, tz, elev: 900, name: 'Kurgusal' }, n, stepMin: 60, stamp: 'start', t: new Float64Array(n), ghi: new Float64Array(n), dni: bos(), dhi: bos(), tAir: new Float64Array(n), ws: new Float64Array(n).fill(2), warnings: [] };
  for (let i = 0; i < n; i++) {
    w.t[i] = Date.UTC(2023, 0, 1) - tz * 3600000 + i * 3600000 + 1800000;
    const cz = Math.cos((sunPosition(w.t[i], lat, lon).zenith * Math.PI) / 180);
    w.ghi[i] = cz > 0 ? Math.round(900 * cz * (0.6 + 0.05 * (i % 9))) : 0; // tam sayı: iklim girdisi işlemciye bağlı kalmaz
    w.tAir[i] = 5 + (i % 24) + (i % 13);
  }
  return packWeather(w);
}
let WDATA = null;

/** Sahte ana makine: unitMm çizim biriminin mm karşılığı; boylar metre verilir */
function kur({ unitMm = 1000, x = 60, y = 40, prm = {}, engel = [], yol = [], yer = [0, 0], tasarim = false } = {}) {
  const doc = new CadDocument(), k = unitMm / 1000, sc = (r) => r.map(([a, b]) => [(a + yer[0]) / k, (b + yer[1]) / k]);
  const design = { id: 'fv-1', name: 'Çatı A', module: { ...MOD }, inverter: { ...INV }, site: { ...SITE }, config: { ns: 18, np: 2, nInv: 2 } };
  const project = { list: [], cur: 0, ext: { ...(tasarim ? { pvstrings: { v: 1, designs: [design], cur: 'fv-1' } } : {}) } };
  const app = { message() {} };
  setHost({ app, editor: { doc, sel: new Set(), app }, renderer: { request() {} }, doc, modelDoc: doc, h: () => ({}), $: () => null, toast() {}, fmt: String, project: () => project, saveProject() {}, unitMm: () => unitMm, openDlg: () => Promise.resolve(null) });
  doc.addEntities('Çiz', [cizgi(sc(dik(0, 0, x, y)), 'S'), ...engel.map((r, i) => cizgi(sc(r), `E${i}`)), ...yol.map((r, i) => cizgi(sc(r), `Y${i}`, false))]);
  const L = PL.newLayout(PL.geomFromEntities([...doc.items.values()].map((it) => it.e), doc.blocks), 'Altın');
  Object.assign(L.prm, prm);
  L.report = true;
  return { doc, project, L, k };
}
const gunsuz = ({ date, ...o }) => o;
function rapor(sec, ctx) { const s = []; sec({ heading: (x) => s.push(x), kv: (r) => s.push(...r), para: (x) => s.push(x) }, ctx); return s; }
/** Yerleşim: hesap, çizim nesneleri, yerleştirme özeti (metraj satırları ve iz içinde), metraj, rapor metni, kayıt */
function yerlesim(o) {
  const { doc, L, k } = o, r = PL.computeLayout(L, k, doc);
  assert.equal(r.layout.ok, true, r.layout.errors?.join());
  const nesne = PL.layoutEntities(L, r, k), p = PL.placeLayout(doc, L, k);
  assert.equal(p.ok, true, p.errors?.join());
  assert.equal(PL.layoutStale(L, doc), '');
  const { src } = L.geom; // kimlikler rastgeledir, sayıları yazılır
  return { hesap: parca(r), nesne: parca(nesne), ozet: parca(gunsuz(L.last)), iz: L.last.key, metraj: parca(PL.pvBoq(doc, [L])), rapor: parca(rapor(PL.reportSection, { layouts: [L] })), kayit: parca({ ...L, last: null, geom: { ...L.geom, src: [!!src.b, src.o.length, src.p.length] } }), modul: r.layout.totals.modules };
}
function verim(o, ayar) {
  const { project } = o;
  WDATA ||= iklim();
  project.ext.pvweather = { v: 1, sets: [{ id: 'iv-1', name: 'Yıl', data: WDATA, horizon: null }], cur: 'iv-1', seq: 1, plane: { tilt: 25, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae', horizonDiffuse: false } };
  const s = PY.yieldStore();
  s.planeFrom = 'layout'; s.losses.shadingOn = true; s.losses.dcFromElec = s.losses.acFromElec = false;
  Object.assign(s.losses.shading, ayar);
  const I = PY.buildInputs(s), R = PY.runProjectYield(s), { at, ...son } = s.lastSummary;
  s.lastSummary.at = '2026-12-28T09:00:00.000Z';
  return { girdi: parca({ cfg: I.cfg, system: I.system, info: I.info }), sonuc: parca(R.res), son: parca(son), iz: s.lastSummary.fp, belge: parca(yieldReportModel(R.res, null, { name: 'Altın', weatherName: 'Yıl', systemName: 'Çatı A' })), rapor: parca(rapor(PY.reportSection, {})), E: R.res.annual.E_grid };
}

const ORNEK = {
  'gölgesiz adım, m': () => yerlesim(kur()),
  'GCR, m': () => yerlesim(kur({ prm: { pitchMode: 'gcr', gcr: 0.5 } })),
  'elle adım, m, UTM, kuzey 97°': () => yerlesim(kur({ prm: { pitchMode: 'manual', pitch: 7.25, azimuth: 165, northDeg: 97 }, yer: [482000.123, 4420000.456] })),
  'çatı düzleminde, mm': () => yerlesim(kur({ unitMm: 1, x: 30, y: 20, prm: { mount: 'inplane', tilt: 12 } })),
  'engel, yol, kesintisiz blok, mm': () => yerlesim(kur({ unitMm: 1, engel: [dik(20, 12, 4, 3)], yol: [[[40, -1], [40, 41]]], prm: { fireRun: 25, fireWidth: 1.5, align: 'left' } })),
  'güney yarıküre, m': () => yerlesim(kur({ prm: { lat: -33.4, azimuth: 0, tilt: 30 } })),
  'STRING tasarımına bağlı, cm': () => yerlesim(kur({ unitMm: 10, tasarim: true })),
  'verim, doğrusal gölge': () => { const o = kur({ tasarim: true, prm: { pitchMode: 'gcr', gcr: 0.55 } }); PL.placeLayout(o.doc, o.L, o.k); return verim(o, { mode: 'linear' }); },
  'verim, baypas': () => { const o = kur({ tasarim: true, prm: { pitchMode: 'gcr', gcr: 0.55 } }); PL.placeLayout(o.doc, o.L, o.k); return verim(o, { mode: 'bypass', nBlocks: 2 }); },
  'eski kayıt (izsiz)': () => {
    const { doc, L, k } = kur();
    PL.placeLayout(doc, L, k);
    delete L.last.key; delete L.last.boqSrc; delete L.geom.src;
    const guncel = PL.layoutStale(L, doc), a = parca(rapor(PL.reportSection, { layouts: [L] })), m = parca(PL.pvBoq(doc, [L]));
    L.prm.tilt = 15;
    return { guncel, rapor: a, metraj: m, eski: PL.layoutStale(L, doc) };
  },
};
const KAYIT_ISLEMCI = '0bb9c4727813df0c';
const ALTIN = {
  'gölgesiz adım, m': {
    hesap: { iskelet: 'c38b47f2e6acc167', n: 14122, top: 738146.6518669962, tam: '2d758087e64b0889' },
    nesne: { iskelet: '212de2cb30c7b966', n: 6598, top: 174354.0845813323, tam: '8c4cdd3dbf65f093' },
    ozet: { iskelet: 'c6eeae61d8ffc72c', n: 80, top: 14159.07370971515, tam: '4b4ff05776fe856d' },
    iz: 'g:0pkf3ca0n25luy.m:0hm1o4w0cmah7n.s:1a7sno006b6kwm.l:1i2rc1h1j42swk.t:1qs8i970zfkjmt.c:1hvlbpw0se7tkx',
    metraj: { iskelet: '13d3b3f5988e9b6e', n: 11, top: 3670.7999999999997, tam: '5e0cdabe343673f1' },
    rapor: { iskelet: '7b7de4d6e3fd317c', n: 0, top: 0, tam: '7b7de4d6e3fd317c' },
    kayit: { iskelet: '355a6d42010766f6', n: 45, top: 1019.846, tam: 'bf433ce79dd8ed04' },
    modul: 576,
  },
  'GCR, m': {
    hesap: { iskelet: 'bcf6a2ffe482e024', n: 13914, top: 730829.529952239, tam: '312af55e4ebd00e8' },
    nesne: { iskelet: '212de2cb30c7b966', n: 6598, top: 175344.2032964282, tam: 'e4a582ceaf5e7192' },
    ozet: { iskelet: '061e716dcc29c058', n: 77, top: 14060.006419981644, tam: '071ba14197069488' },
    iz: 'g:0pkf3ca0n25luy.m:0hm1o4w0cmah7n.s:1a7sno006b6kwm.l:0exwwht0vwndp4.t:1qs8i970zfkjmt.c:1hvlbpw0se7tkx',
    metraj: { iskelet: '13d3b3f5988e9b6e', n: 11, top: 3682.6, tam: '83df946871440751' },
    rapor: { iskelet: 'f8854da94330d829', n: 0, top: 0, tam: 'f8854da94330d829' },
    kayit: { iskelet: 'bb574ebc89e13597', n: 45, top: 1019.8960000000001, tam: '04126f68453252b5' },
    modul: 576,
  },
  'elle adım, m, UTM, kuzey 97°': {
    hesap: { iskelet: '6e27759966b89236', n: 10682, top: 16770426116.370928, tam: 'bc3bc7bf08b5fdd1' },
    nesne: { iskelet: 'f292705208fb26bf', n: 5148, top: 3176628758.8306775, tam: '7906a2e23a5df29e' },
    ozet: { iskelet: 'ed860708824a156c', n: 85, top: 11707.243293930547, tam: '4bb4239d88f988d3' },
    iz: 'g:1wa2snx0g50cnn.m:0hm1o4w0cmah7n.s:1a7sno006b6kwm.l:0shbfuj14dp8jr.t:1qs8i970zfkjmt.c:1hvlbpw0se7tkx',
    metraj: { iskelet: '405e107b5d6e02e8', n: 14, top: 2885.2999999999997, tam: '950c451af53ab866' },
    rapor: { iskelet: '2c82bd6dcf6de1a4', n: 0, top: 0, tam: '2c82bd6dcf6de1a4' },
    kayit: { iskelet: '5e79ecabf40f72cc', n: 46, top: 19609021.411999997, tam: '229a0d29b9d50b53' },
    modul: 440,
  },
  'çatı düzleminde, mm': {
    hesap: { iskelet: '3c52b7cf8bf4942c', n: 4570, top: 88849.8953589137, tam: '02d61d02b802aaf5' },
    nesne: { iskelet: '3002176f97b457a3', n: 2408, top: 7809077.47333404, tam: '34e7231305cc4f90' },
    ozet: { iskelet: 'e7cea6e8e524c6da', n: 78, top: 5722.650570913534, tam: 'a457f34f0b601ee1' },
    iz: 'g:0r9eje80p9jjo4.m:0hm1o4w0cmah7n.s:1a7sno006b6kwm.l:0p6yykj0d3d42s.t:1qs8i970zfkjmt.c:1hvlbpw0se7tkx',
    metraj: { iskelet: '4b2673fcef0f6d1e', n: 12, top: 1624.9, tam: '98fc1e84983d19cb' },
    rapor: { iskelet: 'f2ea4a4a4d04ed7c', n: 0, top: 0, tam: 'f2ea4a4a4d04ed7c' },
    kayit: { iskelet: '41f343f43d2cd814', n: 45, top: 100806.846, tam: 'fb5f5cabe4778eaf' },
    modul: 184,
  },
  'engel, yol, kesintisiz blok, mm': {
    hesap: { iskelet: 'c676041cab32c141', n: 13175, top: 651195.3183213696, tam: '9aec56ded41e5b25' },
    nesne: { iskelet: 'd3e3a1d119c2c870', n: 6193, top: 35929821.58310937, tam: 'ccd32a2197034c4e' },
    ozet: { iskelet: 'a87d561e715f6037', n: 84, top: 13616.224184494335, tam: '5b94cdbef748ac48' },
    iz: 'g:11hpkh71sgzl50.m:0hm1o4w0cmah7n.s:1a7sno006b6kwm.l:0s7q7zv0hxnj9k.t:1qs8i970zfkjmt.c:1hvlbpw0se7tkx',
    metraj: { iskelet: 'b91df8d86cee3618', n: 12, top: 3451.8, tam: '16e3295af95caeeb' },
    rapor: { iskelet: 'ff21f03bcc81ef47', n: 0, top: 0, tam: 'ff21f03bcc81ef47' },
    kayit: { iskelet: 'ac255424492d8116', n: 58, top: 464847.14600000007, tam: '4daaedbdc56d738e' },
    modul: 534,
  },
  'güney yarıküre, m': {
    hesap: { iskelet: 'c38b47f2e6acc167', n: 14122, top: 757141.3072786995, tam: 'bc4fe7068b77e2ab' },
    nesne: { iskelet: '212de2cb30c7b966', n: 6598, top: 185067.55855818914, tam: 'd0c03639e6060b3f' },
    ozet: { iskelet: 'd41cd98195f21eea', n: 80, top: 13813.03425148833, tam: '47fe4a60efb586bf' },
    iz: 'g:0pkf3ca0n25luy.m:0hm1o4w0cmah7n.s:1a7sno006b6kwm.l:170ya8g0gdmmqd.t:1qs8i970zfkjmt.c:1hvlbpw0se7tkx',
    metraj: { iskelet: '13d3b3f5988e9b6e', n: 11, top: 3663.1, tam: '14db276483ccbf66' },
    rapor: { iskelet: '1ed05372d52e26cf', n: 0, top: 0, tam: '1ed05372d52e26cf' },
    kayit: { iskelet: '355a6d42010766f6', n: 45, top: 839.246, tam: 'c27575c24bba5ef0' },
    modul: 576,
  },
  'STRING tasarımına bağlı, cm': {
    hesap: { iskelet: 'eee89bc7e081c9b0', n: 14189, top: 741050.0070097079, tam: 'd0fea91a399c8d86' },
    nesne: { iskelet: '9c4bc85aeca923c9', n: 6938, top: 4241707.218929375, tam: '9b76f5006ad58bb4' },
    ozet: { iskelet: 'bd3502bd35663128', n: 81, top: 16699.38998429647, tam: 'e5660de0b84c6736' },
    iz: 'g:0kfzfx60f2q7ho.m:1ve3tyk1jr926n.s:09sndp112v4tgn.l:1i2rc1h1j42swk.t:1qs8i970zfkjmt.c:1hvlbpw0se7tkx',
    metraj: { iskelet: 'e34652b2ef44b7e7', n: 12, top: 4091.8, tam: 'c4914a40fd3b2d64' },
    rapor: { iskelet: 'e3f1143566142f7d', n: 0, top: 0, tam: 'e3f1143566142f7d' },
    kayit: { iskelet: 'f4e3fffb9ce537f0', n: 45, top: 20819.846, tam: '971b767d02c0c040' },
    modul: 576,
  },
  'verim, doğrusal gölge': {
    girdi: { iskelet: '018b180dc81810aa', n: 51, top: 55742.212181818184, tam: 'cc6939bef4848cf8' },
    sonuc: { iskelet: 'eb159c48c2684c7f', n: 70383, top: 14789406392722060, tam: 'be6b45ae88c4f045' },
    son: { iskelet: '0086a308cfdead6c', n: 5, top: 143199.88158682355, tam: '43e9124519143ebd' },
    iz: '2:1iudukr13e8xiz',
    belge: { iskelet: '4727e22e1637cebb', n: 18, top: 260, tam: '58e089975abbed26' },
    rapor: { iskelet: '743b17513382b9c0', n: 0, top: 0, tam: '743b17513382b9c0' },
    E: 82434.21877792607,
  },
  'verim, baypas': {
    girdi: { iskelet: '6af4e719fd81d25d', n: 51, top: 55742.212181818184, tam: '19b5e84c82e95ced' },
    sonuc: { iskelet: '62833857b578be63', n: 70383, top: 14789406392664276, tam: 'e19d5c4c6e5ead17' },
    son: { iskelet: '3600c96bf9c0dd73', n: 5, top: 141979.49158996393, tam: '1e19b2d8faab4e43' },
    iz: '2:0td2h3i0dpxbx5',
    belge: { iskelet: '1e21c6de95c8c194', n: 18, top: 260, tam: 'd07ae52c87cf906c' },
    rapor: { iskelet: 'e7ca2c5b5e4179a3', n: 0, top: 0, tam: 'e7ca2c5b5e4179a3' },
    E: 81234.66635623512,
  },
  'eski kayıt (izsiz)': {
    guncel: '',
    rapor: { iskelet: 'cda2d634b4cd17d9', n: 0, top: 0, tam: 'cda2d634b4cd17d9' },
    metraj: { iskelet: '13d3b3f5988e9b6e', n: 11, top: 3670.7999999999997, tam: '5e0cdabe343673f1' },
    eski: 'Altın: yerleştirmeden sonra değişti (yerleşim ayarları). Çizim, metraj ve rapor eski yerleşimi gösterir — GESYERLES ile yeniden yerleştirin',
  },
};

const fark = (now, was, yol, ayni) => {
  if (was && typeof was === 'object') {
    assert.deepEqual(Object.keys(now), Object.keys(was), yol);
    for (const k of Object.keys(was)) if (k !== 'tam' || ayni) fark(now[k], was[k], `${yol} / ${k}`, ayni);
  } else if (typeof was === 'number' && /(top|E)$/.test(yol)) assert.ok(Math.abs(now - was) <= 1e-9 * Math.abs(was), `${yol}: ${now}, altın değer ${was}`);
  else assert.equal(now, was, yol);
};
for (const [ad, f] of Object.entries(ORNEK)) {
  test(`düz proje altın değeri: ${ad}`, (c) => {
    const ayni = ISLEMCI === KAYIT_ISLEMCI;
    if (!ayni) c.diagnostic(`işlemci izi ${ISLEMCI}, kayıttaki ${KAYIT_ISLEMCI}: son basamaklar karşılaştırılmadı, sayılar 1e-9 payla karşılaştırıldı`);
    fark(f(), ALTIN[ad], ad, ayni);
  });
}

test('altın değer kendi denetimi: null alan, eklenen metin ve son basamak farkı yakalanır', () => {
  const a = parca({ x: 1.5, y: ['a'] });
  assert.notEqual(parca({ x: 1.5, y: ['a'], terrain: null }).iskelet, a.iskelet);
  assert.notEqual(parca({ x: 1.5, y: ['b'] }).iskelet, a.iskelet);
  assert.equal(parca({ x: 1.5, y: ['a'], terrain: undefined }).tam, a.tam);
  assert.notEqual(parca({ x: 1.5000000000000002, y: ['a'] }).tam, a.tam);
  assert.throws(() => fark({ n: 3 }, { n: 4 }, 'x', true));
});
