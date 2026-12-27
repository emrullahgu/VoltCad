// İklim verisi yükleme penceresi (Dalga 3, pvweather): EPW / PVGIS TMY / kullanıcı CSV'si, ufuk profili ve POA denetimi.
// Saf mantık: src/pv/weather.js, decomp.js, transpose.js, horizon.js, iam.js. Belge: docs/features/pvweather.md
//   IKLIMVERISI, İKLİMVERİSİ, HAVAVERISI, PVWEATHER   iklim dosyası yükle, özet, ufuk profili, eğik düzlem (POA) denetimi
//   UFUKPROFILI, UFUK, PVHORIZON                        aynı pencere (ufuk bölümü)
// Kalıcılık: extData('pvweather') → .vcad (paketlenmiş seri ×10 tamsayı, ufuk profili, düzlem ayarları).
// Diğer birimler (pvyield, gün ışığı) seriyi ext-api getWeather() ile alır. İklim verisi programla dağıtılmaz.
import { registerCommand, registerAction, registerMenuItem, registerFileImporter, registerWeatherSource, extData, getHost } from '../ext-api.js';
import { parseWeather, weatherSummary, packWeather, unpackWeather } from '../pv/weather.js';
import { parseHorizon, manualHorizon, packHorizon, unpackHorizon, skyViewFactor } from '../pv/horizon.js';
import { poaSeries } from '../pv/transpose.js';
import { t, fmtNum } from '../i18n.js';
import { todayIso } from '../i18nout.js';

const KEY = 'pvweather';
let fallback = null;
const cache = new Map(); // kimlik → unpack edilmiş seri

/** Proje kapsamlı durum: {v:1, sets:[{id, name, data, horizon, added}], cur, seq, plane} */
export function pvwStore() {
  const H = getHost();
  const init = { v: 1, sets: [], cur: null, seq: 0, plane: { tilt: 30, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae', horizonDiffuse: false } };
  const s = H?.project?.() ? extData(KEY, init) : (fallback ||= init);
  if (!Array.isArray(s.sets)) s.sets = [];
  s.plane ||= { ...init.plane };
  return s;
}
let saveTimer = null;
function persist() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); }

/** Kayıt → iklim serisi (önbellekli) */
export function weatherOf(set) {
  if (!set?.data) return null;
  let w = cache.get(set.id);
  if (!w || w.__src !== set.data) { w = unpackWeather(set.data); w.__src = set.data; cache.set(set.id, w); }
  return w;
}
export const currentSet = () => { const s = pvwStore(); return s.sets.find((x) => x.id === s.cur) || s.sets[0] || null; };

/**
 * Saklama bütçesi: pano projesinin tamamı tarayıcı yerel deposuna (localStorage, tipik ≈5 M karakter) yazılır ve
 * kota aşımı sessizce yutulur. İklim serileri bu bütçeyi tek başına doldurmasın diye toplam boyut izlenir.
 */
export const PVW_STORE_BUDGET = 2_000_000; // karakter (JSON)
const sizeCache = new WeakMap();
/** Bir kaydın paketlenmiş serisinin JSON boyutu [karakter] */
export function setSize(set) {
  if (!set?.data) return 0;
  let v = sizeCache.get(set.data);
  if (v == null) { v = JSON.stringify(set.data).length; sizeCache.set(set.data, v); }
  return v;
}
/** Tüm iklim serilerinin toplam boyutu [karakter] */
export const storeSize = (s = pvwStore()) => s.sets.reduce((a, x) => a + setSize(x), 0);
/** Bütçe aşılmışsa kullanıcıya gösterilecek uyarı, değilse null */
export function storageWarning(s = pvwStore()) {
  const tot = storeSize(s);
  if (tot <= PVW_STORE_BUDGET) return null;
  return t('İklim serileri projede {v} M karakter yer kaplıyor ({n} veri; sınır {v2} M). Tarayıcı otomatik kaydı başarısız olabilir — kullanılmayan verileri silin.', { v: fmtNum(tot / 1e6, 1), n: s.sets.length, v2: fmtNum(PVW_STORE_BUDGET / 1e6, 1) });
}
/** Aynı dosyanın yeniden yüklenmesini tanımak için parmak izi */
const fingerprint = (d) => (d ? [d.source, d.meta?.file || '', d.meta?.name || '', d.n, d.stepMin, d.t0].join('|') : '');

/**
 * Metin → kayıt (saf mantık weather.js'de; burada yalnız saklama). Aynı dosya (kaynak, ad, kayıt sayısı, adım, ilk an)
 * zaten varsa yeni kayıt eklenmez; mevcut kaydın verisi yenilenir (ufuk profili korunur).
 */
export function addWeatherText(text, name = '', opts = {}) {
  const w = parseWeather(text, name, opts);
  const s = pvwStore();
  const data = packWeather(w), fp = fingerprint(data);
  let set = s.sets.find((x) => fingerprint(x.data) === fp);
  if (set) { set.data = data; set.name = w.meta.name || name || set.id; set.added = todayIso(); }
  else {
    const id = `iv-${(s.seq = (+s.seq || 0) + 1)}`;
    set = { id, name: w.meta.name || name || id, data, horizon: null, added: todayIso() };
    s.sets.push(set);
  }
  s.cur = set.id;
  cache.delete(set.id);
  persist();
  return set;
}

// ext-api: verim motoru / gün ışığı için kaynak
registerWeatherSource((ctx = {}) => {
  const s = pvwStore();
  const set = ctx.id ? s.sets.find((x) => x.id === ctx.id) : currentSet();
  const w = weatherOf(set);
  if (!w) return null;
  return { id: set.id, name: set.name, weather: w, horizon: unpackHorizon(set.horizon), site: { lat: w.meta.lat, lon: w.meta.lon, tz: w.meta.tz, elev: w.meta.elev }, plane: { ...s.plane } };
});

// ---------------- dosya ----------------
async function pickFile(accept, filters) {
  const desk = typeof window !== 'undefined' ? window.desktop : null;
  if (desk?.openFile) { const f = await desk.openFile(filters); return f ? { name: f.name, data: f.data } : null; }
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = async () => { const f = i.files?.[0]; res(f ? { name: f.name, data: await f.arrayBuffer() } : null); };
    i.click();
  });
}
const asText = (data) => (typeof data === 'string' ? data : new TextDecoder('utf-8').decode(data instanceof ArrayBuffer ? new Uint8Array(data) : data));
const WEATHER_FILTERS = [{ name: t('İklim verisi (EPW, PVGIS TMY CSV/JSON, CSV)'), extensions: ['epw', 'csv', 'json', 'txt', 'tsv'] }];
const HORIZON_FILTERS = [{ name: t('Ufuk profili (PVGIS CSV/JSON, CSV, TXT)'), extensions: ['csv', 'json', 'txt', 'tsv'] }];

/** Pano projesindeki GES yerleşimi sahasından varsayılan konum */
function defaultSite() {
  const st = getHost()?.project?.()?.ext?.pvlayout?.site || {};
  return { lat: st.lat ?? 39.93, lon: st.lon ?? 32.86, tz: st.tz ?? 3 };
}

// ---------------- pencere ----------------
function openDlg() {
  const H = getHost(), { h, fmt } = H;
  const s = pvwStore();
  const csv = { ...defaultSite(), stamp: 'start', year: 2023 };
  const body = h('div', { style: 'max-height:70vh;overflow:auto;padding-right:6px', 'data-pvw': 'body' });
  const f2 = (v, d = 1) => (v == null || !Number.isFinite(+v) ? '—' : fmt(+v, d));
  const msg = (tt, bad = false) => H.toast(tt, bad);

  const loadWeather = async () => {
    const f = await pickFile('.epw,.csv,.json,.txt,.tsv', WEATHER_FILTERS);
    if (!f) return;
    try {
      const before = s.sets.length;
      const set = addWeatherText(asText(f.data), f.name, { lat: +csv.lat, lon: +csv.lon, tz: +csv.tz, stamp: csv.stamp, year: +csv.year });
      const warn = storageWarning(s);
      if (warn) msg(warn, true);
      else msg(t('İklim verisi {v}: {name}', { v: s.sets.length === before ? t('yenilendi') : t('yüklendi'), name: set.name }));
    } catch (err) { msg(t('İklim verisi okunamadı: {message}', { message: err.message }), true); }
    render();
  };
  const loadHorizon = async (set) => {
    const f = await pickFile('.csv,.json,.txt,.tsv', HORIZON_FILTERS);
    if (!f) return;
    try { set.horizon = packHorizon(parseHorizon(asText(f.data), { name: f.name })); persist(); msg(t('Ufuk profili yüklendi')); } catch (err) { msg(t('Ufuk profili okunamadı: {message}', { message: err.message }), true); }
    render();
  };

  const render = () => {
    const set = currentSet();
    const parts = [];
    const num = (o, k, l, after = null) => [h('label', {}, l), h('input', { type: 'number', step: 'any', value: String(o[k] ?? ''), 'data-k': k, oninput: (e) => { o[k] = e.target.value === '' ? null : +e.target.value; if (after) after(); } })];
    const sel = (o, k, opts, after = null) => h('select', { 'data-k': k, onchange: (e) => { o[k] = e.target.value; if (after) after(); } }, ...opts.map(([v, tt]) => h('option', { value: v, selected: String(o[k]) === String(v) }, tt)));
    parts.push(h('div', { style: 'font-weight:700' }, t('İklim dosyası')),
      h('div', { class: 'muted', style: 'font-size:11px' }, t('EPW ve PVGIS TMY (CSV/JSON) dosyası konum ve saat dilimini kendisi taşır. Genel CSV için aşağıdaki konum ve zaman etiketi kullanılır. Veri kullanıcı tarafından indirilir; VoltCAD iklim verisi dağıtmaz ve ağa bağlanmaz.')),
      h('div', { class: 'prop-grid' }, ...num(csv, 'lat', t('Enlem [°] (CSV)')), ...num(csv, 'lon', t('Boylam [°] doğu + (CSV)')), ...num(csv, 'tz', t('Saat dilimi UTC+ (CSV)')), ...num(csv, 'year', t('Yıl (zaman sütunu yoksa)')),
        h('label', {}, t('Zaman etiketi (CSV)')), sel(csv, 'stamp', [['start', t('aralık başı')], ['center', t('aralık ortası')], ['end', t('aralık sonu')], ['instant', t('anlık değer')]])),
      h('div', { class: 'actions', style: 'justify-content:flex-start' }, h('button', { class: 'btn primary', type: 'button', 'data-act': 'load', onclick: loadWeather }, t('İklim dosyası yükle…'))));
    if (s.sets.length) {
      parts.push(h('div', { class: 'prop-grid' }, h('label', {}, t('Etkin veri')), h('select', { 'data-k': 'cur', onchange: (e) => { s.cur = e.target.value; persist(); render(); } }, ...s.sets.map((x) => h('option', { value: x.id, selected: x.id === set?.id }, `${x.name} (${x.added || ''}; ${f2(setSize(x) / 1e3, 0)} k)`)))));
      const warn = storageWarning(s);
      if (warn) parts.push(h('div', { class: 'bad', style: 'font-size:11px', 'data-pvw': 'store-warn' }, warn));
    }
    if (set) {
      let w = null;
      try { w = weatherOf(set); } catch (err) { parts.push(h('div', { class: 'bad' }, err.message)); }
      if (w) {
        const S = weatherSummary(w), m = w.meta;
        parts.push(h('div', { style: 'font-weight:700;margin-top:8px' }, `${set.name} — ${m.format || w.source}`),
          h('div', {}, t('Konum {lat}°, {lon}° · rakım {elev} m · UTC{v}{tz} · {n} kayıt × {stepMin} dk{v2}', { lat: f2(m.lat, 4), lon: f2(m.lon, 4), elev: f2(m.elev, 0), v: m.tz >= 0 ? '+' : '', tz: f2(m.tz, 1), n: w.n, stepMin: f2(w.stepMin, 0), v2: m.coercedYear ? t(' · yıl {coercedYear}\'e taşındı', { coercedYear: m.coercedYear }) : '' })),
          h('div', {}, t('Yıllık GHI {H_ghi} kWh/m² · DNI {H_dni} · DHI {H_dhi} · sıcaklık ort. {tMean} °C ({tMin} … {tMax}) · rüzgâr ort. {wsMean} m/s', { H_ghi: f2(S.H_ghi, 0), H_dni: f2(S.H_dni, 0), H_dhi: f2(S.H_dhi, 0), tMean: f2(S.tMean), tMin: f2(S.tMin), tMax: f2(S.tMax), wsMean: f2(S.wsMean) })),
          h('div', { class: 'muted', style: 'font-size:11px' }, t('Aylık GHI [kWh/m²]: ') + S.monthly.H_ghi.map((v, k) => `${k + 1}: ${f2(v, 0)}`).join(' · ')),
          ...(m.attribution ? [h('div', { class: 'muted', style: 'font-size:11px' }, m.attribution)] : []),
          ...(w.warnings || []).map((tt) => h('div', { class: 'bad', style: 'font-size:11px' }, '• ' + tt)));
        // ufuk
        const hz = unpackHorizon(set.horizon);
        const manual = { text: '' };
        parts.push(h('div', { style: 'font-weight:700;margin-top:8px' }, t('Ufuk profili')),
          h('div', {}, hz ? t('{name}: {n} nokta, en yüksek {v}°, gök görüş faktörü {v2}', { name: hz.name || hz.source, n: hz.az.length, v: f2(Math.max(...hz.el)), v2: f2(skyViewFactor(hz), 3) }) : t('Ufuk yok (açık ufuk).')),
          h('div', { class: 'prop-grid' }, h('label', { title: t('Sabit yükseklik (ör. 10) ya da "azimut:yükseklik" çiftleri (ör. 0:5, 90:12, 180:3, 270:8); azimut kuzeyden saat yönünde') }, t('Elle profil')),
            h('input', { type: 'text', 'data-k': 'horizonText', placeholder: '10  ya da  0:5, 90:12, 180:3, 270:8', oninput: (e) => { manual.text = e.target.value; } })),
          h('div', { class: 'actions', style: 'justify-content:flex-start' },
            h('button', { class: 'btn', type: 'button', 'data-act': 'hfile', onclick: () => loadHorizon(set) }, t('Ufuk dosyası…')),
            h('button', { class: 'btn', type: 'button', 'data-act': 'hman', onclick: () => { if (!/[0-9]/.test(manual.text)) { msg(t('Elle profil boş: değer girin (kaldırmak için “Ufku kaldır”). Yüklü profil korundu.'), true); return; } try { set.horizon = packHorizon(manualHorizon(manual.text)); persist(); render(); } catch (err) { msg(err.message, true); } } }, t('Elle profili uygula')),
            h('button', { class: 'btn', type: 'button', 'data-act': 'hclear', onclick: () => { set.horizon = null; persist(); render(); } }, t('Ufku kaldır'))));
        // POA denetimi
        const P = s.plane, out = h('div', { 'data-pvw': 'poa' });
        const calc = () => {
          try {
            const r = poaSeries(w, { tilt: +P.tilt, surfAz: +P.surfAz, model: P.model, albedo: +P.albedo, horizon: hz, horizonDiffuse: !!P.horizonDiffuse, iam: P.iam && P.iam !== 'none' ? { model: P.iam } : null });
            const x = r.sums;
            out.replaceChildren(h('div', { style: 'font-weight:700' }, t('POA {H_poa} kWh/m²·yıl (GHI {H_ghi}; oran {v}) · direkt {H_poa_direct} · yaygın+zemin {H_poa_diffuse}', { H_poa: f2(x.H_poa, 0), H_ghi: f2(x.H_ghi, 0), v: f2(x.H_poa / x.H_ghi, 3), H_poa_direct: f2(x.H_poa_direct, 0), H_poa_diffuse: f2(x.H_poa_diffuse, 0) })),
              h('div', {}, t('IAM sonrası etkin {H_poa_effective} kWh/m² (IAM kaybı %{v}){v2}', { H_poa_effective: f2(x.H_poa_effective, 0), v: f2(100 * (1 - x.H_poa_effective / x.H_poa), 2), v2: hz ? t(' · ufuk kaybı {horizonLoss} kWh/m² (%{v})', { horizonLoss: f2(x.horizonLoss, 1), v: f2(100 * x.horizonLoss / (x.H_poa + x.horizonLoss), 2) }) : '' })),
              ...(r.filled.dni || r.filled.dhi ? [h('div', { class: 'muted', style: 'font-size:11px' }, t('Eksik bileşen tamamlandı (Erbs / kapanış): DNI {dni}, DHI {dhi}, GHI {ghi} adım', { dni: r.filled.dni, dhi: r.filled.dhi, ghi: r.filled.ghi }))] : []));
          } catch (err) { out.replaceChildren(h('div', { class: 'bad' }, err.message)); }
        };
        const upd = () => { persist(); calc(); };
        parts.push(h('div', { style: 'font-weight:700;margin-top:8px' }, t('Eğik düzlem (POA) denetimi')),
          h('div', { class: 'prop-grid' }, ...num(P, 'tilt', t('Eğim β [°]'), upd), ...num(P, 'surfAz', t('Yüzey azimutu [°] (güney 180)'), upd), ...num(P, 'albedo', 'Albedo ρ', upd),
            h('label', {}, t('Gök modeli')), sel(P, 'model', [['perez', 'Perez 1990'], ['haydavies', 'Hay-Davies'], ['isotropic', t('İzotropik')]], upd),
            h('label', {}, 'IAM'), sel(P, 'iam', [['ashrae', 'ASHRAE (b0 = 0,05)'], ['martin_ruiz', 'Martin-Ruiz (a_r = 0,16)'], ['physical', t('Fizik (Fresnel)')], ['none', t('yok')]], upd),
            h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!P.horizonDiffuse, 'data-k': 'horizonDiffuse', onchange: (e) => { P.horizonDiffuse = e.target.checked; upd(); } }), t('Ufuk yaygını da azaltsın (gök görüş faktörü)'))),
          out);
        calc();
        parts.push(h('div', { class: 'actions', style: 'justify-content:flex-start' },
          h('button', { class: 'btn', type: 'button', 'data-act': 'del', onclick: (e) => { const b = e.currentTarget; if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = t('Silmeyi onayla'); return; } s.sets = s.sets.filter((x) => x !== set); cache.delete(set.id); s.cur = s.sets[0]?.id || null; persist(); render(); } }, t('Bu veriyi sil'))));
      }
    }
    body.replaceChildren(...parts);
  };
  render();
  return H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('İklim verisi, ufuk ve eğik düzlem ışınımı')), body,
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  });
}

registerCommand(['IKLIMVERISI', 'İKLİMVERİSİ', 'HAVAVERISI', 'PVWEATHER'], 'pvweather');
registerAction('pvweather', () => openDlg());
registerCommand(['UFUKPROFILI', 'UFUK', 'PVHORIZON'], 'pvhorizon');
registerAction('pvhorizon', () => openDlg());
registerMenuItem({ label: t('İklim verisi ve ufuk profili (EPW, PVGIS TMY, CSV)…'), kbd: 'IKLIMVERISI', run: () => getHost().editor.run('IKLIMVERISI') });
registerFileImporter('epw', async (name, buffer) => {
  try { const set = addWeatherText(asText(buffer), name); const warn = storageWarning(); getHost().toast(warn || t('İklim verisi yüklendi: {name}', { name: set.name }), !!warn); await openDlg(); } catch (err) { getHost().toast(t('EPW okunamadı: {message}', { message: err.message }), true); }
});
