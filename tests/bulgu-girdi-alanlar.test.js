// Hesap pencerelerinin bütün sayı alanları: boş, eksi ve olanaksız büyük değer sessizce varsayılana dönmez.
// Pencere gerçek koduyla sahte DOM'da açılır; her alan tek tek bozulur. Kabul edilen sonuç: alanı anlatan yeni bir ileti ya da eski değere
// dönüp bildirim. Yazının aynı kalması ya da yalnız sayıların değişmesi hatadır; nedeni yazılı istisnalar IZIN listesindedir.
// Tarayıcıda type="number" alanına yazılan "abc" ve "1.234,5" boş metin olarak gelir (boş satırı onları da kapsar).
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, openTab, settle, registry, El } from './_diyalog.js';
import { newPanel } from '../src/panel.js';
import { packWeather } from '../src/pv/weather.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';
import { showCalcKind } from '../src/ui/calc-panel.js';
for (const m of ['arcflash', 'dcsys', 'demand', 'motorstart', 'motordyn', 'losses', 'thermal', 'harmflow', 'harmonics', 'gridconn', 'loadflow', 'unbal', 'reactivepenalty', 'maint', 'photometry', 'pvcomm', 'pvelec', 'pvlayout',
  'pvstrings', 'pvyield', 'vfdload', 'pvweather', 'cabinet', 'cabcheck', 'atex', 'agtasarim', 'tccview', 'lightenergy', 'emergency', 'busbar', 'thermeq', 'sweeptray']) await import(`../src/ext/${m}.js`);

const iklim = (() => {
  const n = 48, t = new Float64Array(n), ghi = new Float64Array(n);
  for (let i = 0; i < n; i++) { t[i] = Date.UTC(2023, 5, 1) + i * 36e5; ghi[i] = 500 * Math.max(0, Math.sin(((i % 24) - 3) / 12 * Math.PI)); }
  const dolu = (v) => new Float64Array(n).fill(v);
  return packWeather({ source: 'csv', meta: { lat: 39.9, lon: 32.85, tz: 3, elev: 900, name: 'K' }, n, stepMin: 60, stamp: 'start', t, ghi, dni: dolu(NaN), dhi: dolu(NaN), tAir: dolu(14), ws: dolu(2), warnings: [] });
})();
/** Örnek proje: her pencere uygun girdiyle açılır */
const kur = () => {
  const H = setup([{ ...newPanel(), name: 'AP', supply: 'trafo', Icn: 15, mainIn: 100, feeder: { cable: 'NYY', L: 20, S: 70, mat: 'Cu' }, circuits: [
    { no: '1', desc: 'Motor', kind: 'motor', phase: '3F', P: 4, cos: 0.85, eta: 0.9, kst: 6, L: 15, S: 6, cable: 'NYY', In: 20, curve: 'D' },
    { no: '2', desc: 'Priz', kind: 'priz', phase: 'L1', P: 2, cos: 0.95, L: 10, S: 4, cable: 'NYM', In: 16, curve: 'B', rcd: true, rcdIdn: 30, rcdType: 'A' }] }]);
  const P = H.project();
  P.source = { kind: 'trafo', Sr: 400, uk: 4, Pk: 4.6, SkQ: 500 };
  P.ext = {
    reactive: { rows: [{ period: 'Ocak', Wa: 10000, Wri: 1500, Wrc: 100, priceInd: null, priceCap: null, hours: null, peakKw: null }] },
    losses: { sel: { load: 'manual', loadKVA: 300 }, alternatives: [{ name: 'A', Sr: 400, P0: 0.4, Pk: 4, price: 1000 }], price: 3, gen: { loads: [{ name: 'M', kW: 30, cos: 0.85, eta: 0.9, kst: 6, motor: true, start: 'DOL' }] } },
    pvstrings: { v: 1, designs: [{ id: 'fv-1', name: 'C', module: { ...MOD, cellsSeries: 108 }, inverter: { ...INV }, site: { ...SITE }, config: { ns: 18, np: 2, nInv: 1, mpptsUsed: 1 } }], cur: 'fv-1' },
    pvweather: { v: 1, sets: [{ id: 'iv-1', name: 'K', data: iklim, horizon: null }], cur: 'iv-1', seq: 1, plane: { tilt: 25, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae', horizonDiffuse: false } },
    arcflash: { version: 1, settings: { capT: true }, buses: { 'M:1': { name: 'E1', Un_V: 400, Ibf_kA: 25, on: true, prot: { src: 'manual', id: '', t_s: 0.2, ratio: '', tOpen_s: '' } } } },
  };
  P.ext.busbar = { panels: { AP: { b: 60, d: 10, n: 2, gap: 10, a: 0.2, l: 0.8, ls: 0.4, ipFrom: 'manual', ip: 40, barFrom: 'manual', method: 'dynamic', Tk: 0.1, f: 50, kappa: 1.8, Fsupport: 20000, thermal: { on: true, Ith: 20, Tk: 1, thetaB: 65, thetaE: 200 } } } };
  P.ext.thermeq = { studies: [], active: 0, tx: { enabled: true, useSource: false, Sr: 1000, peakKVA: 900, input: { ambient: 20, params: { cooling: 'ONAN', R: 8, dThetaOr: 55, dThetaHr: '', H: 1.1, gr: 20 } } } };
  H.iletiler = []; H.toast = (m) => { H.iletiler.push(String(m)); };
  return H;
};
const hesap = (k) => async () => { showCalcKind(k); await settle(); return document.querySelector('#tab-calc'); };
const eklenti = (k) => async () => { const el = new El('div'); document.body.append(el); el.append(registry.calcs.find((c) => c.key === k).render()); await settle(); return el; };
const sekme = (k) => () => openTab(k);
const pencere = (a) => async (H) => await openDialog(H, () => registry.actions[a](H.editor, H.app)) || document.body.children.at(-1); // bakım faktörü kendi katmanını açar

const ISTEGE = 'boş: isteğe bağlı alan', KAPALI = 'seçili kipte hesaba girmez', YAZI = 'yalnız rapor / çizim biçimi', SIFIR = 'boş direnç / kayıp 0: akım büyür (güvenli yön)', TIPIK = 'boş: tipik değer formülde ya da alanda yazılır';
const SICAKLIK = 'eksi sıcaklık / açı geçerlidir', BUYUK = 'büyük değer sonucu kötüleştirir ya da sınırsız anlamına gelir';
/** pencere: [açıcı, [[etiket, değerler, neden], …]]. değerler: 'b' boş, 'e' −1, 'B' 1e12 */
const PENCERE = {
  'Hesap: gerilim düşümü': [hesap('vd'), [[/Güzergâh payı/, 'beB', '"Seçimden al" anında denetlenir (aşağıdaki test)']]],
  'Hesap: kompanzasyon': [hesap('comp'), [[/Un \/ kond/, 'beB', 'reaktörsüz kademede kullanılmaz'], [/endüktif \/ kapasitif \[%\]/, 'beB', 'kapasitif sınır yalnız ölçülen enerji girilince'], [/Ölçülen enerji/, 'eB', 'tek başına okuma: aktif enerjiyle birlikte denetlenir']]],
  'Hesap: kısa devre': [hesap('sc'), [[/SrT/, 'B', BUYUK]]],
  'Hesap: topraklama': [hesap('earth'), []],
  'Hesap: ısıl dayanım': [hesap('therm'), []],
  'Hesap: Iz': [hesap('iz'), [[/Hava sıcaklığı/, 'e', SICAKLIK], [/Toprak sıcaklığı|Gömülü|kρ/, 'beB', KAPALI]]],
  Kayıplar: [eklenti('losses'), [[/Raporda en büyük/, 'beB', YAZI]]],
  'Pano yerleşimi': [eklenti('cabinet'), [[/En çok ray/, 'b', 'boş: otomatik'], [/tcw/, 'beB', 'Icw girilmeden kullanılmaz']]],
  'Pano ısıl': [eklenti('thermal'), [[/Ta \[|θ \[/, 'e', SICAKLIK]]],
  Harmonik: [eklenti('harmonics'), [[/^(Frekans|Şebeke|Reaktör|PLL)/, 'B', BUYUK], [/^adet|n]$/, 'b', 'boş: satır tek yüktür'], [/cosφ1/, 'b', 'boş: 1 (aritmetik toplam, akım büyür)']]],
  'Tek nokta': [eklenti('photometry'), [[/^(dx|dy|Eğim|Yanal|Ev)/, 'e', SICAKLIK], [/^I \[|^Φ/, 'beB', 'dosya kipinde / tip yokken hesap yapılmaz'], [/^h \[/, 'B', 'tip yokken hesap yapılmaz']]],
  'GES string': [eklenti('pvstrings'), [[/ortam sıcaklığı/, 'e', SICAKLIK], [/DC\/AC/, 'b', 'boş: varsayılan 0,9 / 1,3 iletide yazılır'], [/Öneri hedef/, 'b', 'yalnız öneri']]],
  'GES elektrik': [eklenti('pvelec'), [[/AC kablo boyu/, 'B', BUYUK], [/Ortam sıcaklığı/, 'e', SICAKLIK], [/kutu|Ana DC|String \/ ana|Alt dizi/, 'beB', 'birleştirici kutu yokken kullanılmaz'], [/Ayırıcı/, 'B', 'entegre ayırıcıda kullanılmaz'], [/Trafo gücü/, 'eB', 'AG bağlantıda kullanılmaz'], [/AC ΔU/, 'e', 'eksi sınır: uygun değil']]],
  'Sıra aralığı': [pencere('pvpitch'), [[/Masa/, 'B', BUYUK]]],
  'Güneş konumu': [pencere('pvsun'), [[/Enlem|Boylam|dilimi/, 'e', SICAKLIK]]],
  'GES devreye alma': [pencere('pvcomm'), [[/Işınım/, 'e', 'eksi ışınım girilmemiş sayılır: Isc değerlendirilmez'], [/^Sistem gerilimi|^üstü/, 'B', 'büyük en küçük direnç / test gerilimi: ölçüm yetersiz'], [/doğruTERS/, 'eB', 'direnç ölçümü girilmeden test gerilimi kullanılmaz']]],
  'İklim / eğik düzlem': [pencere('pvhorizon'), [[/CSV|Yıl/, 'beB', 'yalnız CSV dosyası yüklenirken okunur'], [/azimutu/, 'e', SICAKLIK]]],
  Talep: [sekme('demand'), [[/buildingFactor/, 'B', BUYUK]]],
  'Yük akışı': [sekme('loadflow'), [[/θ|kademesi|Trafo/, 'e', SICAKLIK]]],
  'Motor kalkışı': [sekme('motorstart'), [[/Doğrudan/, 'b', 'boş: kst = 7 kabulü adıyla yazılır']]],
  'Dinamik kalkış': [sekme('motordyn'), []],
  Flicker: [sekme('flicker'), []],
  'Harmonik akış': [sekme('harmflow'), []],
  'GES bağlantı': [sekme('gridconn'), []],
  'Dengesiz akış': [sekme('unbal'), [[/Kablo R\/X/, 'eB', 'hat tanımı seçilmeden kullanılmaz']]],
  'VFD yükleri': [sekme('vfdload'), []],
  'Ark parlaması': [pencere('arcflash'), [[/yaklaşma/, 'eB', YAZI], [/Muhafaza derinlik/, 'B', '203 mm üstü derinlik hesapta kullanılmaz (sığ muhafaza sınaması)']]],
  'DC kısa devre': [pencere('dcshortcircuit'), [[/Rc|bağlantıları|RBL|RDBr|LDBr|Pk|bobini|S"kQ/, 'b', SIFIR], [/Kullanıcı eşiği/, 'b', 'boş: eşik denetimi yok']]],
  'Akü boyutlandırma': [pencere('batterysize'), [[/DM|AF|Cref/, 'b', TIPIK], [/elektrolit/, 'e', SICAKLIK], [/^[0-9]|DM|AF|Hücre|Crt/, 'B', BUYUK], [/Cref/, 'B', 'boşalma tablosu yokken eğri Cref ile ölçeklenir'], [/Periyot/, 'beB', 'rastgele yük 0 A iken süresi kullanılmaz']]],
  'Reaktif ceza': [pencere('reactivepenalty'), []],
  'Bakım faktörü': [pencere('maintfactor'), [[/p0/, 'beB', 'sabit aydınlık düzeyi (FC) seçilmeden kullanılmaz']]],
  'Pano denetimi': [pencere('cabcheck'), []],
  'Patlayıcı bölge': [pencere('atex_est'), [[/LFL/, 'e', 'girilmemiş sayılır: sonuç verilmez, aralık yazılıdır']]],
  'AG tasarım sihirbazı': [pencere('agtasarim'), [[/Pk/, 'b', 'boş: R ihmal, akım büyür']]],
  'TCC': [pencere('tccview'), []],
  'Acil armatür': [pencere('em_type'), []],
  'Bara kuvvetleri': [pencere('busbarforce'), [[/Alt iletken açıklığı/, 'b', 'boş: kalınlık kadar (10 mm)'], [/Bağlantı parçası/, 'b', 'boş: l'], [/^Mesnet aralığı/, 'B', BUYUK], [/θb/, 'e', SICAKLIK]]],
  'Tava doluluğu': [pencere('trayFill'), []],
  'Tava kablo boyları': [pencere('tray3d'), [[/^(Pano|Yük|Cihaz)/, 'e', 'yükseklik eksi olabilir']]],
  'Yangın kuralı': [pencere('firerule'), []],
  'OG kablo': [pencere('ogkablo'), [[/^R20|^ks|N-M/, 'b', 'boş: ρ/S, 1 ve 1 (akım küçülür)'], [/U0/, 'b', 'U yalnız adlandırmadır'], [/Eksenler/, 'b', 'boş: bitişik'], [/^Ortam/, 'e', SICAKLIK], [/Boru iç/, 'beB', 'borusuz kurulumda kullanılmaz']]],
  'Trafo yaşlanma': [pencere('trafoyaslanma'), [[/^Ortam/, 'e', SICAKLIK]]],
};

const sayisal = (kok) => kok.querySelectorAll('input').filter((i) => { const ty = i.getAttribute('type'); return ty === 'number' || ((!ty || ty === 'text') && /^\s*-?\d+([.,]\d+)?\s*$/.test(i.value)); });
const kelime = (s) => new Set(s.replace(/[-+−]?\d[\d.,]*(e[+-]?\d+)?/gi, ' # ').split(/\s+/));
function etiket(i) {
  let ad = '';
  for (let x = i; x?.parentNode && !ad; x = x.parentNode) { const c = x.parentNode.children, j = c.indexOf(x); for (let q = j - 1; q >= 0 && !ad; q--) ad = c[q].textContent.trim(); }
  return `${ad} [${i.getAttribute('data-k') || ''}]`;
}
const yaz = async (i, v) => { i.value = v; i.fire('input'); i.fire('change'); for (const o of ['oninput', 'onchange']) if (typeof i[o] === 'function') i[o]({ target: i, type: o.slice(2) }); await settle(); };

for (const [ad, [ac, izin]] of Object.entries(PENCERE)) test(`${ad}: boş, eksi ve olanaksız büyük değer bildirilir`, async () => {
  const n = sayisal(await ac(kur())).length, sorun = [];
  assert.ok(n > 0, 'pencerede sayı alanı yok');
  for (let ix = 0; ix < n; ix++) for (const [kod, v] of [['b', ''], ['e', '-1'], ['B', '1e12']]) {
    const H = kur(), kok = await ac(H), i = sayisal(kok)[ix];
    if (!i) continue;
    const yer = etiket(i), eski = i.value;
    if (eski === v || izin.some(([re, k]) => re.test(yer) && k.includes(kod))) continue;
    const once = kok.textContent; H.iletiler.length = 0;
    await yaz(i, v);
    const son = kok.textContent, w = kelime(once), yeni = [...kelime(son)].some((x) => !w.has(x)); // sayılar dışında yeni sözcük
    if (!H.iletiler.length && !yeni) sorun.push(`${yer} = "${v}": ${son === once ? 'sonuç aynı, ileti yok' : 'yalnız sayılar değişti'}`);
    const j = sayisal(kok)[ix]; if (j) await yaz(j, eski); // modül düzeyinde tutulan durum sonraki alana taşınmaz
  }
  assert.deepEqual(sorun, []);
});
