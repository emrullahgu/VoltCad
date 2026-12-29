// Elektrik hesap raporu: "3A. Ek hesaplar"a eklenen HER bölümün olumsuz yargısı (uygun değil, aşıldı, kontrol edilemedi, güncel değil)
// "4. Sonuç"a ulaşır. Tablo src/ext altındaki bütün registerReportSection çağrılarını kapsar: bağlantısı yazılmamış yeni bölüm bu testi düşürür.
// Veriler kurgusaldır; beklenen değerler elle hesaplanmıştır (yanlarında).
import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { kur } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newPanel } from '../src/panel.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { electricalReport } from '../src/elreport.js';
import { sectionErrors, sectionVerdict } from '../src/rules/calcfind.js';

const EXT = new URL('../src/ext/', import.meta.url), dosyalar = fs.readdirSync(EXT).filter((x) => x.endsWith('.js')).sort();
for (const f of dosyalar) await import(new URL(f, EXT));
const RAD = (await import('../src/ext/radiosity.js'))._internal, SAHNE = await import('../src/ext/scenes.js'), ACIL = await import('../src/ext/emergency.js');
const PLC = await import('../src/plc.js'), OGK = await import('../src/ext/thermeq.js');

const YESIL = /Tüm panolar ve devreler için .* sağlanmaktadır/;
const pano = () => Object.assign(newPanel(), { name: 'ADP', U: 400, U1: 230, ks: 1, limit: 5, Icn: 25, main: 63, feeder: { cable: 'NYY 5x35', L: 5, S: 35, mat: 'Cu' }, circuits: [
  { no: '1', desc: 'Pompa', kind: 'motor', phase: '3F', P: 5.5, eta: 0.89, cos: 0.85, kst: 7, L: 10, S: 6, mat: 'Cu', In: 16, curve: 'D', cable: 'NYY 5x6' },
  { no: '2', desc: 'Isıtıcı', kind: 'diger', phase: 'L1', P: 2, cos: 1, L: 10, S: 4, mat: 'Cu', In: 16, curve: 'B', cable: 'NYM 3x4' }] });
const trafo = { mode: 'trafo', Sr: 100, uk: 4, Pk: 1.75, SkQ: 250, Un: 400 };
async function rapor({ ext = {}, hazir = null, list = [pano()], source = trafo } = {}) {
  const doc = new CadDocument(), project = { list, cur: 0, source: structuredClone(source), ext: structuredClone(ext) };
  const H = kur({ project, doc }); hazir?.(doc, project, H);
  const y = []; class Doc extends PdfDoc { para(s, ...x) { y.push(String(s)); return super.para(s, ...x); } heading(s, ...x) { y.push(String(s)); return super.heading(s, ...x); } }
  await electricalReport(project.list, {}, project.source, { Doc });
  const i = y.findIndex((s) => /^4\. /.test(s)), son = y.slice(i), sari = son.findIndex((s) => /koşul kontrol edilemedi/.test(s)), at = (s) => son.indexOf(s);
  const istege = son.find((s) => /^İsteğe bağlı/.test(s)) || '';
  const maddeler = son.filter((s) => s.startsWith('• ')).map((s) => [sari >= 0 && at(s) > sari ? 'unchecked' : 'bad', s.slice(2)]);
  return { bolum: y.slice(0, i).join('\n'), yesil: son.some((s) => YESIL.test(s)), maddeler, istege, hata: y.filter((s) => /^Bölüm oluşturulamadı/.test(s)) };
}
const arazi = (state) => ({ state, ok: 1, bad: state === false ? 1 : 0, unknown: state == null ? 1 : 0, why: {}, limits: { cont: false }, holes: {}, pitch: {}, src: { n: 4, m: 2 }, name: 'Z' });
const yerlesim = (o) => ({ pvlayout: { layouts: [{ id: 'gy-1', name: 'Çatı', report: true, prm: { nCols: 2, nRows: 2 }, module: { Pmax_W: 500 }, last: { modules: 4, tables: 1, rows: 1, kWp: 2, prm: { nCols: 2, nRows: 2 }, module: {}, notes: [], ...o } }] } });
const mcb = (name, curve, In) => ({ name, parametric: { model: 'MCB-60898' }, device: { In, curve } });
const YK = (last) => ({ lightning: { report: true, cls: 'III', dist: '', last } });

/** Bölüm dosyası → durumlar [ad, proje ayarı, ağırlık ('bad' | 'unchecked'), sonuçta aranan metin, hazırlık] ya da yargısı olmayan bölümün gerekçesi */
const TABLO = {
  arcflash: [['koruma cihazı seçilmedi', { arcflash: { settings: { report: true } } }, 'unchecked', /Ark parlaması: ADP/]],
  boqcost: 'maliyet dökümü: uygunluk yargısı yok',
  busbar: [['mesnet dayanımı girilmedi', { busbar: { panels: { ADP: { report: true } } } }, 'unchecked', /Bara \(ADP\).*Mesnet/],
    ['bara kanalı tipi eksik', { busway: { report: true } }, 'unchecked', /Bara kanal.*ADP/, (_d, P) => { P.list[0].feeder.busway = { name: 'BK' }; }]],
  cabinet: [['IK ve IP kaydedilmemiş', { cabinet: { panels: { ADP: { report: true } } } }, 'unchecked', /Pano yerleşimi.*ADP.*IK darbe/],
    ['üstteki cihazın çevre havası sınırı aşar (denetim 0,5H seviyesinde)', { cabinet: { panels: { ADP: { report: true, mode: 'manual', enclosure: { W: 600, H: 800, D: 250 } } } }, thermal: { panels: { ADP: { src: 'manual', Pmanual: 120, level: '0.5', W: 600, H: 800, D: 250 } } } }, 'bad', /Pano yerleşimi \(ADP\).*iç hava sınırı aşıyor/]],
  catalog: 'katalog kayıtlarının kaynağını listeler: yargı yok',
  dcsys: [['Ik 3,2 kA > Icu 1 kA', { dcsys: { usedSc: true, sc: { UnDC_V: 220, Icu_kA: 1, sources: [{ kind: 'battery', name: 'A' }] } } }, 'bad', /DC kısa devre: .*kesme kapasitesi/],
    ['ark eşiği 0,1 cal/cm² aşıldı', { dcsys: { usedSc: true, sc: { UnDC_V: 220, sources: [{ kind: 'battery', name: 'A' }] }, arc: { on: true, thresholdCal: 0.1 } } }, 'bad', /DC kısa devre: DC olay enerjisi/],
    ['havalandırma hesaplanamadı', { dcsys: { usedSc: false, usedBatt: true, vent: { on: true, n: '', Crt_Ah: -5 } } }, 'unchecked', /Havalandırma hesaplanamadı/]],
  demand: [['profil doğrulanmamış / güç eksik', { demand: { report: true } }, 'unchecked', /Gücü girilmemiş devreler: ADP\/3/, (_d, P) => { P.list[0].circuits.push({ no: '3', desc: 'Priz', phase: 'L2', L: 5, S: 2.5, In: 16, curve: 'B' }); }]],
  dimension: [['I²t verisi yok', { dimension: { dim: { report: true } } }, 'unchecked', /Boyutlandırma.*ADP/]],
  earthgrid: [['girdiler eksik', { earthgrid: { report: true } }, 'unchecked', /Topraklama ağı/]],
  earthlp: [['girdiler eksik', { lightning: { risk: { report: true, input: {} } } }, 'unchecked', /Yıldırım risk analizi/]],
  emergency: [['denetlenen nesneler silindi', {}, 'unchecked', /Acil aydınlatma.*güncel değil/, (d) => { ACIL.docState(d).last = { results: [{ kind: 'route', checks: [] }] }; }]],
  gridconn: [['trafo payı', { gridconn: {} }, 'bad', /Bağlantı Görüşü.*trafo/i, (d) => { d.net = { sources: [{ id: 'PV1', kind: 'pv', name: 'PV1', bus: 'ADP', params: { Sr: 90, Ur: 400 } }] }; }],
    ['şebeke S"kQ yok, bağlantı noktası pano barası: yükselme ve bara gerilimi yalnız kablo payıyla', { gridconn: { pcc: 'ADP', pccLevel: 'AG' } }, 'unchecked', /Bağlantı Görüşü.*TR\.DU\.AG .*TR\.U\.MAX /, (d, P) => {
      P.source = { mode: 'grid', Un: 400 }; Object.assign(P.list[0], { Ze: 0.1, Ik3: 5 }); d.net = { sources: [{ id: 'PV1', kind: 'pv', name: 'PV1', bus: 'ADP', params: { Sr: 10, Ur: 400 } }] }; }]],
  harmflow: [['harmonik kaynağı atanmadı', { harmflow: {} }, 'unchecked', /HARMONIKAG/]],
  harmonics: [['örnek yük 519 sınırını aşar', { harmonics: { report: true } }, 'bad', /Harmonik: /]],
  lightcalc: [['kayıt eski sürümden, sınır sağlanmıyor', {}, 'bad', /Hesap yüzeyleri.*Masa/, (d) => {
    d.addEntities('y', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, uid: 'Y1', vertices: [[0, 0], [4, 0], [4, 2], [0, 2]].map(([x, y]) => ({ x, y })), _calcsurf: { r: 'task', o: 'h', z: 0.8, E: 500, n: 'Masa' } }]);
    d._lightcalc = { results: [{ uid: [...d.items.values()][0].e.uid, name: 'Masa', Em: 100, Emin: 50, Emax: 150, Uo: 0.5, n: 4, reqEm: 500, ok: false }] }; }]],
  lightenergy: [['LENI bölgesi eksik', { lightenergy: { zones: [{ name: 'B1' }], results: [], drivers: [] } }, 'unchecked', /LENI hesaplanamadı/],
    ['LPD kaydı izsiz', { lightenergy: { zones: [], results: [{ name: 'Oda', n: 1, P: 100, A: 5, lpd: 20, unknown: 0 }], drivers: [] } }, 'unchecked', /LPD.*Oda/]],
  lightning: [['korunmayan alan', YK({ plan: { cls: 'III', R: 45, protected: false, area: 5, roofArea: 10, ratio: 0.5, nRods: 1 } }), 'bad', /korunmayan çatı alanı 5 m²/],
    ['izsiz eski kayıt', YK({ mesh: { cls: 'III', w: 15, pass: true, cells: 1, bad: 0 } }), 'unchecked', /Yıldırımdan korunma.*KONTROL EDİLEMEDİ/]],
  lightreport: [['Em 100 < 500 lx', { photometry: { runs: [{ name: 'Ofis', Eavg: 100, Emin: 50, Emax: 150, U0: 0.5, n: 4 }] }, lightreport: { rooms: { Ofis: { Em: 500, UGRL: 19 } } } }, 'bad', /mahal uygunluk.*Ofis \(Em\)/],
    ['UGR hesaplanmadı', { photometry: { runs: [{ name: 'Ofis', Eavg: 600, Emin: 500, Emax: 700, U0: 0.83, n: 4 }] }, lightreport: { rooms: { Ofis: { Em: 500, UGRL: 19 } } } }, 'unchecked', /mahal uygunluk.*Ofis \(UGR/]],
  loadflow: [['bara gerilimi sınırın altında', { loadflow: { Umin: 99.99, Umax: 110 } }, 'bad', /Yük akışı: ADP.*bara gerilimi/]],
  losses: [['jeneratör listesi eski', { losses: { report: true, gen: { from: 'eski', loads: [{ name: 'X', kW: 10, cos: 0.8, n: 1 }] } } }, 'unchecked', /Jeneratör: sonuç güncel değil/],
    ['trafo aşırı yüklü', { losses: { report: true } }, 'bad', /Trafo aşırı yüklü/, (_d, P) => { P.source.Sr = 5; }]],
  maint: 'bakım faktörü hesabı: sınır ya da yargı yok',
  motordyn: [['hızlanma izin verilen süreyi aşar', { motordyn: { motors: { 'ADP/1': { tlrMax: 0.001 } } } }, 'bad', /Dinamik kalkış: ADP\/1.*kilitli rotor/],
    ['flicker: d %6 > %4', { flicker: { useDyn: false, sources: [{ name: 'Kaynak', d: 6, perHour: 1, dc: 1, tmax: 0.1 }] } }, 'bad', /flicker: Kaynak: dmax = %6 > %4/],
    ['flicker: dc girilmedi (d 3,5 > dc sınırı 3,3)', { flicker: { useDyn: false, sources: [{ name: 'Kaynak', d: 3.5, perHour: 1 }] } }, 'unchecked', /flicker.*Kaynak \(dc, Tmax\)/],
    ['flicker: dalgalı yük yok', { flicker: { useDyn: false } }, 'unchecked', /flicker: kontrol edilemedi — Pst, Plt/]],
  motorstart: [['çökme sınırı', { motorstart: { dipMotor: 0.01, uMinMotor: 80 } }, 'bad', /Motor kalkışı: .*ADP\/1.*çökme/]],
  mvprot: [['röle ayarsız', { mvprot: { report: true, Ubase: 34.5, cti: 0.3, devices: [{ id: 'a', kind: 'relay', name: 'R1', U: 34.5 }, { id: 't', kind: 'trafo', name: 'TR', Sr: 1000, U1: 34.5, U2: 0.4, uk: 6 }] } }, 'unchecked', /Koruma koordinasyonu: TR/]],
  outdoor: [['Em sağlanmıyor', { outdoor: { runs: [{ name: 'Saha', Em: 5, ok: false, checks: [{ key: 'Em', limit: 10, ok: false }] }] } }, 'bad', /Dış alan.*uygun değil — Saha/],
    ['ışık kirliliği kaydı izsiz', { outdoor: { obtr: [{ name: 'Komşu', zone: 'E3', ok: null, ULR: 0, checks: [{ key: 'Ev', limit: 10, ok: null }] }] } }, 'unchecked', /Işık kirliliği.*Komşu/]],
  photometry: [['kayıt izsiz', { photometry: { runs: [{ name: 'Alan', Eavg: 100, Emin: 50, Emax: 150, U0: 0.5, n: 4 }] } }, 'unchecked', /Fotometrik hesap.*Alan/]],
  plc: [['adres çakışması', {}, 'bad', /PLC: 1 adres/, (d) => { // iki DI kartı aynı baytta
    let m = PLC.addStation(PLC.emptyModel(), { name: 'A1' }); const s = m.stations[0].uid;
    for (let i = 0; i < 2; i++) { m = PLC.addCard(m, s, { kind: 'DI', channels: 16 }); m = PLC.updateCard(m, m.cards[i].uid, { start: 4 }); }
    d.vcPlc = m; }]],
  progress: 'hak ediş: uygunluk yargısı yok',
  pvelec: [['girdiler eksik', { pvstrings: { designs: [{ id: 'd1', name: 'D' }] }, pvelec: { items: { d1: { report: true } } } }, 'unchecked', /FV DC \(D\)/]],
  pvlayout: [['arazi UYGUN DEĞİL', yerlesim({ terrain: arazi(false) }), 'bad', /FV yerleşimi — Çatı: uygun değil/],
    ['arazi KONTROL EDİLEMEDİ', yerlesim({ terrain: arazi(null) }), 'unchecked', /FV yerleşimi — Çatı: kontrol edilemedi/],
    ['eski sürümle yerleştirilmiş', yerlesim({}), 'unchecked', /FV yerleşimi — Çatı.*GESYERLES ile yeniden/]],
  pvstrings: [['girdiler eksik', { pvstrings: { designs: [{ id: 'd1', name: 'D', report: true }] } }, 'unchecked', /FV string \(D\)/]],
  pvyield: [['EKSİK VERİ', { pvyield: { lastSummary: { E_grid: 1000, Yf: 1000, PR: 0.8, H_poa: 1500, complete: false, missing: ['arazi'], at: '2026-01-01T00:00:00Z' } } }, 'unchecked', /GESVERIM.*eksik: arazi/],
    ['taşıyıcı sınırı aşıldı', { pvyield: { lastSummary: { E_grid: 1000, Yf: 1000, PR: 0.8, H_poa: 1500, at: '2026-01-01T00:00:00Z', terrain: { name: 'Z', state: false, bad: 2, unknown: 0, yf0: 1000, yf1: 990 } } } }, 'bad', /GESVERIM.*2 masa uygun değil/]],
  radiosity: [['oda silindi', {}, 'unchecked', /Radyozite.*güncel değil.*Oda R/, (d) => { RAD.solMap(d).set('x', { room: { id: 'x', name: 'Oda R' }, N: 0, patches: { surf: [], kind: [], area: [], rho: [] } }); }]],
  room: 'oda ölçülerini listeler: yargı yok',
  sc2: [['kaynak verisi yok', {}, 'unchecked', /Kısa devre: .*kaynak verisi/, (d, P) => { d.sc2 = { report: true }; P.source = null; }]],
  scenes: [['armatür silindi', {}, 'unchecked', /Işık sahneleri.*güncel değil.*S1/, (d) => { SAHNE.stateOf(d).studies.push({ name: 'S1', perGroup: {}, scenes: [], lums: [{ uid: 'yok', fp: 'x' }], groups: [] }); }]],
  tccview: [['Ik min 1000 A > Ik maks 500 A', { tcc: { report: true, devices: [mcb('Q1', 'C', 125), mcb('Q2', 'B', 10)], Ik: { max: 500, min: 1000, from: 'elle' } } }, 'unchecked', /TCC: Q1 → Q2/],
    ['I²t verisi yok', { tcc: { report: true, devices: [mcb('Q2', 'B', 16)], overlays: [{ type: 'cable', S: 2.5, ins: 'PVC', mat: 'Cu', Iz: 20, label: 'Kablo' }], Ik: { max: 5000, min: 300, from: 'elle' } } }, 'unchecked', /TCC: .*I²t/]],
  thermal: [['iç hava sınırı', { thermal: { panels: { ADP: { report: true, W: 200, H: 200, D: 100, src: 'manual', Pmanual: 500 } } } }, 'bad', /Pano ısıl hesabı/],
    ['2000 A > 1600 A: hesapla doğrulama kapsam dışı', { thermal: { panels: { ADP: { report: true, W: 1200, H: 2000, D: 600 } } } }, 'unchecked', /Pano ısıl hesabı.*kapsam dışı/, (_d, P) => { P.list[0].mainIn = 2000; }]],
  thermeq: [['yük akımı girilmedi', {}, 'unchecked', /Hat 1.*yük akımı girilmedi/, () => { const st = OGK.thermState(); st.report = true; st.studies[0].name = 'Hat 1'; }]],
  ugr: [['kayıt izsiz', { ugr: { tables: [], runs: [{ name: 'U', eyes: [{ UGR: 25, az: 0, Lb: 20 }], rho: [0.7, 0.5, 0.2], eyeH: 1.2, sweep: '' }] } }, 'unchecked', /UGR.*U/]],
  unbal: [['VUF sınırı', { unbal: { vufMax: 0.001 } }, 'bad', /Dengesiz akış: ADP.*VUF/]],
};

test('tablo bütün rapor bölümlerini kapsar', () => {
  const kayitli = dosyalar.filter((f) => /^registerReportSection\(/m.test(fs.readFileSync(new URL(f, EXT), 'utf8'))).map((f) => f.slice(0, -3));
  assert.deepEqual(Object.keys(TABLO).sort(), kayitli.sort(), 'yeni bölüm: olumsuz yargısını reportFinding / sectionErrors / sectionVerdict ile sonuca bağlayın ve tabloya ekleyin');
  assert.equal(registry.reportSections.length, kayitli.length);
});
test('hiçbir çalışma eklenmemiş tam proje yeşildir', async () => { const r = await rapor(); assert.deepEqual(r.maddeler, []); assert.ok(r.yesil); });

for (const [bolum, L] of Object.entries(TABLO)) if (Array.isArray(L)) for (const [ad, ext, sev, re, hazir] of L) {
  test(`${bolum}: ${ad}`, async () => {
    const r = await rapor({ ext, hazir });
    assert.deepEqual(r.hata, []);
    const hit = r.maddeler.filter(([, m]) => re.test(m));
    assert.ok(hit.length, `sonuçta yok: ${JSON.stringify(r.maddeler)}\n${r.bolum.slice(-1500)}`);
    assert.equal(hit[0][0], sev, hit[0][1]); assert.equal(r.yesil, false);
    assert.equal(new Set(r.maddeler.map((x) => x[1])).size, r.maddeler.length, 'aynı madde iki kez');
  });
}

test('sınırı sağlayan ya da rapora eklenmemiş çalışma sonucu değiştirmez', async () => {
  for (const ext of [
    { flicker: { useDyn: false, sources: [{ name: 'Kaynak', d: 1, perHour: 1 }] } }, // 1 ≤ 3,3: dc ve Tmax kesin sağlanır
    { flicker: { report: false, useDyn: false, sources: [{ name: 'Kaynak', d: 6, perHour: 1 }] } },
    { tcc: { report: false, devices: [mcb('Q1', 'C', 125), mcb('Q2', 'B', 10)] } }, { loadflow: { report: false, Umin: 99.99 } }, { cabinet: { panels: { ADP: { report: false } } } },
    { loadflow: {} }, { motorstart: {} }, { unbal: {} }, yerlesimKapali(),
  ]) { const r = await rapor({ ext }); assert.deepEqual(r.maddeler, [], JSON.stringify(ext).slice(0, 80)); assert.ok(r.yesil); }
});
test('topraklama ağı: UTp girilmediğinde yapılmayan yönetmelik denetimi sonuçta adıyla yazılır; rapor sararmaz', async () => {
  const { DEFAULTS } = await import('../src/ext/earthgrid.js'), r = await rapor({ ext: { earthgrid: { ...DEFAULTS, weight: 70, report: true } } });
  assert.match(r.bolum, /UTp.*kontrolü bu raporda yapılmamıştır/); assert.deepEqual(r.maddeler, []); assert.match(r.istege, /Topraklama ağı: UTp/);
});
function yerlesimKapali() { const e = yerlesim({ terrain: arazi(false) }); e.pvlayout.layouts[0].report = false; return e; }

test('yardımcılar: sınır aşımı kod başına tek satır; bayat sonuç ve cümleler yinelenmez', () => {
  const ctx = { issues: [], findings: [] };
  sectionErrors(ctx, 'Ç', [{ code: 'vdLimit', severity: 'warn', text: 'a' }, { code: 'vdLimit', severity: 'warn', text: 'b' }, { code: 'phaseAssumed', severity: 'warn', text: 'c' }, { code: 'vuf', severity: 'info', text: 'd' }]);
  assert.deepEqual(ctx.findings.map((x) => [x.severity, x.message]), [['warning', 'Ç: a (+1)']]);
  sectionVerdict(ctx, 'X', { notes: ['uzun bir cümle'] }); sectionVerdict(ctx, 'Z', { notes: ['uzun bir cümle', null] }); sectionVerdict(ctx, 'Z', { bad: [false, ''], unk: [] });
  assert.equal(ctx.issues.length, 2);
});
