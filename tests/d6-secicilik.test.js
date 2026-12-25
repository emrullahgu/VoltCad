// Seçicilik: aynı çift her görünümde (PANO, BOYUTLANDIR, TCC, ARIZASIM) aynı yargıyı verir; "tam" girilmemiş veriye dayanıyorsa
// neyin doğrulanacağı yazılır.
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { setup, openDialog } from './_diyalog.js';
import { newPanel, computeProject, mainDeviceSel } from '../src/panel.js';
import { selectivity, rowDeviceSel, levelText } from '../src/selectivity.js';
import { tccFromLegacy, newTccDevice, tripModel, applySetting, normalizeTccDevice, deviceLabel } from '../src/tcc/devices.js';
import { evaluatePair, pairText } from '../src/tcc/coord.js';
import { ikFromPanelResult } from '../src/tcc/overlays.js';
import { deviceResolver } from '../src/net/faultsim.js';
import { selectivitySummary, selectivityNames } from '../src/net/dimension.js';
import { selectivityRows } from '../src/export/net/doccsv.js';
import { electricalReport } from '../src/elreport.js';
import { openWindow } from '../src/ext/tccview.js';
import { loopCheck } from '../src/ampacity.js';
import { addCatalog, setOutLang } from '../src/i18n.js';

const si = globalThis.setInterval;
globalThis.setInterval = (...a) => { const q = si(...a); q.unref?.(); return q; };

const row = (o) => ({ no: '1', desc: 'D', kind: 'priz', phase: '3F', P: 5, cos: 0.9, L: 20, cable: 'NYY 4x16', S: 16, curve: 'C', In: 16, ...o });
const pano = (o, ...circuits) => Object.assign(newPanel(), { name: 'ADP', Icn: 25, circuits, feeder: { cable: 'NYY 4x120', L: 10, S: 120, mat: 'Cu' } }, o);
const lv = (x) => String(x).replace('?', '');
/** Bir panonun 1. devresi için dört görünümün yargısı */
function views(p) {
  const res = computeProject([p]), r = res.get(p.name), R = deviceResolver({ list: [p] }), Ikmax = ikFromPanelResult(r).Ikmax;
  const b = selectivitySummary([p], res, null, [])[0], up = R(`M:${p.name}`).dev, dn = R(`B:${p.name}/1`).dev;
  const tcc = evaluatePair(tccFromLegacy(mainDeviceSel(p, r.main)), tccFromLegacy(rowDeviceSel(r.rows[0])), { Ikmax });
  return { pano: r.rows[0].sel, boyut: b, sim: evaluatePair(up, dn, { Ikmax }), tcc };
}
const levels = (p) => Object.values(views(p)).map((x) => lv(x.level));

test('Ii girilmemiş ana kompakt şalter: ARIZASIM ve TCC pano ile aynı alt sınırı kullanır', () => {
  // Elle: C eğrisi seçili kalmış 250 A → en erken ani açma 5 · 250 = 1250 A. Alt cihaz C16 (ani en geç 10 · 16 = 160 A), Ik = 1500 A > 1250 A → kısmi
  const p = pano({ mainIn: 250, mainKind: 'MCB', mainCurve: 'C', Ik3: 1.5 }, row({}));
  const v = views(p);
  assert.deepEqual(levels(p), ['kısmi', 'kısmi', 'kısmi', 'kısmi']);
  for (const x of Object.values(v)) assert.ok(Math.abs(x.Is - 1250) < 1, `Is ${x.Is}`);
  // alt cihaz olarak en geç açma 1,2 · 10 · 250 = 3000 A kalır (iki yön de güvenli taraf)
  const m = tripModel(deviceResolver({ list: [p] })('M:ADP').dev);
  assert.ok(m.tmax(2990) > 1 && m.tmax(3000) < 0.1); assert.ok(m.tmin(1250) > 1 && m.tmin(1251) < 0.01);
  // kullanıcı Ii girince kabul biter
  const d = normalizeTccDevice(JSON.parse(JSON.stringify(deviceResolver({ list: [p] })('M:ADP').dev)));
  assert.match(deviceLabel(d), /Ii 6[.,]25…10 \(kabul\)/);
  applySetting(d, 'Ii', 10); assert.ok(tripModel(d).tmin(1500) > 1 && !/kabul/.test(deviceLabel(d)));
});

test('TCC penceresi: "Ana şalteri ekle" panonun cihazını ekler', async () => {
  const p = pano({ mainIn: 250, mainKind: 'MCB', mainCurve: 'C', Ik3: 1.5 }, row({}));
  const host = setup([p]), box = await openDialog(host, openWindow);
  const bt = box.querySelectorAll('button').find((x) => x.textContent === 'Ana şalteri ekle');
  bt.fire('click');
  const d = host.project().ext.tcc.devices.at(-1);
  assert.ok(tripModel(d).tmin(1249) > 1 && tripModel(d).tmin(1251) < 0.01);
});

test('Ik alt cihazın ani açma bölgesinin altında: B32 / C10, 90 A her görünümde seçici değil, gerekçesiyle', () => {
  // Elle: C10 en geç 10 · 10 = 100 A'de kesin ani açar; B32 en erken 3 · 32 = 96 A'de ani açabilir. 100 ≥ 96 → ani bölgeler ayrık değil
  const p = pano({ mainIn: 32, mainKind: 'MCB', mainCurve: 'B', Ik3: 0.09 }, row({ In: 10, curve: 'C' }));
  assert.deepEqual(levels(p), ['yok', 'yok', 'yok', 'yok']);
  const e = views(p).tcc; assert.equal(e.reason, 'ani'); assert.match(pairText(e), /100 A ≥ .*96 A/);
  // üretici tablosu varsa o geçerlidir
  const u = newTccDevice('MCB-60898', { In: 32, curve: 'B', name: 'U' }), d = newTccDevice('MCB-60898', { In: 10, curve: 'C', name: 'D' });
  assert.equal(evaluatePair(u, d, { Ikmax: 90, table: [{ up: 'U', down: 'D', total: true }] }).level, 'tam');
  // elektronik birimde ani bölge ölçütü uygulanmaz (S gecikmesiyle seçicilik)
  const E = (In, tsd) => newTccDevice('ETU-LSIG', { In, settings: { Ir: 1, tr: 10, Isd: 4, tsd, Ii: 12 } });
  assert.equal(evaluatePair(E(1000, 0.4), E(250, 0.1), { Ikmax: 3000 }).reason, undefined);
});

test('Is = Ik: her görünümde tam (sınırın kendisinde üst cihaz açmaz), hemen üstünde kısmi', () => {
  // Elle: C63 → 5 · 63 = 315 A; B16 en geç 5 · 16 = 80 A
  const p = (Ik3) => pano({ mainIn: 63, mainKind: 'MCB', mainCurve: 'C', Ik3 }, row({ In: 16, curve: 'B' }));
  assert.deepEqual(levels(p(0.315)), ['tam', 'tam', 'tam', 'tam']);
  assert.deepEqual(levels(p(0.316)), ['kısmi', 'kısmi', 'kısmi', 'kısmi']);
  // Elle: B32 → 3 · 32 = 96 A; B6 en geç 30 A
  assert.deepEqual(levels(pano({ mainIn: 32, mainKind: 'MCB', mainCurve: 'B', Ik3: 0.096 }, row({ In: 6, curve: 'B' }))), ['tam', 'tam', 'tam', 'tam']);
});

test('tarama: pano cetveli ile TCC aynı çiftte farklı yargı vermez', () => {
  let n = 0;
  for (const [mainKind, mainCurve, M] of [['MCB', 'B', 32], ['MCB', 'C', 63], ['MCB', 'D', 40], ['MCB', 'B', 250], ['MCB', 'C', 250], ['MCB', 'D', 160], ['MCCB', 'C', 400]]) for (const c of 'BCD') for (const In of [6, 10, 16, 32, 63, 100, 160]) for (const Ik of [null, 12, 90, 300, 700, 1250, 3000, 10000]) {
    const up = mainDeviceSel({ mainKind, mainCurve }, M), dn = rowDeviceSel({ In, InUsed: In, curve: c });
    const s = selectivity(up, dn, Ik), e = evaluatePair(tccFromLegacy(up), tccFromLegacy(dn), { Ikmax: Ik });
    const want = e.level === 'bilinmiyor' ? 'kısmi?' : e.level;
    assert.equal(e.level === 'bilinmiyor' ? s.level : lv(s.level), want, `${mainKind} ${mainCurve}${M} > ${c}${In} @ ${Ik}`);
    assert.equal(s.reason === 'Ik', e.level === 'bilinmiyor'); n++;
  }
  assert.ok(n > 1000);
});

test('125 A üstü ana şalter: rc.5\'ten gevşeyen çift yalnız ısıl eğri kabulüyle tamdır ve bunu söyler', () => {
  // C160 / B100, Ik = 600 A. rc.5 C160'ı IEC 60898 MCB sayıyordu: en erken açma 2,55 · 160 = 408 A'de 1 s; B100 ise 255 A'de en geç 120 s →
  // bantlar ~211 A'den örtüşür (kısmi). Kompakt şalter modelinde (IEC 60947-2):
  const up = tripModel(tccFromLegacy(mainDeviceSel({ mainKind: 'MCB', mainCurve: 'C' }, 160))), dn = tripModel(tccFromLegacy({ kind: 'MCB', curve: 'B', In: 100 }));
  // alma 1,05 · 160 = 168 A (7200 s) ile 6 · 160 = 960 A (4 s, KABUL) arası log-log doğru:
  // eğim = ln(7200/4)/ln(960/168) = 7,4955/1,7430 = 4,300; 255 A'de t = 7200 / (255/168)^4,300 = 7200 / 6,017 ≈ 1197 s > 120 s
  const s = Math.log(7200 / 4) / Math.log(960 / 168), t255 = 7200 / (255 / 168) ** s;
  assert.ok(Math.abs(t255 - 1197) < 3); assert.ok(Math.abs(up.tmin(255) / t255 - 1) < 0.01); assert.ok(Math.abs(dn.tmax(255) - 120) < 0.5);
  // 500 A: B100 kesin ani (≤ 0,1 s); üst cihazın ani alt sınırı 5 · 160 = 800 A ≥ Ik = 600 A
  assert.ok(dn.tmax(500) <= 0.1 && up.tmin(600) > 1);
  const p = pano({ mainIn: 160, mainKind: 'MCB', mainCurve: 'C', Ik3: 0.6 }, row({ In: 100, curve: 'B', S: 50 })), v = views(p);
  assert.deepEqual(levels(p), ['tam', 'tam', 'tam', 'tam']);
  // standart yalnız 168 / 208 A noktalarını verir: ara biçim ve Ii doğrulanmadan "tam" yazılmaz
  for (const s2 of [levelText(v.pano), v.boyut.text, pairText(v.sim), pairText(v.tcc, { out: true })]) { assert.match(s2, /doğrulayın: .*Ii ayarı girilmemiş, 1000 A.*ısıl eğrisi kabul/); }
  assert.equal(v.boyut.confirm, true);
  // C16 altında ısıl eğri sonucu etkilemez (160 A < 168 A); Ii girilince kabul kalmaz
  const q = views(pano({ mainIn: 160, mainKind: 'MCCB', mainIi: 1600, Ik3: 0.6 }, row({ In: 16, curve: 'C' })));
  assert.ok(!q.pano.confirm && !/doğrulayın/.test(q.boyut.text));
});

test('BOYUTLANDIR özeti ve rapor: seçici olmayan / kısmi çiftler adıyla, kabulle tam olanlar işaretli', async () => {
  const p = pano({ mainIn: 160, mainKind: 'MCB', mainCurve: 'C', Ik3: 1 }, row({ no: '1', In: 100, curve: 'D' }), row({ no: '2', In: 32, curve: 'C' }));
  const pairs = selectivitySummary([p], computeProject([p]), null, []), L = Object.fromEntries(selectivityNames(pairs).map((x) => [x.level, x.list]));
  // Elle: D100 en geç 2000 A ≥ 800 A → yok; C32 en geç 320 A < 800 A < Ik = 1000 A → kısmi
  assert.equal(L.yok.length, 1); assert.match(L.yok[0], /ADP ana şalter .* → 1 D100/); assert.equal(L['kısmi'].length, 1); assert.match(L['kısmi'][0], /→ 2 C32/);
  assert.equal(selectivityRows(pairs).length, 2);
  const T = pano({ mainIn: 160, mainKind: 'MCB', mainCurve: 'C', Ik3: 0.6 }, row({ In: 16 }));
  assert.equal(selectivityNames(selectivitySummary([T], computeProject([T]), null, []))[0].level, 'tam');
  const say = [], cells = [];
  class Doc { build() { return new Uint8Array(); } space() {} newPage() {} heading() {} para(x) { say.push(x); } kv() {} table(c, rows) { cells.push(...rows.flatMap((x) => x.cells || x)); } }
  await electricalReport([T], {}, null, { Doc });
  assert.ok(cells.includes('tam*')); assert.ok(say.some((x) => /^\* Seçicilik, girilmemiş/.test(x))); assert.ok(say.some((x) => /Seçicilik \(ana şalter ile\): tam seçici.*doğrulayın: üst cihazın Ii ayarı girilmemiş, 1000 A/.test(x)));
});

test('K ve Z eğrisi: pano cetveli B eğrisi saymaz, öbür görünümlerle aynı yargıyı verir', () => {
  // Elle: K40 en geç 14,4 · 40 = 576 A ≥ C63 en erken 5 · 63 = 315 A → Ik = 300 A'de de seçici değil (B sayılsaydı 5 · 40 = 200 A < 315 A: "tam")
  assert.deepEqual(levels(pano({ mainIn: 63, mainKind: 'MCB', mainCurve: 'C', Ik3: 0.3 }, row({ In: 40, curve: 'K' }))), ['yok', 'yok', 'yok', 'yok']);
  // Elle: Z40 en geç 3,6 · 40 = 144 A, alma 45,2…58 A; B160 kompakt kabul en erken 3 · 160 = 480 A, alma 168 A → Ik = 300 A'de tam
  assert.deepEqual(levels(pano({ mainIn: 160, mainKind: 'MCB', mainCurve: 'B', Ik3: 0.3 }, row({ In: 40, curve: 'Z' }))), ['tam', 'tam', 'tam', 'tam']);
  // Otomatik kesme, K16: Ia = 14,4 · 16 = 230,4 A; Zs = 1,5 Ω → 346 V > 230 V uygun değil (5 · In sayılsaydı 120 V: "uygun"). Zs = 0,95 Ω → 219 V ≤ 230 V. Z16: 3,6 · 16 = 57,6 A
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`), z = (Ze, curve) => loopCheck({ Ze, L: 0, S: 2.5, curve, In: 16 });
  near(z(1.5, 'K').Ia, 230.4); assert.equal(z(1.5, 'K').ok, false); assert.equal(z(0.95, 'K').ok, true); near(z(1.5, 'Z').Ia, 57.6);
});

test('Ik alma akımının altında: raporda "kısmi" değil "?" yazılır', async () => {
  // Elle: C16 kesin alma akımı 1,45 · 16 = 23,2 A > Ik = 10 A → değerlendirilemedi
  const p = pano({ mainIn: 63, mainKind: 'MCB', mainCurve: 'C', Ik3: 0.01 }, row({})), cells = [];
  class Doc { build() { return new Uint8Array(); } space() {} newPage() {} heading() {} para() {} kv() {} table(c, rows) { if (c.length === 16) cells.push(...rows.map((x) => x.cells[14])); } }
  await electricalReport([p], {}, null, { Doc });
  assert.deepEqual(cells, ['?']);
});

test('seçicilik çiftlerinin adları belgede çıktı dilindedir', () => {
  const p = pano({ mainIn: 160, mainKind: 'MCB', mainCurve: 'C', Ik3: 1 }, row({ In: 32 }));
  const main = JSON.parse(readFileSync(new URL('../src/locales/en/net.json', import.meta.url), 'utf8'));
  addCatalog('en', { '(kabul)': '(assumed)', '{name} ana şalter {v1}': main['{name} ana şalter {v1}'] }); setOutLang('en');
  try {
    const pairs = selectivitySummary([p], computeProject([p]), null, []), s = selectivityNames(pairs, { out: true })[0].list[0];
    assert.doesNotMatch(s, /ana şalter|kabul/); assert.doesNotMatch(selectivityRows(pairs)[0].up, /ana şalter|kabul/);
    assert.match(selectivityNames(pairs)[0].list[0], /ADP ana şalter/); // pencerede arayüz dili
  } finally { setOutLang(null); }
});
