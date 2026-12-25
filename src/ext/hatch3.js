// Ü4.7 Tarama 3: sınır seçerken canlı önizleme, desen paleti (küçük resimli), çizim sırası, paftada tarama.
//   H / BH / HATCH / TARA        (eylem olarak geçersiz kılınır) iç nokta / kapalı nesne seçerken desen canlı çizilir;
//                                imleç bir alanda beklerken o alanın önizlemesi gösterilir (HPQUICKPREVIEW).
//                                İstem seçenekleri: DE = desen adı, PL = palet, OL = ölçek, AC = açı, G = son sınırı geri al
//                                (hatch2'nin AS / AD ve gaptol'un T seçenekleri de geçerli). Paftada (kâğıt alanı) da çalışır.
//   HPPALETTE / TARAMAPALETI / DESENPALETI   küçük resimli desen paleti: kategori, arama; seçim HPNAME olur,
//                                çift tık seçip TARA'yı başlatır; seçili taramalara desen uygulanabilir
//   DRAWORDER / DR (pafta ve modelde; çekirdek yalnız "en alta" yapıyordu) · CIZIMSIRASI
//                                Nesnelerin üstüne / altına / en üste / en alta — geri alınabilir
//   TEXTTOFRONT / METNIONE        yazı / ölçü / gösterge çizgilerini öne alır · HATCHTOBACK / TARAMAARKA taramaları arkaya
//   HPDRAWORDER (0–4), HPQUICKPREVIEW (0/1), HPINHERIT (0/1, MATCHPROP tarama orijini) sistem değişkenleri
// Saf mantık: src/hatchlib.js (kütüphane, önizleme parçaları), src/draworder.js (sıra). Belge: docs/features/hatch3.md
import {
  registerCommand, registerTool, registerAction, registerMenuItem, registerSysvar, getSysvar, setSysvar, registerInit, registry, getHost,
} from '../ext-api.js';
import { previewSegments, patternDesc } from '../hatchlib.js';
import { reorderIds, mergeOrder, sameOrder, hatchInsertIndex, TEXT_FRONT_TYPES, idsOfTypes } from '../draworder.js';
import { boundaryPathOf, ringPath, pathRings, findRegionAt, objectsOnRings, assocUids, builderRing } from '../hatchassoc.js';
import { pointInRing, selectRingsByStyle } from '../hatchpat.js';
import { currentHatchSettings, fieldsFor, lookup, userPatterns, editedHatch, takePendingKind } from './hatch2.js';
import { buildPalette } from '../hatchpalette.js';
import { sysvarTool, reportRegion } from './gaptol.js';
import { regionsOfObjects } from '../hatchselect.js';
import { uniqueBounds } from '../hatchunique.js';
import { newId, resolveCommand } from '../editor.js';
import { t, tn, numLocale, parseNum } from '../i18n.js';

const fmtNum = (v) => v && Math.abs(v) < 1e-6 ? Number(v).toExponential(5) : (+(+v).toFixed(6)).toLocaleString(numLocale(), { maximumFractionDigits: 6 });
const msg = (ed, s, err = false) => (ed?.app || getHost()?.app)?.message?.(s, err);
const up = (s) => String(s ?? '').trim().toLocaleUpperCase('tr-TR').replace(/[İÇŞĞÜÖ]/g, (c) => ({ İ: 'I', Ç: 'C', Ş: 'S', Ğ: 'G', Ü: 'U', Ö: 'O' })[c]);

// ================================================================ sistem değişkenleri
const PREF_KEY = 'voltcad.hatch3';
let prefs = {};
try { prefs = JSON.parse(globalThis.localStorage?.getItem(PREF_KEY) || '{}') || {}; } catch { prefs = {}; }
const persist = (k) => (v) => { prefs[k] = v; try { globalThis.localStorage?.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* yok say */ } };
const intIn = (lo, hi) => (v) => { const x = Math.round(parseNum(String(v))); if (!Number.isFinite(x) || x < lo || x > hi) throw new Error(t('{lo}–{hi} arası tam sayı girin', { lo, hi })); return x; };
const SV = [
  ['HPDRAWORDER', 3, t('Yeni taramanın çizim sırası: 0 Yok, 1 En alta, 2 En üste, 3 Sınırın arkasına, 4 Sınırın önüne'), intIn(0, 4)],
  ['HPQUICKPREVIEW', 1, t('Tarama sınırı seçerken canlı önizleme (1) / kapalı (0)'), intIn(0, 1)],
  ['HPINHERIT', 0, t('ÖZELLİK EŞLE taramada desen orijinini de aktarır (1) / hedefin orijini korunur (0)'), intIn(0, 1)],
];
for (const [name, init, desc, normalize] of SV) {
  let v0 = init;
  if (prefs[name] != null) { try { v0 = normalize(prefs[name]); } catch { v0 = init; } }
  registerSysvar(name, { init: v0, type: 'int', desc, normalize, onChange: persist(name) });
  registerCommand([name], 'sv_' + name.toLowerCase());
  registerTool('sv_' + name.toLowerCase(), (ed) => sysvarTool(ed, name));
}

// ================================================================ canlı önizleme
/** Seçilen sınırların tarama yolları (çekirdek araçla aynı biçim) */
export function boundaryPaths(doc, ids, rings) {
  const paths = [];
  ({ ids, rings } = uniqueBounds(doc, [...ids], rings));
  for (const id of ids) { const e = doc.items.get(id)?.e; const p = e && boundaryPathOf(e); if (p) paths.push(p); }
  for (const r of rings) { paths.push(ringPath(r.outer || r)); for (const isl of r.islands || []) paths.push(ringPath(isl)); }
  return paths;
}

/**
 * Önizleme parçaları (dünya koordinatı): geçerli ayarlarla (HPNAME, HPSCALE, HPANG …) yaratılacak taramanın çizgileri.
 * @returns {{segs:number[][], rings:number[][], fill?:string, dense?:boolean, color?:string}}
 */
export function hatchPreview(paths, S, pxPerUnit) {
  if (!paths.length) return { segs: [], rings: [] };
  const f = fieldsFor(S, paths);
  const rings = pathRings(paths);
  const r = previewSegments(rings, f, { pxPerUnit, minPx: 3, maxSegs: 25000 });
  // ada algılama biçimine göre taranmayan halkalar (ör. Yok say'da adalar) tonda da delik açmaz
  return { ...r, rings: selectRingsByStyle(rings, +f.hatchStyle || 0), color: S.kind === 'gradient' ? S.gradient?.color1 : null };
}

const settingsRes = (S) => ({ ...S, pattern: S.kind === 'gradient' ? S.gradient.name : S.kind === 'solid' ? 'SOLID' : S.kind === 'user' ? '_USER' : S.patternName });
const settingsKey = (S) => JSON.stringify([S.kind, S.patternName, S.scale, S.angle, S.double, S.style, S.gradient?.name, S.gradient?.color1, S.originMode]);

function drawPreview(ctx, r, pv, { color = '#ffb020', alpha = 0.18, dash = null } = {}) {
  if (!pv?.rings?.length) return;
  ctx.save();
  const ringPathTo = () => { ctx.beginPath(); for (const rg of pv.rings) { for (let i = 0; i < rg.length; i += 2) { const [x, y] = r.toScreen(rg[i], rg[i + 1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.closePath(); } };
  if (pv.fill || pv.dense) {
    ringPathTo();
    ctx.globalAlpha = pv.fill ? 0.45 : alpha;
    ctx.fillStyle = pv.fill === 'gradient' && pv.color ? pv.color : color;
    ctx.fill('evenodd');
    ctx.globalAlpha = 1;
  }
  if (pv.segs?.length) {
    ctx.strokeStyle = color; ctx.lineWidth = 1;
    if (dash) ctx.setLineDash?.(dash);
    ctx.beginPath();
    for (const [x0, y0, x1, y1] of pv.segs) {
      const [a, b] = r.toScreen(x0, y0);
      if (x0 === x1 && y0 === y1) { ctx.moveTo(a, b); ctx.lineTo(a + 1, b); continue; }
      const [c, d] = r.toScreen(x1, y1);
      ctx.moveTo(a, b); ctx.lineTo(c, d);
    }
    ctx.stroke();
    ctx.setLineDash?.([]);
  }
  ringPathTo(); ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.restore();
}

// ================================================================ TARA aracı (canlı önizlemeli)
export const boundaryOk = (it) => it && (((it.e.type === 'LWPOLYLINE' || it.e.type === 'POLYLINE2D') && (it.e.flag & 1)) || it.e.type === 'CIRCLE' || !!registry.hatchBoundaryOk?.(it.e));

/** Aynı yüz iki kez eklenirse çift-tek dolgu birbirini götürür. Ada içindeki ayrı bir yüz seçilebilir. */
export function alreadyPicked(regions, reg) {
  const contains = (r, [x, y]) => pointInRing(x, y, r.outer)
    && !r.islands.some((island) => island.sources && island.depth === 1 && pointInRing(x, y, island));
  return regions.some((r) => contains(r, reg.seed) && contains(reg, r.seed));
}

/** Taramanın sınır nesnelerinin kimlikleri (HPDRAWORDER 3/4): seçilen nesneler + bölge sınırına oturan nesneler */
export function boundaryIdsFor(doc, ents, pickedIds = []) {
  const uids = new Set();
  for (const e of ents) {
    for (const u of assocUids(e._hassoc)) uids.add(u);
    if (!e._hassoc) for (const u of objectsOnRings(doc, pathRings(e.boundaryPaths || []), { limit: 2000 })) uids.add(u);
  }
  const ids = new Set(pickedIds);
  if (uids.size) for (const it of doc.items.values()) if (it.e?.uid && uids.has(it.e.uid)) ids.add(it.id);
  return [...ids];
}

/** Yeni taramaları HPDRAWORDER'a göre tek geri alma adımında ekler; eklenen kimlikleri döndürür */
export function addHatchesOrdered(doc, label, ents, boundaryIds, mode = getSysvar('HPDRAWORDER', 3)) {
  const at = hatchInsertIndex(doc.order, boundaryIds, mode);
  const ids = ents.map(() => newId());
  const changes = ents.map((e, i) => ({ id: ids[i], before: null, after: e, ...(at >= 0 ? { index: at + i } : {}) }));
  // HPSEPARATE: her taramayı kendi sınırına göre yerleştir. Aradaki nesnelerin örtülme sırası korunur.
  if (ents.length > 1 && (mode === 3 || mode === 4) && ents.every((e) => e._hassoc)) {
    const positions = new Map(doc.order.map((id, i) => [doc.items.get(id)?.e?.uid, i]));
    for (const change of changes) {
      let index = mode === 3 ? doc.order.length : 0;
      for (const uid of assocUids(change.after._hassoc)) {
        const pos = positions.get(uid);
        if (pos != null) index = mode === 3 ? Math.min(index, pos) : Math.max(index, pos + 1);
      }
      change.index = mode === 4 && index === 0 ? doc.order.length : index;
    }
    changes.sort((a, b) => a.index - b.index);
    changes.forEach((c, i) => { c.index += i; });
  }
  doc.commit(label, changes);
  return ids;
}

/** Betikteki -HATCH (src/cmdscript2.js) da HPDRAWORDER kuralıyla ekler */
registry.hatchInsert = (doc, label, ents, ids, mode = getSysvar('HPDRAWORDER', 3)) => addHatchesOrdered(doc, label, ents, mode === 3 || mode === 4 ? boundaryIdsFor(doc, ents, ids) : [], mode);

/**
 * İmleç bekleyince yapılan alan aramasının bütçesi (arayüz iş parçacığında çalışır): çizgi parçası sayısı bu sınırı aşan
 * görünümde arama yapılmaz; HOVER_SLOW_MS'den uzun süren her arama sınırı yarıya indirir. Tıklamada (kesin arama) sınır yoktur.
 */
export const HOVER_MAX_SEGS = 4000, HOVER_SLOW_MS = 80;
export const nextHoverBudget = (budget, ms) => (ms > HOVER_SLOW_MS ? Math.max(100, Math.floor(budget / 2)) : budget);

export function hatchTool(ed, { dialog = true, keep = null } = {}) { // dialog false: -HATCH (geçerli ayarlarla, iletişim kutusuz) · keep: S (Nesne seç) öncesi seçimler
  let kind = keep ? keep.kind : takePendingKind(); // 'gradient': GRADIENT komutuyla başladı
  // hiç saklı ölçek yoksa görünüme göre öneri — önizleme, istem ve iletişim kutusu aynı değeri kullanır
  const scale0 = ed.app?.hatchScale || +((12 / (ed.r?.view?.s || 1)) / 3.175).toPrecision(2);
  const picked = new Set([...ed.sel].filter((id) => boundaryOk(ed.doc.items.get(id))));
  const nClosed = picked.size;
  const rings = []; // {outer, islands, seed} — findRegionAt sonucu (adalar önizlemede de görünür)
  // önceden (ya da S ile) seçilmiş çizgi, yay, bölge, blok …: kapattıkları alanlar iç nokta seçilmiş gibi eklenir
  const open = [...ed.sel].filter((id) => !picked.has(id) && ed.doc.items.get(id) && ed.doc.items.get(id).e.type !== 'HATCH');
  const closedBy = open.length ? regionsOfObjects(open.map((id) => ed.doc.items.get(id)), { gapTol: getSysvar('HPGAPTOL', 0) || 0 }) : { regions: [] };
  if (keep) { for (const id of keep.picked) picked.add(id); rings.push(...keep.rings); }
  for (const r of closedBy.regions) if (!alreadyPicked(rings, r)) rings.push(r);
  if (closedBy.tooMany) msg(ed, t('Seçimde çok fazla nesne var — daha az nesne seçin ya da iç noktaya tıklayın'), true);
  else if (!closedBy.regions.length && !nClosed && (open.length || keep?.asked)) msg(ed, t('Seçilen nesneler kapalı bir alan oluşturmuyor'), true);
  else if (!closedBy.regions.length && open.length) msg(ed, tn('{n} nesne kapalı alan oluşturmadı, atlandı', open.length), true);
  ed.sel.clear(); for (const id of picked) ed.sel.add(id); ed.selectionChanged?.();
  const hover = { key: null, timer: null, pv: null, at: null, reg: null, budget: HOVER_MAX_SEGS };
  let cache = { key: null, pv: null };
  let phase = null; // 'name' | 'scale' | 'angle'
  const hint = () => registry.toolOptions?.hatch?.hint?.(ed) ?? '';
  const S0 = () => currentHatchSettings({ scale: scale0, kind });
  const summary = () => { const S = S0(); return S.kind === 'solid' ? 'SOLID' : S.kind === 'user' ? `_USER ${fmtNum(S.scale)}` : S.kind === 'gradient' ? t('Gradyan') : `${S.patternName} ${fmtNum(S.scale)} / ${fmtNum(S.angle)}°`; };
  const status = () => (phase === 'name' ? t('Desen adı (SOLID, _USER, ANSI31 …) <{v}>:', { v: getSysvar('HPNAME', 'ANSI31') })
    : phase === 'scale' ? (S0().kind === 'user' ? t('Çizgi aralığı <{v}>:', { v: fmtNum(S0().scale) }) : t('Desen ölçeği <{v}>:', { v: fmtNum(S0().scale) }))
      : phase === 'angle' ? (kind === 'gradient' ? t('Gradyan açısı (°) <{v}>:', { v: fmtNum(getSysvar('GFANG', 0)) }) : t('Desen açısı (°) <{v}>:', { v: fmtNum(getSysvar('HPANG', 0)) }))
        : t('TARAMA [{s}] — {n} sınır; iç noktaya tıklayın veya kapalı nesne seçin; Enter: uygula · DE=Desen PL=Palet OL=Ölçek AC=Açı G=Geri al{hint}', { s: summary(), n: picked.size + rings.length, hint: hint() }));
  const refresh = () => { cache.key = null; ed.setPrompt(status()); ed.r?.request?.(); };
  const clearHover = () => { if (hover.timer) clearTimeout(hover.timer); hover.timer = null; hover.pv = null; hover.key = null; hover.reg = null; };
  const insidePicked = (x, y) => rings.some((rg) => pointInRing(x, y, rg.outer)) || [...picked].some((id) => { const e = ed.doc.items.get(id)?.e; const rr = e && pathRings([boundaryPathOf(e)].filter(Boolean)); return rr?.some((r) => pointInRing(x, y, r)); });
  // adalar her zaman bulunur; hangilerinin boş kalacağını önizlemede ada algılama biçimi belirler (AD sonradan değişebilir)
  const regionAt = (x, y, maxSegs, info) => findRegionAt(ed.doc, x, y, { info, gapTol: getSysvar('HPGAPTOL', 0) || 0, islands: true, nested: true, view: ed.r?.viewRect?.() || null, maxSegs });
  const inHoverRegion = (x, y) => !!hover.reg && pointInRing(x, y, hover.reg.outer) && !(hover.reg.islands || []).some((r) => pointInRing(x, y, r));
  const hoverPreview = () => { try { return hatchPreview(boundaryPaths(ed.doc, [], [hover.reg]), S0(), ed.r?.view?.s || 1); } catch { return null; } };
  // Desen adı olduğu gibi aranır (.PAT adlarındaki Türkçe harfler korunur); bulunamazsa Türkçe büyük harfle, sonra harfler sadeleştirilerek
  const patternNameOf = (s) => { const raw = String(s).trim(); return [raw, raw.toLocaleUpperCase('tr-TR'), up(raw)].find((k) => k.toUpperCase() === '_USER' || lookup(k)) || raw; };
  const tool = {
    picking: true, // r6: iç nokta yakalanmaz
    prompt: '',
    refresh, // T / AS / AD seçenekleri istemi baştan kurar (eski ipucu metni kalmaz)
    onPoint(p) {
      if (phase) return;
      clearHover();
      const pickObj = (px) => {
        const id = ed.hitTest(p[0], p[1], ed.tol(px), boundaryOk);
        if (id == null) return false;
        if (picked.has(id)) { picked.delete(id); ed.sel.delete(id); } else { picked.add(id); ed.sel.add(id); }
        ed.selectionChanged?.(); refresh(); return true;
      };
      if (pickObj(2)) return; // tam çizginin üstü: nesne; yakını iç noktadır (ekranda ince duvar bandı nesne sayılıp bütün evi doldurmasın)
      const info = {}, reg = regionAt(p[0], p[1], undefined, info);
      if (!reg?.outer) {
        if (pickObj(5)) return;
        msg(ed, info.tooMany ? t('Ekranda çok fazla nesne var — bölgeye yakınlaştırıp tekrar deneyin') : t('Kapalı sınır bulunamadı (açıklık varsa T ile boşluk toleransı — HPGAPTOL — verin)'), true); return;
      }
      reg.seed = [p[0], p[1]];
      if (alreadyPicked(rings, reg)) return;
      reportRegion(ed, reg, 'hatch', getSysvar('HPGAPTOL', 0));
      rings.push(reg);
      refresh();
    },
    onValue(s) {
      const v = up(s);
      if (phase) {
        const ph = phase; phase = null;
        try {
          if (ph === 'name') { if (v) { setSysvar('HPNAME', patternNameOf(s)); kind = null; } }
          else if (ph === 'scale') { if (v) setSysvar(S0().kind === 'user' ? 'HPSPACE' : 'HPSCALE', v); }
          else if (ph === 'angle') { if (v) setSysvar(kind === 'gradient' ? 'GFANG' : 'HPANG', v); }
        } catch (err) { msg(ed, err.message, true); }
        refresh(); return true;
      }
      if (v === 'DE' || v === 'DESEN' || v === 'P' || v === 'PATTERN') { phase = 'name'; refresh(); return true; }
      if (v === 'OL' || v === 'OLCEK' || v === 'SC' || v === 'SCALE') { if (kind === 'gradient') { msg(ed, t('Gradyan dolguda ölçek kullanılmaz'), true); return true; } phase = 'scale'; refresh(); return true; }
      if (v === 'AC' || v === 'ACI' || v === 'AN' || v === 'ANGLE') { phase = 'angle'; refresh(); return true; }
      if (v === 'PL' || v === 'PALET' || v === 'PALETTE') { openPalette(ed, { thenHatch: false }).then((name) => { if (name) kind = null; refresh(); }); return true; }
      if (v === 'S' || v === 'NESNE' || v === 'SELECT') { // AutoCAD "Select objects"
        const was = { picked: [...picked], rings: [...rings], kind };
        clearHover();
        Promise.resolve(ed.askSelection?.(t('TARAMA — Sınır nesnelerini seçin, ardından Enter (Esc: vazgeç)'))).then((got) => {
          ed.sel.clear(); for (const id of got || []) ed.sel.add(id);
          startTool(ed, 'hatch', (x) => hatchTool(x, { dialog, keep: { ...was, asked: !!got?.length } }));
        });
        return true;
      }
      if (v === 'G' || v === 'GERI' || v === 'U' || v === 'UNDO') {
        if (rings.length) rings.pop(); else if (picked.size) { const last = [...picked].pop(); picked.delete(last); ed.sel.delete(last); ed.selectionChanged?.(); }
        refresh(); return true;
      }
      return false;
    },
    async finish() {
      if (phase) { phase = null; refresh(); return; }
      clearHover();
      if (!picked.size && !rings.length) { ed.finishTool(); return; }
      if (tool.busy) return;
      tool.busy = true;
      let res;
      try { res = dialog ? await ed.app.askHatch?.({ scale: scale0, kind }) : settingsRes(S0()); } finally { tool.busy = false; }
      if (!res) { ed.finishTool(); return; }
      if (!res.kind || res.kind === 'pattern') ed.app.hatchScale = res.scale; // _USER aralığı / gradyan desen ölçeği sayılmaz
      const doc = ed.doc;
      const paths = boundaryPaths(doc, [...picked], []);
      for (const r of rings) paths.push(ringPath(r.outer));
      const ringArg = rings.map((r) => builderRing(r));
      const ents = registry.hatchBuilder?.(ed, { paths, ids: [...picked], rings: ringArg, res });
      if (!ents?.length) { msg(ed, t('Tarama oluşturulamadı'), true); ed.finishTool(); return; }
      const mode = getSysvar('HPDRAWORDER', 3);
      const bids = mode === 3 || mode === 4 ? boundaryIdsFor(doc, ents, [...picked]) : [];
      addHatchesOrdered(doc, t('Tarama {pattern}', { pattern: res.pattern }), ents, bids, mode);
      ed.sel.clear(); ed.selectionChanged?.();
      ed.finishTool(t('Tarama eklendi: {pattern}', { pattern: res.pattern }));
    },
    cancel() { clearHover(); },
    preview(ctx, r, c) {
      const S = S0();
      const pxPerUnit = r.view?.s || 1;
      const zk = Math.round(Math.log2(pxPerUnit) * 2);
      const key = `${settingsKey(S)}|${[...picked].join(',')}|${rings.length}|${zk}`;
      if (cache.key !== key) {
        let pv = null;
        try { pv = hatchPreview(boundaryPaths(ed.doc, [...picked], rings), S, pxPerUnit); } catch { pv = null; }
        cache = { key, pv };
      }
      if (cache.pv) drawPreview(ctx, r, cache.pv);
      // imleç bir alanda beklerken o alanın önizlemesi (AutoCAD hızlı önizleme)
      if (!getSysvar('HPQUICKPREVIEW', 1) || phase || !c || tool.busy) return;
      const tol = 4 / pxPerUnit;
      const drawHover = () => {
        if (!hover.reg) return;
        if (hover.key !== key) { hover.pv = hoverPreview(); hover.key = key; } // ayar ya da yakınlaştırma değişti
        if (hover.pv) drawPreview(ctx, r, hover.pv, { color: '#38b2ac', alpha: 0.12, dash: [4, 3] });
      };
      if (hover.at && Math.abs(hover.at[0] - c[0]) <= tol && Math.abs(hover.at[1] - c[1]) <= tol) { drawHover(); return; }
      if (inHoverRegion(c[0], c[1])) { hover.at = [c[0], c[1]]; drawHover(); return; } // aynı alanda: yeniden aranmaz
      clearHover();
      hover.at = [c[0], c[1]];
      hover.timer = setTimeout(() => {
        hover.timer = null;
        if (ed.tool !== tool || insidePicked(hover.at[0], hover.at[1])) return;
        if (ed.hitTest(hover.at[0], hover.at[1], ed.tol(5), boundaryOk) != null) return;
        let reg = null;
        const t0 = performance.now();
        try { reg = regionAt(hover.at[0], hover.at[1], hover.budget); } catch { reg = null; }
        hover.budget = nextHoverBudget(hover.budget, performance.now() - t0);
        if (!reg?.outer) return;
        hover.reg = reg; hover.pv = hoverPreview(); hover.key = key;
        ed.r?.request?.();
      }, 350);
    },
  };
  tool.prompt = status();
  return tool;
}

/** Aracı run() dışından başlatır (paftada çekirdek "hatch"ı reddettiği için) */
export function startTool(ed, name, factory) {
  ed.cancel?.(true);
  ed.lastCommand = name;
  ed.tool = factory(ed);
  ed.tool.name = name;
  ed.app.prompt?.(ed.tool.prompt);
  ed.app.onTool?.(name);
  ed.r?.request?.();
}
registerAction('hatch', (ed) => startTool(ed, 'hatch', hatchTool));
// Paftada TARA'nın iç adı: çekirdek 'hatch'ı paftada reddeder; ed.run zinciri (eylem kaydedici, inceleme modu) bu adla atlanmadan işler
registerCommand(['HATCHPAPER'], 'hatchpaper');
registerAction('hatchpaper', (ed) => startTool(ed, 'hatch', hatchTool));

// ================================================================ desen paleti
/**
 * Palet penceresi. Seçilen desen HPNAME olur; thenHatch: çift tıkla / "Tara" ile TARA başlar.
 * Seçili taramalar varsa "Seçili taramalara uygula" desenin adını (ölçek/açı korunarak) onlara uygular.
 */
export function openPalette(ed, { thenHatch = true } = {}) {
  const H = getHost();
  if (!H?.openDlg) return Promise.resolve(null);
  const h = H.h;
  const selHatch = [...(ed?.sel || [])].filter((id) => ed.doc.items.get(id)?.e?.type === 'HATCH');
  let chosen = null;
  return H.openDlg((f, resolve, close) => {
    const info = h('p', { class: 'muted', style: 'margin:4px 0' }, '');
    const setInfo = () => { const p = lookup(chosen || getSysvar('HPNAME', 'ANSI31')); info.textContent = p ? `${p.name}${p.desc ? ' — ' + patternDesc(p) : ''}` : ''; };
    const pick = (name) => { chosen = name; setInfo(); };
    const done = (go) => {
      if (chosen) { try { setSysvar('HPNAME', chosen); } catch (err) { H.toast?.(err.message, true); return; } }
      resolve(chosen); close();
      if (go && thenHatch) queueMicrotask(() => ed.run('HATCH'));
    };
    const pal = buildPalette(h, { user: userPatterns, solid: true, current: () => getSysvar('HPNAME', 'ANSI31'), onPick: pick, onActivate: () => done(true) });
    const apply = selHatch.length ? h('button', { class: 'btn', type: 'button', onclick: () => { if (chosen) { applyPatternTo(ed, selHatch, chosen); done(false); } } }, tn('Seçili {n} taramaya uygula', selHatch.length)) : null;
    f.append(h('h2', {}, t('Tarama desen paleti')), pal, info,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        apply,
        thenHatch ? h('button', { class: 'btn', type: 'button', onclick: () => done(false) }, t('Seç')) : null,
        h('button', { class: 'btn primary', type: 'button', onclick: () => done(true) }, thenHatch ? t('Seç ve tara') : t('Seç'))));
    setInfo();
  });
}

/** Seçili taramalara deseni uygular (ölçek, açı, orijin, ilişki korunur; SOLID → dolu) */
export function applyPatternTo(ed, ids, name) {
  const doc = ed.doc, changes = [];
  const k = String(name).toUpperCase();
  let locked = 0;
  for (const id of ids) {
    const it = doc.items.get(id);
    if (it?.e?.type !== 'HATCH') continue;
    if (doc.isLocked?.(it)) { locked++; continue; }
    const e = it.e;
    const S = { ...currentHatchSettings(), kind: k === 'SOLID' ? 'solid' : 'pattern', patternName: k, patternObj: null, scale: +e.patternScale > 0 ? +e.patternScale : 1,
      angle: (+e.patternAngle || 0) * 180 / Math.PI, style: +e.hatchStyle || 0, assoc: !!(e._hassoc || e._hsrc), originMode: 'current' };
    if (k === '_USER') S.kind = 'user';
    changes.push({ id, before: structuredClone(e), after: editedHatch(e, S) });
  }
  const skip = locked ? tn('{n} nesne kilitli katmanda', locked) : '';
  if (!changes.length) { if (skip) msg(ed, skip, true); return 0; }
  doc.commit(t('Tarama deseni: {name}', { name: k }), changes);
  msg(ed, tn('{n} taramaya {name} deseni uygulandı', changes.length, { name: k }) + (skip && ' · ' + skip));
  return changes.length;
}

registerCommand(['HPPALETTE', 'TARAMAPALETI', 'TARAMAPALETİ', 'DESENPALETI', 'DESENPALETİ'], 'hppalette');
registerAction('hppalette', (ed) => { openPalette(ed); });
registerMenuItem({ label: t('Tarama desen paleti…'), kbd: 'HPPALETTE', run: () => openPalette(getHost().editor) });

// ================================================================ çizim sırası
/** Sırayı geri alınabilir biçimde değiştirir (tek adım). Değişiklik yoksa false. */
export function applyOrder(doc, next, label) {
  if (!next) return false;
  const prev = doc.order.slice();
  if (sameOrder(prev, next)) return false;
  const nx = next.slice();
  doc.order = nx.slice();
  // kayıtlı sıra şimdikiyle birleştirilir: arada uzaktan (commit {remote:true}) eklenen nesne sıradan düşmez
  doc.commit(label, [], { undo: () => { doc.order = mergeOrder(prev, doc.order, doc.items); }, redo: () => { doc.order = mergeOrder(nx, doc.order, doc.items); } });
  return true;
}

// Türkçe kısaltmalar (Ü, AL, ÖN, AR) ve AutoCAD İngilizce seçenekleri (A, U, F, B) birlikte: "Ü" üstüne, "U" (Under) altına
const DO_KEYS = { 'Ü': 'above', 'ÜST': 'above', 'ÜSTÜNE': 'above', UST: 'above', USTUNE: 'above', A: 'above', ABOVE: 'above',
  AL: 'under', ALT: 'under', ALTINA: 'under', U: 'under', UNDER: 'under',
  'ÖN': 'front', 'ÖNE': 'front', ON: 'front', ONE: 'front', F: 'front', FRONT: 'front', AR: 'back', ARKA: 'back', B: 'back', BACK: 'back' };
/** DRAWORDER seçeneği → 'above' | 'under' | 'front' | 'back' | null */
export const drawOrderKey = (s) => DO_KEYS[String(s ?? '').trim().toLocaleUpperCase('tr-TR')] || DO_KEYS[String(s ?? '').trim().toUpperCase()] || null;
const DO_LABEL = { above: t('nesnelerin üstüne alındı'), under: t('nesnelerin altına alındı'), front: t('en üste getirildi'), back: t('en alta gönderildi') };

/** DRAWORDER aracı: seçili nesneler → seçenek → (üstüne/altına için) başvuru nesneleri */
export function drawOrderTool(ed) {
  const moving = [...ed.sel];
  let where = null;
  const refs = new Set();
  const done = (w) => {
    const ok = applyOrder(ed.doc, reorderIds(ed.doc.order, moving, w, refs), t('Çizim sırası'));
    ed.sel.clear(); ed.selectionChanged?.();
    ed.finishTool(ok ? tn('{n} nesne {v}', moving.length, { v: DO_LABEL[w] }) : t('Çizim sırası değişmedi'));
  };
  const tool = {
    picking: true,
    prompt: t('ÇİZİM SIRASI — {n} nesne. Seçenek [Nesnelerin üstüne (Ü) / Nesnelerin altına (AL) / En üste (ÖN) / En alta (AR)] <En alta>:', { n: moving.length }),
    onValue(s) {
      if (where) return false;
      const w = drawOrderKey(s);
      if (!w) { msg(ed, t('Geçersiz seçenek: {s}', { s }), true); return true; }
      if (w === 'front' || w === 'back') { done(w); return true; }
      where = w;
      ed.sel.clear(); ed.selectionChanged?.();
      ed.setPrompt(t('Başvuru nesnelerini seçin (tıklayın), ardından Enter:'));
      return true;
    },
    onPoint(p) {
      if (!where) return;
      const id = ed.hitTest(p[0], p[1], ed.tol(6));
      if (id == null || moving.includes(id)) return;
      if (refs.has(id)) { refs.delete(id); ed.sel.delete(id); } else { refs.add(id); ed.sel.add(id); }
      ed.selectionChanged?.();
    },
    finish() {
      if (!where) { done('back'); return; }
      if (!refs.size) { ed.finishTool(t('Başvuru nesnesi seçilmedi')); return; }
      done(where);
    },
  };
  return tool;
}
registerCommand(['CIZIMSIRASI', 'ÇIZIMSIRASI', 'ÇİZİMSIRASI'], 'draworder2');
registerTool('draworder2', drawOrderTool, { needsSel: true });

const TF_KEYS = { M: 'T', METIN: 'T', T: 'T', TEXT: 'T', OL: 'D', OLCU: 'D', D: 'D', DIM: 'D', DIMENSIONS: 'D', G: 'L', GOSTERGE: 'L', L: 'L', LEADERS: 'L', H: 'A', HEPSI: 'A', TUMU: 'A', A: 'A', ALL: 'A' };
/** TEXTTOFRONT: türü seçilen nesneleri öne alır */
export function textToFront(doc, kind = 'A') {
  const ids = idsOfTypes(doc.order, doc.items, TEXT_FRONT_TYPES[kind] || TEXT_FRONT_TYPES.A);
  if (!ids.length) return 0;
  return applyOrder(doc, reorderIds(doc.order, ids, 'front'), t('Yazıları öne al')) ? ids.length : 0;
}
/** HATCHTOBACK: tüm taramaları arkaya gönderir */
export function hatchToBack(doc) {
  const ids = idsOfTypes(doc.order, doc.items, ['HATCH']);
  if (!ids.length) return 0;
  return applyOrder(doc, reorderIds(doc.order, ids, 'back'), t('Taramaları arkaya gönder')) ? ids.length : 0;
}
registerCommand(['TEXTTOFRONT', 'METNIONE', 'METNİÖNE', 'YAZIONE'], 'texttofront');
registerTool('texttofront', (ed) => ({
  prompt: t('YAZILARI ÖNE AL — [Metin (M) / Ölçüler (OL) / Göstergeler (G) / Hepsi (H)] <Hepsi>:'),
  onValue(s) { const k = TF_KEYS[up(s)]; if (!k) { msg(ed, t('Geçersiz seçenek: {s}', { s }), true); return true; } this.run(k); return true; },
  finish() { this.run('A'); },
  run(k) { const n = textToFront(ed.doc, k); ed.finishTool(n ? tn('{n} nesne öne alındı', n) : t('Öne alınacak nesne yok')); },
}));
registerCommand(['HATCHTOBACK', 'TARAMAARKA', 'TARAMALARIARKAYA'], 'hatchtoback');
registerAction('hatchtoback', (ed) => { const n = hatchToBack(ed.doc); msg(ed, n ? tn('{n} tarama arkaya gönderildi', n) : t('Arkaya gönderilecek tarama yok')); });
registerMenuItem({ label: t('Çizim sırası…'), kbd: 'DRAWORDER', run: () => getHost().editor.run('CIZIMSIRASI') });

// ================================================================ arayüz kurulumu
/** Arayüz kurulumu (registerInit; sınamalarda sahte ana makineyle çağrılır) */
export function installHatch3(H) {
  const app = H.app, ed = H.editor;
  if (!app || !ed?.run) return;
  // araç çubuğundaki Alta / Üste düğmeleri: geri alınabilir sıra değişikliği
  app.drawOrder = (where) => {
    if (!ed.sel.size) { H.toast?.(t('Önce nesne seçin'), true); return; }
    const ok = applyOrder(ed.doc, reorderIds(ed.doc.order, [...ed.sel], where === 'front' ? 'front' : 'back'), t('Çizim sırası'));
    H.toast?.(!ok ? t('Çizim sırası değişmedi') : where === 'back' ? t('En alta gönderildi') : t('En üste getirildi'));
  };
  // Çekirdek DRAWORDER yalnız "en alta" yapar ve paftada TARA'yı reddeder; komut yönlendirmesi (bütünleştirme notu:
  // editor.js'te 'hatch' pafta yasağından ve 'draworder' BUILTIN_RUN'dan çıkarılınca bu sarmalayıcı kaldırılabilir).
  const prevRun = ed.run.bind(ed);
  ed.run = function hatch3Run(cmdRaw) {
    let raw = String(cmdRaw ?? '').trim();
    const al = app.aliases?.[raw.toUpperCase()];
    if (al) raw = String(al).trim();
    let name = null;
    try { name = resolveCommand(raw); } catch { name = null; }
    if (name === 'draworder') return prevRun('CIZIMSIRASI');
    if (name === 'hatch' && app.inLayout) return prevRun('HATCHPAPER');
    return prevRun(cmdRaw);
  };
}
registerInit(installHatch3);

export const _test = { DO_KEYS, TF_KEYS, settingsKey };
