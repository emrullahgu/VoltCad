// Akıllı ölçü komutları: DIM (nesneye göre tür seçen sürekli ölçü), DIMBASELINE (DBA), DIMCONTINUE (DCO), QDIM, DIMDLI.
// Saf hesaplar: src/smartdim.js · Belge: docs/features/smartdim.md
//   DIM   nesne seç (çizgi → doğrusal/hizalı imlece göre, daire → çap, yay → yarıçap, ikinci çizgi → açı) veya iki nokta;
//         A açısal · B taban · C sürekli · O koordinat · L katman · U geri al · Enter bitir
//   DBA / DCO  son (veya seçilen) doğrusal/hizalı/açısal/koordinat ölçüden zincir; S taban ölçüsü seç · U geri al
//   QDIM  seçili geometri → C sürekli · S kademeli · B taban · O koordinat · R yarıçap · D çap · P referans noktası
//   DIMDLI  taban çizgisi aralığı (0: otomatik = 1,5 × ölçü yazı yüksekliği)
import { dv } from '../dim/vars.js';
import { registerCommand, registerTool, registerMenuItem, getHost } from '../ext-api.js';
import { linePath, previewEntity, drawLabel } from '../editor.js';
import { polySegmentAt } from '../measuregeom.js';
import {
  analyzePick, pickLabel, lineDimMode, autoRotation, linearDim, radialDim, arcLengthDim, arcAngleDim, angularLinesDim, angular3Dim,
  ordinateDim, ordinateAxis, isChainable, startChain, chainNext, styleOf, dliOf, qdimCollect, qdimBuild, QDIM_MODES, dimValue,
  dimValueText,
} from '../smartdim.js';
import { nativizeDim } from '../dim/nativize.js';
import { effectiveStyle, setOverride } from '../dimstyle.js';
import { addDimensions, manualTextPosition, positionedText } from '../dim/create.js';
import { t, tn, numLocale, parseNum, tc } from '../i18n.js';

const FOLD = { İ: 'I', Ç: 'C', Ş: 'S', Ğ: 'G', Ü: 'U', Ö: 'O' };
/** Seçenek girişi: büyük harf, Türkçe harfler ASCII karşılığına (ç → C, ı/i → I …) */
const up = (s) => String(s).trim().toLocaleUpperCase('tr-TR').replace(/[İÇŞĞÜÖ]/g, (c) => FOLD[c]);
const fmt = (v, d = 3) => (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d, useGrouping: false });
const msg = (ed, s, err = false) => ed.app?.message?.(s, err);
const DLI_KEY = 'voltcad.dimdli';

/** Oturum ayarları (komutlar arasında korunur; AutoCAD gibi son QDIM kipi hatırlanır) */
export const smartDimSettings = { layer: null, qdimMode: 'continuous' };

registerCommand(['DIM', 'AKILLIOLCU', 'OLCUAKILLI'], 'smartdim');
registerCommand(['DIMBASELINE', 'DBA', 'TABANOLCU'], 'dimbaseline');
registerCommand(['DIMCONTINUE', 'DCO', 'SUREKLIOLCU'], 'dimcontinue');
registerCommand(['QDIM', 'HIZLIOLCU'], 'qdim');
registerCommand(['DIMDLI', 'OLCUARALIK'], 'dimdli');
registerTool('smartdim', (ed) => smartDimTool(ed));
registerTool('dimbaseline', (ed) => chainTool(ed, 'baseline'));
registerTool('dimcontinue', (ed) => chainTool(ed, 'continue'));
registerTool('qdim', (ed) => qdimTool(ed), { needsSel: true });
registerTool('dimdli', (ed) => dimDliTool(ed));
registerMenuItem({ label: t('Akıllı ölçü — nesneye göre tür (DIM)'), kbd: 'DIM', run: () => getHost().editor.run('smartdim') });
registerMenuItem({ label: t('Taban çizgili ölçü (DIMBASELINE)'), kbd: 'DBA', run: () => getHost().editor.run('dimbaseline') });
registerMenuItem({ label: t('Sürekli / zincir ölçü (DIMCONTINUE)'), kbd: 'DCO', run: () => getHost().editor.run('dimcontinue') });
registerMenuItem({ label: t('Hızlı ölçü — aks / armatür zinciri (QDIM)'), kbd: 'QDIM', run: () => getHost().editor.run('qdim') });

// ---------------- ortak yardımcılar ----------------

/** Geçerli ölçü özellikleri (katman: DIM "L" seçeneği ile seçilen ölçü katmanı varsa o) */
export function curProps(ed) {
  const p = { ...ed.newEntityProps(), ...(ed.dimProps?.() || {}) };
  const L = smartDimSettings.layer;
  if (L) {
    if (!ed.doc.layers.has(L)) { ed.doc.addLayer(L); ed.app?.onLayers?.(); }
    p.layer = L;
  }
  return p;
}

/** DIMDLI (0/boş: otomatik) */
export function getDli(ed) {
  const md = getHost()?.modelDoc || ed.doc;
  if (md?._dimStyles) { const st = effectiveStyle(md); if (st.DIMDLI > 0) return st.DIMDLI * (st.DIMSCALE || 1); } // stil değeri (AutoCAD) önceliklidir
  const v = ed.app?.dimStyle?.dli;
  if (v != null) return +v || 0;
  try { return +(globalThis.localStorage?.getItem(DLI_KEY) || 0) || 0; } catch { return 0; }
}
function setDli(ed, v) {
  const md = getHost()?.modelDoc || ed.doc;
  if (md?._dimStyles) setOverride(md, 'DIMDLI', v / (effectiveStyle(md).DIMSCALE || 1));
  ed.app.dimStyle = { ...(ed.app.dimStyle || {}), dli: v };
  try { globalThis.localStorage?.setItem(DLI_KEY, String(v)); } catch { /* yok say */ }
}
const dliFor = (ed, style) => dliOf(getDli(ed), style?._dimTxt ?? ed.dimProps?.()._dimTxt);

/**
 * Son ölçü (AutoCAD gibi en son oluşturulan): kimliği en büyük zincirlenebilir VoltCAD ölçüsü — DIM/DBA/DCO/QDIM ile
 * DLI/DAL/DAN/DOR aynı sırada değerlendirilir (kimlikler artan sırada verilir; geri alınan ölçü listeden düşer).
 */
export function lastDim(ed) {
  const doc = ed.doc;
  let best = null;
  for (const [k, it] of doc.items) if (it.e?.type === 'DIMENSION' && it.e._native && isChainable(it.e) && (best == null || k > best)) best = k;
  return best == null ? null : { id: best, e: doc.items.get(best).e };
}

function addDims(ed, label, ents, made) {
  const ids = addDimensions(ed.doc, label, ents);
  if (ids?.length) made?.push(ids);
  return ids;
}
/** Komut içi geri al: son ekleme geri alma yığınının tepesindeyse UNDO, değilse silme adımı */
function undoDims(ed, ids) {
  if (!ids?.length) return false;
  const top = ed.doc.undoStack?.at(-1);
  if (top && top.changes?.length >= ids.length && ids.every((id, i) => top.changes[i]?.id === id && top.changes[i].before == null)) ed.doc.undo();
  else ed.doc.deleteIds(t('Ölçü geri al'), ids.filter((id) => ed.doc.items.has(id)));
  return true;
}

/** İşaretçi tıklaması mı (komut satırından yazılan koordinat değil)? */
const isPointer = (ed, p) => Array.isArray(ed.cursor) && p[0] === ed.cursor[0] && p[1] === ed.cursor[1];
/** Yakalama uygulanmamış imleç konumu (nesne seçimi için) */
const rawWorld = (ed, p) => (ed.cursorScreen && ed.r?.toWorld ? ed.r.toWorld(ed.cursorScreen[0], ed.cursorScreen[1]) : p);
const PICK_TYPES = new Set(['LINE', 'LWPOLYLINE', 'POLYLINE2D', 'CIRCLE', 'ARC']);

/**
 * Tıklama nesne seçimi mi? Yakalama işareti (OSNAP) varken tıklama noktadır (AutoCAD DIM gibi); yoksa imleç altındaki
 * çizgi/polyline parçası/daire/yay. force: yazılan nokta da nesne arar (testler ve LISP için).
 * anySnap: yalnız nesne bekleyen adımlarda (ör. açının 2. çizgisi) yakalama işareti seçimi engellemez.
 */
export function pickObject(ed, p, { force = false, anySnap = false, types = PICK_TYPES } = {}) {
  // dörtte bir (quad) yakalaması daireyi seçmeyi engellemesin: küçük armatür dairelerinde çevrenin çoğu quad toleransında kalır
  if (!force && ((!anySnap && ed.snap && !ed.snap.far && ed.snap.k !== 'quad') || !isPointer(ed, p))) return null;
  const w = force ? p : rawWorld(ed, p);
  const id = ed.hitTest(w[0], w[1], ed.tol(8), (it) => types.has(it.e.type));
  if (id == null) return null;
  const pk = analyzePick(ed.doc.items.get(id).e, w, polySegmentAt);
  return pk ? { id, pk, w } : null;
}

function drawPick(ctx, r, pk) {
  if (!pk) return;
  ctx.save(); ctx.strokeStyle = 'rgba(80,200,255,.95)'; ctx.lineWidth = 2.5; ctx.setLineDash([6, 4]);
  if (pk.kind === 'line') linePath(ctx, r, [pk.a, pk.b]);
  else {
    const sw = pk.kind === 'circle' ? Math.PI * 2 : ((pk.end - pk.start) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) || Math.PI * 2;
    const a0 = pk.kind === 'circle' ? 0 : pk.start, n = Math.max(16, Math.ceil(sw / (Math.PI / 48)));
    const pts = []; for (let k = 0; k <= n; k++) { const a = a0 + (sw * k) / n; pts.push([pk.center[0] + pk.radius * Math.cos(a), pk.center[1] + pk.radius * Math.sin(a)]); }
    linePath(ctx, r, pts);
  }
  ctx.restore();
}
const prev = (ctx, r, ed, e) => { if (e) previewEntity(ctx, r, ed, e); };
const valText = (e) => { const v = dimValue(e); if (v == null) return ''; const ang = e._kind === 'ang', unit = dv(e, ang ? 'DIMAUNIT' : 'DIMLUNIT'); return ang ? (unit ? dimValueText(e) : `${fmt(v, 2)}°`) : unit !== 2 && unit !== 6 ? dimValueText(e) : fmt(v); };

/** Yazı geçersiz kılma isteği (T): '<>' ölçü değeri; boş Enter: otomatik */
function askText(ed, tt, backPrompt) {
  tt.askText = true;
  ed.setPrompt(t('Ölçü yazısı (<> = ölçülen değer, Enter: otomatik)'));
  tt.textBack = backPrompt;
}
function textValue(ed, tt, s) {
  tt.askText = false; tt.text = s === '' ? '' : s;
  ed.setPrompt(tt.textBack);
  if (tt.text) msg(ed, t('Ölçü yazısı: {text}', { text: tt.text }));
}

// ---------------- DIM ----------------

const DIM_MAIN = t('DIM — Nesne seçin veya 1. uzatma çizgisi başlangıcı [Açısal(A)/Taban(B)/Sürekli(C)/Koordinat(O)/Katman(L)/Geri al(U)] (Enter: bitir)');
const P_LINE = t('DIM — Ölçü çizgisi konumu veya açı için 2. çizgi [Yatay(H)/Düşey(V)/Döndür(R)/Hizalı(A)/Yazı(T)/Geri(U)]');
const P_PTS = t('DIM — Ölçü çizgisi konumu [Yatay(H)/Düşey(V)/Döndür(R)/Hizalı(A)/Yazı(T)/Geri(U)]');
const P_CIRC = (m, arc) => t('DIM {v} — Ölçü konumu [Yarıçap(R)/Çap(D){v1}/Yazı(T)/Geri(U)]', { v: { dia: t('ÇAP'), rad: t('YARIÇAP'), arclen: t('YAY BOYU'), ang: t('AÇI') }[m], v1: arc ? t('/Yay boyu(L)/Açı(A)') : '' });

export function smartDimTool(ed) {
  const tt = {
    prompt: DIM_MAIN, st: 'main', pts: [], made: [], text: '', lock: null, kind: null, src: null, rmode: null, count: 0,
    base: () => tt.pts.at(-1) ?? null,
    reset(m) { tt.st = 'main'; tt.pts = []; tt.kind = null; tt.src = null; tt.lock = null; tt.text = ''; tt.rmode = null; tt.l1 = null; tt.mk = null; tt.pending = null; ed.setPrompt(DIM_MAIN); if (m) msg(ed, m); },
    /** Konum bekleyen durum için ölçü */
    make(c) {
      const o = { props: tt.props || (tt.props = curProps(ed)), text: tt.text };
      const ua = ed.ucs?.a || 0;
      if (tt.kind === 'line' || tt.kind === 'pts') {
        const [a, b] = tt.kind === 'line' ? [tt.src.pk.a, tt.src.pk.b] : tt.pts;
        let mode;
        if (tt.lock === 'H') mode = { aligned: false, rot: ua };
        else if (tt.lock === 'V') mode = { aligned: false, rot: ua + Math.PI / 2 };
        else if (tt.lock === 'A') mode = { aligned: true, rot: 0 };
        else if (typeof tt.lock === 'number') mode = { aligned: false, rot: tt.lock };
        else mode = tt.kind === 'line' ? lineDimMode(a, b, c, ua) : { aligned: false, rot: autoRotation(a, b, c, ua) };
        return linearDim(a, b, c, { ...mode, ...o });
      }
      if (tt.kind === 'round') {
        const pk = tt.src.pk;
        if (tt.rmode === 'rad' || tt.rmode === 'dia') return radialDim(tt.rmode, pk.center, pk.radius, c, o);
        if (tt.rmode === 'arclen') return arcLengthDim(pk, c, o);
        if (tt.rmode === 'ang') return arcAngleDim(pk, c, o);
      }
      return tt.mk ? tt.mk(c, o) : null;
    },
    place(c) {
      const e = tt.make(c);
      if (!e) { msg(ed, t('Ölçü oluşturulamadı (sıfır değer veya paralel çizgiler)'), true); return false; }
      if (manualTextPosition(ed, e)) {
        tt.pending = e; tt.st = 'textPosition';
        ed.setPrompt(t('Ölçü yazısının konumunu belirtin') + ' <' + t('otomatik') + '>');
        return true;
      }
      return tt.accept(e);
    },
    accept(e) {
      addDims(ed, t('Akıllı ölçü'), [e], tt.made);
      tt.count++;
      tt.props = null;
      tt.reset(t('Ölçü: {e}', { e: valText(e) }));
      return true;
    },
    startChain(mode) {
      const L = lastDim(ed);
      const sub = chainTool(ed, mode, { back: () => { ed.tool = tt; tt.reset(); }, onMade: (ids) => { tt.made.push(ids); tt.count++; } });
      sub.name = tt.name;
      ed.tool = sub;
      ed.setPrompt(sub.prompt);
      if (!L) msg(ed, t('Son ölçü yok — taban ölçüsünü seçin'));
    },
    onPoint(p) {
      if (tt.askText) return;
      switch (tt.st) {
        case 'textPosition': tt.accept(positionedText(tt.pending, p)); return;
        case 'main': {
          const o = pickObject(ed, p);
          if (o) {
            tt.src = o;
            if (o.pk.kind === 'line') { tt.kind = 'line'; tt.st = 'place'; ed.setPrompt(P_LINE); }
            else { tt.kind = 'round'; tt.rmode = o.pk.kind === 'circle' ? 'dia' : 'rad'; tt.st = 'place'; ed.setPrompt(P_CIRC(tt.rmode, o.pk.kind === 'arc')); }
            return;
          }
          tt.pts = [p]; tt.st = 'p2'; ed.setPrompt(t('DIM — 2. uzatma çizgisi başlangıcı')); return;
        }
        case 'p2':
          if (Math.hypot(p[0] - tt.pts[0][0], p[1] - tt.pts[0][1]) < 1e-12) { msg(ed, t('İkinci nokta birinciyle aynı'), true); return; }
          tt.pts.push(p); tt.kind = 'pts'; tt.st = 'place'; ed.setPrompt(P_PTS); return;
        case 'place': {
          if (tt.kind === 'line') {
            const o = pickObject(ed, p, { types: new Set(['LINE', 'LWPOLYLINE', 'POLYLINE2D']) });
            const l1 = { a: tt.src.pk.a, b: tt.src.pk.b, pick: tt.src.w }, l2 = o?.pk.kind === 'line' ? { a: o.pk.a, b: o.pk.b, pick: o.w } : null;
            // paralel 2. çizgi (duvarın öbür yüzü, kablo kanalı kenarı, aks): açı yok → tıklama ölçü çizgisi konumudur
            if (l2 && !(o.id === tt.src.id && o.pk.seg === tt.src.pk.seg) && angularLinesDim(l1, l2, p)) {
              tt.kind = 'ang'; tt.mk = (c, opt) => angularLinesDim(l1, l2, c, opt); tt.lock = null;
              ed.setPrompt(t('DIM AÇI — Ölçü yayının konumu [Yazı(T)/Geri(U)]'));
              return;
            }
          }
          tt.place(p); return;
        }
        case 'angSel': {
          const o = pickObject(ed, p);
          if (!o) { tt.pts = [p]; tt.st = 'angV1'; ed.setPrompt(t('DIM AÇI — 1. kol noktası')); return; } // boş alana tıklama: köşe
          if (o.pk.kind === 'line') { tt.l1 = { a: o.pk.a, b: o.pk.b, pick: o.w, id: o.id, seg: o.pk.seg }; tt.st = 'angL2'; ed.setPrompt(t('DIM AÇI — 2. çizgiyi seçin')); return; }
          if (o.pk.kind === 'arc') { tt.src = o; tt.kind = 'round'; tt.rmode = 'ang'; tt.st = 'place'; ed.setPrompt(P_CIRC('ang', true)); return; }
          const pk = o.pk, a = Math.atan2(o.w[1] - pk.center[1], o.w[0] - pk.center[0]);
          tt.pts = [pk.center, [pk.center[0] + pk.radius * Math.cos(a), pk.center[1] + pk.radius * Math.sin(a)]];
          tt.st = 'angC2'; ed.setPrompt(t('DIM AÇI — Açının 2. uç noktası')); return;
        }
        case 'angL2': {
          // yalnız nesne beklenir: köşedeki uç/orta/kesişim yakalaması seçimi engellemesin
          const o = pickObject(ed, p, { force: !isPointer(ed, p), anySnap: true, types: new Set(['LINE', 'LWPOLYLINE', 'POLYLINE2D']) });
          if (!o || o.pk.kind !== 'line' || (o.id === tt.l1.id && o.pk.seg === tt.l1.seg)) { msg(ed, t('İkinci bir çizgi seçin')); return; }
          const l1 = tt.l1, l2 = { a: o.pk.a, b: o.pk.b, pick: o.w };
          if (!angularLinesDim(l1, l2, p)) { msg(ed, t('Çizgiler paralel — açı ölçülemez'), true); return; }
          tt.kind = 'ang'; tt.mk = (c, opt) => angularLinesDim(l1, l2, c, opt); tt.st = 'place';
          ed.setPrompt(t('DIM AÇI — Ölçü yayının konumu [Yazı(T)/Geri(U)]')); return;
        }
        case 'angC2': {
          const [c0, p1] = tt.pts;
          if (Math.hypot(p[0] - c0[0], p[1] - c0[1]) < 1e-12) return;
          tt.kind = 'ang'; tt.mk = (c, opt) => angular3Dim(c0, p1, p, c, opt); tt.st = 'place'; tt.pts = [c0, p1, p];
          ed.setPrompt(t('DIM AÇI — Ölçü yayının konumu [Yazı(T)/Geri(U)]')); return;
        }
        case 'angV': tt.pts = [p]; tt.st = 'angV1'; ed.setPrompt(t('DIM AÇI — 1. kol noktası')); return;
        case 'angV1': tt.pts.push(p); tt.st = 'angV2'; ed.setPrompt(t('DIM AÇI — 2. kol noktası')); return;
        case 'angV2': {
          const [v, p1] = tt.pts;
          tt.pts.push(p);
          tt.kind = 'ang'; tt.mk = (c, opt) => angular3Dim(v, p1, p, c, opt); tt.st = 'place';
          ed.setPrompt(t('DIM AÇI — Ölçü yayının konumu [Yazı(T)/Geri(U)]')); return;
        }
        case 'ordF': {
          const f = p, og = ed.app.ordOrigin || (ed.ucs?.o ? [ed.ucs.o[0], ed.ucs.o[1]] : [0, 0]), ang = ed.ucs?.a || 0;
          tt.pts = [f]; tt.kind = 'ord'; tt.st = 'place';
          tt.mk = (c, opt) => ordinateDim(f, c, og, ordinateAxis(f, c, ang), { ...opt, ang });
          ed.setPrompt(t('DIM KOORDİNAT — Kılavuz ucu (yatay → Y, düşey → X değeri) [Yazı(T)/Geri(U)]')); return;
        }
        default: break;
      }
    },
    onValue(s) {
      if (tt.askText) { textValue(ed, tt, s); return true; }
      if (tt.st === 'layer') {
        const v = s.trim();
        if (v === '.' || v === '') { smartDimSettings.layer = null; msg(ed, t('Ölçüler geçerli katmana çizilecek')); }
        else { smartDimSettings.layer = v; if (!ed.doc.layers.has(v)) { ed.doc.addLayer(v); ed.app?.onLayers?.(); } msg(ed, t('Ölçü katmanı: {v}', { v })); }
        tt.props = null; tt.reset(); return true;
      }
      const v = up(s);
      // tanınmayan tek harf: komut değiştirmek yerine uyarı (AutoCAD "geçersiz seçenek")
      const bad = () => { if (/^[A-Z]$/.test(v)) { msg(ed, t('Geçersiz seçenek: {s}', { s: s.trim() })); return true; } return false; };
      if (tt.st === 'main') {
        if (v === 'A') { tt.st = 'angSel'; ed.setPrompt(t('DIM AÇI — Yay, daire veya çizgi seçin ya da köşe noktası (Enter: köşe belirt)')); return true; }
        if (v === 'B') { tt.startChain('baseline'); return true; }
        if (v === 'C') { tt.startChain('continue'); return true; }
        if (v === 'O') { tt.st = 'ordF'; ed.setPrompt(t('DIM KOORDİNAT — Özellik noktası')); return true; }
        if (v === 'L') { tt.st = 'layer'; ed.setPrompt(t('DIM KATMAN — Ölçü katmanı adı (. = geçerli katman) <{layer}>', { layer: smartDimSettings.layer || t('geçerli') })); return true; }
        if (v === 'U') {
          const ids = tt.made.pop();
          if (!ids) { msg(ed, t('Geri alınacak ölçü yok')); return true; }
          undoDims(ed, ids); tt.count = Math.max(0, tt.count - 1); msg(ed, t('Son ölçü geri alındı')); return true;
        }
        return bad();
      }
      if (v === 'U') { tt.reset(t('Seçim geri alındı')); return true; }
      if (tt.st !== 'place') return bad();
      if (v === 'T') { askText(ed, tt, tt.prompt); return true; }
      if (tt.kind === 'line' || tt.kind === 'pts') {
        if (v === 'H' || v === 'Y') { tt.lock = 'H'; msg(ed, t('Yatay ölçü')); return true; }
        if (v === 'V' || v === 'D') { tt.lock = 'V'; msg(ed, t('Düşey ölçü')); return true; }
        if (v === 'A') { tt.lock = 'A'; msg(ed, t('Hizalı ölçü')); return true; }
        if (v === 'R') { tt.askRot = true; ed.setPrompt(t('DIM — Ölçü çizgisi açısı (°)')); return true; }
        if (tt.askRot) {
          const a = s.trim() === '' ? 0 : parseNum(s);
          if (!Number.isFinite(a)) return false;
          tt.askRot = false; tt.lock = (a * Math.PI) / 180 + (ed.ucs?.a || 0);
          ed.setPrompt(tt.kind === 'line' ? P_LINE : P_PTS); return true;
        }
        return bad();
      }
      if (tt.kind === 'round') {
        const m = v === 'R' || v === 'Y' ? 'rad' : v === 'D' || v === 'C' ? 'dia' : v === 'L' ? 'arclen' : v === 'A' ? 'ang' : null;
        if (!m) return bad();
        if ((m === 'arclen' || m === 'ang') && tt.src.pk.kind !== 'arc') { msg(ed, t('Yay boyu ve açı yalnız yayda'), true); return true; }
        tt.rmode = m; ed.setPrompt(P_CIRC(m, tt.src.pk.kind === 'arc')); return true;
      }
      return bad();
    },
    undoStep: () => (tt.askText || tt.st === 'layer' ? false : tt.onValue('U')),
    finish() {
      if (tt.st === 'textPosition') { tt.accept(tt.pending); return; }
      if (tt.askText) { textValue(ed, tt, ''); return; }
      if (tt.askRot) { tt.askRot = false; ed.setPrompt(tt.kind === 'line' ? P_LINE : P_PTS); return; }
      if (tt.st === 'main') { ed.finishTool(tt.count ? t('DIM: {count} ölçü', { count: tt.count }) : ''); return; }
      if (tt.st === 'angSel') { tt.st = 'angV'; ed.setPrompt(t('DIM AÇI — Açı köşesi')); return; }
      if (tt.st === 'layer') { tt.reset(); return; }
      tt.reset();
    },
    preview(ctx, r, c) {
      if (tt.askText) return;
      if (tt.st === 'textPosition') { prev(ctx, r, ed, positionedText(tt.pending, c)); return; }
      if (tt.st === 'main' || tt.st === 'angSel') {
        const o = pickObject(ed, c);
        if (o) { drawPick(ctx, r, o.pk); drawLabel(ctx, r, c, tt.st === 'main' ? pickLabel(o.pk) : t('Açısal ölçü')); }
        return;
      }
      if (tt.st === 'p2' || tt.st === 'angV1' || tt.st === 'angV2') { linePath(ctx, r, [tt.pts.at(-1), c]); if (tt.st === 'angV2') linePath(ctx, r, [tt.pts[0], c]); return; }
      if (tt.st === 'angL2') { if (tt.l1) drawPick(ctx, r, { kind: 'line', a: tt.l1.a, b: tt.l1.b }); const o = pickObject(ed, c, { anySnap: true }); if (o?.pk.kind === 'line') drawPick(ctx, r, o.pk); return; }
      if (tt.st === 'angC2') { linePath(ctx, r, [tt.pts[0], tt.pts[1]]); linePath(ctx, r, [tt.pts[0], c]); return; }
      if (tt.st === 'place') {
        if (tt.src) drawPick(ctx, r, tt.src.pk);
        if (tt.kind === 'line') {
          const o = pickObject(ed, c, { types: new Set(['LINE', 'LWPOLYLINE', 'POLYLINE2D']) });
          if (o && o.pk.kind === 'line' && !(o.id === tt.src.id && o.pk.seg === tt.src.pk.seg)
            && angularLinesDim({ a: tt.src.pk.a, b: tt.src.pk.b, pick: tt.src.w }, { a: o.pk.a, b: o.pk.b, pick: o.w }, c)) { drawPick(ctx, r, o.pk); drawLabel(ctx, r, c, t('Açısal ölçü (2. çizgi)')); return; }
        }
        const e = tt.make(c);
        prev(ctx, r, ed, e);
        if (e) drawLabel(ctx, r, c, valText(e));
      }
    },
  };
  return tt;
}

// ---------------- DIMBASELINE / DIMCONTINUE ----------------

/**
 * Taban çizgili / sürekli ölçü aracı. opts.back: DIM içinden çağrıldığında dönüş; opts.onMade(ids): oluşturulan ölçüler.
 */
export function chainTool(ed, mode, opts = {}) {
  const NAME = mode === 'baseline' ? t('TABAN ÖLÇÜ (DIMBASELINE)') : t('SÜREKLİ ÖLÇÜ (DIMCONTINUE)');
  const pPick = (ch) => (ch?.kind === 'ord'
    ? t('{NAME} — Özellik noktası [Seç(S)/Geri al(U)] <Seç>', { NAME })
    : t('{NAME} — 2. uzatma çizgisi başlangıcı [Seç(S)/Geri al(U)] <Seç>', { NAME }));
  const pSel = t('{NAME} — Taban ölçüsünü seçin (doğrusal, hizalı, açısal, koordinat) (Enter: bitir)', { NAME });
  const tt = {
    picking: () => tt.st === 'sel',
    st: 'sel', chain: null, hist: [], made: [], count: 0, pts: [],
    base: () => (tt.chain?.kind === 'linear' ? tt.chain.from : tt.chain?.kind === 'ang' ? tt.chain.c : null),
    begin(e, pick, quiet = false) {
      const style = styleOf(e, curProps(ed));
      const ch = startChain(nativizeDim(ed.doc, e) || e, mode, pick, style); // dosyadan gelen ölçü: DXF 51 ekseni ve taşınmış / döndürülmüş yeriyle
      if (!ch) return false;
      tt.chain = ch; tt.dli = dliFor(ed, style);
      tt.st = 'pick';
      if (quiet) tt.prompt = pPick(ch); else ed.setPrompt(pPick(ch));
      return true;
    },
    end() {
      if (opts.back) { opts.back(); if (tt.count) msg(ed, t('{count} ölçü eklendi', { count: tt.count })); return; }
      ed.finishTool(tt.count ? t('{NAME}: {count} ölçü', { NAME, count: tt.count }) : '');
    },
    onPoint(p) {
      if (tt.st === 'sel') {
        const w = isPointer(ed, p) ? rawWorld(ed, p) : p;
        const id = ed.hitTest(w[0], w[1], ed.tol(8), (it) => it.e.type === 'DIMENSION');
        if (id == null) { msg(ed, t('Ölçü seçin')); return; }
        const e = ed.doc.items.get(id).e;
        if (!isChainable(e) || !tt.begin(e, w)) { msg(ed, t('Bu ölçü türü zincirlenemez (doğrusal, hizalı, açısal veya koordinat ölçü seçin)'), true); return; }
        return;
      }
      const r = chainNext(tt.chain, p, { dli: tt.dli });
      if (!r) { msg(ed, t('Bu noktayla ölçü oluşmaz (sıfır değer)'), true); return; }
      const ids = addDims(ed, mode === 'baseline' ? t('Taban ölçü') : t('Sürekli ölçü'), [r.ent], tt.made);
      opts.onMade?.(ids);
      tt.hist.push({ chain: tt.chain, dli: tt.dli }); tt.chain = r.chain; tt.count++;
      msg(ed, t('Ölçü: {ent}', { ent: valText(r.ent) }));
    },
    onValue(s) {
      const v = up(s);
      if (v === 'S' && tt.st === 'pick') { tt.st = 'sel'; ed.setPrompt(pSel); return true; }
      if (v === 'U') {
        const ids = tt.made.pop();
        if (!ids) { msg(ed, t('Geri alınacak ölçü yok')); return true; }
        undoDims(ed, ids); tt.count = Math.max(0, tt.count - 1);
        if (tt.hist.length) ({ chain: tt.chain, dli: tt.dli } = tt.hist.pop()); // taban değiştirilmişse de o ölçünün kendi zincirine dönülür
        if (tt.st === 'sel') { tt.st = 'pick'; ed.setPrompt(pPick(tt.chain)); }
        msg(ed, t('Son ölçü geri alındı'));
        return true;
      }
      if (/^[A-Z]$/.test(v)) { msg(ed, t('Geçersiz seçenek: {s}', { s: s.trim() })); return true; }
      return false;
    },
    undoStep: () => tt.onValue('U'),
    finish() { if (tt.st === 'pick') { tt.st = 'sel'; ed.setPrompt(pSel); return; } tt.end(); },
    preview(ctx, r, c) {
      if (tt.st === 'sel') { const id = !ed.snap ? ed.hitTest(c[0], c[1], ed.tol(8), (it) => it.e.type === 'DIMENSION') : null; if (id != null) drawLabel(ctx, r, c, isChainable(ed.doc.items.get(id).e) ? t('Taban ölçüsü') : t('Desteklenmeyen ölçü')); return; }
      const res = chainNext(tt.chain, c, { dli: tt.dli });
      if (res) { prev(ctx, r, ed, res.ent); drawLabel(ctx, r, c, valText(res.ent)); }
    },
  };
  const L = lastDim(ed);
  if (!(L && tt.begin(L.e, null, true))) { tt.st = 'sel'; tt.prompt = pSel; }
  return tt;
}

// ---------------- QDIM ----------------

const QNAMES = { continuous: tc('ölçü', 'Sürekli'), staggered: t('Kademeli'), baseline: t('Taban'), ordinate: tc('ölçü', 'Koordinat'), radius: t('Yarıçap'), diameter: t('Çap') };

export function qdimTool(ed) {
  const ents = [...ed.sel].map((id) => ed.doc.items.get(id)?.e).filter(Boolean);
  const sel = qdimCollect(ents);
  if (!sel.points.length && !sel.circles.length) {
    msg(ed, t('QDIM: seçimde ölçülecek geometri yok (çizgi, polyline, daire, yay, blok, nokta)'), true);
    return { prompt: t('QDIM — Ölçülecek geometri yok (Enter / Esc)'), onPoint() { ed.finishTool(); } };
  }
  const prompt = () => t('QDIM ({v}) — Ölçü çizgisi konumu [Sürekli(C)/Kademeli(S)/Taban(B)/Koordinat(O)/Yarıçap(R)/Çap(D)/Referans noktası(P)]', { v: QNAMES[tt.mode] });
  const tt = {
    mode: smartDimSettings.qdimMode in QNAMES ? smartDimSettings.qdimMode : 'continuous', datum: null, st: 'loc', pts: [],
    skipSnapIds: new Set(ed.sel),
    build(c) {
      return qdimBuild(sel, c, { mode: tt.mode, ua: ed.ucs?.a || 0, dli: dliFor(ed, tt.props || (tt.props = curProps(ed))), datum: tt.datum, origin: ed.app.ordOrigin || (ed.ucs?.o ? [ed.ucs.o[0], ed.ucs.o[1]] : [0, 0]), props: tt.props });
    },
    onPoint(p) {
      if (tt.st === 'datum') { tt.datum = p; tt.st = 'loc'; ed.setPrompt(prompt()); msg(ed, t('Referans noktası: {v}, {v1}', { v: fmt(p[0]), v1: fmt(p[1]) })); return; }
      const out = tt.build(p);
      if (!out.length) {
        msg(ed, tt.mode === 'radius' || tt.mode === 'diameter' ? t('QDIM: seçimde daire/yay yok') : t('QDIM: ölçülecek en az iki farklı nokta gerekli'), true);
        return;
      }
      addDimensions(ed.doc, `QDIM (${QNAMES[tt.mode]})`, out);
      ed.sel.clear(); ed.selectionChanged();
      ed.finishTool(tn('QDIM: {n} ölçü ({v})', out.length, { v: QNAMES[tt.mode].toLocaleLowerCase(numLocale()) }));
    },
    onValue(s) {
      const v = up(s);
      if (v === 'P') { tt.st = 'datum'; ed.setPrompt(t('QDIM — Yeni referans noktası (taban ve koordinat ölçüleri için)')); return true; }
      const m = QDIM_MODES[v];
      if (!m) { if (/^[A-Z]$/.test(v)) { msg(ed, t('Geçersiz seçenek: {s}', { s: s.trim() })); return true; } return false; }
      tt.mode = m; smartDimSettings.qdimMode = m; ed.setPrompt(prompt());
      return true;
    },
    finish() { if (tt.st === 'datum') { tt.st = 'loc'; ed.setPrompt(prompt()); return; } ed.finishTool(); },
    preview(ctx, r, c) {
      if (tt.st === 'datum') return;
      const out = tt.build(c);
      for (const e of out.slice(0, 300)) prev(ctx, r, ed, e);
      drawLabel(ctx, r, c, tn('{v}: {n} ölçü', out.length, { v: QNAMES[tt.mode] }));
    },
  };
  tt.prompt = prompt();
  return tt;
}

// ---------------- DIMDLI ----------------

export function dimDliTool(ed) {
  const cur = getDli(ed);
  const auto = dliOf(0, ed.dimProps?.()._dimTxt);
  return {
    prompt: t('DIMDLI — Taban çizgisi aralığı <{v}> (0: otomatik, 1,5 × yazı yüksekliği)', { v: cur > 0 ? fmt(cur) : t('otomatik = {auto}', { auto: fmt(auto) }) }),
    onValue(s) {
      const v = String(s).trim() === '' ? 0 : parseNum(s);
      if (!(v >= 0) || !Number.isFinite(v)) return false;
      setDli(ed, v);
      ed.finishTool(v > 0 ? `DIMDLI = ${fmt(v)}` : t('DIMDLI otomatik (şu an {auto})', { auto: fmt(auto) }));
      return true;
    },
    finish() { ed.finishTool(); },
  };
}

