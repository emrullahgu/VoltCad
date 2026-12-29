// TCC çalışması (TCC penceresi / rapor): durum biçimi, normalleştirme, kurgusal örnek ve toplu değerlendirme (DOM'suz).
//
// Durum (proje eklenti verisi "tcc", .vcad içinde saklanır):
//   {version, title, Un [V], devices: TCC kaydı[] (kaynaktan yüke sıralı), overlays: [{id, type:'cable'|'trafo'|'motor', on, dev, …}],
//    Ik: {max [A], min [A], earth: en büyük toprak arızası akımı [A], from, panel, earthFrom}, idFix: kimliği yenilenen cihazların adları, table: seçicilik tablosu satırları, gates: sigorta kapı tablosu, extraPairs: [{up, down}],
//    dt [s], report}
import { normalizeTccDevice, newTccDevice, followName, tripModel, newId, TCC_SCHEMA } from './devices.js';
import { evaluatePair, worseGround, suggestSettings, studyPairs, studyPairText } from './coord.js';
import { cableCheck, trafoCheck, motorCheck, rangeBad } from './overlays.js';
import { checkGates, gateFor, checkConventional } from './fuse.js';
import { overlayOf, tccChartModel } from './chart.js';
import { rangeGap, withstandWhy } from '../net/withstand.js';
import { wstWhyText } from '../rules/panel-level.js';
import { t, N_ } from '../i18n.js';

export const STUDY_VERSION = 1;
export const DEFAULT_STUDY = () => ({ version: STUDY_VERSION, title: '', Un: 400, devices: [], overlays: [], Ik: { max: '', min: '', earth: '', from: 'elle', panel: '' }, table: [], gates: [], extraPairs: [], dt: 0, report: false });

export const OVERLAY_DEFAULTS = {
  cable: { S: 95, n: 1, mat: 'Cu', ins: 'PVC', Iz: '' },
  trafo: { Sr: 630, U: 400, uk: 6, SkQ: '', inrushK: 12, inrushT: 0.1, tk: 2 },
  motor: { In: '', P: 30, U: 400, cos: 0.85, eta: 0.92, kst: 7, tst: 5, peakK: 1.8, tPeak: 0.02 },
};
export function newOverlay(type, o = {}) { return { id: newId(), type, on: true, dev: '', label: '', ...structuredClone(OVERLAY_DEFAULTS[type] || {}), ...o }; }

/**
 * Yinelenen cihaz kimliği (eski sürümde aynı çalışmaya geri alınan JSON): çiftler ve kontroller yanlış cihazla hesaplanıyordu. İlk cihaz kimliğini
 * (ona bağlı kaplama, çift, ark ve arıza kayıtlarıyla) korur, sonrakiler yenisini alır (öncekinden türetilir: dosya her açılışta aynı sonucu verir); sonuç değişebileceğinden adları idFix'te durur ve sonuçlarda yazılır.
 */
function uniqueIds(st) {
  const seen = new Set(), fix = [];
  st.devices.forEach((d, i) => {
    if (seen.has(d.id)) { if (st.devices.indexOf(d) < i) d = st.devices[i] = structuredClone(d); let n = 2; while (st.devices.some((x) => x.id === `${d.id}-${n}`)) n++; d.id += `-${n}`; fix.push(d.name); } else if (!d.id) d.id = newId();
    seen.add(d.id);
  });
  if (fix.length) st.idFix = [...(Array.isArray(st.idFix) ? st.idFix : []), ...fix];
}
/** Kimliği yenilenen cihazların iletisi; yoksa '' (T: t ya da tOut) */
export const idFixText = (st, T = t) => (Array.isArray(st?.idFix) && st.idFix.length ? T(N_('Bu çalışmada aynı kimliği taşıyan cihazlar vardı, ayrıldı: {list}. Önceki sürüm bunları birbirinin yerine hesaplıyordu; seçicilik ve kontrol sonuçları değişmiş olabilir, yeniden bakın'), { list: st.idFix.join(', ') }) : '');
/** Çalışmaya cihaz ekler; kimliği çalışmada varsa (dışa aktarılıp geri alınan ya da iki kez eklenen cihaz) yeni kimlik verir */
export function addDevices(st, list) {
  for (const d of list) { if (!d.id || st.devices.some((x) => x.id === d.id)) d.id = newId(); st.devices.push(d); }
}
/** Çiftin gösterilen düzeyi ve Is değeri: faz ve toprak arızası (G) sonuçlarının kötüsü */
const pairLevel = (res) => { const { level, Is } = worseGround(res) || res; return { level, Is }; };
/** Eksik alanları tamamlar (yerinde) ve döndürür */
export function normalizeStudy(st) {
  const def = DEFAULT_STUDY();
  for (const [k, v] of Object.entries(def)) if (!(k in st) || st[k] == null) st[k] = v;
  // zaten normal biçimdeki kayıtlar aynı nesne olarak kalır (açık düzenleyicideki başvurular bozulmaz)
  st.devices = (Array.isArray(st.devices) ? st.devices : []).map((d) => (d?.schema === TCC_SCHEMA && d.device?.settings && d.parametric?.model && d.curves && d.letThrough && d.source ? d : normalizeTccDevice(d))).map(followName);
  uniqueIds(st);
  st.overlays = (Array.isArray(st.overlays) ? st.overlays : []).filter((o) => OVERLAY_DEFAULTS[o?.type]);
  for (const o of st.overlays) { const def = newOverlay(o.type); for (const [k, v] of Object.entries(def)) if (!(k in o)) o[k] = v; }
  if (!st.Ik || typeof st.Ik !== 'object') st.Ik = def.Ik;
  for (const k of ['table', 'gates', 'extraPairs']) if (!Array.isArray(st[k])) st[k] = [];
  return st;
}

/** Kurgusal gösterim örneği (gerçek ürün / üretici verisi DEĞİLDİR) */
export function exampleStudy() {
  const st = DEFAULT_STUDY();
  st.title = t('Kurgusal örnek — trafo → ana dağıtım → tali pano → devre');
  const fuse = newTccDevice('FUSE', { In: 100, name: t('F1 gG 100 A (kurgusal eğri)'), curves: {
    unit: 'A',
    min: [[140, 7200], [200, 300], [400, 20], [800, 1.2], [1500, 0.08], [3000, 0.006]],
    max: [[160, 7200], [230, 300], [460, 20], [920, 1.2], [1700, 0.08], [3400, 0.006]],
  }, source: { type: 'user', ref: t('KURGUSAL ÖRNEK — gerçek sigorta eğrisi değildir'), date: '', license: '' } });
  st.devices = [
    newTccDevice('ETU-LSIG', { name: t('Q0 ana kesici (ETU)'), In: 1000, settings: { Ir: 0.9, tr: 12, Isd: 5, tsd: 0.3, i2tS: false, Ii: null, Ig: 0.4, tg: 0.4 } }),
    newTccDevice('TM-60947', { name: t('Q1 tali besleme (TM)'), In: 250, settings: { Ir: 1, Ii: 10 } }),
    fuse,
    newTccDevice('MCB-60898', { name: t('Q11 devre'), In: 32, curve: 'C' }),
  ];
  st.devices[3].color = 3;
  st.overlays = [
    newOverlay('trafo', { Sr: 630, U: 400, uk: 6, dev: st.devices[0].id }),
    newOverlay('cable', { S: 120, mat: 'Cu', ins: 'XLPE', Iz: 280, dev: st.devices[1].id }),
    newOverlay('cable', { S: 6, mat: 'Cu', ins: 'PVC', Iz: 41, dev: st.devices[3].id }),
  ];
  st.Ik = { max: 16000, min: 1800, from: 'elle', panel: '' };
  st.table = [{ up: st.devices[0].name, down: st.devices[1].name, Is_kA: null, total: true, backup_kA: null, source: t('KURGUSAL ÖRNEK — üretici tablosu değildir'), date: '' }];
  return st;
}

/** Kaplamanın kontrol edileceği cihaz: dev alanı; boşsa kablo/motor için en alttaki, trafo için en üstteki cihaz */
function overlayDevice(st, o) {
  const d = st.devices.find((x) => x.id === o.dev);
  if (d) return d;
  return o.type === 'trafo' ? st.devices[0] : st.devices[st.devices.length - 1];
}

/**
 * Toplu değerlendirme: modeller, çiftler (+ öneriler), kaplama ve sigorta kontrolleri, grafik modeli.
 * @param {{suggest?: boolean, axes?: {I0, I1}}} o
 */
export function runStudy(st, o = {}) {
  const models = st.devices.map((d) => tripModel(d));
  const modelAt = (d) => models[st.devices.indexOf(d)]; // kimlikle değil nesneyle: aynı kimlikli iki cihaz karışmaz
  const Ikmax = +st.Ik?.max > 0 ? +st.Ik.max : null, Ikmin = +st.Ik?.min > 0 ? +st.Ik.min : null;
  const Ikearth = +st.Ik?.earth > 0 ? +st.Ik.earth : +o.Ikearth > 0 ? +o.Ikearth : null; // elle girilen, yoksa panonun kısa devre hesabındaki değer (tccview)
  const Iktop = Ikmax && Ikearth > Ikmax && !rangeBad(Ikmin, Ikmax) ? Ikearth : Ikmax; // toprak arızası akımı Ik maks'tan büyükse kablo da onunla denetlenir
  const opts = { Ikmax, Ikmin, Ikearth, table: st.table, gates: st.gates, Un: +st.Un || null, dt: +st.dt || 0 };
  const pairs = studyPairs(st).map((p) => {
    const res = evaluatePair(modelAt(p.up), modelAt(p.down), opts);
    const sugg = o.suggest === false || res.level === 'tam' || res.level === 'bilinmiyor' ? { items: [] } : suggestSettings(p.up, p.down, opts);
    return { ...p, res, ...pairLevel(res), text: studyPairText(res), textOut: studyPairText(res, { out: true }), sugg: sugg.items };
  });
  const checks = [];
  for (const ov of st.overlays) {
    if (ov.on === false) continue;
    const c = overlayOf(ov);
    const dev = overlayDevice(st, ov);
    if (c.error) { checks.push({ scope: ov.type, name: ov.label || ov.type, items: [{ status: 'bad', text: c.error }] }); continue; }
    if (!dev) continue;
    const m = modelAt(dev);
    const items = ov.type === 'cable' ? cableCheck(m, c, { Ikmin, Ikmax: Iktop, Un: opts.Un, In: dev.device.settings?.Ir ? dev.device.settings.Ir * dev.device.In : dev.device.In })
      : ov.type === 'trafo' ? trafoCheck(m, c) : motorCheck(m, c);
    // iki uç sağlansa da arıza aradaki akımda olabilir (PANO ve BOYUTLANDIR ile aynı kanıt)
    if (ov.type === 'cable' && Ikmin && Iktop > Ikmin && m.ok && c.k2S2 > 0 && ['Ik min', 'Ik maks'].every((k) => items.some((x) => x.key === k && (x.status === 'ok' || x.long)))) {
      const q = rangeGap(m, {}, Ikmin, Iktop, { Un: opts.Un, lim: c.k2S2, limOk: c.k2S2 }), over = q?.lt?.i2t > c.k2S2 && !q.lt.soft && !q.lt.guess;
      if (q) items.push({ key: 'Ik', status: 'unchecked', text: `Ik min … Ik maks (${Math.round(q.Ik)} A): ${wstWhyText(over ? 'ARA' : withstandWhy(q.lt, c.k2S2), t)} — ${t('kontrol edilemedi')}` });
    }
    checks.push({ scope: ov.type, name: `${c.label} ↔ ${dev.name}`, items });
  }
  st.devices.forEach((d, i) => {
    const m = models[i];
    if (d.parametric.model !== 'FUSE' || !m.ok) return;
    const items = d.device.fuseClass === 'gG' ? checkConventional(m, d.device.In) : [];
    items.push(...checkGates(m, gateFor(st.gates, d.device.In)));
    if (items.length) checks.push({ scope: 'fuse', name: t('{name} — IEC 60269 kontrolleri', { name: d.name }), items });
  });
  const chart = tccChartModel(st, models, o.axes);
  return { models, pairs, checks, chart, Ikmax, Ikmin, Ikearth };
}
