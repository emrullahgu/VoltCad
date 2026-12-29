// UGR (rahatsız edici kamaşma): UGRNOKTA — seçilen armatürler için gözlemci noktalarında bakış yönü taramasıyla UGR
// (CIE 117 formülü, Guth konum indeksi); UGRTABLO — armatür tipinin CIE 190 tablo yöntemiyle UGR tablosu ve ortalama
// parıltı (luminans) sınır tablosu, CSV dışa aktarma; elektrik hesap raporunda "Ek hesaplar" bölümü.
// Hesap kodu: src/light/glare.js (saf). Armatür tipleri FOTOMETRİ kitaplığından (extData('photometry')) okunur.
import { flatToWorld } from '../geometry.js';
import { registerCommand, registerAction, registerTool, registerMenuItem, registerReportSection, getHost, extData, extOpen, ugrBackground, getRooms } from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { luminairesFromInserts } from '../photometry.js';
import { prepareScene, resolveInstances } from '../light/illum.js';
import { axisWarning } from '../light/axischeck.js';
import { typesFromLibrary, unpackText } from '../light/phfile.js';
import {
  ugrSweep, backgroundLuminance, ugrTable, luminanceTable, ugrTableCsv, luminanceTableCsv, ldtLuminousHeights, luminousGeometry, fmtUgr, UGR_REFL, UGR_ROOMS,
} from '../light/glare.js';
import { symbolInfo } from '../electrical.js';
import { bulgePts } from '../geometry.js';
import { linePath } from '../editor.js';

import { dropEmergency, droppedNote } from '../light/emergonly.js';
import { ARRAY_BLOCK_RE } from '../arrays.js';
import { sectionVerdict } from '../rules/calcfind.js';
import { t, tn, tOut, N_, numLocale, getOutLang, tc, tcOut } from '../i18n.js';
import { sayi, alanDenetimi } from '../karar.js';
import { autoNameOut, todayIso } from '../i18nout.js';
import { runSource, runFingerprint, checkRun, runNotes } from '../light/runfp.js';
import { ensureUid } from '../uid.js';
import { isLegend, legendNote } from '../diagsym.js';
import { replacedNote, resultKey, writeResults } from '../written.js';

const LAYER = 'E-AYD-HESAP';
const KEY = 'ugr';
/** Başlangıç değerleri — PROJE KABULÜDÜR (oturan gözlemci göz yüksekliği 1,2 m yaygın kabuldür; yansıtmalar örnek) */
const DEFAULTS = { name: '', eyeH: 1.2, from: 0, to: 360, step: 15, rc: 0.7, rw: 0.5, rf: 0.2, Hc: '', lbMode: 'auto', Eind: '', Lb: '', fov: true, useMF: false, textH: 0.15 };
const TDEF = { type: '', fov: true, corrected: false, limit: '' };
// arayüzde t(ASSUME), raporda tOut(ASSUME)
const ASSUME = N_('UGR = 8·log10[(0,25/Lb)·Σ L²·ω/p²] (CIE 117). L = I/A_p (gözlemci yönünde izdüşüm ışık yayan alan), ω = A_p/r², p: Guth konum indeksi (Luckiesh–Guth verisine uydurulmuş kapalı biçimli bağıntı). Görüş çizgisi yataydır; göz düzleminin altındaki ve arkadaki armatürler ile H/R > 1,9 ya da T/R > 3 olanlar alınmaz. Lb = E_ind/π: radyozite yokken oda, seçilen sınırın çevreleyen dikdörtgeni (yoksa armatürlerin çevresi) kabul edilip doğrudan akı paylaşımı ve üç yüzeyli karşılıklı yansıma ile duvarlardaki dolaylı aydınlık düzeyinden bulunur ("yaklaşık"). Engel ve gölge yoktur. UGR yeni durum değeriyle (MF = 1) verilir. Bakış açısı dünya +X ekseninden saat yönü tersine ölçülür.');

let pending = null; // {ids, ring}

function store() {
  const s = extData(KEY, { params: {}, runs: [], tables: [], tcalc: {} });
  s.params = s.params || {}; s.runs = s.runs || []; s.tables = s.tables || []; s.tcalc = s.tcalc || {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in s.params)) s.params[k] = v;
  for (const [k, v] of Object.entries(TDEF)) if (!(k in s.tcalc)) s.tcalc[k] = v;
  return s;
}
registerExtBlank(KEY, store);
const photStore = () => extData('photometry', { params: {}, runs: [], calc: {} });
const save = () => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } };

/** FOTOMETRİ kitaplığındaki tipler; EULUMDAT'ta yan yüz yükseklikleri (satır 18–21) dosyadan eklenir */
function library() {
  const lib = photStore();
  const r = typesFromLibrary(lib);
  for (const T of r.types) {
    if (T.ph.format === 'EULUMDAT' && !T.emitH) {
      try { T.emitH = ldtLuminousHeights(unpackText(lib.files[T.hash])); } catch { /* yok say */ }
    }
  }
  return r;
}

// ---------- armatür seçimi (FOTOMETRİ ile aynı kural) ----------
const isClosedPoly = (e) => (e?.type === 'LWPOLYLINE' || e?.type === 'POLYLINE2D') && (e.flag & 1) && (e.vertices?.length || 0) >= 3;
function ringOf(e) {
  const r = bulgePts(e.vertices, true);
  return flatToWorld(e, r);
}
const isLumSymbol = (name) => symbolInfo(name)?.cat === 'aydinlatma';
function hasLumSymbol(blocks, name, depth = 0, seen = new Set()) {
  if (depth > 8 || seen.has(name)) return false;
  seen.add(name);
  return !!blocks?.get(name)?.entities?.some((e) => e?.type === 'INSERT' && e.name && (isLumSymbol(e.name) || hasLumSymbol(blocks, e.name, depth + 1, seen)));
}
function lumKind(e, blocks) {
  if (e?.type !== 'INSERT' || !e.name || e.name.startsWith('*')) return null;
  const cat = symbolInfo(e.name)?.cat;
  if (cat) return cat === 'aydinlatma' ? 'leaf' : null;
  if (ARRAY_BLOCK_RE.test(e.name)) return 'container';
  if (/^VC_/i.test(e.name)) return null;
  if (isLegend(e, blocks)) return null;
  return hasLumSymbol(blocks, e.name) ? 'container' : 'leaf';
}
const ringArea = (r) => { let a = 0; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += (r[j] + r[i]) * (r[j + 1] - r[i + 1]); return Math.abs(a) / 2; };

/** Koşu parmak izinin çizim bağlamı (src/light/runfp.js) */
function runCtx() {
  const H = getHost(), doc = H.modelDoc || H.doc, blockMap = photStore().blockMap || {};
  return { doc, blockMap, types: library().types, toM: H.unitMm() / 1000, classify: (e) => lumKind(e, doc.blocks), ringOf: (e) => (isClosedPoly(e) ? ringOf(e) : null), rooms: () => getRooms({ doc }),
    isLum: (e) => isLumSymbol(e.name) || hasLumSymbol(doc.blocks, e.name) || !!e._illum?.t || !!blockMap[e.name]?.type };
}
/** Kayıtlı UGRNOKTA koşuları + stale / unverified */
export function currentRuns(S = store(), tr = tOut) {
  let ctx = null;
  return (S.runs || []).map((r) => checkRun(r, () => (ctx ||= runCtx()), tr));
}

// ---------- UGRNOKTA ----------
registerCommand(['UGRNOKTA', 'UGRPOINT', 'UGRN'], 'ugrpoint');
registerAction('ugrpoint', (ed, app) => {
  if (app.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const items = [...ed.sel].map((id) => [id, ed.doc.items.get(id)?.e]).filter(([, e]) => e);
  const { ids, dropped } = dropEmergency(items.filter(([, e]) => lumKind(e, ed.doc.blocks)).map(([id]) => id), ed.doc);
  const leg = legendNote(ed.doc, ed.sel);
  if (dropped || leg) app.message([dropped && droppedNote(dropped), leg].filter(Boolean).join(' '));
  if (!ids.length) { app.message(t('Seçimde armatür yok — aydınlatma sembollerini/bloklarını (isteğe bağlı olarak odayı veren kapalı polyline ile) seçip UGRNOKTA yazın'), true); return; }
  const [ring, ringUid] = items.filter(([, e]) => isClosedPoly(e)).map(([, e]) => [ringOf(e), ensureUid(e)]).sort((a, b) => ringArea(b[0]) - ringArea(a[0]))[0] || [null, null];
  pending = { ids, ring, ringUid, eyes: [] };
  ed.run('ugrpoint_pick');
}, { needsSel: true });

registerTool('ugrpoint_pick', (ed) => {
  const tt = {
    prompt: t('UGRNOKTA — Gözlemci noktası seçin (birden çok olabilir; Enter: bitir)'),
    onPoint(p) {
      if (!pending) { ed.finishTool(t('Önce armatürleri seçip UGRNOKTA komutunu çalıştırın')); return; }
      pending.eyes.push([p[0], p[1]]);
      ed.setPrompt(tn('UGRNOKTA — {n} gözlemci noktası; sonraki nokta (Enter: hesap)', pending.eyes.length));
    },
    finish() {
      if (!pending?.eyes?.length) { ed.finishTool(t('UGRNOKTA iptal edildi')); return; }
      ed.finishTool();
      openPointDialog();
    },
    preview(ctx, r) {
      const k = ed.tol ? ed.tol(6) : 0;
      for (const [x, y] of pending?.eyes || []) { linePath(ctx, r, [[x - k, y], [x + k, y]]); linePath(ctx, r, [[x, y - k], [x, y + k]]); }
    },
  };
  return tt;
});
registerMenuItem({ label: t('UGR noktası — gözlemci kamaşma değeri (CIE 117)…'), kbd: 'UGRNOKTA', run: () => getHost().editor.run('ugrpoint') });

/** Seçimden sahne, oda ve gözlemci noktaları; her nokta için bakış taraması */
function computePoint(P, ids, ring, eyes) {
  const H = getHost();
  const { types, errors } = library();
  if (!types.length) throw new Error(errors[0] || t('Önce FOTOMETRİ diyaloğunda en az bir armatür tipi (.ldt / .ies) yükleyin'));
  const toM = H.unitMm() / 1000;
  if (!(toM > 0)) throw new Error(t('Çizim birimi tanımsız'));
  const PS = photStore(), PP = PS.params || {};
  const blocks = H.doc.blocks;
  const ents = ids.map((id) => H.doc.items.get(id)?.e).filter((e) => lumKind(e, blocks));
  const lums = luminairesFromInserts(ents, +PP.c0 || 0, { blocks, classify: (e) => lumKind(e, blocks) });
  if (!lums.length) throw new Error(t('Seçilen armatürler çizimde bulunamadı'));
  const Hm = sayi(PP.Hm ?? 2.8) ?? NaN; // alan boşaltılmışsa yükseklik uydurulmaz (FOTOMETRİ ile aynı)
  const R = resolveInstances(lums, { types, blockMap: PS.blockMap || {}, defaultType: PP.defType, Hm, toM, useElev: PP.useElev !== false });
  if (!R.instances.length) throw new Error(R.issues[0] || t('Armatür çözülemedi'));
  const MF = P.useMF ? +PP.MF : 1;
  if (!(MF > 0 && MF <= 1)) throw new Error(t('Bakım faktörü 0 < MF ≤ 1 olmalı'));
  const scene = prepareScene(R.instances, types, { MF });
  const eyeH = sayi(P.eyeH); // boş alan 0 m (döşeme) sayılmaz
  if (eyeH == null) throw new Error(t('Göz yüksekliği geçersiz'));
  // yüzde olarak yazılan ρ (70) ya da eksi tavan yüksekliği arka plan parıltısını büyütür, UGR'yi küçültürdü
  const ACI = t('Bakış açısı başlangıç / bitiş / adım [°] (bitiş ≤ başlangıç: 0° üzerinden sarar; en çok 720 yön)'), RHO = t('Yansıtma ρ tavan / duvar / zemin');
  const bad = alanDenetimi([[eyeH, t('Göz yüksekliği [m] (oturan 1,2 / ayakta 1,7 — proje kabulü)'), 0, 1000], [P.from, ACI, -360, 720], [P.to, ACI, -360, 720], [P.step, ACI, 0, 360, { acik: true }], ...(P.lbMode === 'Lb' || P.lbMode === 'Eind' ? [] : [[P.rc, RHO, 0, 0.95], [P.rw, RHO, 0, 0.95], [P.rf, RHO, 0, 0.95], [P.Hc, t('Tavan yüksekliği [m] (boş: en yüksek armatür)'), 0, 1000, { acik: true, bos: true }]])]);
  if (bad.length) throw new Error([...new Set(bad)].join('; '));
  let zMax = -Infinity;
  for (const L of scene) zMax = Math.max(zMax, L.z);
  const noArea = types.filter((T) => R.byType.has(T.id)).filter((T) => { const g = luminousGeometry(T); return !(g.L > 0 || g.W > 0 || g.D > 0); });
  if (noArea.length) throw new Error(t('Işık yayan alan boyutu bilinmeyen tip: {v} — FOTOMETRİ tip tablosunda ışık yayan alanı (C0 × C90, m) girin', { v: noArea.map((T) => T.id).join(', ') }));
  // oda kutusu (m)
  const axis = axisWarning(lums, R.instances, blocks, +PP.c0 || 0);
  const warnings = [...(axis ? [axis] : []), ...R.issues];
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, ringM = null;
  if (ring) {
    ringM = ring.map((v) => v * toM);
    for (let i = 0; i < ringM.length; i += 2) { x0 = Math.min(x0, ringM[i]); x1 = Math.max(x1, ringM[i]); y0 = Math.min(y0, ringM[i + 1]); y1 = Math.max(y1, ringM[i + 1]); }
  } else {
    for (const L of scene) { x0 = Math.min(x0, L.x); x1 = Math.max(x1, L.x); y0 = Math.min(y0, L.y); y1 = Math.max(y1, L.y); }
    for (const [x, y] of eyes) { x0 = Math.min(x0, x * toM); x1 = Math.max(x1, x * toM); y0 = Math.min(y0, y * toM); y1 = Math.max(y1, y * toM); }
    x0 -= 0.5; x1 += 0.5; y0 -= 0.5; y1 += 0.5;
    if (P.lbMode === 'auto') warnings.push(t('Oda sınırı (kapalı polyline) seçilmedi: oda, armatürlerin ve gözlemcilerin çevresi + 0,5 m kabul edildi'));
  }
  const zC = +P.Hc > 0 ? +P.Hc : zMax;
  if (!(zC > 0)) throw new Error(t('Tavan yüksekliği > 0 olmalı'));
  // hiçbir armatürün hesaba girmediği gözlemci "UGR < 10" sayılıp raporda uygun çıkardı
  if (+P.Hc > 0 && eyeH >= zC) throw new Error(t('Göz yüksekliği ({a} m) tavan yüksekliğinden ({b} m) küçük olmalı', { a: H.fmt(eyeH, 2), b: H.fmt(zC, 2) }));
  if (zMax <= eyeH) throw new Error(t('Bütün armatürler göz yüksekliğinde ({a} m) ya da altında: UGR kontrol edilemez', { a: H.fmt(eyeH, 2) }));
  const room = { x0, x1, y0, y1, zF: 0, zC, ring: ringM };
  const rho = { c: +P.rc, w: +P.rw, f: +P.rf };
  let Lb, LbSrc, bg = null, extLb = false;
  if (P.lbMode === 'Lb') { Lb = +P.Lb; LbSrc = N_('kullanıcı Lb'); if (!(Lb > 0)) throw new Error(t('Lb > 0 olmalı')); }
  else if (P.lbMode === 'Eind') { Lb = +P.Eind / Math.PI; LbSrc = N_('kullanıcı E_ind'); if (!(Lb > 0)) throw new Error(t('E_ind > 0 olmalı')); }
  const out = [];
  for (const [ex, ey] of eyes) {
    const eye = { x: ex * toM, y: ey * toM, z: eyeH };
    let lb = Lb, src = LbSrc;
    if (!(lb > 0)) {
      const ext = ugrBackground({ scene, eye, room, rho });
      if (ext) { extLb = true; lb = ext.Eind / Math.PI; src = ext.label || N_('dış kaynak'); }
      else {
        bg ??= backgroundLuminance(scene, room, rho);
        lb = bg.Lb; src = N_('yaklaşık (kutu oda)'); // LbSrc Türkçe saklanır, gösterimde çevrilir
        if (!(lb > 0)) throw new Error(t('Arka plan parıltısı hesaplanamadı (yansıtmalar ve oda boyutlarını denetleyin)'));
      }
    }
    const sw = ugrSweep(scene, eye, { from: +P.from, to: +P.to, step: +P.step, Lb: lb, fov: P.fov !== false });
    for (const w of sw.warnings) if (!warnings.includes(w)) warnings.push(w);
    out.push({ x: ex, y: ey, Lb: lb, LbSrc: src, ...sw });
  }
  return { eyes: out, extLb, Hm, R, scene, room, bg, warnings, toM, nLum: R.instances.length, skipped: lums.length - R.instances.length, used: types.filter((T) => R.byType.has(T.id)).map((T) => `${T.id} ×${R.byType.get(T.id)}`) };
}

function openPointDialog() {
  const H = getHost(), { h, fmt } = H;
  const S = extOpen([KEY], store), P = S.params;
  const { ids, ring, ringUid, eyes } = pending;
  let no = S.runs.length + 1; while (S.runs.some((r) => r.name === `UGR ${no}`)) no++; // aynı ad eski sonucun yerine yazar
  const autoName = `UGR ${no}`; // elle yazılmadıkça projeye girmez
  let last = null;
  H.openDlg((f, resolve, close) => {
    const out = h('div', { class: 'result' }, t('{n} armatür nesnesi, {n2} gözlemci noktası{v}. “Hesapla”ya basın.', { n: ids.length, n2: eyes.length, v: ring ? t(', oda sınırı seçildi') : '' }));
    const num = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(P[k]), ...a, oninput: (e) => { P[k] = e.target.value === '' ? '' : +e.target.value; last = null; } });
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 270px 1fr' });
    const add = (l, el) => g.append(h('label', {}, l), el);
    add(t('Ad (rapor)'), h('input', { value: P.name || autoName, oninput: (e) => { P.name = e.target.value; } }));
    add(t('Göz yüksekliği [m] (oturan 1,2 / ayakta 1,7 — proje kabulü)'), num('eyeH', { min: '0' }));
    add(t('Bakış açısı başlangıç / bitiş / adım [°] (bitiş ≤ başlangıç: 0° üzerinden sarar; en çok 720 yön)'), h('span', { style: 'display:flex;gap:4px' }, num('from', { style: 'width:70px' }), num('to', { style: 'width:70px' }), num('step', { style: 'width:70px', min: '0.5' })));
    add(t('Arka plan parıltısı Lb'), h('select', { onchange: (e) => { P.lbMode = e.target.value; last = null; } },
      h('option', { value: 'auto', selected: P.lbMode === 'auto' }, t('Otomatik (radyozite / kutu oda yaklaşımı)')),
      h('option', { value: 'Eind', selected: P.lbMode === 'Eind' }, t('Dolaylı aydınlık düzeyi E_ind [lx] girilecek')),
      h('option', { value: 'Lb', selected: P.lbMode === 'Lb' }, t('Lb [cd/m²] girilecek'))));
    add('E_ind [lx] / Lb [cd/m²]', h('span', { style: 'display:flex;gap:4px' }, num('Eind', { style: 'width:90px', min: '0', placeholder: 'E_ind' }), num('Lb', { style: 'width:90px', min: '0', placeholder: 'Lb' })));
    add(t('Yansıtma ρ tavan / duvar / zemin'), h('span', { style: 'display:flex;gap:4px' }, num('rc', { style: 'width:70px', min: '0', max: '0.95', step: '0.05' }), num('rw', { style: 'width:70px', min: '0', max: '0.95', step: '0.05' }), num('rf', { style: 'width:70px', min: '0', max: '0.95', step: '0.05' })));
    add(t('Tavan yüksekliği [m] (boş: en yüksek armatür)'), num('Hc', { min: '0' }));
    add(t('Görüş alanı sınırı (H/R ≤ 1,9, T/R ≤ 3)'), h('input', { type: 'checkbox', checked: P.fov !== false, onchange: (e) => { P.fov = e.target.checked; last = null; } }));
    add(t('FOTOMETRİ bakım faktörünü uygula (varsayılan: yeni durum)'), h('input', { type: 'checkbox', checked: !!P.useMF, onchange: (e) => { P.useMF = e.target.checked; last = null; } }));
    add(t('Yazı yüksekliği [m]'), num('textH', { min: '0', step: '0.01' }));
    const calc = () => {
      try {
        save();
        last = computePoint(P, ids, ring, eyes);

        const rows = last.eyes.map((E, i) => h('tr', {}, h('td', {}, String(i + 1)), h('td', {}, h('b', {}, fmtUgr(E.max.UGR))), h('td', {}, `${fmt(E.max.az, 0)}°`), h('td', {}, fmt(E.Lb, 1)), h('td', {}, t(E.LbSrc)),
          h('td', { style: 'font-size:11px' }, E.rows.map((r) => `${fmt(r.az, 0)}°: ${fmtUgr(r.UGR)}`).join(' · '))));
        out.replaceChildren(
          h('div', {}, t('{nLum} armatür ({used}); tavan {zC} m; göz {v} m', { nLum: last.nLum, used: last.used.join(', '), zC: fmt(last.room.zC, 2), v: fmt(+P.eyeH, 2) })),
          last.bg ? h('div', { class: 'muted' }, t('Kutu oda {x1} × {y1} × {zC} m: doğrudan akı zemin/duvar/tavan {v} lm; E_ind,duvar {Eind} lx → Lb {Lb} cd/m² (yaklaşık)', { x1: fmt(last.room.x1 - last.room.x0, 2), y1: fmt(last.room.y1 - last.room.y0, 2), zC: fmt(last.room.zC, 2), v: last.bg.split.flux.map((v) => fmt(v, 0)).join(' / '), Eind: fmt(last.bg.Eind, 1), Lb: fmt(last.bg.Lb, 1) })) : '',
          h('table', { class: 'tbl', style: 'font-size:12px' }, h('tr', {}, h('th', {}, '#'), h('th', {}, t('UGR maks.')), h('th', {}, tc('doğrultu', 'Yön')), h('th', {}, 'Lb cd/m²'), h('th', {}, t('Lb kaynağı')), h('th', {}, t('Yönlere göre'))), ...rows),
          ...last.warnings.slice(0, 6).map((w) => h('div', { class: 'bad' }, '⚠ ' + w)), last.warnings.length > 6 ? h('div', { class: 'bad' }, `⚠ +${last.warnings.length - 6}`) : '');
        return true;
      } catch (err) { last = null; out.replaceChildren(h('div', { class: 'bad' }, err.message)); return false; }
    };
    const write = () => {
      if (!last && !calc()) return;
      const doc = H.doc, toM = last.toM;
      const th = (+P.textH > 0 ? +P.textH : 0.15) / toM;
      const groups = [], ad = resultKey('ugr', P.name || autoName);
      for (const E of last.eyes) {
        const ents = [];
        groups.push({ keys: [ad, resultKey('ugr', +(E.x * toM).toFixed(3), +(E.y * toM).toFixed(3), +P.eyeH)], ents });
        const a = (E.max.az * Math.PI) / 180;
        ents.push({ type: 'CIRCLE', layer: LAYER, colorIndex: 256, center: { x: E.x, y: E.y, z: 0 }, radius: th * 0.6 });
        ents.push({ type: 'LINE', layer: LAYER, colorIndex: 256, startPoint: { x: E.x, y: E.y, z: 0 }, endPoint: { x: E.x + Math.cos(a) * th * 3, y: E.y + Math.sin(a) * th * 3, z: 0 } });
        ents.push({ type: 'TEXT', layer: LAYER, colorIndex: 256, text: `UGR ${fmtUgr(E.max.UGR)}`, startPoint: { x: E.x + th, y: E.y - th * 1.6, z: 0 }, endPoint: { x: E.x + th, y: E.y - th * 1.6, z: 0 }, textHeight: th, rotation: 0, xScale: 1, halign: 0, valign: 0, styleName: 'Standard' });
      }
      if (!doc.layers.has(LAYER)) doc.addLayer(LAYER, '#ffaa00');
      const { ids: yeni, removed } = writeResults(doc, t('UGR noktası: {name}', { name: P.name || autoName }), groups);
      H.renderLayers();
      const run = {
        name: P.name || autoName, date: todayIso(), ...(last.skipped ? { skipped: last.skipped } : {}), eyeH: +P.eyeH, rho: [+P.rc, +P.rw, +P.rf], nLum: last.nLum, used: last.used.join(', '),
        sweep: `${+P.from}–${+P.to}°/${+P.step}°`, eyes: last.eyes.map((E) => ({ x: E.x, y: E.y, UGR: Number.isFinite(E.max.UGR) ? E.max.UGR : null, az: E.max.az, Lb: E.Lb, LbSrc: E.LbSrc })),
      };
      const kul = ids.map((id) => doc.items.get(id)?.e).filter((e) => lumKind(e, doc.blocks));
      kul.forEach(ensureUid);
      run.src = runSource({ ents: kul, ring, ringUid, params: { ...photStore().params, Hm: last.Hm }, toM, rooms: last.extLb });
      run.fp = runFingerprint(run.src, runCtx());
      S.runs = S.runs.filter((x) => x.name !== run.name).concat(run);
      P.name = '';
      save();
      H.toast(tn('UGR: en büyük {v} — {n} nesne {LAYER} katmanına yazıldı; sonuç rapora kaydedildi', yeni.length, { v: fmtUgr(Math.max(...last.eyes.map((E) => E.max.UGR))), LAYER }) + replacedNote(removed));
      pending = null;
      resolve(run); close();
    };
    f.append(h('h2', {}, t('UGR noktası — rahatsız edici kamaşma (CIE 117)')), g, out,
      h('p', { class: 'note' }, t(ASSUME)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { save(); resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn', type: 'button', onclick: calc }, t('Hesapla')),
        h('button', { class: 'btn primary', type: 'button', onclick: write }, t('Çizime yaz ve rapora kaydet'))));
  });
}

// ---------- UGRTABLO + parıltı tablosu ----------
registerCommand(['UGRTABLO', 'UGRTABLE', 'UGRT'], 'ugrtable');
registerCommand(['LUMINANSTABLO', 'PARILTITABLO', 'LUMINANCETABLE'], 'ugrtable');
registerAction('ugrtable', () => openTableDialog());
registerMenuItem({ label: t('UGR tablosu (CIE 190) ve armatür parıltı tablosu…'), kbd: 'UGRTABLO', run: () => getHost().editor.run('ugrtable') });

const REFL_HEAD = UGR_REFL.map((r) => r.map((v) => Math.round(v * 100)).join('/'));
function openTableDialog() {
  const H = getHost(), { h, fmt } = H;
  const S = extOpen([KEY], store), c = S.tcalc;
  let tab = null, lt = null, T = null;
  H.openDlg((f, resolve, close) => {
    const out = h('div', {});
    const lout = h('div', {});
    const typeSel = h('select', { onchange: (e) => { c.type = e.target.value; tab = null; lt = null; render(); } });
    const fill = () => {
      const { types, errors } = library();
      typeSel.replaceChildren(...types.map((tt) => h('option', { value: tt.id, selected: c.type === tt.id }, `${tt.id} — ${tt.ph.info?.lumName || tt.file}`)));
      T = types.find((tt) => tt.id === c.type) || types[0] || null; // seçilmemiş tip c.type'a yazılmaz: yalnız açmak projeyi değiştirmez
      if (!types.length) out.replaceChildren(h('div', { class: 'bad' }, errors[0] || t('Armatür tipi yok — FOTOMETRİ diyaloğunda fotometri dosyası (.ldt / .ies) yükleyin')));
    };
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 270px 1fr' });
    const add = (l, el) => g.append(h('label', {}, l), el);
    add(t('Armatür tipi'), typeSel);
    add(t('Görüş alanı sınırı (H/R ≤ 1,9, T/R ≤ 3)'), h('input', { type: 'checkbox', checked: c.fov !== false, onchange: (e) => { c.fov = e.target.checked; tab = null; render(); } }));
    add(t('Değerleri tipin akısına göre düzelt (+8·log10(Φ/1000))'), h('input', { type: 'checkbox', checked: !!c.corrected, onchange: (e) => { c.corrected = e.target.checked; render(); } }));
    add(t('Parıltı sınırı [cd/m²] (γ ≥ 65°; boş: denetim yok — standarttan doğrulayın)'), h('input', { type: 'number', step: 'any', min: '0', value: String(c.limit ?? ''), oninput: (e) => { c.limit = e.target.value === '' ? '' : +e.target.value; lt = null; render(); } }));
    const render = () => {
      save();
      fill();
      if (!T) return;
      try {
        tab ??= ugrTable(T, { fov: c.fov !== false });
        const add0 = c.corrected ? tab.correction : 0;
        const geo = luminousGeometry(T);
        const head1 = h('tr', {}, h('th', {}, 'ρ T/D/Z'), ...REFL_HEAD.map((x) => h('th', {}, x)), ...REFL_HEAD.map((x) => h('th', {}, x)));
        const head2 = h('tr', {}, h('th', {}, 'X × Y'), h('th', { colspan: '5' }, t('enine')), h('th', { colspan: '5' }, t('boyuna')));
        const rows = tab.rooms.map((r, i) => h('tr', {}, h('td', {}, `${r[0]}H × ${r[1]}H`), ...tab.cross[i].map((v) => h('td', {}, fmtUgr(v + add0))), ...tab.end[i].map((v) => h('td', {}, fmtUgr(v + add0)))));
        out.replaceChildren(
          h('div', { class: 'result' },
            h('div', {}, t('Işık yayan alan: {v}{v1}', { v: geo.shape === 'round' ? t('yuvarlak Ø {D} m', { D: fmt(geo.D, 3) }) : `${fmt(geo.L, 3)} × ${fmt(geo.W, 3)} m`, v1: geo.h.some((x) => x > 0) ? t(' · yan yüz yükseklikleri {v} m', { v: geo.h.map((x) => fmt(x, 3)).join(' / ') }) : '' })),
            h('div', {}, c.corrected ? t('Φ = {actual} lm ({fluxKind} akısı) için düzeltilmiş ({v}{correction})', { actual: fmt(tab.actual, 0), fluxKind: tab.fluxKind, v: tab.correction >= 0 ? '+' : '', correction: fmt(tab.correction, 2) })
              : t('1000 lm\'ye normalize ({fluxKind} akısı). Bu tip (Φ = {actual} lm) için düzeltme {v}{correction}', { fluxKind: tab.fluxKind, actual: fmt(tab.actual, 0), v: tab.correction >= 0 ? '+' : '', correction: fmt(tab.correction, 2) })),
            ...tab.warnings.map((w) => h('div', { class: 'bad' }, '⚠ ' + w))),
          h('table', { class: 'tbl', style: 'font-size:11px' }, head2, head1, ...rows),
          h('div', { class: 'muted' }, t('S = 0,25H; X görüş çizgisine dik, Y boyunca; armatür ekseni {v} (ışık yayan alanın uzun kenarı); enine: eksen görüş çizgisine dik, boyuna: eksen görüş çizgisine paralel. Lb kutu oda karşılıklı yansıma yaklaşımıyla hesaplanır; üretici veri sayfasıyla karşılaştırın.', { v: tab.axis === 'C0' ? 'C0–C180' : 'C90–C270' })));
      } catch (err) { tab = null; out.replaceChildren(h('div', { class: 'bad' }, err.message)); }
      try {
        lt ??= luminanceTable(T, { limit: +c.limit > 0 ? +c.limit : null, C: [0, 45, 90, 135, 180, 225, 270, 315], gamma: [45, 50, 55, 60, 65, 70, 75, 80, 85] });
        const rows = lt.gamma.map((gm, i) => h('tr', {}, h('td', {}, `${gm}°`), ...lt.L[i].map((v) => h('td', { class: lt.limit && gm >= lt.limitFrom && v > lt.limit ? 'bad' : '' }, v == null ? '—' : fmt(v, 0)))));
        lout.replaceChildren(h('h3', {}, t('Ortalama parıltı L(C, γ) [cd/m²] — yeni durum')),
          h('table', { class: 'tbl', style: 'font-size:11px' }, h('tr', {}, h('th', {}, 'γ \\ C'), ...lt.C.map((x) => h('th', {}, `C${x}`))), ...rows),
          h('div', {}, t('γ ≥ 65° en büyük {max} cd/m²{v}{v1}', { max: fmt(lt.max, 0), v: lt.maxAt ? ` (C${lt.maxAt.C}, γ ${lt.maxAt.gamma}°)` : '', v1: lt.limit ? t(' — sınır {limit}: {v}', { limit: fmt(lt.limit, 0), v: lt.over ? t('{over} değer aşıyor ✗', { over: lt.over }) : t('uygun ✓') }) : '' })));
      } catch (err) { lt = null; lout.replaceChildren(h('div', { class: 'bad' }, err.message)); }
    };
    const fileBase = () => `UGR_${String(T?.id || 'tip').replace(/[^\w-]+/g, '_')}`;
    const keep = () => {
      if (!tab || !T) return;
      const rec = { typeId: T.id, name: T.ph.info?.lumName || T.file, file: T.file, date: todayIso(), axis: tab.axis, cross: tab.cross, end: tab.end, correction: tab.correction, actual: tab.actual, fluxKind: tab.fluxKind, Lmax65: lt ? lt.max : null, limit: lt?.limit ?? null, over: lt?.over ?? 0 };
      S.tables = S.tables.filter((x) => x.typeId !== rec.typeId).concat(rec);
      save();
      H.toast(t('UGR tablosu ({id}) rapora kaydedildi', { id: T.id }));
    };
    f.append(h('h2', {}, t('UGR tablosu (CIE 117 / CIE 190 tablo yöntemi) ve armatür parıltı tablosu')), g, out, lout,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { save(); resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn', type: 'button', onclick: () => { if (tab) H.saveBlob(`${fileBase()}.csv`, ugrTableCsv(tab, { title: `${T.id} — ${T.ph.info?.lumName || T.file}`, corrected: !!c.corrected }), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]); } }, t('UGR tablosu CSV')),
        h('button', { class: 'btn', type: 'button', onclick: () => { if (lt) H.saveBlob(`${fileBase()}_parilti.csv`, luminanceTableCsv(lt, { title: `${T.id} — ${T.ph.info?.lumName || T.file}` }), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]); } }, t('Parıltı tablosu CSV')),
        h('button', { class: 'btn primary', type: 'button', onclick: keep }, t('Rapora kaydet'))));
    render();
  });
}

// ---------- Rapor bölümü ----------
registerReportSection((D, ctx) => {
  const S = store();
  if (!S.runs.length && !S.tables.length) return;
  const f = ctx?.f || ((v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d })));
  D.heading(tOut('Rahatsız edici kamaşma — UGR (CIE 117)'), 2);
  D.para(tOut('UGR = 8 · log10[(0,25 / Lb) · Σ L² · ω / p²]; L = I / A_p ortalama parıltı, ω = A_p / r² katı açı, p Guth konum indeksi, Lb = E_ind / π arka plan parıltısı. Tablo yöntemi: CIE 117 / CIE 190 standart odaları, S = 0,25H, 1000 lm normalize; başka akıda UGR + 8·log10(Φ/1000).'), 9);
  if (S.runs.length) {
    const rows = [], runs = currentRuns(S);
    for (const r of runs) r.eyes.forEach((E, i) => rows.push([i ? '' : autoNameOut(r.name), i ? '' : (r.used || '—'), String(i + 1), E.UGR == null ? '<10' : fmtUgr(E.UGR), `${f(E.az, 0)}°`, f(E.Lb, 1), E.LbSrc ? tOut(E.LbSrc) : '—', i ? '' : `${f(r.eyeH, 2)} m; ${r.sweep}; ρ ${r.rho.map((x) => f(x, 2)).join('/')}`]));
    D.table([{ t: tOut('Ad'), w: 12 }, { t: tOut('Armatür'), w: 14 }, { t: tOut('Nokta'), w: 6, align: 'right' }, { t: tOut('UGR maks'), w: 8, align: 'right' }, { t: tcOut('doğrultu', 'Yön'), w: 6, align: 'right' }, { t: 'Lb cd/m²', w: 8, align: 'right' }, { t: tOut('Lb kaynağı'), w: 16 }, { t: tOut('Göz / tarama / ρ'), w: 30 }], rows, { pt: 7.5 });
    runNotes(D, runs, ctx, tOut('Rahatsız edici kamaşma — UGR (CIE 117)'));
  }
  sectionVerdict(ctx, tOut('Rahatsız edici kamaşma — UGR (CIE 117)'), { bad: S.tables.filter((x) => x.Lmax65 != null && x.limit && x.over).map((x) => `${x.typeId} (γ ≥ 65°)`) });
  for (const tt of S.tables) {
    D.para(tOut('UGR tablosu — {typeId}: {name} ({file}); 1000 lm normalize, bu tip için düzeltme {v}{correction} (Φ {actual} lm){v1}', { typeId: tt.typeId, name: tt.name, file: tt.file, v: tt.correction >= 0 ? '+' : '', correction: f(tt.correction, 2), actual: f(tt.actual, 0), v1: tt.Lmax65 != null ? tOut('; γ ≥ 65° en büyük parıltı {Lmax65} cd/m²{v}', { Lmax65: f(tt.Lmax65, 0), v: tt.limit ? tOut(' (sınır {limit}: {v})', { limit: f(tt.limit, 0), v: tt.over ? tOut('aşılıyor') : tOut('uygun') }) : '' }) : '' }), 9);
    D.table([{ t: 'X × Y', w: 10 }, ...REFL_HEAD.map((x) => ({ t: tOut('en {x}', { x }), w: 9, align: 'right' })), ...REFL_HEAD.map((x) => ({ t: tOut('boy {x}', { x }), w: 9, align: 'right' }))],
      [[4, 2], [4, 4], [4, 8], [8, 4], [8, 8], [8, 12], [12, 8]].map((rm) => {
        const i = UGR_ROOMS.findIndex((q) => q[0] === rm[0] && q[1] === rm[1]);
        return [`${rm[0]}H×${rm[1]}H`, ...tt.cross[i].map((v) => fmtUgr(v)), ...tt.end[i].map((v) => fmtUgr(v))];
      }), { pt: 7 });
  }
  D.para(tOut('Kabuller: {v}', { v: tOut(ASSUME) }), 8.5, { color: '0.3 0.3 0.35' });
});
