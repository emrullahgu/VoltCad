// Kavşak, meydan ve viraj aydınlatması (EN 13201 C / P sınıfları):
//   KAVSAKHESAP (KAVŞAKHESAP, KAVSAK, MEYDANHESAP, VIRAJHESAP, ROADJUNCTION) — seçilen kapalı polyline(lar) çatışma alanı:
//   düzensiz alan ızgarası, çizimdeki bütün direklerle (alan dışındakiler dahil) Ē / Emin / Uo, sınıf denetimi ✓/✗.
//   Sınıf elle (C0…C5, P1…P7) ya da gelen yolların sınıflarından kavşak kuralıyla (TEDAŞ 2022 md. 7(3); doğrulanmalı).
//   Parıltı hesaplanmaz (bkz. src/road/junction.js LUMINANCE_NOTE).
// Hesap kodu: src/road/junction.js (saf). Armatür sahnesi YUZEYHESAP ile aynı kuralla (src/ext/lightcalc.js buildScene).
// Belge: docs/features/road-junction.md
// Kalıcılık: parametreler ve kayıtlı sonuçlar extData('roadjunction') (.vcad). Sınıf sınırları ve TEDAŞ profili
// road-ext biriminin proje verisinden (extData('road').rules / .tedas) okunur; yoksa programla gelen şablonlar kullanılır.
// Çizime yazılan etiketler E-AYD-KAVSAK katmanındaki TEXT nesneleridir (DXF'e olduğu gibi gider).
import { registerCommand, registerAction, registerMenuItem, registerReportSection, registerLightReportPart, getHost, extData } from '../ext-api.js';
import {
  evaluateJunction, loopsFromRings, parseIncoming, junctionRecord, sanitizeRecord, AREA_KINDS, KIND_LABELS, LUMINANCE_NOTE, ASSUME,
} from '../road/junction.js';
import { validateClassRules, validateTedasProfile, DEFAULT_CLASS_RULES, DEFAULT_TEDAS_PROFILE, familyClasses } from '../road/classes.js';
import { EDITIONS } from '../road/model.js';
import { _internal as LC } from './lightcalc.js';
import { t, tn, tOut, numLocale, getOutLang } from '../i18n.js';

export const LAYER = 'E-AYD-KAVSAK';
const KEY = 'roadjunction';
/** Başlangıç değerleri — PROJE KABULÜDÜR (standart değeri değildir) */
const DEFAULTS = { name: '', kind: 'kavsak', method: 'kavsak', cls: '', incoming: '', edition: '2015', spacing: 1.5, yuzTanima: false, useMF: true, values: false, textH: 0.3 };

// ---------------------------------------------------------------- saklama

function store() {
  const s = extData(KEY, { params: {}, runs: [] });
  s.params = s.params && typeof s.params === 'object' ? s.params : {};
  s.runs = Array.isArray(s.runs) ? s.runs.map(sanitizeRecord).filter(Boolean) : [];
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in s.params)) s.params[k] = v;
  return s;
}
const save = () => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } };
const projExt = (k) => { try { return getHost()?.project?.()?.ext?.[k] || null; } catch { return null; } };
/** Etkin EN 13201-2 sınıf sınırları: road-ext proje verisi geçerliyse o, değilse şablon */
export function rulesNow() {
  const j = projExt('road')?.rules;
  if (!j) return DEFAULT_CLASS_RULES;
  const v = validateClassRules(j);
  return v.ok ? v.rules : DEFAULT_CLASS_RULES;
}
/** Etkin TEDAŞ profili (kavşak kuralı) */
export function profileNow() {
  const j = projExt('road')?.tedas;
  if (!j) return DEFAULT_TEDAS_PROFILE;
  const v = validateTedasProfile(j);
  return v.ok ? v.profile : DEFAULT_TEDAS_PROFILE;
}
const numOr = (v, d) => (v !== '' && v != null && Number.isFinite(+v) ? +v : d);
const fx = (v, d = 1) => (v != null && Number.isFinite(+v) ? (+v).toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
const today = () => new Date().toISOString().slice(0, 10);
const ensureLayer = (doc) => { if (!doc.layers.has(LAYER)) doc.addLayer(LAYER, '#ffcc66'); };
const textEnt = (text, x, y, th) => ({ type: 'TEXT', layer: LAYER, colorIndex: 256, text, startPoint: { x, y, z: 0 }, endPoint: { x, y, z: 0 }, textHeight: th, rotation: 0, xScale: 1, halign: 0, valign: 0, styleName: 'Standard' });
const isPoly = (e) => e?.type === 'LWPOLYLINE' || e?.type === 'POLYLINE2D';
const isClosedPoly = (e) => isPoly(e) && (e.flag & 1) && (e.vertices?.length || 0) >= 3;
const photMF = () => { const P = extData('photometry', { params: {} }).params || {}; return numOr(P.MF, 0.8); };
function centroidOf(e) {
  const v = LC.vertsOf(e);
  let x = 0, y = 0;
  for (const p of v) { x += p.x; y += p.y; }
  return [x / v.length, y / v.length];
}
const kindLabel = (k, out = false) => (out ? tOut : t)(KIND_LABELS[k] || KIND_LABELS.kavsak);

// ---------------------------------------------------------------- çekirdek

/**
 * Seçilen kapalı polyline'ların kavşak / meydan / viraj değerlendirmesi (diyalogsuz; testler ve diyalog kullanır).
 * @param {{doc}} ed @param {string[]} ids alan polyline kimlikleri
 * @param {object} [over] parametre üzerine yazmaları (DEFAULTS anahtarları; rules / profile test için;
 *   write: true → çizime yaz + rapora kaydet, tek geri alma adımı)
 * @returns {{rows: {id, e, name, res}[], toM, nLum, MF, warnings, written?: number}}
 */
export function cmdJunction(ed, ids, over = {}) {
  const doc = ed.doc;
  const S = store();
  const P = { ...S.params, ...over };
  const items = (ids || []).map((id) => [id, doc.items.get(id)?.e]).filter(([, e]) => isClosedPoly(e));
  if (!items.length) throw new Error(t('Kavşak / meydan / viraj alanı için kapalı polyline seçin'));
  if (!AREA_KINDS.includes(P.kind)) throw new Error(t('Bilinmeyen alan türü: {kind}', { kind: String(P.kind) }));
  const MF = P.useMF === false ? 1 : photMF();
  if (!(MF > 0 && MF <= 1)) throw new Error(t('Bakım faktörü 0 < MF ≤ 1 olmalı (FOTOMETRİ)'));
  const { scene, R, toM, ignNote } = LC.buildScene(doc, MF);
  const rules = over.rules || rulesNow(), profile = over.profile || profileNow();
  const incoming = Array.isArray(P.incoming) ? P.incoming : parseIncoming(P.incoming);
  const manual = over.cls !== undefined ? over.cls : (P.method === 'elle' ? P.cls : '');
  const warnings = [...(R.issues || []).slice(0, 3)];
  if (ignNote) warnings.push(ignNote);
  const rows = items.map(([id, e], i) => {
    const name = (P.name || kindLabel(P.kind, true)) + (items.length > 1 ? ` ${i + 1}` : '');
    const loops = loopsFromRings([LC.vertsOf(e)], toM);
    const res = evaluateJunction(scene, {
      loops, kind: P.kind, cls: manual || null, incoming, profile, rules,
      edition: EDITIONS.includes(P.edition) ? P.edition : '2015', maxSpacing: numOr(P.spacing, 1.5), yuzTanima: !!P.yuzTanima, keepValues: !!(P.write && P.values),
    });
    return { id, e, name, res };
  });
  const out = { rows, toM, nLum: scene.length, MF, warnings };
  if (P.write) out.written = writeJunction(doc, rows, toM, P, MF);
  return out;
}

function writeJunction(doc, rows, toM, P, MF) {
  const S = store();
  const th = (+P.textH > 0 ? +P.textH : 0.3) / toM;
  const ents = [];
  for (const row of rows) {
    const r = row.res, v = r.values;
    const [cx, cy] = centroidOf(row.e);
    const verdict = r.ok == null ? tOut('Denetim: —') : r.ok ? tOut('{cls}: uygun', { cls: r.cls }) : tOut('{cls}: UYGUN DEĞİL', { cls: r.cls });
    const lines = [
      `${row.name} — ${kindLabel(r.kind, true)} ${r.cls}${r.classSource === 'kavsak' && r.from ? ` (${r.incoming.join(' + ')})` : ''}`,
      `Ē ${fx(v.E_ort ?? v.Ehs_ort, 1)} lx  Emin ${fx(v.E_min ?? v.Ehs_min, 1)} lx  Uo ${fx(v.Uo, 2)}`,
      verdict,
      tOut('Parıltı hesaplanmaz (C / P aydınlık düzeyi değerlendirmesi)'),
    ];
    lines.forEach((tt, k) => ents.push(textEnt(tt, cx, cy - k * th * 1.6, th)));
    if (P.values && r.grid.points) {
      const vals = r.measures.Eh?.byDir?.[0]?.values || r.measures.Ehs?.byDir?.[0]?.values || [];
      const vh = th * 0.6;
      r.grid.points.forEach((p, k) => { if (vals[k] != null) ents.push(textEnt(fx(vals[k], 0), p.x / toM, p.y / toM, vh)); });
    }
  }
  ensureLayer(doc);
  doc.addEntities(t('Kavşak aydınlatması: {v}', { v: rows.map((r) => r.name).join(', ') }), ents);
  try { getHost()?.renderLayers?.(); } catch { /* yok say */ }
  for (const row of rows) {
    const rec = junctionRecord(row.res, { name: row.name, date: today(), MF, centroid: centroidOf(row.e) });
    if (rec) S.runs = S.runs.filter((x) => x.name !== rec.name).concat(rec);
  }
  save();
  return ents.length;
}

// ---------------------------------------------------------------- komut

registerCommand(['KAVSAKHESAP', 'KAVŞAKHESAP', 'KAVSAK', 'KAVŞAK', 'MEYDANHESAP', 'VIRAJHESAP', 'VİRAJHESAP', 'ROADJUNCTION', 'JUNCTIONLIGHT'], 'roadjunction');
registerAction('roadjunction', (ed, app) => {
  if (app?.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const ids = [...(ed.sel || [])].filter((id) => isClosedPoly(ed.doc.items.get(id)?.e));
  if (!ids.length) { app?.message?.(t('Kavşak, meydan ya da viraj alanını kapalı polyline olarak seçip KAVSAKHESAP yazın'), true); return; }
  openDialog(ed, ids);
}, { needsSel: true });
registerMenuItem({ label: t('Kavşak / meydan / viraj aydınlatması — EN 13201 C / P…'), kbd: 'KAVSAKHESAP', run: () => getHost().editor.run('roadjunction') });

function openDialog(ed, ids) {
  const H = getHost(), { h } = H;
  const S = store(), P = S.params;
  if (!P.name) P.name = tOut('Kavşak {v}', { v: S.runs.length + 1 });
  H.openDlg((f, resolve, close) => {
    const out = h('div', { class: 'result' }, tn('{n} alan seçildi. “Hesapla”ya basın.', ids.length));
    const num = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(P[k] ?? ''), ...a, oninput: (e) => { P[k] = e.target.value === '' ? '' : +e.target.value; } });
    const chk = (k) => h('input', { type: 'checkbox', checked: !!P[k], onchange: (e) => { P[k] = e.target.checked; } });
    const sel = (k, opts) => h('select', { onchange: (e) => { P[k] = e.target.value; } }, ...opts.map(([v, l]) => h('option', { value: v, selected: P[k] === v }, l)));
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 280px 1fr' });
    const add = (l, el) => g.append(h('label', {}, l), el);
    const classes = [...familyClasses('C'), ...familyClasses('P')];
    add(t('Ad (rapor)'), h('input', { value: P.name, oninput: (e) => { P.name = e.target.value; } }));
    add(t('Alan türü'), sel('kind', AREA_KINDS.map((k) => [k, kindLabel(k)])));
    add(t('Sınıf seçimi'), sel('method', [['kavsak', t('Gelen yollardan kavşak kuralı (TEDAŞ md. 7(3), doğrulanmalı)')], ['elle', t('Elle C / P sınıfı')]]));
    add(t('Gelen yolların sınıfları (ör. M2, M3)'), h('input', { value: String(P.incoming ?? ''), placeholder: 'M2, M3', oninput: (e) => { P.incoming = e.target.value; } }));
    add(t('Elle sınıf'), sel('cls', [['', '—'], ...classes.map((c) => [c, c])]));
    add(t('Standart baskısı'), sel('edition', [['2015', 'EN 13201:2015'], ['prEN2026', t('prEN 13201:2026 (taslak)')]]));
    add(t('Izgara aralığı en çok [m] (varsayılan 1,5; doğrulanmalı)'), num('spacing', { min: '0.1' }));
    add(t('P sınıfında yüz tanıma (Ev, Esc)'), chk('yuzTanima'));
    add(t('FOTOMETRİ bakım faktörünü uygula (bakım değeri)'), chk('useMF'));
    add(t('Nokta değerlerini çizime yaz'), chk('values'));
    add(t('Yazı yüksekliği [m]'), num('textH', { min: '0', step: '0.05' }));
    const calc = () => {
      try {
        save();
        const r = cmdJunction(ed, ids, {});
        out.replaceChildren(
          h('div', {}, t('{nLum} armatür, MF {MF}', { nLum: r.nLum, MF: fx(r.MF, 2) })),
          h('table', { class: 'tbl', style: 'font-size:12px' },
            h('tr', {}, ...[t('Alan'), t('Sınıf'), 'A m²', t('Nokta'), t('Direk (iç / dış)'), 'Ē lx', 'Emin lx', 'Uo', t('Sonuç')].map((tt) => h('th', {}, tt))),
            ...r.rows.map((row) => {
              const x = row.res, v = x.values;
              return h('tr', {}, h('td', {}, row.name), h('td', {}, x.cls), h('td', {}, fx(x.area, 1)), h('td', {}, String(x.grid.count)),
                h('td', {}, `${x.luminaires.inside} / ${x.luminaires.outside}`), h('td', {}, fx(v.E_ort ?? v.Ehs_ort, 1)), h('td', {}, fx(v.E_min ?? v.Ehs_min, 1)), h('td', {}, fx(v.Uo, 2)),
                h('td', { class: x.ok === false ? 'bad' : '' }, x.ok == null ? '—' : x.ok ? t('✓ uygun') : t('✗ uygun değil')));
            })),
          ...r.rows.flatMap((row) => row.res.check.rows.map((c) => h('div', { class: c.ok === false ? 'bad' : 'muted' }, `${row.name}: ${c.key} ${c.valueText} ${c.dir === 'max' ? '≤' : '≥'} ${c.limitText} ${c.ok == null ? '' : c.ok ? '✓' : '✗'}`))),
          ...[...new Set([...r.warnings, ...r.rows.flatMap((x) => x.res.warnings)])].slice(0, 8).map((w) => h('div', { class: 'bad' }, '⚠ ' + w)));
        return true;
      } catch (err) { out.replaceChildren(h('div', { class: 'bad' }, err.message), ...(err.warnings || []).slice(0, 4).map((w) => h('div', { class: 'muted' }, w))); return false; }
    };
    const write = () => {
      try {
        const r = cmdJunction(ed, ids, { write: true });
        H.toast(tn('Kavşak: {n} alan, {written} nesne {LAYER} katmanına yazıldı; sonuç rapora kaydedildi', r.rows.length, { written: r.written, LAYER }));
        P.name = '';
        save();
        resolve(r); close();
      } catch (err) { out.replaceChildren(h('div', { class: 'bad' }, err.message)); }
    };
    f.append(h('h2', {}, t('Kavşak / meydan / viraj aydınlatması — EN 13201 C / P')), g, out,
      h('p', { class: 'note', style: 'font-weight:600' }, t(LUMINANCE_NOTE)),
      h('p', { class: 'note' }, t(ASSUME)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { save(); resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn', type: 'button', onclick: calc }, t('Hesapla')),
        h('button', { class: 'btn primary', type: 'button', onclick: write }, t('Çizime yaz ve rapora kaydet'))));
  });
}

// ---------------------------------------------------------------- rapor

const fr = (v, d = 1) => (v == null || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d }));
const verdictOut = (ok) => (ok == null ? '—' : ok ? tOut('uygun') : tOut('UYGUN DEĞİL'));

/** Rapor satırları (testler ve iki rapor da kullanır) */
export function reportRows(data = projExt(KEY)) {
  const runs = (Array.isArray(data?.runs) ? data.runs : []).map(sanitizeRecord).filter(Boolean);
  return runs.map((r) => {
    const v = r.values;
    const lim = (k) => r.checks.find((c) => c.key === k)?.limit;
    return [r.name, kindLabel(r.kind, true), `${r.cls}${r.classSource === 'kavsak' && r.incoming.length ? ` (${r.incoming.join('+')})` : ''}`, fr(r.area, 1),
      `${r.nIn ?? '—'} / ${r.nOut ?? '—'}`, fr(v.E_ort ?? v.Ehs_ort, 1), fr(v.E_min ?? v.Ehs_min, 1), fr(v.Uo, 2),
      `${fr(lim('E_ort') ?? lim('Ehs_ort'), 1)} / ${fr(lim('Uo') ?? lim('E_min'), 2)}`, verdictOut(r.ok)];
  });
}
const COLS = () => [{ t: tOut('Alan'), w: 14 }, { t: tOut('Tür'), w: 10 }, { t: tOut('Sınıf'), w: 11 }, { t: 'A m²', w: 8, align: 'right' }, { t: tOut('Direk iç / dış'), w: 9, align: 'right' },
  { t: 'Ē lx', w: 8, align: 'right' }, { t: 'Emin lx', w: 8, align: 'right' }, { t: 'Uo', w: 6, align: 'right' }, { t: tOut('Sınır Ē / Uo'), w: 12, align: 'right' }, { t: tOut('Sonuç'), w: 11 }];

function renderReport(D, { pt = 7.5, assumptions = true } = {}) {
  const rows = reportRows();
  if (!rows.length) return;
  const rules = rulesNow();
  D.heading(tOut('Kavşak, meydan ve viraj aydınlatması — EN 13201 C / P sınıfları'), 2);
  D.para(tOut(LUMINANCE_NOTE), 9);
  if (!rules.verified) D.para(tOut('Sınıf sınırları tablosu doğrulanmamıştır; sınırı girilmemiş ölçütler “–” gösterir.'), 9);
  D.table(COLS(), rows, { pt });
  if (assumptions) D.para(tOut('Kabuller: {text}', { text: tOut(ASSUME) }), 8.5, { color: '0.3 0.3 0.35' });
}
const hasData = () => !!projExt(KEY)?.runs?.length;

// Elektrik hesap raporu "Ek hesaplar"
registerReportSection((D) => { if (hasData()) renderReport(D); });

// AYDRAPOR katkısı: kabuller + (veri varsa) ayrı sayfa
registerLightReportPart({
  key: 'roadjunction', label: t('Kavşak / meydan / viraj (EN 13201 C / P)'),
  assume: () => (hasData() ? [tOut(LUMINANCE_NOTE), tOut(ASSUME)] : []),
  get render() { return hasData() ? (D) => renderReport(D, { assumptions: false }) : undefined; },
});

// test / iç kullanım
export const _internal = { store, DEFAULTS, renderReport, hasData };
