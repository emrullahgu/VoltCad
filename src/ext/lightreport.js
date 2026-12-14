// AYDRAPOR (LIGHTREPORT): aydınlatma tasarım raporu PDF'i — kapak, kullanılan motor ve kabuller, armatür listesi ve veri
// sayfaları (polar LVK), mahal sayfaları (plan + sahte renk + Em / Uo / UGR / Ra uygunluğu ✓/✗), acil aydınlatma, enerji
// (LPD; LENI kayıtlı enerji kaynağından), sorumluluk notu. Elektrik hesap raporuna kısa uygunluk özeti bölümü ve rapor
// motoruna (src/reports.js) iki veri kaynağı ekler.
// Hesap / düzen kodu: src/light/lightreport.js (saf). Belge: docs/features/lightreport.md.
// Kalıcılık: rapor ayarları (proje bilgisi, mahal → profil / gereksinim atamaları, seçenekler) proje eklenti verisinde
// extData('lightreport') (.vcad). Veriler diğer birimlerin sakladığı sonuçlardan okunur; bu modül hesap sonucu yazmaz.
import {
  registerCommand, registerAction, registerMenuItem, registerReportSection, registerReportSource, getHost, extData, registry, lightEnergy,
} from '../ext-api.js';
import { assembleModel, buildLightReport, reportSection, complianceRows, profileTable, mark, fmt, RESPONSIBILITY } from '../light/lightreport.js';
import { DEFAULT_RULES_JSON } from '../light/calcsurf.js';
import { unpackField, PALETTE_LABELS } from '../light/falsecolor.js';
import { summaryLine, toFindings, disclaimerOut } from '../light/emergency.js';
import { _internal as LC } from './lightcalc.js';
import { docState as emState, analyze as emAnalyze } from './emergency.js';

const KEY = 'lightreport';
const OPT_DEFAULTS = { typePages: true, roomPages: true, images: true, emergency: true, energy: true, palette: 'viridis', elreport: true };

/** Proje verisi: {meta: {name, location, owner, author, date, ref, note}, rooms: {ad: {profile, Em, Uo, UGRL, Ra, skip}}, options} */
function store() {
  const s = extData(KEY, { meta: {}, rooms: {}, options: {} });
  if (!s.meta || typeof s.meta !== 'object') s.meta = {};
  if (!s.rooms || typeof s.rooms !== 'object' || Array.isArray(s.rooms)) s.rooms = {};
  // mahal adları serbest metindir: '__proto__' / 'constructor' adlı mahal Object.prototype'a yazmasın diye prototipsiz nesne
  if (Object.getPrototypeOf(s.rooms) !== null) s.rooms = roomsMap(s.rooms);
  s.options = { ...OPT_DEFAULTS, ...(s.options && typeof s.options === 'object' ? s.options : {}) };
  return s;
}
/** Kendi anahtarlarını prototipsiz nesneye kopyalar (JSON.parse '__proto__' anahtarını kendi özelliği olarak verir) */
function roomsMap(src) {
  const out = Object.create(null);
  for (const k of Object.keys(src)) { const v = src[k]; if (v && typeof v === 'object' && !Array.isArray(v)) { const c = Object.create(null); for (const kk of Object.keys(v)) c[kk] = v[kk]; out[k] = c; } }
  return out;
}
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const save = () => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } };
const projExt = (H = getHost()) => H?.project?.()?.ext || {};
const modelDoc = (H = getHost()) => H?.modelDoc || H?.doc || null;
const toMOf = (H) => { const u = +H?.unitMm?.(); return u > 0 ? u / 1000 : 0.001; };
const baseName = (H) => String(H?.app?.fileName || H?.modelDoc?.name || 'proje').replace(/\.[^.]+$/, '');

// ---------------------------------------------------------------- veri toplama

/** Hesap yüzeyi tanımları (UID → {def, loops: [düz halka, m]}) */
function surfaceDefs(doc, toM) {
  const out = {};
  if (!doc?.items) return out;
  for (const it of doc.items.values()) {
    const e = it?.e;
    if (!e?._calcsurf || !e.uid || !(e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D')) continue;
    try {
      const g = LC.geomOf(e);
      const loops = (g.loops || []).map((l) => l.flatMap((p) => [p.x * toM, p.y * toM]));
      out[String(e.uid)] = { def: e._calcsurf, loops: e._calcsurf.o === 'v' ? [] : loops };
    } catch { /* yok say */ }
  }
  return out;
}
/** Çizimdeki armatürler (m; FOTOMETRİ tip çözümü). Tip yoksa boş. */
function drawingLums(doc) {
  try {
    const { R } = LC.buildScene(doc, 1);
    return R.instances.map((i) => ({ x: i.x, y: i.y, z: i.z, typeId: i.typeId, rotZ: i.rotZ }));
  } catch { return []; }
}
/** Acil aydınlatma denetimi: son sonuç; yoksa etiketli nesne varsa yeniden çalıştırılır */
function emergencyData(doc) {
  let last = null;
  try { last = emState(doc).last; } catch { last = null; }
  if (!last) {
    let tagged = false;
    for (const it of doc?.items?.values?.() || []) if (it?.e?._acil) { tagged = true; break; }
    if (tagged) { try { last = emAnalyze(doc); } catch { last = null; } }
  }
  if (!last?.results) return null;
  const lines = [];
  for (const r of last.results) { const t = summaryLine(r); if (t) lines.push({ text: t, ok: r.unchecked ? null : !!r.ok }); }
  for (const r of last.results.filter((x) => x.kind === 'emphasis')) lines.push({ text: `${r.point?.label || 'Vurgu noktası'}: ${(r.checks || []).map((c) => `${c.label} ${fmt(c.value, 2)} (${c.op} ${fmt(c.limit, 1)})`).join(' · ')}`, ok: !!r.ok });
  for (const r of last.results.filter((x) => x.kind === 'signs')) lines.push({ text: `Güvenlik işareti kapsamı ${r.label || ''}: ${r.covered}/${r.total} yol noktası görüş mesafesinde`, ok: !!r.ok });
  for (const r of last.results.filter((x) => x.kind === 'duration')) lines.push({ text: `Tip ${r.typeId}: anma süresi ${r.value ?? '—'} dk (gerekli ≥ ${r.required} dk)`, ok: r.missing ? null : !!r.ok });
  // rapora yazılır: bulgular ve dipnot belgenin çıktı dilinde (son analiz arayüz dilinde üretilmiş olabilir)
  return { ...last, findings: toFindings(last.results, { out: true }), lines, disclaimer: disclaimerOut() };
}
/** Bakım faktörü son açılımı (BAKIMFAKTORU; rapora alınması kapalıysa yok) */
function maintData(ext) { const s = ext.maint; return s?.last && s.report !== false ? s.last : null; }
/** Son ızgara alanı (SAHTERENK / lightviz) */
function vizData(ext) {
  const L = ext.lightviz?.last;
  if (!L?.field) return null;
  try { return { ...L, field: unpackField(L.field) }; } catch { return null; }
}
function partsCtx(H) { return { doc: modelDoc(H), project: H?.project?.() || null }; }

/** Rapor modeli (ayarlar + projedeki sonuçlar) */
export function currentModel(H = getHost(), over = {}) {
  const S = store(), ext = projExt(H), doc = modelDoc(H), toM = toMOf(H);
  const ctx = partsCtx(H);
  const parts = (registry.lightReportParts || []).map((p) => {
    let assume = [];
    try { assume = typeof p.assume === 'function' ? [].concat(p.assume(ctx) || []) : []; } catch (err) { console.warn('Aydınlatma raporu katkısı', err); }
    return { key: p.key, label: p.label, engine: p.engine, assume };
  });
  let calcResults = [];
  try { calcResults = LC.liveResults(doc); } catch { calcResults = []; }
  const meta = { name: baseName(H), date: new Date().toISOString().slice(0, 10), ...S.meta };
  return assembleModel({
    project: meta, photometry: ext.photometry || {}, viz: vizData(ext), calcResults, surfDefs: surfaceDefs(doc, toM), lums: drawingLums(doc), toM,
    ugr: ext.ugr || null, maint: maintData(ext), rulesJson: ext.lightcalc?.rules || DEFAULT_RULES_JSON,
    emergency: S.options.emergency ? emergencyData(doc) : null, energy: S.options.energy ? lightEnergy(ctx) : null,
    rooms: S.rooms, parts, options: S.options, ...over,
  });
}
const renderParts = () => (registry.lightReportParts || []).filter((p) => typeof p.render === 'function');

/** PDF baytları */
export async function makeReport(H = getHost()) {
  const M = currentModel(H);
  const bytes = await buildLightReport(M, { parts: renderParts() }).build();
  return { bytes, model: M };
}

// ---------------------------------------------------------------- komut

registerCommand(['AYDRAPOR', 'AYDINLATMARAPORU', 'AYDINLATMARAPOR', 'ISIKRAPOR', 'IŞIKRAPOR', 'LIGHTREPORT', 'LIGHTINGREPORT'], 'lightreport');
registerAction('lightreport', (ed, app) => {
  const H = getHost();
  if (!H?.openDlg) return;
  const { h } = H;
  const S = store();
  const ext = projExt(H);
  const profiles = [...profileTable(ext.lightcalc?.rules || DEFAULT_RULES_JSON).values()];
  H.openDlg((f, resolve, close) => {
    const meta = { name: baseName(H), date: new Date().toISOString().slice(0, 10), ...S.meta };
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 170px 1fr' });
    const field = (k, label, ph = '') => g.append(h('label', {}, label), h('input', { value: meta[k] || '', placeholder: ph, oninput: (e) => { S.meta[k] = e.target.value; } }));
    field('name', 'Proje'); field('location', 'Yer'); field('owner', 'Yapı sahibi / işveren'); field('author', 'Hazırlayan'); field('date', 'Tarih'); field('ref', 'Rapor no');
    g.append(h('label', {}, 'Not (kapak)'), h('textarea', { rows: 2, style: 'width:100%', oninput: (e) => { S.meta.note = e.target.value; } }, S.meta.note || ''));
    const O = S.options;
    const opt = (k, label) => h('label', { style: 'margin-right:10px' }, h('input', { type: 'checkbox', checked: !!O[k], onchange: (e) => { O[k] = e.target.checked; refresh(); } }), ' ' + label);
    const pal = h('select', { onchange: (e) => { O.palette = e.target.value; } }, ...Object.entries(PALETTE_LABELS).map(([k, t]) => h('option', { value: k, selected: O.palette === k }, t)));
    const opts = h('div', {}, opt('typePages', 'Armatür veri sayfaları'), opt('roomPages', 'Mahal sayfaları'), opt('images', 'Sahte renk görüntüsü'), opt('emergency', 'Acil aydınlatma'),
      opt('energy', 'Enerji'), opt('elreport', 'Elektrik raporuna özet'), h('span', {}, ' Palet '), pal);
    const roomsBox = h('div', {});
    const msg = h('div', { class: 'result' });
    let M = null;
    function refresh() {
      try { M = currentModel(H); } catch (err) { M = null; msg.replaceChildren(h('div', { class: 'bad' }, err.message)); return; }
      const cfgOf = (name) => (own(S.rooms, name) ? S.rooms[name] : (S.rooms[name] = Object.create(null)));
      const prune = (name) => { const c = own(S.rooms, name) ? S.rooms[name] : null; if (c && !Object.keys(c).some((k) => c[k] !== '' && c[k] != null && c[k] !== false)) delete S.rooms[name]; };
      const num = (name, k, w = 52) => h('input', { type: 'number', step: 'any', style: `width:${w}px`, value: (own(S.rooms, name) ? S.rooms[name][k] : null) ?? '', onchange: (e) => { const c = cfgOf(name); if (e.target.value === '') delete c[k]; else c[k] = +e.target.value; prune(name); refresh(); } });
      const names = [...new Set([...M.rooms.map((R) => R.name), ...Object.keys(S.rooms).filter((n) => S.rooms[n]?.skip === true)])];
      const rows = names.map((name) => {
        const R = M.rooms.find((x) => x.name === name);
        const c = (own(S.rooms, name) && S.rooms[name]) || {};
        const sel = h('select', { onchange: (e) => { const cc = cfgOf(name); if (e.target.value) cc.profile = e.target.value; else delete cc.profile; prune(name); refresh(); } },
          h('option', { value: '', selected: !c.profile }, R?.req?.profile && !c.profile ? `(yüzeyden: ${R.req.profile})` : '(yok)'),
          ...profiles.map((p) => h('option', { value: p.ref, selected: c.profile === p.ref }, `${p.ref}${p.sample ? ' (örnek)' : ''}`)));
        return h('tr', {},
          h('td', {}, name), h('td', {}, R?.src || '—'), h('td', {}, R ? fmt(R.stats?.Em, 0) : '—'), h('td', {}, sel),
          h('td', {}, num(name, 'Em')), h('td', {}, num(name, 'Uo', 46)), h('td', {}, num(name, 'UGRL', 46)), h('td', {}, num(name, 'Ra', 46)),
          h('td', {}, h('input', { type: 'checkbox', checked: !!c.skip, onchange: (e) => { const cc = cfgOf(name); if (e.target.checked) cc.skip = true; else delete cc.skip; prune(name); refresh(); } })),
          h('td', { class: R?.ok === false ? 'bad' : '' }, R ? mark(R.ok) : '—'));
      });
      roomsBox.replaceChildren(h('h3', {}, 'Mahaller ve gereksinimler'),
        rows.length ? h('table', { class: 'tbl', style: 'font-size:12px' }, h('tr', {}, ...['Mahal', 'Kaynak', 'Em lx', 'Profil', 'Em ≥', 'Uo ≥', 'UGR ≤', 'Ra ≥', 'Alma', ''].map((t) => h('th', {}, t))), ...rows)
          : h('div', { class: 'muted' }, 'Henüz sonuç yok — FOTOMETRİ ("Çizime yaz ve rapora kaydet") ya da YUZEYHESAP ile hesap yapın.'),
        h('div', { class: 'muted' }, 'Boş alanlar profilden (AYDKURAL kural tablosu; UGRL / Ra alanları profile eklenebilir) ya da görev alanı tanımından alınır. UGR değeri aynı adlı UGRNOKTA sonucundan gelir.'));
      msg.replaceChildren(h('div', {}, `${M.types.length} armatür tipi · ${M.rooms.length} mahal · ${M.rooms.filter((R) => R.ok === true).length} ✓ / ${M.rooms.filter((R) => R.ok === false).length} ✗${M.emergency ? ' · acil denetimi var' : ''} · motor: ${M.engineLabel}`),
        ...M.warnings.slice(0, 5).map((w) => h('div', { class: 'bad' }, '⚠ ' + w)));
    }
    const make = async () => {
      save();
      try {
        const { bytes } = await makeReport(H);
        await H.saveBlob(`${baseName(H)}_aydinlatma_raporu.pdf`, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
        H.toast?.('Aydınlatma raporu oluşturuldu');
      } catch (err) { console.error(err); msg.replaceChildren(h('div', { class: 'bad' }, `Rapor oluşturulamadı: ${err.message}`)); }
    };
    f.append(h('h2', {}, 'Aydınlatma tasarım raporu (AYDRAPOR)'), g, opts, roomsBox, msg,
      h('p', { class: 'note' }, RESPONSIBILITY),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { save(); resolve(null); close(); } }, 'Kapat'),
        h('button', { class: 'btn primary', type: 'button', onclick: make }, 'PDF oluştur')));
    refresh();
  });
});
registerMenuItem({ label: 'Aydınlatma tasarım raporu (PDF, uygunluk ✓/✗)…', kbd: 'AYDRAPOR', run: () => getHost().editor.run('lightreport') });

// ---------------------------------------------------------------- elektrik raporu ve rapor motoru

registerReportSection((D, ctx = {}) => {
  if (store().options.elreport === false) return;
  const M = currentModel();
  if (!M.rooms.some((R) => R.checks?.length)) return; // gereksinim atanmamışsa diğer aydınlatma bölümleri yeterli
  reportSection(D, M, ctx.f);
});

registerReportSource('aydinlatma_uygunluk', {
  label: 'Aydınlatma uygunluk tablosu (AYDRAPOR)',
  fields: [['room', 'Mahal'], ['source', 'Kaynak'], ['area', 'Alan m²'], ['Em', 'Em lx'], ['Emin', 'Emin lx'], ['Uo', 'Uo'], ['g2', 'g2'], ['UGR', 'UGR'], ['Ra', 'Ra'], ['LPD', 'LPD W/m²'],
    ['profile', 'Profil'], ['EmCheck', 'Em denetimi'], ['UoCheck', 'Uo denetimi'], ['UGRCheck', 'UGR denetimi'], ['RaCheck', 'Ra denetimi'], ['result', 'Sonuç'], ['resultText', 'Sonuç (metin)']].map(([key, label]) => ({ key, label })),
  rows: () => complianceRows(currentModel()),
});
registerReportSource('armatur_tipleri', {
  label: 'Armatür tipleri (fotometri)',
  fields: [['id', 'Kod'], ['name', 'Armatür'], ['file', 'Dosya'], ['count', 'Adet'], ['lampFlux', 'Φ lamba lm'], ['lumFlux', 'Φ armatür lm'], ['watt', 'P W'], ['efficacy', 'η lm/W'], ['cct', 'CCT'], ['ra', 'Ra']].map(([key, label]) => ({ key, label })),
  rows: () => currentModel().types.map(({ _T, warnings, ...t }) => t),
});

// test / iç kullanım
export const _internal = { store, surfaceDefs, drawingLums, emergencyData, vizData, OPT_DEFAULTS };
