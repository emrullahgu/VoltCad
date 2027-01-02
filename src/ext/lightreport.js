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
import { registerExtBlank } from '../extblank.js';
import { assembleModel, buildLightReport, reportSection, complianceRows, profileTable, roomResult, coverResult, mark, fmt, RESPONSIBILITY } from '../light/lightreport.js';
import { DEFAULT_RULES_JSON } from '../light/calcsurf.js';
import { unpackField, PALETTE_LABELS } from '../light/falsecolor.js';
import { summaryLine, toFindings, disclaimerOut } from '../light/emergency.js';
import { _internal as LC } from './lightcalc.js';
import { currentLast as emLast, docState as emState } from './emergency.js';
import { staleLabels } from './lightauto.js';
import { checkedRecords } from './outdoor.js';
import { registerPack, getPack } from '../rules.js';
import { currentRuns as photRuns } from './photometry.js';
import { currentRuns as ugrRuns } from './ugr.js';
import { t, tn, tnOut, tOut, tc } from '../i18n.js';
import { todayIso, toOut } from '../i18nout.js';

const KEY = 'lightreport';
const OPT_DEFAULTS = { typePages: true, roomPages: true, images: true, emergency: true, energy: true, palette: 'viridis', elreport: true };

/** Proje verisi: {meta: {name, location, owner, author, date, ref, note}, rooms: {ad ya da 'uid:' + hesap yüzeyi UID'si: {profile, Em, Uo, UGRL, Ra, skip}}, options} */
function store() {
  const s = extData(KEY, { meta: {}, rooms: {}, options: {} });
  if (!s.meta || typeof s.meta !== 'object') s.meta = {};
  if (!s.rooms || typeof s.rooms !== 'object' || Array.isArray(s.rooms)) s.rooms = {};
  // mahal adları serbest metindir: '__proto__' / 'constructor' adlı mahal Object.prototype'a yazmasın diye prototipsiz nesne
  if (Object.getPrototypeOf(s.rooms) !== null) s.rooms = roomsMap(s.rooms);
  s.options = { ...OPT_DEFAULTS, ...(s.options && typeof s.options === 'object' ? s.options : {}) };
  return s;
}
registerExtBlank(KEY, store);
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
/** Acil aydınlatma denetimi: güncel çizimle yeniden çalıştırılmış son sonuç; yoksa etiketli nesne varsa ilk kez çalıştırılır */
function emergencyData(doc) {
  let last = null;
  try { last = emLast(doc); } catch (err) { return { results: [], lines: [], findings: [], error: err.message }; } // denetim hata verdi: bölüm sessizce düşmez
  if (!last?.results) return null;
  const stale = !last.results.length && !!emState(doc).last?.results?.length; // denetlenen nesneler silinmiş
  const lines = [];
  for (const r of last.results) { const t = summaryLine(r); if (t) lines.push({ text: t, ok: r.ok ?? null }); }
  for (const r of last.results.filter((x) => x.kind === 'emphasis')) lines.push({ text: `${r.point?.labelOut || r.point?.label || tOut('Vurgu noktası')}: ${(r.checks || []).map((c) => `${c.labelOut ?? c.label} ${fmt(c.value, 2)} (${c.op} ${fmt(c.limit, 1)})`).join(' · ')}`, ok: r.ok ?? null });
  for (const r of last.results.filter((x) => x.kind === 'signs')) lines.push({ text: tnOut('Güvenlik işareti kapsamı {label}: {covered}/{n} yol noktası görüş mesafesinde', r.total, { label: r.label || '', covered: r.covered }), ok: r.ok ?? null });
  for (const r of last.results.filter((x) => x.kind === 'duration')) lines.push({ text: tOut('Tip {typeId}: anma süresi {value} dk (gerekli ≥ {required} dk)', { typeId: r.typeId, value: r.value ?? '—', required: r.required }), ok: r.missing ? null : !!r.ok });
  // rapora yazılır: bulgular ve dipnot belgenin çıktı dilinde (son analiz arayüz dilinde üretilmiş olabilir)
  return { ...last, stale, issues: (last.issues || []).map((x) => toOut(x)), findings: toFindings(last.results, { out: true }), lines, disclaimer: disclaimerOut() };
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
  try { calcResults = LC.currentResults(doc); } catch { calcResults = []; }
  const meta = { name: baseName(H), date: todayIso(), ...S.meta };
  // kayıtlı koşular güncel çizimle karşılaştırılır (stale / unverified)
  const photometry = ext.photometry?.runs?.length ? { ...ext.photometry, runs: photRuns() } : ext.photometry || {};
  const ugr = ext.ugr?.runs?.length ? { ...ext.ugr, runs: ugrRuns() } : ext.ugr || null;
  const M = assembleModel({
    project: meta, photometry, viz: vizData(ext), calcResults, surfDefs: surfaceDefs(doc, toM), lums: drawingLums(doc), toM,
    ugr, maint: maintData(ext), rulesJson: ext.lightcalc?.rules || DEFAULT_RULES_JSON,
    emergency: S.options.emergency ? emergencyData(doc) : null, energy: S.options.energy ? lightEnergy(ctx) : null,
    rooms: S.rooms, parts, options: S.options, ...over,
  });
  if (!over.rooms) keyRooms(S, M);
  return M;
}
/** Adla saklanmış eski ayarı yüzeyin UID anahtarına taşır (dil değişince ad değişir, ayar kalır); aynı adlı FOTOMETRİ mahalinin ayarı da durur */
function keyRooms(S, M) {
  const all = [...M.rooms, ...M.skipped], moved = new Set();
  for (const R of all) if (R.key && !own(S.rooms, R.key) && own(S.rooms, R.name)) { S.rooms[R.key] = Object.assign(Object.create(null), S.rooms[R.name]); moved.add(R.name); }
  for (const n of moved) if (!all.some((R) => !R.key && R.name === n)) delete S.rooms[n];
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
    const meta = { name: baseName(H), date: todayIso(), ...S.meta };
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 170px 1fr' });
    const field = (k, label, ph = '') => g.append(h('label', {}, label), h('input', { value: meta[k] || '', placeholder: ph, oninput: (e) => { S.meta[k] = e.target.value; } }));
    field('name', t('Proje')); field('location', t('Yer')); field('owner', t('Yapı sahibi / işveren')); field('author', t('Hazırlayan')); field('date', t('Tarih')); field('ref', t('Rapor no'));
    g.append(h('label', {}, t('Not (kapak)')), h('textarea', { rows: 2, style: 'width:100%', oninput: (e) => { S.meta.note = e.target.value; } }, S.meta.note || ''));
    const O = S.options;
    const opt = (k, label) => h('label', { style: 'margin-right:10px;display:inline-block;white-space:nowrap' }, h('input', { type: 'checkbox', checked: !!O[k], onchange: (e) => { O[k] = e.target.checked; refresh(); } }), ' ' + label);
    const pal = h('select', { onchange: (e) => { O.palette = e.target.value; } }, ...Object.entries(PALETTE_LABELS).map(([k, lbl]) => h('option', { value: k, selected: O.palette === k }, lbl)));
    const opts = h('div', {}, opt('typePages', t('Armatür veri sayfaları')), opt('roomPages', t('Mahal sayfaları')), opt('images', t('Sahte renk görüntüsü')), opt('emergency', t('Acil aydınlatma')),
      opt('energy', t('Enerji')), opt('elreport', t('Elektrik raporuna özet')), h('span', {}, ' ' + tc('renk', 'Palet') + ' '), pal);
    const roomsBox = h('div', {});
    const msg = h('div', { class: 'result' });
    let M = null;
    /** Kapaktaki genel sonuçla aynı satırlar */
    const coverNodes = () => { const C = coverResult(M, t); return [...C.bad.map((s) => h('div', { class: 'bad' }, '✗ ' + s)), ...C.unk.map((s) => h('div', { style: 'color:var(--unchecked)' }, '? ' + s))]; };
    function refresh() {
      try { M = currentModel(H); } catch (err) { M = null; msg.replaceChildren(h('div', { class: 'bad' }, err.message)); return; }
      const cfgOf = (name) => (own(S.rooms, name) ? S.rooms[name] : (S.rooms[name] = Object.create(null)));
      const prune = (name) => { const c = own(S.rooms, name) ? S.rooms[name] : null; if (c && !Object.keys(c).some((k) => c[k] !== '' && c[k] != null && c[k] !== false)) delete S.rooms[name]; };
      const num = (name, k, w = 52) => h('input', { type: 'number', step: 'any', style: `width:${w}px`, value: (own(S.rooms, name) ? S.rooms[name][k] : null) ?? '', onchange: (e) => { const c = cfgOf(name); if (e.target.value === '') delete c[k]; else c[k] = +e.target.value; prune(name); refresh(); } });
      const labels = new Map([...M.rooms, ...M.skipped].map((R) => [R.key ?? R.name, R.name])); // ayar anahtarı → görünen ad
      const names = [...new Set([...M.rooms.map((R) => R.key ?? R.name), ...Object.keys(S.rooms).filter((n) => S.rooms[n]?.skip === true && (labels.has(n) || !n.startsWith('uid:')))])];
      const rows = names.map((name) => {
        const R = M.rooms.find((x) => (x.key ?? x.name) === name);
        const c = (own(S.rooms, name) && S.rooms[name]) || {};
        const sel = h('select', { style: 'min-width:130px', onchange: (e) => { const cc = cfgOf(name); if (e.target.value) cc.profile = e.target.value; else delete cc.profile; prune(name); refresh(); } },
          h('option', { value: '', selected: !c.profile }, R?.req?.profile && !c.profile ? t('(yüzeyden: {profile})', { profile: R.req.profile }) : t('(yok)')),
          ...profiles.map((p) => h('option', { value: p.ref, selected: c.profile === p.ref }, `${p.ref}${p.sample ? t(' (örnek)') : ''}`)));
        return h('tr', {},
          h('td', {}, labels.get(name) ?? name), h('td', {}, R?.src || '—'), h('td', {}, R ? fmt(R.stats?.Em, 0) : '—'), h('td', {}, sel),
          h('td', {}, num(name, 'Em')), h('td', {}, num(name, 'Uo', 46)), h('td', {}, num(name, 'UGRL', 46)), h('td', {}, num(name, 'Ra', 46)),
          h('td', {}, h('input', { type: 'checkbox', checked: !!c.skip, onchange: (e) => { const cc = cfgOf(name); if (e.target.checked) cc.skip = true; else delete cc.skip; prune(name); refresh(); } })),
          h('td', { class: R && roomResult(R) === false ? 'bad' : '' }, R ? mark(roomResult(R)) : '—'));
      });
      roomsBox.replaceChildren(h('h3', {}, t('Mahaller ve gereksinimler')),
        rows.length ? h('table', { class: 'tbl', style: 'font-size:12px' }, h('tr', {}, ...[tc('aydınlatma', 'Mahal'), t('Kaynak'), 'Em lx', t('Profil'), 'Em ≥', 'Uo ≥', 'UGR ≤', 'Ra ≥', t('Alma'), ''].map((x) => h('th', {}, x))), ...rows)
          : h('div', { class: 'muted' }, t('Henüz sonuç yok — FOTOMETRİ ("Çizime yaz ve rapora kaydet") ya da YUZEYHESAP ile hesap yapın.')),
        h('div', { class: 'muted' }, t('Boş alanlar profilden (AYDKURAL kural tablosu; UGRL / Ra alanları profile eklenebilir) ya da görev alanı tanımından alınır. UGR değeri aynı adlı UGRNOKTA sonucundan gelir.')));
      msg.replaceChildren(h('div', {}, t('{types} · {rooms} · {ok} ✓ / {bad} ✗{emergency} · motor: {engineLabel}', { types: tn('{n} armatür tipi', M.types.length), rooms: tn('{n} mahal', M.rooms.length), ok: M.rooms.filter((R) => R.ok === true).length, bad: M.rooms.filter((R) => roomResult(R) === false).length, emergency: M.emergency ? t(' · acil denetimi var') : '', engineLabel: M.engineLabel })), ...coverNodes(),
        ...M.warnings.slice(0, 5).map((w) => h('div', { class: 'bad' }, '⚠ ' + w)));
    }
    const make = async () => {
      save();
      try {
        const { bytes } = await makeReport(H);
        if (await H.saveBlob(`${baseName(H)}_aydinlatma_raporu.pdf`, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]) === null) return;
        H.toast?.(t('Aydınlatma raporu oluşturuldu'));
      } catch (err) { console.error(err); msg.replaceChildren(h('div', { class: 'bad' }, t('Rapor oluşturulamadı: {message}', { message: err.message }))); }
    };
    f.append(h('h2', {}, t('Aydınlatma tasarım raporu (AYDRAPOR)')), g, opts, roomsBox, msg,
      h('p', { class: 'note' }, RESPONSIBILITY),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { save(); resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn primary', type: 'button', onclick: make }, t('PDF oluştur'))));
    refresh();
  });
});
registerMenuItem({ label: t('Aydınlatma tasarım raporu (PDF, uygunluk ✓/✗)…'), kbd: 'AYDRAPOR', run: () => getHost().editor.run('lightreport') });

// ---------------------------------------------------------------- elektrik raporu ve rapor motoru

registerReportSection((D, ctx = {}) => {
  if (store().options.elreport === false) return;
  const M = currentModel();
  if (!M.rooms.some((R) => R.checks?.length)) return; // gereksinim atanmamışsa diğer aydınlatma bölümleri yeterli
  reportSection(D, M, ctx.f, ctx);
});

registerReportSource('aydinlatma_uygunluk', {
  label: t('Aydınlatma uygunluk tablosu (AYDRAPOR)'),
  fields: [['room', tc('aydınlatma', 'Mahal')], ['source', t('Kaynak')], ['area', t('Alan m²')], ['Em', 'Em lx'], ['Emin', 'Emin lx'], ['Uo', 'Uo'], ['g2', 'g2'], ['UGR', 'UGR'], ['Ra', 'Ra'], ['LPD', 'LPD W/m²'],
    ['profile', t('Profil')], ['EmCheck', t('Em denetimi')], ['UoCheck', t('Uo denetimi')], ['UGRCheck', t('UGR denetimi')], ['RaCheck', t('Ra denetimi')], ['result', t('Sonuç')], ['resultText', t('Sonuç (metin)')]].map(([key, label]) => ({ key, label })),
  rows: () => complianceRows(currentModel()),
});
registerReportSource('armatur_tipleri', {
  label: t('Armatür tipleri (fotometri)'),
  fields: [['id', t('Kod')], ['name', t('Armatür')], ['file', t('Dosya')], ['count', t('Adet')], ['lampFlux', t('Φ lamba lm')], ['lumFlux', t('Φ armatür lm')], ['watt', 'P W'], ['efficacy', 'η lm/W'], ['cct', 'CCT'], ['ra', 'Ra']].map(([key, label]) => ({ key, label })),
  rows: () => currentModel().types.map(({ _T, warnings, ...rest }) => rest),
});

// ---------------------------------------------------------------- bayat sonuçlar (MESAJLAR)
// Çizime yazılan yazılar (YUZEYHESAP, FOTOMETRİ, UGRNOKTA, DISALAN, ARMYERLES özeti) hesabın yapıldığı ana aittir; armatür, oda ya da
// tip sonradan değişirse listelenir. Denetim her modülün kendi dosyasındadır.

/** Bayat sonuçlar: [{cmd, name, why, uid?}]; why '' : eski sürümün iz taşımayan kaydı, güncelliği bilinemez */
export function staleLight(doc = getHost()?.modelDoc || getHost()?.doc, ext = getHost()?.project?.()?.ext || {}) {
  const out = [];
  if (!doc?.items) return out;
  const say = (cmd, r, uid) => { if (r.stale || r.unverified) out.push({ cmd, name: r.name || '—', why: r.stale || '', uid }); };
  const eski = LC.currentResults(doc, t).filter((r) => r.stale || r.unverified), ana = new Set(eski.map((r) => String(r.uid)));
  for (const r of eski) if (!r.parent || !ana.has(String(r.parent))) say('YUZEYHESAP', r, r.uid);
  for (const [cmd, runs] of [['FOTOMETRI', ext.photometry?.runs?.length ? photRuns(ext.photometry, t) : []], ['UGRNOKTA', ext.ugr?.runs?.length ? ugrRuns(ext.ugr, t) : []]]) for (const r of runs) say(cmd, r);
  for (const [cmd, runs] of [['DISALAN', ext.outdoor?.runs], ['ISIKKIRLILIGI', ext.outdoor?.obtr]]) for (const r of checkedRecords(runs, doc, t)) say(cmd, r, r.src?.uid);
  for (const x of staleLabels(doc)) out.push({ cmd: 'ARMYERLES', ...x });
  return out;
}
const PACK = {
  id: 'aydinlatma-guncel', name: t('Aydınlatma sonuçlarının güncelliği'), version: '1', source: 'lightreport',
  desc: t('Armatür, tip, oda ya da bakım faktörü değiştikten sonra yeniden hesaplanmamış aydınlatma sonuçları ve plandaki özet yazıları'),
  rules: [{
    code: 'AYDG.BAYAT', scope: 'project', severity: 'warning', title: t('Güncel olmayan aydınlatma sonucu'),
    check: (_, ctx) => (ctx?.doc ? staleLight(ctx.doc, ctx.project?.ext || {}).map((x) => ({
      severity: x.why ? 'warning' : 'unchecked', key: `${x.cmd}|${x.uid || x.name}`, refs: { uids: x.uid ? [x.uid] : [] },
      message: x.why ? t('{cmd} — {name}: BAYAT, {why}; çizimdeki yazı ve kayıtlı sonuç eski', x) : t('{cmd} — {name}: güncelliği kontrol edilemedi; eski sürümün kaydı hangi çizimle hesaplandığını taşımıyor', x), fix: t('{cmd} ile yeniden hesaplayın', { cmd: x.cmd }),
    })) : []),
  }],
};
try { if (!getPack(PACK.id)) registerPack(PACK); } catch (err) { console.warn('Aydınlatma güncellik paketi', err); }

// test / iç kullanım
export const _internal = { store, surfaceDefs, drawingLums, emergencyData, vizData, OPT_DEFAULTS };
