// FOTOMETRİ: EULUMDAT (.ldt) / IES LM-63 (.ies) ışık dağılımlarıyla 3B doğrudan bileşen aydınlık düzeyi ızgarası
// (çoklu armatür tipi, armatür başına montaj yüksekliği / eğim / yanal eğim), ölçü türü Eh / Ev / Ez / Esz / Ehs,
// Emin / Eort / Emax / U0 / g2, çizime ızgara değerleri ve eş aydınlık eğrileri, Hesap sekmesinde tek nokta kontrolü,
// elektrik hesap raporunda "Ek hesaplar" bölümü. ARMATURTIPI: seçili armatürlere tip / yükseklik / eğim atama.
// Hesap kodu: src/light/illum.js (çekirdek), src/light/phfile.js (dosya, TILT, tip B → C, saklama), src/photometry.js.
import { flatToWorld } from '../geometry.js';
import { registerCommand, registerAction, registerTool, registerMenuItem, registerCalc, registerReportSection, registerXdataField, getHost, extData, mfAssist } from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { gridField, isolines, niceLevels, parseLevels, photometryEntities, luminairesFromInserts, luminousFlux, ringArea, SYMMETRY_LABELS, fmtLux } from '../photometry.js';
import { prepareInstance, prepareScene, contribution, measureSpec, evalGrid, gridStats, resolveInstances, lampSets, lampSetFlux, lampSetScale, lampSetWarnings, sanitizeOverride, MEASURE_LABELS } from '../light/illum.js';
import { parsePhotometryEx, addFile, pruneFiles, typesFromLibrary } from '../light/phfile.js';
import { symbolInfo } from '../electrical.js';
import { bulgePts, rotate } from '../geometry.js';
import { linePath } from '../editor.js';
import { transformEntity } from '../document.js';
import { ARRAY_BLOCK_RE } from '../arrays.js';
import { publishLightResult } from '../ext-api.js'; // d2y/lightviz: sahte renk / izolüks / fotometrik katı
import { t, tOut, tn, N_, numLocale, getLang, getOutLang, parseNum, fmtNumOut } from '../i18n.js';
import { sayi, alanDenetimi } from '../karar.js';
import { blockText } from '../symtext.js';
import { axisWarning } from '../light/axischeck.js';
import { runSource, runFingerprint, runInstances, checkRun, runNotes } from '../light/runfp.js';
import { dropEmergency, droppedNote } from '../light/emergonly.js';
import { ensureUid } from '../uid.js';
import { isLegend, legendNote } from '../diagsym.js';
import { freeName, replacedNote, resultKey, writeResults } from '../written.js';
import { autoNameOut, todayIso, pctUi } from '../i18nout.js';

const LAYER = 'E-AYD-HESAP';
const KEY = 'photometry';
/** Başlangıç değerleri — PROJE KABULÜDÜR (standart değeri değildir), kullanıcı projeye göre değiştirir */
const DEFAULTS = { Hm: 2.8, wp: 0.85, MF: 0.8, spacing: 0.5, c0: 0, phi: '', values: true, textH: 0.1, contours: false, levels: '', name: '', measure: 'Eh', az: 0, useElev: true, defType: '' };
const CALC_DEFAULTS = { src: 'file', I: 1000, h: 2, dx: 0, dy: 0, MF: 0.8, phi: '', type: '', tilt: 0, roll: 0, az: 0 };
const MEASURES = ['Eh', 'Ev', 'Ez', 'Esz', 'Ehs'];
const ASSUME = N_('Yalnız doğrudan bileşen hesaplanır; tavan/duvar/zemin yansımaları (dolaylı bileşen) dahil değildir — engel/gölge yoksa sonuç gerçek aydınlık düzeyinin altında kalır. Armatür nokta kaynak kabul edilir; ışık yayan alan boyutu biliniyorsa hesap noktası 5 × boyuttan yakınsa kaynak alt kaynaklara bölünür. Engeller/gölgelenme dikkate alınmaz. C0 yönü armatür bloğunun yerel +X ekseninin çizimdeki yönüdür (eklemenin dönüş açısı); C açısı planda saat yönünün tersine artar (aynalı eklemede saat yönünde). Eğim > 0 ışık eksenini C0 yönüne, yanal eğim > 0 C90 yönüne kaldırır. Asimetrik armatürde C0 ve dönüş yönü üreticinin fotometri belgesiyle doğrulanmalıdır. Montaj yüksekliği armatür başına: ARMATURTIPI değeri → MONTAJ_Z özniteliği → blok eşlemesi → ekleme Z yükseltisi → tip varsayılanı → genel değer. Varsayılan değerler (montaj yüksekliği 2,8 m, çalışma düzlemi 0,85 m, MF 0,80, ızgara 0,5 m) proje kabulüdür. MF (CIE 97:2005: MF = LLMF·LSF·LMF·RSMF) proje koşullarına göre girilmelidir.');

let pending = null; // { ids: seçilen armatür/blok eklemeleri, ring, nLum, breakdown, names }

/** Proje verisi (aynı nesneler korunur; eksik alanlar başlangıç değerleriyle doldurulur; eski tek dosya kaydı tipe taşınır) */
function store() {
  const s = extData(KEY, { params: {}, runs: [], calc: {} });
  s.params = s.params || {}; s.calc = s.calc || {}; s.runs = s.runs || [];
  s.files = s.files || {}; s.types = s.types || []; s.blockMap = s.blockMap || {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in s.params)) s.params[k] = v;
  for (const [k, v] of Object.entries(CALC_DEFAULTS)) if (!(k in s.calc)) s.calc[k] = v;
  // Dalga 1 projeleri: tek fotometri dosyası (s.lum) → tip "A"
  if (s.lum?.text && !s.types.length) {
    try {
      parsePhotometryEx(s.lum.text, s.lum.name);
      const hash = addFile(s, s.lum.name, s.lum.text);
      s.types.push(newTypeRec('A', hash, s.params.phi));
      delete s.lum;
    } catch { /* bozuk eski kayıt: dokunulmaz */ }
  }
  return s;
}
registerExtBlank(KEY, store);
const save = () => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } };
const newTypeRec = (id, hash, phi = '') => ({ id, hash, phi: phi ?? '', lampSet: 0, Hm: '', c0: 0, emitL: '', emitW: '' });

/** Kayıtlı tipler (fotometri ayrıştırılmış) */
function library() { return typesFromLibrary(store()); }
function nextTypeId(s) {
  const used = new Set(s.types.map((tt) => String(tt.id).toUpperCase()));
  for (let n = 0; n < 1000; n++) {
    const id = n < 26 ? String.fromCharCode(65 + n) : `T${n - 25}`;
    if (!used.has(id)) return id;
  }
  return `T${Date.now()}`;
}
function decode(buf) {
  const u8 = new Uint8Array(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { return new TextDecoder('windows-1252').decode(u8); }
}
/** Dosya metnini ayrıştırıp yeni armatür tipi olarak ekler (hata: istisna) */
function addTypeFromText(name, text) {
  parsePhotometryEx(text, name);
  const s = store();
  const hash = addFile(s, name, text);
  const rec = newTypeRec(nextTypeId(s), hash);
  s.types.push(rec);
  if (!s.calc.type) s.calc.type = rec.id;
  save();
  return rec;
}
/** Dosya seçici: masaüstünde desktop.openFile, tarayıcıda gizli <input type=file>; her dosya yeni tip olur */
function fileButton(id, onLoaded, label = t('Armatür tipi ekle — fotometri dosyası (.ldt / .ies)…')) {
  const H = getHost();
  const input = H.h('input', { type: 'file', id, multiple: true, accept: '.ldt,.LDT,.ies,.IES', style: 'display:none', onchange: async () => {
    for (const f of [...(input.files || [])]) {
      try { addTypeFromText(f.name, decode(await f.arrayBuffer())); } catch (err) { H.toast(`${f.name}: ${err.message}`, true); }
    }
    input.value = '';
    onLoaded();
  } });
  const btn = H.h('button', { class: 'btn small', type: 'button', onclick: async () => {
    const desk = window.desktop;
    if (desk?.openFile) {
      const f = await desk.openFile([{ name: t('Fotometri (EULUMDAT / IES)'), extensions: ['ldt', 'ies'] }]);
      if (!f) return;
      try { addTypeFromText(f.name, decode(f.data)); onLoaded(); } catch (err) { H.toast(`${f.name}: ${err.message}`, true); }
      return;
    }
    input.click();
  } }, label);
  return H.h('span', {}, btn, input);
}

/** Tek tipin fotometri bilgisi */
export function typeInfo(T) {
  const H = getHost(), { h, fmt } = H;
  const ph = T.ph, i = ph.info;
  const fl = lampSetFlux(ph, T.lampSet), k = lampSetScale(ph, T.lampSet ?? 0) * (T.fluxScale ?? 1); // şiddetler 1. sete göredir; seçili set ve kullanıcı Φ ölçeği (rapordaki typeRecord ile aynı)
  const rows = [
    h('div', {}, h('b', {}, `${T.id} — ${ph.format}: ${i.lumName || '—'}`), ` (${T.file})`),
    h('div', {}, t('{v} · {n} C düzlemi × {n2} γ açısı · Imax {Imax} cd{v2}{v3}', { v: SYMMETRY_LABELS[ph.sym], n: ph.planes.length, n2: ph.gAngles.length, Imax: fmt(ph.Imax * k, 0), v2: i.converted ? t(' · {converted} çevrildi', { converted: i.converted }) : '', v3: ph.tilt ? ` · TILT ${i.tilt}` : '' })),
    h('div', {}, ph.absolute ? t('Mutlak fotometri (IES lamba akısı −1): ışık şiddetleri dosyadaki gibi kullanılır.')
      : t('Lamba akısı Φ = {flux} lm{v}{v2}', { flux: fmt(fl.flux, 0), v: T.fluxScale !== 1 ? t(' (kullanıcı Φ ile ölçek {fluxScale})', { fluxScale: fmt(T.fluxScale, 4) }) : '', v2: ph.format === 'EULUMDAT' ? ` · LORL ${pctUi(fmt(i.LORL, 1))}` : '' })),
    h('div', {}, t('Dağılımdan armatür akısı ≈ {v} lm{v2}{v3}', { v: fmt((T._flux ??= luminousFlux(ph)) * k, 0), v2: fl.watt ? t(' · güç {watt} W', { watt: fmt(fl.watt, 1) }) : '', v3: T.emitL || T.emitW ? t(' · ışık yayan alan {emitL} × {emitW} m', { emitL: fmt(T.emitL, 3), emitW: fmt(T.emitW, 3) }) : '' })),
  ];
  for (const w of lampSetWarnings(ph, T.lampSet)) rows.push(h('div', { class: 'bad' }, '⚠ ' + w));
  if (ph.sym !== 'rot' && T.emitW > 1.5 * T.emitL && !(+T.c0)) rows.push(h('div', { class: 'bad' }, '⚠ ' + t('Armatür boyu C90–C270 doğrultusunda. Çizim sembolünün uzun kenarı yerel X ekseninde ise (ör. Lineer sembolü) tip tablosunda C0 ofsetine 90 girin; yoksa dağılım 90° dönük hesaplanır.')));
  return h('div', { class: 'result', style: 'margin:4px 0' }, ...rows);
}

/** ARMATURTIPI ile armatürlere atanmış tip kodunu (e._illum.t) yeni koda taşır (model çizimi; tek geri alma adımı) */
function renameTypeRefs(oldId, newId) {
  const H = getHost(), doc = H.modelDoc || H.doc;
  if (!doc?.items) return 0;
  const U = (x) => String(x ?? '').trim().toLocaleUpperCase('tr-TR');
  const ids = [];
  for (const [id, it] of doc.items) if (it?.e?.type === 'INSERT' && it.e._illum?.t != null && U(it.e._illum.t) === U(oldId)) ids.push(id);
  if (ids.length) doc.modifyIds(t('Armatür tipi kodu {oldId} → {newId} ({n})', { oldId, newId, n: ids.length }), ids, (e) => { e._illum = { ...e._illum, t: newId }; });
  return ids.length;
}

/** Tip tablosu (düzenlenebilir): kod, Φ, lamba seti, varsayılan yükseklik, C0 ofseti, ışık yayan alan, sil */
function typesEditor(onChange) {
  const H = getHost(), { h } = H;
  const box = h('div', {});
  const render = () => {
    const S = store();
    const { types, errors } = library();
    const byId = new Map(types.map((tt) => [tt.id, tt]));
    const rows = S.types.map((rec, idx) => {
      const T = byId.get(String(rec.id));
      const inp = (k, a = {}) => h('input', { value: String(rec[k] ?? ''), style: 'width:70px', ...a, onchange: (e) => {
        let v = e.target.value.trim();
        if (k === 'id') {
          if (!v) { e.target.value = rec.id; return; }
          if (S.types.some((x, j) => j !== idx && String(x.id).toUpperCase() === v.toUpperCase())) { H.toast(t('"{v}" kodu kullanılıyor', { v }), true); e.target.value = rec.id; return; }
          const old = rec.id;
          for (const m of Object.values(S.blockMap)) if (m?.type === old) m.type = v;
          if (S.params.defType === old) S.params.defType = v;
          if (S.calc.type === old) S.calc.type = v;
          renameTypeRefs(old, v);
        } else if (v !== '') { v = parseNum(v); if (!Number.isFinite(v)) { e.target.value = String(rec[k] ?? ''); return; } }
        rec[k] = v; save(); render(); onChange?.();
      } });
      const sets = T ? lampSets(T.ph) : [];
      const setSel = sets.length > 1 ? h('select', { onchange: (e) => { rec.lampSet = e.target.value === 'sum' ? 'sum' : +e.target.value; save(); render(); onChange?.(); } },
        ...sets.map((x) => h('option', { value: String(x.i), selected: String(rec.lampSet ?? 0) === String(x.i) }, `${x.i + 1}. set ${x.flux} lm`)),
        h('option', { value: 'sum', selected: rec.lampSet === 'sum' }, t('tüm setler'))) : h('span', { class: 'muted' }, '—');
      return h('tr', {},
        h('td', {}, inp('id', { style: 'width:44px' })),
        h('td', {}, T ? `${T.ph.info?.lumName || '—'} (${T.file})` : h('span', { class: 'bad' }, t('dosya okunamadı'))),
        h('td', {}, inp('phi', { placeholder: T && !T.ph.absolute ? String(Math.round(lampSetFlux(T.ph, rec.lampSet).flux || 0)) : t('mutlak'), disabled: !!T?.ph.absolute })),
        h('td', {}, setSel),
        h('td', {}, inp('Hm', { placeholder: t('genel') })),
        h('td', {}, inp('c0', { style: 'width:50px' })),
        h('td', {}, inp('emitL', { style: 'width:50px', placeholder: T ? String(+(T.emitL || 0).toFixed(3)) : '' }), ' × ', inp('emitW', { style: 'width:50px', placeholder: T ? String(+(T.emitW || 0).toFixed(3)) : '' })),
        h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: () => {
          S.types.splice(idx, 1); pruneFiles(S); save(); render(); onChange?.();
        } }, t('Sil'))));
    });
    const sel = h('select', { onchange: (e) => { S.params.defType = e.target.value; save(); onChange?.(); } },
      h('option', { value: '', selected: !S.params.defType }, types.length === 1 ? t('(tek tip: {v})', { v: types[0].id }) : t('(yok — tipsiz armatür hata verir)')),
      ...types.map((tt) => h('option', { value: tt.id, selected: S.params.defType === tt.id }, tt.id)));
    box.replaceChildren(
      h('h3', {}, t('Armatür tipleri')),
      h('div', { class: 'row', style: 'flex-wrap:wrap' }, fileButton(`phFile${Math.random().toString(36).slice(2, 7)}`, () => { render(); onChange?.(); })),
      S.types.length ? h('table', { class: 'tbl', style: 'font-size:12px' },
        h('tr', {}, ...[t('Kod'), t('Armatür (dosya)'), 'Φ lm', t('Lamba seti'), 'Hm m', 'C0 °', t('Işık yayan alan m (C0 × C90)'), ''].map((tt) => h('th', {}, tt))), ...rows)
        : h('div', { class: 'muted' }, t('Henüz armatür tipi yok — fotometri dosyası yükleyin. Her dosya bir tiptir (aynı içerik projede bir kez, sıkıştırılmış saklanır).')),
      h('div', { class: 'row' }, h('label', {}, t('Varsayılan tip ')), sel),
      ...errors.map((e) => h('div', { class: 'bad' }, '⚠ ' + e)),
      ...types.map((tt) => typeInfo(tt)));
  };
  render();
  return box;
}

const isClosedPoly = (e) => (e?.type === 'LWPOLYLINE' || e?.type === 'POLYLINE2D') && (e.flag & 1) && (e.vertices?.length || 0) >= 3;
/** Kapalı polyline köşeleri (dünya); OCS Z = −1 (aynalı) polyline'da x işareti çevrilir */
function ringOf(e) {
  const r = bulgePts(e.vertices, true);
  return flatToWorld(e, r);
}
const isLumSymbol = (name) => symbolInfo(name)?.cat === 'aydinlatma';
/** Blok (iç içe) VoltCAD aydınlatma sembolü içeriyor mu */
function hasLumSymbol(blocks, name, depth = 0, seen = new Set()) {
  if (depth > 8 || seen.has(name)) return false;
  seen.add(name);
  return !!blocks?.get(name)?.entities?.some((e) => e?.type === 'INSERT' && e.name && (isLumSymbol(e.name) || hasLumSymbol(blocks, e.name, depth + 1, seen)));
}
/**
 * Ekleme türü: 'leaf' armatür, 'container' içi açılacak blok, null armatür değil.
 * VoltCAD aydınlatma sembolü → armatür; diğer VoltCAD sembolleri ve VoltCAD'in kendi blokları (VC_*, ör. antet) → değil;
 * ilişkili dizi (VC_ARRAY_n) ve içinde VoltCAD aydınlatma sembolü bulunan bloklar → içi açılır; diğer (VoltCAD dışı) bloklar → armatür.
 */
function lumKind(e, blocks) {
  if (e?.type !== 'INSERT' || !e.name || e.name.startsWith('*')) return null;
  const cat = symbolInfo(e.name)?.cat;
  if (cat) return cat === 'aydinlatma' ? 'leaf' : null;
  if (ARRAY_BLOCK_RE.test(e.name)) return 'container';
  if (/^VC_/i.test(e.name)) return null;
  if (isLegend(e, blocks)) return null;
  return hasLumSymbol(blocks, e.name) ? 'container' : 'leaf';
}
const lumsOf = (ents, blocks, c0 = 0) => luminairesFromInserts(ents, c0, { blocks, classify: (e) => lumKind(e, blocks) });
/** Koşu parmak izinin çizim bağlamı (src/light/runfp.js) */
function runCtx(S = store(), doc = getHost().modelDoc || getHost().doc) {
  const H = getHost(), blockMap = S.blockMap || {};
  return { doc, blockMap, types: typesFromLibrary(S).types, toM: H.unitMm() / 1000, classify: (e) => lumKind(e, doc.blocks), ringOf: (e) => (isClosedPoly(e) ? ringOf(e) : null),
    isLum: (e) => isLumSymbol(e.name) || hasLumSymbol(doc.blocks, e.name) || !!sanitizeOverride(e._illum)?.t || !!blockMap[e.name]?.type };
}
/** Kayıtlı koşular + stale / unverified: çizim, tip kitaplığı ya da alan hesaptan sonra değişmişse sonuç bayattır */
export function currentRuns(S = store(), tr = tOut) {
  let ctx = null;
  return (S.runs || []).map((r) => checkRun(r, () => (ctx ||= runCtx(S)), tr));
}
/**
 * Başka kayıtların (LPD, ARMYERLES özet yazısı) aynı parmak iziyle saklanan kaynağı: runSource + fp.
 * @param {string[]} ids armatürler @param {number[]|null} ring çizim biriminde alan @returns {object|null} null: armatür yok
 */
export function lightSrc(P, ids, ring, ringUid = null, doc = getHost().doc) {
  const C = runCtx(store(), doc), ents = ids.map((id) => doc.items.get(id)?.e).filter((e) => lumKind(e, doc.blocks));
  if (!ents.length) return null;
  ents.forEach(ensureUid);
  const src = runSource({ ents, ring, ringUid, params: P, toM: C.toM });
  return { ...src, fp: runFingerprint(src, C) };
}
/** Kaynak bayat mı: '' (güncel ya da kaynağı saklanmamış eski kayıt) | neden. tr: tOut (rapor) ya da t (pencere); areaOnly: armatürlerin ışık verisine bakılmaz */
export function lightStale(src, doc = getHost()?.modelDoc || getHost()?.doc, tr = tOut, areaOnly = false) {
  return src?.fp && doc?.items ? checkRun({ src, fp: src.fp, areaOnly }, () => runCtx(store(), doc), tr).stale || '' : '';
}
/** Kaynaktaki armatürlerin şimdiki örnekleri (LPD gücü için) */
export const lightSrcNow = (src, doc = getHost()?.modelDoc || getHost()?.doc) => runInstances(src, runCtx(store(), doc));
const blockLabel = (n) => blockText(n);
/** "LED panel armatür ×4, ARM60 ×2" */
function lumBreakdown(lums) {
  const by = new Map();
  for (const l of lums) by.set(l.name, (by.get(l.name) || 0) + 1);
  return [...by].map(([n, k]) => `${blockLabel(n)} ×${k}`).join(', ');
}

// ---------- Komut ----------
registerCommand(['FOTOMETRI', 'FOTOMETRİ', 'PHOTOMETRY'], 'photometry');
registerAction('photometry', (ed, app) => {
  if (app.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const items = [...ed.sel].map((id) => [id, ed.doc.items.get(id)?.e]).filter(([, e]) => e);
  const { ids, dropped } = dropEmergency(items.filter(([, e]) => lumKind(e, ed.doc.blocks)).map(([id]) => id), ed.doc);
  const leg = legendNote(ed.doc, ed.sel);
  if (dropped || leg) app.message([dropped && droppedNote(dropped), leg].filter(Boolean).join(' '));
  const lums = lumsOf(ids.map((id) => ed.doc.items.get(id).e), ed.doc.blocks);
  if (!lums.length) { app.message(t('Seçimde armatür yok — aydınlatma sembollerini/bloklarını (isteğe bağlı olarak alanı veren kapalı polyline ile) seçip FOTOMETRİ yazın'), true); return; }
  // seçimde birden çok kapalı polyline varsa en büyük alanlısı hesap alanıdır
  const [ring, ringUid] = items.filter(([, e]) => isClosedPoly(e)).map(([, e]) => [ringOf(e), ensureUid(e)]).sort((a, b) => ringArea(b[0]) - ringArea(a[0]))[0] || [null, null];
  const names = new Map();
  for (const l of lums) names.set(l.name, (names.get(l.name) || 0) + 1);
  pending = { ids, ring, ringUid, nLum: lums.length, breakdown: lumBreakdown(lums), names };
  if (pending.ring) openDialog();
  else ed.run('photometry_area');
}, { needsSel: true });

registerTool('photometry_area', (ed) => {
  const tt = {
    prompt: t('FOTOMETRİ — Hesap alanı: kapalı polyline’a tıklayın veya dikdörtgenin ilk köşesini seçin (Enter: iptal)'),
    pts: [],
    base: () => tt.pts[0],
    onPoint(p) {
      if (!pending) { ed.finishTool(t('Önce armatürleri seçip FOTOMETRİ komutunu çalıştırın')); return; }
      if (!tt.pts.length) {
        const id = ed.hitTest(p[0], p[1], ed.tol(4), (it) => isClosedPoly(it.e));
        if (id != null) { const e = ed.doc.items.get(id).e; pending.ring = ringOf(e); pending.ringUid = ensureUid(e); ed.finishTool(); openDialog(); return; }
        tt.pts.push(p); ed.setPrompt(t('FOTOMETRİ — Dikdörtgen alanın karşı köşesi'));
        return;
      }
      const [a] = tt.pts;
      const ua = ed.toU(a), up = ed.toU(p);
      if (Math.abs(up[0] - ua[0]) < 1e-9 || Math.abs(up[1] - ua[1]) < 1e-9) { ed.app.message(t('Alan sıfır — karşı köşeyi farklı seçin'), true); return; }
      pending.ring = tt.corners(a, p).flat(); pending.ringUid = null;
      ed.finishTool(); openDialog();
    },
    /** UCS eksenlerine hizalı köşeler (DİKDÖRTGEN komutu gibi) */
    corners(a, p) { const ua = ed.toU(a), up = ed.toU(p); return [[ua[0], ua[1]], [up[0], ua[1]], [up[0], up[1]], [ua[0], up[1]]].map((u) => ed.toW(u)); },
    finish() { ed.finishTool(t('Fotometri iptal edildi')); },
    preview(ctx, r, c) { if (tt.pts.length) { const q = tt.corners(tt.pts[0], c); linePath(ctx, r, [...q, q[0]]); } },
  };
  return tt;
});

registerMenuItem({ label: t('Fotometrik hesap — EULUMDAT / IES (3B, çoklu tip)…'), kbd: 'FOTOMETRI', run: () => getHost().editor.run('photometry') });

// ---------- Hesap ----------
const fmtRange = (a, b, fmt) => (Math.abs(a - b) < 1e-9 ? fmt(a, 2) : `${fmt(a, 2)}–${fmt(b, 2)}`);
function compute(P, ring, ids) {
  const H = getHost();
  const S = store();
  const { types, errors } = typesFromLibrary(S);
  if (!types.length) throw new Error(errors[0] || t('Önce en az bir armatür tipi (fotometri dosyası .ldt / .ies) yükleyin'));
  const toM = H.unitMm() / 1000;
  if (!(toM > 0)) throw new Error(t('Çizim birimi tanımsız'));
  const blocks = H.doc.blocks;
  const ents = ids.map((id) => H.doc.items.get(id)?.e).filter((e) => lumKind(e, blocks));
  let lums = lumsOf(ents, blocks, +P.c0 || 0);
  if (!lums.length) throw new Error(t('Seçilen armatürler çizimde bulunamadı'));
  const wp = sayi(P.wp), MF = +P.MF, sp = +P.spacing; // boş alan 0 m (döşeme) sayılmaz
  const bad = alanDenetimi([[P.c0, t('C0 açı ofseti [°] (tüm armatürler)'), -3600, 3600], [P.Hm, t('Genel montaj yüksekliği (döşemeden) [m] — proje kabulü'), -100, 1000, { bos: true }], [P.wp, t('Çalışma düzlemi yüksekliği [m] — proje kabulü'), -100, 1000, { bos: true }], ...(P.measure && P.measure !== 'Eh' ? [[P.az, t('Ev / Esz yüz yönü [°] (UCS X ekseninden, saat yönü tersine)'), -3600, 3600]] : [])]);
  if (bad.length) throw new Error(bad.join('; '));
  if (wp == null) throw new Error(t('Çalışma düzlemi yüksekliği geçersiz'));
  if (!(MF > 0 && MF <= 1)) throw new Error(t('Bakım faktörü 0 < MF ≤ 1 olmalı'));
  if (!(sp > 0)) throw new Error(t('Izgara aralığı > 0 olmalı'));
  // UCS döndürülmüşse ızgara UCS eksenlerine hizalanır: hesap −a döndürülmüş çerçevede yapılır, çizim nesneleri +a ile geri döndürülür
  const ua = H.editor?.ucs?.a || 0;
  let ringL = ring;
  if (ua) {
    const c = Math.cos(-ua), s = Math.sin(-ua);
    const rp = (x, y) => [x * c - y * s, x * s + y * c];
    ringL = [];
    for (let i = 0; i < ring.length; i += 2) ringL.push(...rp(ring[i], ring[i + 1]));
    lums = lums.map((l) => { const [x, y] = rp(l.x, l.y); return { ...l, x, y, a0: l.a0 - ua }; });
  }
  const R = resolveInstances(lums, { types, blockMap: S.blockMap, defaultType: P.defType, Hm: sayi(P.Hm) ?? NaN, toM, useElev: !!P.useElev });
  if (!R.instances.length) throw new Error(R.issues[0] || t('Armatür çözülemedi'));
  const scene = prepareScene(R.instances, types, { MF });
  const m = measureSpec(P.measure || 'Eh', { az: +P.az || 0 });
  const field = evalGrid(gridField(ringL, sp / toM, { maxNodes: 100000 }), scene, { toM, z: wp, measure: m });
  const st = gridStats(field);
  const res = { field, ...st, areaM2: ringArea(ringL) * toM * toM };
  let zMin = Infinity, zMax = -Infinity, below = 0;
  for (const i of R.instances) { zMin = Math.min(zMin, i.z); zMax = Math.max(zMax, i.z); if (i.z <= wp) below++; }
  const used = types.filter((tt) => R.byType.has(tt.id)).map((tt) => ({ id: tt.id, name: tt.ph.info?.lumName || '', file: tt.file, n: R.byType.get(tt.id), phi: tt.ph.absolute ? null : lampSetFlux(tt.ph, tt.lampSet).flux * tt.fluxScale }));
  const axis = axisWarning(lums, R.instances, blocks, +P.c0 || 0);
  return { axis, res, opts: { ring: ringL, scene, m, toM, wp, spacing: sp / toM }, R, used, zMin, zMax, below, ua, skipped: lums.length - R.instances.length };
}

/** Seçimdeki blok adları için tip ve yükseklik eşlemesi (proje verisi blockMap) */
function blockMapEditor(names, onChange) {
  const H = getHost(), { h } = H;
  const box = h('div', {});
  const render = () => {
    const S = store();
    const { types } = library();
    const rows = [...names].map(([n, k]) => {
      const m = S.blockMap[n] || {};
      const set = (key, v) => { const cur = S.blockMap[n] || {}; if (v === '' || v == null) delete cur[key]; else cur[key] = v; if (Object.keys(cur).length) S.blockMap[n] = cur; else delete S.blockMap[n]; save(); onChange?.(); };
      return h('tr', {},
        h('td', {}, `${blockLabel(n)} ×${k}`),
        h('td', {}, h('select', { onchange: (e) => set('type', e.target.value) },
          h('option', { value: '', selected: !m.type }, t('(öznitelik / varsayılan)')), ...types.map((tt) => h('option', { value: tt.id, selected: m.type === tt.id }, `${tt.id} — ${tt.ph.info?.lumName || tt.file}`)))),
        h('td', {}, h('input', { type: 'number', step: 'any', style: 'width:70px', value: m.z ?? '', placeholder: t('tip / genel'), onchange: (e) => set('z', e.target.value === '' ? '' : +e.target.value) })));
    });
    box.replaceChildren(h('h3', {}, t('Seçimdeki armatürler (blok adına göre)')),
      h('table', { class: 'tbl', style: 'font-size:12px' }, h('tr', {}, h('th', {}, t('Blok')), h('th', {}, t('Tip')), h('th', {}, t('Montaj Z [m]'))), ...rows),
      h('div', { class: 'muted' }, t('Armatür başına farklı tip/yükseklik/eğim için ARMATURTIPI komutu ya da ARMATUR_TIPI / MONTAJ_Z / EGIM öznitelikleri kullanılır (blok eşlemesinden önce gelir).')));
  };
  render();
  return { box, render };
}

function openDialog() {
  const H = getHost(), { h, fmt } = H;
  const S = store(), P = S.params;
  const ring = pending.ring, ringUid = pending.ringUid, ids = pending.ids, nLum = pending.nLum, breakdown = pending.breakdown;
  if (!P.name) P.name = freeName(S.runs, (v) => tOut('Alan {v}', { v }));
  let last = null;
  H.openDlg((f, resolve, close) => {
    const out = h('div', { class: 'result' }, t('{nLum} armatür seçildi ({breakdown}). Armatür tiplerini yükleyip “Hesapla”ya basın.', { nLum, breakdown }));
    const bm = blockMapEditor(pending.names, () => { last = null; });
    const types = typesEditor(() => { last = null; bm.render(); });
    const num = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(P[k]), ...a, oninput: (e) => { P[k] = e.target.value === '' ? '' : +e.target.value; last = null; } });
    const chk = (k) => h('input', { type: 'checkbox', checked: !!P[k], onchange: (e) => { P[k] = e.target.checked; last = null; } });
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 260px 1fr' });
    const add = (l, el) => g.append(h('label', {}, l), el);
    add(t('Mahal / alan adı (rapor)'), h('input', { value: P.name, oninput: (e) => { P.name = e.target.value; } }));
    add(t('C0 açı ofseti [°] (tüm armatürler)'), num('c0'));
    add(t('Genel montaj yüksekliği (döşemeden) [m] — proje kabulü'), num('Hm', { min: '0' }));
    add(t('Ekleme Z yükseltisini montaj yüksekliği say'), chk('useElev'));
    add(t('Çalışma düzlemi yüksekliği [m] — proje kabulü'), num('wp', { min: '0' }));
    add(t('Bakım faktörü MF — proje kabulü'), mfAssist(num('MF', { min: '0', max: '1', step: '0.01' }), { source: 'FOTOMETRI', ring, toM: H.unitMm() / 1000, hm: () => +P.Hm - +P.wp }, (v) => { P.MF = v; last = null; }));
    add(t('Izgara aralığı [m] — proje kabulü'), num('spacing', { min: '0', step: '0.05' }));
    add(t('Ölçü türü'), h('select', { onchange: (e) => { P.measure = e.target.value; last = null; } }, ...MEASURES.map((k) => h('option', { value: k, selected: P.measure === k }, MEASURE_LABELS[k]))));
    add(t('Ev / Esz yüz yönü [°] (UCS X ekseninden, saat yönü tersine)'), num('az'));
    add(t('Izgara değerlerini çizime yaz'), chk('values'));
    add(t('Yazı yüksekliği [m]'), num('textH', { min: '0', step: '0.01' }));
    add(t('Eş aydınlık eğrileri çiz'), chk('contours'));
    add(t('Eğri düzeyleri [lx] (boş: otomatik)'), h('input', { value: P.levels, placeholder: t('ör. 100; 200; 300; 500'), oninput: (e) => { P.levels = e.target.value; } }));
    const calc = () => {
      try {
        save();
        last = compute(P, ring, ids);
        last.src = lightSrc(P, ids, ring, ringUid);
        const r = last.res, m = last.opts.m;
        publishLightResult({ source: 'FOTOMETRI', name: P.name, field: r.field, stats: r, toM: last.opts.toM, wp: last.opts.wp, ua: last.ua, measure: P.measure || 'Eh', MF: +P.MF, ring: last.opts.ring, spacing: last.opts.spacing, scene: last.opts.scene, instances: last.R.instances, skipped: last.skipped, mSpec: m, src: last.src });
        out.replaceChildren(
          h('div', {}, t('{n} armatür ({v}) · {n2} nokta ({v2} × {v3} m) · alan {areaM2} m²', { n: last.R.instances.length, v: last.used.map((u) => `${u.id} ×${u.n}`).join(', '), n2: r.n, v2: fmt(r.field.sx * last.opts.toM, 3), v3: fmt(r.field.sy * last.opts.toM, 3), areaM2: fmt(r.areaM2, 2) })),
          h('div', {}, t('Montaj Z = {zMin} m · çalışma düzlemi {v} m · MF = {v2} · ölçü {v3}', { zMin: fmtRange(last.zMin, last.zMax, fmt), v: fmt(+P.wp, 3), v2: fmt(+P.MF, 3), v3: MEASURE_LABELS[P.measure] || m.label })),
          h('div', {}, 'Emin = ', h('b', {}, `${fmt(r.Emin, 1)} lx`), '   Eort = ', h('b', {}, `${fmt(r.Eavg, 1)} lx`), '   Emax = ', h('b', {}, `${fmt(r.Emax, 1)} lx`)),
          h('div', {}, 'U0 = Emin / Eort = ', h('b', {}, fmt(r.U0, 3)), '   g2 = Emin / Emax = ', h('b', {}, fmt(r.g2, 3))),
          last.below ? h('div', { class: 'bad' }, t('⚠ {below} armatür çalışma düzleminde ya da altında', { below: last.below })) : '',
          last.skipped ? h('div', { class: 'bad' }, t('⚠ {skipped} armatür hesaba katılmadı: {v}', { skipped: last.skipped, v: last.R.issues.slice(0, 3).join('; ') }))
            : last.R.issues.length ? h('div', { class: 'bad' }, `⚠ ${last.R.issues.slice(0, 3).join('; ')}${last.R.issues.length > 3 ? ` (+${last.R.issues.length - 3})` : ''}`) : '',
          last.axis ? h('div', { class: 'bad' }, `⚠ ${last.axis}`) : '',
          last.skipped && last.R.stale ? h('div', { class: 'bad' }, t('⚠ {stale} armatürün ARMATURTIPI ile atanmış tipi tanımlı değil — yedek tiple hesaplandı', { stale: last.R.stale })) : '',
          h('div', { class: 'muted' }, t('E = MF · Σ k·I(C,γ)·f(ölçü) / d²  — 3B nokta kaynak, yalnız doğrudan bileşen')));
        return true;
      } catch (err) { last = null; out.replaceChildren(h('div', { class: 'bad' }, err.message)); return false; }
    };
    const write = () => {
      if (!last && !calc()) return;
      const doc = H.doc;
      const { res, opts } = last;
      const toM = opts.toM;
      const ringL = opts.ring; // hesap çerçevesinde (UCS döndürülmüşse yerel)
      let contours = [];
      try {
        if (P.contours) {
          let levels = parseLevels(P.levels);
          if (!levels.length && String(P.levels || '').trim()) H.toast(t('Eğri düzeyleri okunamadı (ör. 100; 200; 300) — otomatik düzeyler kullanıldı'), true);
          if (!levels.length) levels = niceLevels(res.Emin, res.Emax, 5);
          // eğriler, ızgara aralığının yarısı aralıklı ayrı bir ağda hesaplanır (çok sıksa ızgara aralığında)
          let mesh;
          try { mesh = evalGrid(gridField(ringL, opts.spacing / 2, { maxNodes: 120000 }), opts.scene, { toM, z: opts.wp, measure: opts.m }); } catch { mesh = res.field; }
          contours = isolines(mesh, levels);
        }
      } catch (err) { H.toast(t('Eş aydınlık eğrileri çizilemedi: {message}', { message: err.message }), true); }
      const th = (+P.textH > 0 ? +P.textH : 0.1) / toM;
      let y1 = -Infinity, x0 = Infinity;
      for (let i = 0; i < ringL.length; i += 2) { x0 = Math.min(x0, ringL[i]); y1 = Math.max(y1, ringL[i + 1]); }
      const clean = (s) => String(s || '').replace(/[\\{}]/g, '');
      const ml = opts.m.label;
      const summary = [
        tOut('{name} — fotometri {ml} (yalnız doğrudan bileşen): Emin {Emin} lx, Eort {Eavg} lx, Emax {Emax} lx, Uo {v}', { name: clean(P.name), ml, Emin: fmtLux(res.Emin), Eavg: fmtLux(res.Eavg), Emax: fmtLux(res.Emax), v: res.U0.toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }),
        tOut('{v}; montaj Z {zMin} m; çalışma düzlemi {v2} m; MF {v3}; ızgara {v4} × {v5} m, {n} nokta', { v: last.used.map((u) => `${u.n} × ${u.id} ${clean(u.name || u.file)}${u.phi ? ` (${Math.round(u.phi)} lm)` : ''}`).join('; '), zMin: fmtRange(last.zMin, last.zMax, fmtNumOut), v2: fmtNumOut(+P.wp, 2), v3: fmtNumOut(+P.MF, 2), v4: fmtNumOut(res.field.sx * toM, 2), v5: fmtNumOut(res.field.sy * toM, 2), n: res.n }),
      ];
      const ents = photometryEntities(res, { layer: LAYER, textHeight: th, values: !!P.values, contours, summary, summaryAt: [x0, y1 + th * 0.8] });
      if (last.ua) { const m = rotate(last.ua); for (const e of ents) transformEntity(e, m); }
      if (!doc.layers.has(LAYER)) doc.addLayer(LAYER, '#ffaa00');
      const alan = ringUid || ring.map((v) => +(v * toM).toFixed(4));
      const { removed } = writeResults(doc, `Fotometri: ${clean(P.name)}`, [{ keys: [resultKey('foto', P.name), resultKey('foto', alan, P.measure || 'Eh', +P.wp)], ents }]);
      H.renderLayers();
      const single = last.used.length === 1 ? last.used[0] : null;
      const hU = Math.abs(last.zMax - last.zMin) < 1e-9 ? last.zMin - +P.wp : null;
      const run = {
        name: P.name || tOut('Alan'), date: todayIso(), ...(last.skipped ? { skipped: last.skipped } : {}),
        file: last.used.map((u) => u.file).join(', '), lum: last.used.map((u) => `${last.used.length > 1 ? `${u.id}: ` : ''}${u.name || '—'}${last.used.length > 1 ? ` ×${u.n}` : ''}`).join('; '),
        format: [...new Set(last.R.instances.map((i) => i.type.ph.format))].join('/'),
        phi: single ? single.phi : null, nLum: last.R.instances.length, Hm: hU != null ? last.zMin : null, wp: +P.wp, h: hU, hText: hU != null ? null : fmtRange(last.zMin - +P.wp, last.zMax - +P.wp, getOutLang() === getLang() ? fmt : (v, d) => fmtNumOut(v, d, { group: true })) /* rapora çıktı diliyle yazılır */,
        MF: +P.MF, sx: res.field.sx * toM, sy: res.field.sy * toM, n: res.n, area: res.areaM2, measure: P.measure || 'Eh',
        Emin: res.Emin, Eavg: res.Eavg, Emax: res.Emax, U0: res.U0, g2: res.g2, contours: contours.reduce((s, c) => s + c.lines.length, 0), types: last.used,
      };
      ({ fp: run.fp, ...run.src } = last.src);
      S.runs = S.runs.filter((x) => x.name !== run.name).concat(run);
      P.name = '';
      save();
      H.toast(t('Fotometri: Eort {Eavg} lx, Uo {U0} — {n} nesne {LAYER} katmanına yazıldı; sonuç rapora kaydedildi', { Eavg: fmtLux(res.Eavg), U0: fmt(res.U0, 2), n: ents.length, LAYER }) + replacedNote(removed));
      resolve(run); close();
    };
    f.append(h('h2', {}, t('Fotometrik hesap — 3B noktasal aydınlık düzeyi')), types, bm.box, g, out,
      h('p', { class: 'note' }, t(ASSUME)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { save(); resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn', type: 'button', onclick: calc }, t('Hesapla')),
        h('button', { class: 'btn primary', type: 'button', onclick: write }, t('Çizime yaz ve rapora kaydet'))));
  });
}

// ---------- ARMATURTIPI: armatür başına tip / yükseklik / eğim ----------
// Değer INSERT'in _illum alanında tutulur: .vcad'de nesneyle, DXF 2004'te VOLTCAD XDATA'sında (_illum) saklanır.
registerXdataField({
  key: '_illum', label: t('Armatür tipi / duruşu'),
  get: (e) => (e?.type === 'INSERT' && sanitizeOverride(e._illum) ? JSON.stringify(sanitizeOverride(e._illum)) : undefined),
  set: (e, v) => { try { const o = sanitizeOverride(JSON.parse(v)); if (o) e._illum = o; } catch { /* yok say */ } },
});
registerCommand(['ARMATURTIPI', 'ARMATÜRTİPİ', 'ARMTIP', 'LUMTYPE'], 'lumtype');
registerAction('lumtype', (ed, app) => {
  const ids = [...ed.sel].filter((id) => lumKind(ed.doc.items.get(id)?.e, ed.doc.blocks));
  if (!ids.length) { app.message(t('Seçimde armatür (aydınlatma sembolü / blok ya da dizi) yok'), true); return; }
  const H = getHost(), { h } = H;
  const { types } = library();
  const cur = ids.length === 1 ? sanitizeOverride(ed.doc.items.get(ids[0]).e._illum) || {} : {};
  const KEEP = '\u0000';
  H.openDlg((f, resolve, close) => {
    const tSel = h('select', {},
      h('option', { value: KEEP, selected: ids.length > 1 }, t('— değiştirme —')),
      h('option', { value: '', selected: ids.length === 1 && !cur.t }, t('(otomatik: öznitelik / blok / varsayılan)')),
      ...types.map((tt) => h('option', { value: tt.id, selected: cur.t === tt.id }, `${tt.id} — ${tt.ph.info?.lumName || tt.file}`)));
    const fld = (k, ph) => h('input', { type: 'text', inputmode: 'decimal', value: cur[k] ?? '', placeholder: ids.length > 1 ? t('değiştirme') : ph });
    const z = fld('z', t('otomatik')), tilt = fld('tilt', '0'), roll = fld('roll', '0'), rot = fld('rot', '0'), k = fld('k', '1');
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 260px 1fr' });
    const add = (l, el) => g.append(h('label', {}, l), el);
    add(t('Armatür tipi'), tSel);
    add(t('Montaj yüksekliği Z [m] (döşemeden)'), z);
    add(t('Eğim [°] (> 0: ışık ekseni C0 yönüne)'), tilt);
    add(t('Yanal eğim [°] (> 0: ışık ekseni C90 yönüne)'), roll);
    add(t('C0 ek dönüşü [°]'), rot);
    add(t('Akı çarpanı (karartma, 0…1+)'), k);
    const clear = h('input', { type: 'checkbox' });
    add(t('Tüm armatür değerlerini kaldır'), clear);
    const apply = () => {
      const val = (el) => el.value.trim();
      const parse = (el) => { const s = val(el); if (s === '') return ids.length > 1 ? KEEP : null; const v = parseNum(s); if (!Number.isFinite(v)) throw new Error(t('Sayı değil: {s}', { s })); return v; };
      try {
        const patch = { t: tSel.value === KEEP ? KEEP : tSel.value || null, z: parse(z), tilt: parse(tilt), roll: parse(roll), rot: parse(rot), k: parse(k) };
        if (patch.k !== KEEP && patch.k != null && !(patch.k >= 0)) throw new Error(t('Akı çarpanı ≥ 0 olmalı'));
        ed.doc.modifyIds(tn('Armatür tipi ({n})', ids.length), ids, (e) => {
          if (clear.checked) { delete e._illum; return; }
          const o = { ...(sanitizeOverride(e._illum) || {}) };
          for (const [kk, v] of Object.entries(patch)) { if (v === KEEP) continue; if (v == null) delete o[kk]; else o[kk] = v; }
          const s = sanitizeOverride(o);
          if (s) e._illum = s; else delete e._illum;
        });
        app.message(tn('{n} armatürün tip / duruş değeri {v}', ids.length, { v: clear.checked ? t('kaldırıldı') : t('güncellendi') }));
        resolve(true); close();
      } catch (err) { H.toast(err.message, true); }
    };
    f.append(h('h2', {}, tn('Armatür tipi ve duruşu — {n} armatür', ids.length)), g,
      h('p', { class: 'note' }, t('Boş alan: tekli seçimde değeri kaldırır (otomatik), çoklu seçimde değiştirmez. Değerler FOTOMETRİ hesabında öznitelik ve blok eşlemesinden önce gelir; dizi/blok eklemesine verilirse içindeki tüm armatürlere uygulanır. Geri alınabilir; .vcad ve DXF (VOLTCAD XDATA) ile saklanır.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: apply }, t('Uygula'))));
  });
}, { needsSel: true });
registerMenuItem({ label: t('Armatür tipi / yüksekliği / eğimi ata…'), kbd: 'ARMATURTIPI', run: () => getHost().editor.run('lumtype') });

// ---------- Hesap sekmesi: tek nokta kontrolü ----------
/** Elle girilen izotrop ışık şiddeti için en küçük fotometri */
const isoPh = (I) => ({ format: 'elle', sym: 'rot', planes: [{ a: 0, v: [I, I] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] });
function renderCalc() {
  const H = getHost(), { h, fmt } = H;
  const S = store(), c = S.calc;
  const box = h('div', {});
  const res = h('div', { class: 'result' });
  const num = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(c[k]), ...a, oninput: (e) => { c[k] = e.target.value === '' ? '' : +e.target.value; upd(); } });
  const srcSel = h('select', { onchange: (e) => { c.src = e.target.value; upd(); } },
    h('option', { value: 'file', selected: c.src === 'file' }, t('Armatür tipi (fotometri) I(C, γ)')), h('option', { value: 'manual', selected: c.src === 'manual' }, t('Elle girilen ışık şiddeti I (izotrop)')));
  const typeSel = h('select', { onchange: (e) => { c.type = e.target.value; c.phi = ''; phiCalcIn.value = ''; upd(); } });
  const fillTypes = () => {
    const { types } = library();
    typeSel.replaceChildren(...types.map((tt) => h('option', { value: tt.id, selected: c.type === tt.id }, `${tt.id} — ${tt.ph.info?.lumName || tt.file}`)));
    if (!types.some((tt) => tt.id === c.type) && types.length) c.type = types[0].id;
  };
  const g = h('div', { class: 'prop-grid' });
  const add = (l, el) => g.append(h('label', {}, l), el);
  add(t('Kaynak'), srcSel);
  add(t('Armatür tipi'), typeSel);
  add(t('I [cd] (elle)'), num('I', { min: '0' }));
  const phiCalcIn = num('phi', { min: '0' });
  add(t('Φ [lm] (boş: tip)'), phiCalcIn);
  add(t('h [m] armatür–hesap noktası'), num('h', { min: '0' }));
  add(t('dx [m] (C0 yönü)'), num('dx'));
  add(t('dy [m] (C90 yönü)'), num('dy'));
  add(t('Eğim [°] (C0 yönüne)'), num('tilt'));
  add(t('Yanal eğim [°] (C90 yönüne)'), num('roll'));
  add(t('Ev / Esz yüz yönü [°]'), num('az'));
  add('MF', mfAssist(num('MF', { min: '0', max: '1', step: '0.01' }), { source: t('FOTOMETRI tek nokta') }, (v) => { c.MF = v; upd(); }));
  const runsBox = h('div', {});
  function upd() {
    save();
    fillTypes();
    try {
      const hh = +c.h, MF = +c.MF, dx = +c.dx || 0, dy = +c.dy || 0, D = Math.PI / 180;
      if (!(hh > 0)) throw new Error(t('h > 0 olmalı'));
      // boş kaydırma / eğim 0 sayılırsa nokta armatürün altına düşer ve E olduğundan büyük çıkar
      const bad = alanDenetimi([[c.h, t('h [m] armatür–hesap noktası'), 0, 1000], [c.dx, t('dx [m] (C0 yönü)'), -1e4, 1e4], [c.dy, t('dy [m] (C90 yönü)'), -1e4, 1e4], [c.tilt, t('Eğim [°] (C0 yönüne)'), -360, 360], [c.roll, t('Yanal eğim [°] (C90 yönüne)'), -360, 360], [c.az, t('Ev / Esz yüz yönü [°]'), -3600, 3600],
        ...(c.src === 'file' ? [[c.phi, t('Φ [lm] (boş: tip)'), 0, 1e8, { acik: true, bos: true }]] : [[c.I, t('I [cd] (elle)'), 0, 1e8]])]);
      if (bad.length) throw new Error(bad.join('; '));
      if (!(MF > 0 && MF <= 1)) throw new Error(t('0 < MF ≤ 1 olmalı'));
      let type, src;
      if (c.src === 'file') {
        const T = library().types.find((tt) => tt.id === c.type);
        if (!T) throw new Error(t('Armatür tipi yok — fotometri dosyası yükleyin (ya da “Elle girilen ışık şiddeti” seçin)'));
        const phi = parseNum(String(c.phi ?? ''));
        const base = T.ph.absolute ? null : lampSetFlux(T.ph, T.lampSet).flux;
        type = { ...T, fluxScale: !T.ph.absolute && phi > 0 && base > 0 ? (phi / base) : T.fluxScale };
        src = t('dosyadan ({id}), C ve γ\'da çift doğrusal enterpolasyon{v}', { id: T.id, v: type.fluxScale !== 1 ? t(', akı ölçeği {fluxScale}', { fluxScale: fmt(type.fluxScale, 4) }) : '' });
      } else {
        if (!(+c.I >= 0)) throw new Error(t('I ≥ 0 olmalı'));
        type = { id: 'elle', ph: isoPh(+c.I) };
        src = 'elle';
      }
      const L = prepareInstance({ x: 0, y: 0, z: hh, tilt: (+c.tilt || 0) * D, roll: (+c.roll || 0) * D }, type, { MF });
      const p = [dx, dy, 0];
      const cb = contribution(L, ...p, measureSpec('Eh'));
      const ms = MEASURES.map((k) => [k, contribution(L, ...p, measureSpec(k, { az: +c.az || 0 })).E]);
      const flat = !(+c.tilt) && !(+c.roll);
      const cg = Math.cos(cb.gamma * D);
      res.replaceChildren(
        h('div', {}, t('d = {d} m (yatay {v} m)', { d: fmt(cb.d, 3), v: fmt(Math.hypot(dx, dy), 3) })),
        h('div', {}, t('γ = {gamma}°   C = {C}° (armatür yerel çerçevesinde)', { gamma: fmt(cb.gamma, 2), C: fmt(cb.C, 2) })),
        h('div', {}, `I(C, γ) = ${fmt(cb.I / MF, 1)} cd (${src})`),
        flat && cb.sub > 1 ? h('div', {}, `Eh = (1/n) · Σ I_i · cos³γ_i / h² · MF = `, h('b', {}, `${fmt(cb.E, 2)} lx`), t(' (ışık yayan alan {sub} alt kaynağa bölündü: d < 5 × alan boyutu)', { sub: cb.sub }))
          : flat ? h('div', {}, `Eh = I · cos³γ / h² · MF = ${fmt(cb.I / MF, 1)} · ${fmt(cg ** 3, 4)} / ${fmt(hh, 3)}² · ${fmt(MF, 2)} = `, h('b', {}, `${fmt(cb.E, 2)} lx`))
          : h('div', {}, 'Eh = k · I · cos ε / d² = ', h('b', {}, `${fmt(cb.E, 2)} lx`), t(' (eğimli armatür)')),
        h('div', {}, ms.map(([k, v]) => `${k} = ${fmt(v, 2)} lx`).join('   ')));
    } catch (err) { res.replaceChildren(h('div', { class: 'bad' }, err.message)); }
  }
  function renderRuns() {
    const runs = store().runs;
    runsBox.replaceChildren(h('h4', {}, t('Rapora aktarılacak alan sonuçları (FOTOMETRİ komutu)')),
      runs.length ? h('div', {}, ...runs.map((r, i) => h('div', { class: 'row' },
        h('span', {}, `${r.name}: ${r.measure && r.measure !== 'Eh' ? `${r.measure} ` : ''}Eort ${fmt(r.Eavg, 0)} lx, Emin ${fmt(r.Emin, 0)} lx, U0 ${fmt(r.U0, 2)}`),
        h('button', { class: 'btn small', type: 'button', style: 'flex:0 0 auto', onclick: () => { const s = store(); s.runs.splice(i, 1); save(); renderRuns(); } }, t('Sil')))))
        : h('div', { class: 'muted' }, t('Henüz kayıtlı sonuç yok.')));
  }
  box.append(typesEditor(() => upd()), g, res,
    h('p', { class: 'note' }, t('Tek nokta, tek armatür: armatür hesap noktasının h kadar üstünde; dx, dy armatür eksenlerine göredir (dx: C0, dy: C90 yönü). Eh = I(C,γ)·cos³γ/h²·MF eğimsiz armatürde; eğimde genel 3B bağıntı kullanılır. Ev/Esz yüz yönü armatür eksenlerine göredir. Yalnız doğrudan bileşen. Başlangıç değerleri örnek/proje kabulüdür.')),
    runsBox);
  upd(); renderRuns();
  return box;
}
registerCalc({ key: 'photometry', label: t('Noktasal aydınlık düzeyi (fotometri, 3B)'), render: renderCalc });

// ---------- Rapor bölümü ----------
registerReportSection((D, ctx) => {
  const runs = currentRuns();
  if (!runs.length) return;
  const f = ctx?.f || ((v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d })));
  D.heading(tOut('Fotometrik hesap — noktasal aydınlık düzeyi (doğrudan bileşen)'), 2);
  D.para(tOut('Bağıntı: E = MF · Σ k_i · I_i(C_i, γ_i) · cos ε_i / d_i²  (nokta kaynak; ters kare ve kosinüs kanunları, 3B armatür konumu ve duruşu). Yatay çalışma düzleminde eğimsiz armatürde E = I · cos³γ / h². I(C, γ): armatürün EULUMDAT / IES LM-63 ışık dağılımından C ve γ açılarında çift doğrusal enterpolasyonla, simetri açılımıyla; k: akı ölçeği, lamba seti ve TILT çarpanı; h: armatür ışık merkezi ile çalışma düzlemi arası düşey mesafe. Ez, Esz, Ehs ölçülerinde silindirik / yarı silindirik / yarı küresel bağıntılar kullanılır. Eort: ızgara noktalarının aritmetik ortalaması, Uo = Emin / Eort (TS EN 12464-1 tanımı). Izgara noktaları hücre merkezleridir.'), 9);
  D.table([{ t: tOut('Alan'), w: 14 }, { t: tOut('Armatür (dosya)'), w: 24 }, { t: tOut('Adet'), w: 6, align: 'right' }, { t: 'Φ lm', w: 8, align: 'right' }, { t: 'h m', w: 7, align: 'right' }, { t: 'MF', w: 6, align: 'right' },
    { t: tOut('Izgara m'), w: 11, align: 'right' }, { t: tOut('Nokta'), w: 7, align: 'right' }, { t: tOut('Emin lx'), w: 9, align: 'right' }, { t: tOut('Eort lx'), w: 9, align: 'right' }, { t: tOut('Emax lx'), w: 9, align: 'right' }, { t: 'U0', w: 6, align: 'right' }],
  runs.map((r) => [`${autoNameOut(r.name)}${r.measure && r.measure !== 'Eh' ? ` (${r.measure})` : ''}`, `${r.lum || '—'} (${r.file})`, f(r.nLum, 0), r.phi ? f(r.phi, 0) : (r.types?.length > 1 ? tOut('çeşitli') : tOut('mutlak')), r.hText || f(r.h, 2), f(r.MF, 2), `${f(r.sx, 2)}×${f(r.sy, 2)}`, f(r.n, 0), f(r.Emin, 1), f(r.Eavg, 1), f(r.Emax, 1), f(r.U0, 2)]), { pt: 7.5 });
  runNotes(D, runs, ctx, tOut('Fotometrik hesap — noktasal aydınlık düzeyi (doğrudan bileşen)'));
  D.para(tOut('Kabuller: {text}', { text: tOut(ASSUME) }), 8.5, { color: '0.3 0.3 0.35' });
});
