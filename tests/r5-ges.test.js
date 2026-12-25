// GES — yayımlanmış / bağımsız hesapla karşılaştırma ve günlük kullanım senaryoları (tasarım değişimi, metraj dili, tarih biçimi).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALPHA20 } from '../src/pv/dccable.js';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { sunPosition } from '../src/pv/sun.js';
import { shadedFraction, shadingPitch, pitchForSun } from '../src/pv/rowshade.js';
import { parseTimeStamp, slashDayFirst, parsePvgisTmyCsv, parseWeatherCsv, packWeather, unpackWeather } from '../src/pv/weather.js';
import { stringLimits } from '../src/pv/strings.js';
import { acSide } from '../src/pv/elecdesign.js';
import { structureBoq } from '../src/pv/cabling.js';
import { cellTempFn } from '../src/pv/celltemp.js';
import { injection, normalizeDg } from '../src/net/dergen.js';
import { parseLoadCsv } from '../src/pv/selfuse.js';
import { setOutLang, setLang, addCatalog } from '../src/i18n.js';
import * as ext from '../src/ext/pvlayout.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';

const D = Math.PI / 180;
const near = (a, b, tol, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} beklenen ${b}, bulunan ${a}`);

test('güneş konumu: NREL SPA raporundaki örnek (2003-10-17 12:30:30, UTC−7) — tepe 50,11162°, azimut 194,34024°', () => {
  const s = sunPosition({ year: 2003, month: 10, day: 17, hour: 12, minute: 30, second: 30, tz: -7 }, 39.742476, -105.1786, { pressure: 820, temperature: 11 });
  near(s.zenith, 50.11162, 0.01, 'tepe'); near(s.azimuth, 194.34024, 0.01, 'azimut');
});

/** Bağımsız ışın yöntemi: arka masanın eğik kenarı boyunca noktalardan güneşe doğru ışın; ön masa parçasıyla kesişiyor mu */
function rayShade(L, tilt, pitch, el, az, arrAz) {
  const s = [Math.cos(el * D) * Math.cos((az - arrAz) * D), Math.sin(el * D)]; // [öne doğru, yukarı]
  const b = tilt * D, n = 20000; let hit = 0;
  for (let i = 0; i < n; i++) {
    const q = ((i + 0.5) / n) * L, x = -q * Math.cos(b), z = q * Math.sin(b); // taban x = 0, masa arkaya doğru yükselir
    // ön masa: taban x = pitch, uç x = pitch − L·cosβ. P + k·s = [pitch − r·cosβ, r·sinβ]
    const det = s[0] * Math.sin(b) + s[1] * Math.cos(b);
    const k = ((pitch - x) * Math.sin(b) - z * Math.cos(b)) / det * 1;
    const r = (z + k * s[1]) / Math.sin(b);
    if (k > 1e-9 && r >= 0 && r <= L) hit++;
  }
  return hit / n;
}
test('sıra gölgesi: gölgeli oran bağımsız ışın izlemeyle aynı; hesaplanan adımda gölge sıfır', () => {
  for (const [L, tilt, pitch, el, az] of [[2, 25, 3.2, 12, 180], [4, 30, 6, 15, 150], [3.4, 15, 4.2, 8, 215], [2, 35, 5, 40, 180]]) near(shadedFraction(L, tilt, pitch, el, az, 180), rayShade(L, tilt, pitch, el, az, 180), 1e-3, `${L}/${tilt}/${pitch}`);
  const d = pitchForSun(3, 25, 18, 160, 180);
  near(rayShade(3, 25, d * 1.0005, 18, 160, 180), 0, 1e-9); assert.ok(rayShade(3, 25, d * 0.97, 18, 160, 180) > 0);
});

test('sıra adımı: bitiş saati örnekleme adımına denk gelmese de denetlenir (10:00–14:07, 5 dk)', () => {
  const r = shadingPitch({ L: 3, tilt: 25, lat: 40, from: 10, to: 14 + 7 / 60, stepMin: 5 });
  near(r.worst.hour, 14 + 7 / 60, 1e-9);
  // kapalı biçim: δ = −23,44°, H = 31,75°
  const la = 40 * D, dl = r.declination * D, H = (2 + 7 / 60) * 15 * D;
  const se = Math.sin(la) * Math.sin(dl) + Math.cos(la) * Math.cos(dl) * Math.cos(H), south = Math.cos(dl) * Math.cos(H) * Math.sin(la) - Math.sin(dl) * Math.cos(la);
  near(r.pitch, 3 * Math.cos(25 * D) + 3 * Math.sin(25 * D) * south / se, 1e-3);
});

test('tarih sırası dosya düzeyinde: G/A/Y dosyada ayın ilk 12 günü ay/gün yer değiştirmez; geçersiz tarih kaymaz', () => {
  const v = ['01/02/2023 00:00', '02/02/2023 00:00', '13/02/2023 00:00'];
  const { dayFirst } = slashDayFirst(v);
  assert.equal(dayFirst, true);
  assert.equal(parseTimeStamp(v[0], 0, dayFirst), Date.UTC(2023, 1, 1));
  assert.equal(slashDayFirst(['02/01/2023', '02/13/2023']).dayFirst, false);
  assert.equal(parseTimeStamp('01.02.2023 06:00', 3), Date.UTC(2023, 1, 1, 3));
  assert.ok(Number.isNaN(parseTimeStamp('31.02.2023')));
  assert.equal(parseTimeStamp('7/4/2023 1:30 PM', 0, false), Date.UTC(2023, 6, 4, 13, 30));
  const rows = ['tarih saat;GHI;sicaklik'.replace('tarih saat', 'zaman')];
  for (let d = 1; d <= 31; d++) for (let h = 0; h < 24; h++) rows.push(`${String(d).padStart(2, '0')}/01/2023 ${String(h).padStart(2, '0')}:00;${h === 12 ? 400 : 0};5`);
  const w = parseWeatherCsv(rows.join('\n'), { lat: 39, lon: 33, tz: 3, stamp: 'instant' });
  assert.equal(w.n, 31 * 24); near(w.t[w.n - 1] - w.t[0], (31 * 24 - 1) * 3600000, 1);
});

test('PVGIS TMY: ışınım zaman kayması tam saatli damgaya uygulanır; dakikalı damgada yinelenmez; saklamada korunur', () => {
  const mk = (mm) => ['Latitude (decimal degrees): 39.930', 'Longitude (decimal degrees): 32.860', 'Elevation (m): 900', 'Irradiance Time Offset (h): 0.1667', 'time(UTC),T2m,RH,G(h),Gb(n),Gd(h),IR(h),WS10m,WD10m,SP',
    ...Array.from({ length: 48 }, (_, i) => `2015010${1 + Math.floor(i / 24)}:${String(i % 24).padStart(2, '0')}${mm},5,60,0,0,0,300,2,180,91000`)].join('\n');
  const a = parsePvgisTmyCsv(mk('00')), b = parsePvgisTmyCsv(mk('10'));
  assert.equal(a.t[0], Date.UTC(2023, 0, 1, 0, 10)); assert.equal(b.t[0], a.t[0]);
  const u = unpackWeather(JSON.parse(JSON.stringify(packWeather(a))));
  assert.equal(u.t[0], a.t[0]); assert.equal(u.t[47], a.t[47]);
});

test('string sıcaklık hesabı elle: −15 °C\'de Voc, en sıcak hücrede Vmp → Ns aralığı', () => {
  const L = stringLimits(MOD, INV, SITE);
  const voc = 49.5 * (1 + (-0.27 / 100) * (-15 - 25)); near(L.vocTmin, voc, 1e-9);
  assert.equal(L.nMaxV, Math.floor(1100 / voc));
  const Tc = 40 + (25 / 800) * 1000; near(L.T.Tmax, Tc, 1e-9);
  const vmp = 41.3 * (1 + ((-0.35 - 0.05) / 100) * (Tc - 25));
  assert.equal(L.nMin, Math.ceil(200 / vmp));
  near(L.iscMax, 1.25 * 10.25, 1e-9);
});

test('800 V evirici: AC gerilim düşümü yüzdesi kendi geriliminde (400 V tabanında iki kat görünmez)', () => {
  const a = acSide({ phases: 3, Vac_V: 800, Pac_nom_W: 100000 }, 1, { L: 100, S: 50, U: 400, U0: 230, Tamb: 30, group: 1 });
  assert.ok(a.theta > 30 && a.theta < 90);
  const I = 100000 / (Math.sqrt(3) * 800), R = (100 / (56 * 50)) * (1 + ALPHA20 * (a.theta - 20)); // işletme sıcaklığında
  near(a.Iac, I, 1e-9); near(a.vd, (100 * Math.sqrt(3) * I * R) / 800, 1e-9); near(a.loss, 3 * I * I * R, 1e-6);
  near(a.vd, (100 * a.loss) / 100000, 1e-9, 'cosφ = 1: ΔU % = kayıp %');
});

test('yük profili: binlik ayraçlı değerler ("1.234,5" ve "1,234.5") sıfır sayılmaz', () => {
  const tr = parseLoadCsv('Tüketim kWh\n' + Array.from({ length: 24 }, () => '1.234,5').join('\n'));
  const tot = [...tr.values].reduce((s, x) => s + x, 0);
  near(tot / tr.values.length, 1234.5, 1e-9);
  const en = parseLoadCsv('time;load kWh\n' + Array.from({ length: 48 }, (_, i) => `2023-01-0${1 + Math.floor(i / 24)} ${String(i % 24).padStart(2, '0')}:00;1,234.5`).join('\n'));
  near(en.values[5], 1234.5, 1e-9);
});

function host() {
  const doc = new CadDocument(), project = { list: [], ext: {} };
  setHost({ editor: { doc, sel: new Set() }, renderer: { request() {} }, doc, modelDoc: doc, project: () => project, saveProject() {}, unitMm: () => 1000, toast() {}, h: () => ({}), renderLayers() {} });
  return { doc, project };
}
const design = (o = {}) => ({ id: 'fv-1', name: 'A', moduleId: 'yok-1', module: { ...MOD }, moduleLabel: 'M400', inverter: { ...INV }, config: { ns: 18, np: [2, 1], mpptsUsed: 2, nInv: 1 }, ...o });

test('GESYERLES + STRING: ölçüsüz katalog modülünde uyarı kalır; modül değişince güç güncellenir; MPPT başına Np korunur; kaydet/aç', () => {
  const { project } = host();
  project.ext.pvstrings = { designs: [design()] };
  const L = ext.newLayout({ boundary: [[0, 0], [30, 0], [30, 20], [0, 20]], obstacles: [], paths: [] });
  assert.equal(L.module.sample, true, 'ölçüler örnek');
  assert.ok(ext.computeLayout(L, 1).layout.notes.some((n) => /örnek değerdir/.test(n)));
  assert.deepEqual(ext.stringPlan(L).config.mppts, [{ ns: 18, np: 2 }, { ns: 18, np: 1 }]);
  // kullanıcı ölçü girdi, sonra STRING'de aynı modülün gücü düzeltildi
  Object.assign(L.module, { length: 1.8, width: 1.1, sample: false, dimsFrom: 'user' });
  project.ext.pvstrings.designs[0].module.Pmax_W = 450;
  const back = JSON.parse(JSON.stringify(L)); // .vcad gidiş-dönüş
  const r = ext.computeLayout(back, 1).layout;
  assert.equal(back.module.Pmax_W, 450); assert.equal(back.module.length, 1.8); assert.equal(back.module.sample, false);
  near(r.totals.kWp, (r.totals.modules * 450) / 1000, 1e-6);
  // başka modüle geçildi: eski ölçüler yeni modülünmüş gibi kullanılmaz
  Object.assign(project.ext.pvstrings.designs[0], { moduleId: 'yok-2' });
  assert.ok(ext.computeLayout(back, 1).layout.notes.some((n) => /örnek değerdir/.test(n)));
});

test('metraj belgenin çıktı dilinde; modül adedi her dilde çizimdeki sayıdan gelir', () => {
  addCatalog('en', { adet: 'pcs', 'FV modülü — {label}': 'PV module — {label}', 'Montaj rayı': 'Mounting rail' });
  const { doc } = host();
  const L = ext.newLayout({ boundary: [[0, 0], [30, 0], [30, 20], [0, 20]], obstacles: [], paths: [] });
  assert.ok(ext.placeLayout(doc, L, 1).ok);
  doc.deleteIds('sil', [doc.order.find((id) => doc.items.get(id).e.type === 'INSERT')]);
  try {
    setOutLang('en');
    const b = ext.pvBoq(doc, [L]);
    const m = b.rows.find((r) => /^PV module/.test(r.item));
    assert.equal(m.qty, L.last.modules - 1); assert.equal(m.unit, 'pcs'); assert.ok(!('kind' in m));
    assert.ok(b.rows.some((r) => r.item === 'Mounting rail'));
  } finally { setOutLang(null); }
  assert.ok(ext.pvBoq(doc, [L]).rows.some((r) => /^FV modülü/.test(r.item) && r.unit === 'adet'));
  setLang('tr', { persist: false });
});

test('taşıyıcı metrajı: kelepçe sayısı ray sayısıyla değişir', () => {
  const L = { tables: [{ w: 10, lanes: 2, cols: 8 }] };
  const n = (r) => { const s = structureBoq(L, 'flat', { railsPerLane: r }); return [s.rails, s.endClamps, s.midClamps]; };
  assert.deepEqual(n(2), [4, 8, 28]); assert.deepEqual(n(3), [6, 12, 42]);
});

test('şebeke bağlantısı: P ve cos φ birlikte girilince görünür güç Sr değerini aşmaz', () => {
  const c = normalizeDg({ sources: { a: { P: 100, pf: 0.9, q: 'ind' } } }).sources.a;
  const i = injection({ srcKind: 'pv', params: { Sr: 100 } }, c, 'maxgen');
  near(i.P, 90, 1e-9); near(Math.hypot(i.P, i.Q), 100, 1e-9);
  // şarj cos φ = 1: anma gücüne kadar
  near(injection({ srcKind: 'storage', params: { Sr: 50 } }, { ...c, P: 50 }, 'charge').P, -50, 1e-9);
});

test('hücre sıcaklığı: boş ısıl katsayı 0 değil varsayılan sayılır', () => {
  near(cellTempFn({ model: 'faiman', u0: '', u1: null })(800, 20, 1), 20 + 800 / 31.84, 1e-9);
  near(cellTempFn({ model: 'noct', noct: '' })(800, 20), 45, 1e-9);
});
