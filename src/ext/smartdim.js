// Akıllı ölçü komutları: DIM (nesneye göre tür seçen sürekli ölçü), DIMBASELINE (DBA), DIMCONTINUE (DCO), QDIM, DIMDLI.
// Saf hesaplar: src/smartdim.js · Belge: docs/features/smartdim.md
//   DIM   nesne seç (çizgi → doğrusal/hizalı imlece göre, daire → çap, yay → yarıçap, ikinci çizgi → açı) veya iki nokta;
//         A açısal · B taban · C sürekli · O koordinat · L katman · U geri al · Enter bitir
//   DBA / DCO  son (veya seçilen) doğrusal/hizalı/açısal/koordinat ölçüden zincir; S taban ölçüsü seç · U geri al
//   QDIM  seçili geometri → C sürekli · S kademeli · B taban · O koordinat · R yarıçap · D çap · P referans noktası
//   DIMDLI  taban çizgisi aralığı (0: otomatik = 1,5 × ölçü yazı yüksekliği)
import { registerCommand, registerTool, registerMenuItem, getHost } from '../ext-api.js';
import { linePath, previewEntity, drawLabel } from '../editor.js';
import { polySegmentAt } from '../measuregeom.js';
import {
  analyzePick, pickLabel, lineDimMode, autoRotation, linearDim, radialDim, arcLengthDim, arcAngleDim, angularLinesDim, angular3Dim,
  ordinateDim, ordinateAxis, isChainable, startChain, chainNext, styleOf, dliOf, qdimCollect, qdimBuild, QDIM_MODES, dimValue,
} from '../smartdim.js';

const FOLD = { İ: 'I', Ç: 'C', Ş: 'S', Ğ: 'G', Ü: 'U', Ö: 'O' };
/** Seçenek girişi: büyük harf, Türkçe harfler ASCII karşılığına (ç → C, ı/i → I …) */
const up = (s) => String(s).trim().toLocaleUpperCase('tr-TR').replace(/[İÇŞĞÜÖ]/g, (c) => FOLD[c]);
const fmt = (v, d = 3) => (+(+v).toFixed(d)).toLocaleString('tr-TR', { maximumFractionDigits: d });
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
registerMenuItem({ label: 'Akıllı ölçü — nesneye göre tür (DIM)', kbd: 'DIM', run: () => getHost().editor.run('smartdim') });
registerMenuItem({ label: 'Taban çizgili ölçü (DIMBASELINE)', kbd: 'DBA', run: () => getHost().editor.run('dimbaseline') });
registerMenuItem({ label: 'Sürekli / zincir ölçü (DIMCONTINUE)', kbd: 'DCO', run: () => getHost().editor.run('dimcontinue') });
registerMenuItem({ label: 'Hızlı ölçü — aks / armatür zinciri (QDIM)', kbd: 'QDIM', run: () => getHost().editor.run('qdim') });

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
  const v = ed.app?.dimStyle?.dli;
  if (v != null) return +v || 0;
  try { return +(globalThis.localStorage?.getItem(DLI_KEY) || 0) || 0; } catch { return 0; }
}
function setDli(ed, v) {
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
  const ids = ed.doc.addEntities(label, ents);
  if (ids?.length) made?.push(ids);
  return ids;
}
/** Komut içi geri al: son ekleme geri alma yığınının tepesindeyse UNDO, değilse silme adımı */
function undoDims(ed, ids) {
  if (!ids?.length) return false;
  const top = ed.doc.undoStack?.at(-1);
  if (top && top.changes?.length >= ids.length && ids.every((id, i) => top.changes[i]?.id === id && top.changes[i].before == null)) ed.doc.undo();
  else ed.doc.deleteIds('Ölçü geri al', ids.filter((id) => ed.doc.items.has(id)));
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
  if (!force && ((!anySnap && ed.snap && ed.snap.k !== 'quad') || !isPointer(ed, p))) return null;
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
const valText = (e) => { const v = dimValue(e); if (v == null) return ''; return e._kind === 'ang' ? `${fmt(v, 2)}°` : fmt(v); };

/** Yazı geçersiz kılma isteği (T): '<>' ölçü değeri; boş Enter: otomatik */
function askText(ed, t, backPrompt) {
  t.askText = true;
  ed.setPrompt('Ölçü yazısı (<> = ölçülen değer, Enter: otomatik)');
  t.textBack = backPrompt;
}
function textValue(ed, t, s) {
  t.askText = false; t.text = s === '' ? '' : s;
  ed.setPrompt(t.textBack);
  if (t.text) msg(ed, `Ölçü yazısı: ${t.text}`);
}

// ---------------- DIM ----------------

const DIM_MAIN = 'DIM — Nesne seçin veya 1. uzatma çizgisi başlangıcı [Açısal(A)/Taban(B)/Sürekli(C)/Koordinat(O)/Katman(L)/Geri al(U)] (Enter: bitir)';
const P_LINE = 'DIM — Ölçü çizgisi konumu veya açı için 2. çizgi [Yatay(H)/Düşey(V)/Döndür(R)/Hizalı(A)/Yazı(T)/Geri(U)]';
const P_PTS = 'DIM — Ölçü çizgisi konumu [Yatay(H)/Düşey(V)/Döndür(R)/Hizalı(A)/Yazı(T)/Geri(U)]';
const P_CIRC = (m, arc) => `DIM ${{ dia: 'ÇAP', rad: 'YARIÇAP', arclen: 'YAY BOYU', ang: 'AÇI' }[m]} — Ölçü konumu [Yarıçap(R)/Çap(D)${arc ? '/Yay boyu(L)/Açı(A)' : ''}/Yazı(T)/Geri(U)]`;

export function smartDimTool(ed) {
  const t = {
    prompt: DIM_MAIN, st: 'main', pts: [], made: [], text: '', lock: null, kind: null, src: null, rmode: null, count: 0,
    base: () => t.pts.at(-1) ?? null,
    reset(m) { t.st = 'main'; t.pts = []; t.kind = null; t.src = null; t.lock = null; t.text = ''; t.rmode = null; t.l1 = null; t.mk = null; ed.setPrompt(DIM_MAIN); if (m) msg(ed, m); },
    /** Konum bekleyen durum için ölçü */
    make(c) {
      const o = { props: t.props || (t.props = curProps(ed)), text: t.text };
      const ua = ed.ucs?.a || 0;
      if (t.kind === 'line' || t.kind === 'pts') {
        const [a, b] = t.kind === 'line' ? [t.src.pk.a, t.src.pk.b] : t.pts;
        let mode;
        if (t.lock === 'H') mode = { aligned: false, rot: ua };
        else if (t.lock === 'V') mode = { aligned: false, rot: ua + Math.PI / 2 };
        else if (t.lock === 'A') mode = { aligned: true, rot: 0 };
        else if (typeof t.lock === 'number') mode = { aligned: false, rot: t.lock };
        else mode = t.kind === 'line' ? lineDimMode(a, b, c, ua) : { aligned: false, rot: autoRotation(a, b, c, ua) };
        return linearDim(a, b, c, { ...mode, ...o });
      }
      if (t.kind === 'round') {
        const pk = t.src.pk;
        if (t.rmode === 'rad' || t.rmode === 'dia') return radialDim(t.rmode, pk.center, pk.radius, c, o);
        if (t.rmode === 'arclen') return arcLengthDim(pk, c, o);
        if (t.rmode === 'ang') return arcAngleDim(pk, c, o);
      }
      return t.mk ? t.mk(c, o) : null;
    },
    place(c) {
      const e = t.make(c);
      if (!e) { msg(ed, 'Ölçü oluşturulamadı (sıfır değer veya paralel çizgiler)', true); return false; }
      addDims(ed, 'Akıllı ölçü', [e], t.made);
      t.count++;
      t.props = null;
      t.reset(`Ölçü: ${valText(e)}`);
      return true;
    },
    startChain(mode) {
      const L = lastDim(ed);
      const sub = chainTool(ed, mode, { back: () => { ed.tool = t; t.reset(); }, onMade: (ids) => { t.made.push(ids); t.count++; } });
      sub.name = t.name;
      ed.tool = sub;
      ed.setPrompt(sub.prompt);
      if (!L) msg(ed, 'Son ölçü yok — taban ölçüsünü seçin');
    },
    onPoint(p) {
      if (t.askText) return;
      switch (t.st) {
        case 'main': {
          const o = pickObject(ed, p);
          if (o) {
            t.src = o;
            if (o.pk.kind === 'line') { t.kind = 'line'; t.st = 'place'; ed.setPrompt(P_LINE); }
            else { t.kind = 'round'; t.rmode = o.pk.kind === 'circle' ? 'dia' : 'rad'; t.st = 'place'; ed.setPrompt(P_CIRC(t.rmode, o.pk.kind === 'arc')); }
            return;
          }
          t.pts = [p]; t.st = 'p2'; ed.setPrompt('DIM — 2. uzatma çizgisi başlangıcı'); return;
        }
        case 'p2':
          if (Math.hypot(p[0] - t.pts[0][0], p[1] - t.pts[0][1]) < 1e-12) { msg(ed, 'İkinci nokta birinciyle aynı', true); return; }
          t.pts.push(p); t.kind = 'pts'; t.st = 'place'; ed.setPrompt(P_PTS); return;
        case 'place': {
          if (t.kind === 'line') {
            const o = pickObject(ed, p, { types: new Set(['LINE', 'LWPOLYLINE', 'POLYLINE2D']) });
            const l1 = { a: t.src.pk.a, b: t.src.pk.b, pick: t.src.w }, l2 = o?.pk.kind === 'line' ? { a: o.pk.a, b: o.pk.b, pick: o.w } : null;
            // paralel 2. çizgi (duvarın öbür yüzü, kablo kanalı kenarı, aks): açı yok → tıklama ölçü çizgisi konumudur
            if (l2 && !(o.id === t.src.id && o.pk.seg === t.src.pk.seg) && angularLinesDim(l1, l2, p)) {
              t.kind = 'ang'; t.mk = (c, opt) => angularLinesDim(l1, l2, c, opt); t.lock = null;
              ed.setPrompt('DIM AÇI — Ölçü yayının konumu [Yazı(T)/Geri(U)]');
              return;
            }
          }
          t.place(p); return;
        }
        case 'angSel': {
          const o = pickObject(ed, p);
          if (!o) { t.pts = [p]; t.st = 'angV1'; ed.setPrompt('DIM AÇI — 1. kol noktası'); return; } // boş alana tıklama: köşe
          if (o.pk.kind === 'line') { t.l1 = { a: o.pk.a, b: o.pk.b, pick: o.w, id: o.id, seg: o.pk.seg }; t.st = 'angL2'; ed.setPrompt('DIM AÇI — 2. çizgiyi seçin'); return; }
          if (o.pk.kind === 'arc') { t.src = o; t.kind = 'round'; t.rmode = 'ang'; t.st = 'place'; ed.setPrompt(P_CIRC('ang', true)); return; }
          const pk = o.pk, a = Math.atan2(o.w[1] - pk.center[1], o.w[0] - pk.center[0]);
          t.pts = [pk.center, [pk.center[0] + pk.radius * Math.cos(a), pk.center[1] + pk.radius * Math.sin(a)]];
          t.st = 'angC2'; ed.setPrompt('DIM AÇI — Açının 2. uç noktası'); return;
        }
        case 'angL2': {
          // yalnız nesne beklenir: köşedeki uç/orta/kesişim yakalaması seçimi engellemesin
          const o = pickObject(ed, p, { force: !isPointer(ed, p), anySnap: true, types: new Set(['LINE', 'LWPOLYLINE', 'POLYLINE2D']) });
          if (!o || o.pk.kind !== 'line' || (o.id === t.l1.id && o.pk.seg === t.l1.seg)) { msg(ed, 'İkinci bir çizgi seçin'); return; }
          const l1 = t.l1, l2 = { a: o.pk.a, b: o.pk.b, pick: o.w };
          if (!angularLinesDim(l1, l2, p)) { msg(ed, 'Çizgiler paralel — açı ölçülemez', true); return; }
          t.kind = 'ang'; t.mk = (c, opt) => angularLinesDim(l1, l2, c, opt); t.st = 'place';
          ed.setPrompt('DIM AÇI — Ölçü yayının konumu [Yazı(T)/Geri(U)]'); return;
        }
        case 'angC2': {
          const [c0, p1] = t.pts;
          if (Math.hypot(p[0] - c0[0], p[1] - c0[1]) < 1e-12) return;
          t.kind = 'ang'; t.mk = (c, opt) => angular3Dim(c0, p1, p, c, opt); t.st = 'place'; t.pts = [c0, p1, p];
          ed.setPrompt('DIM AÇI — Ölçü yayının konumu [Yazı(T)/Geri(U)]'); return;
        }
        case 'angV': t.pts = [p]; t.st = 'angV1'; ed.setPrompt('DIM AÇI — 1. kol noktası'); return;
        case 'angV1': t.pts.push(p); t.st = 'angV2'; ed.setPrompt('DIM AÇI — 2. kol noktası'); return;
        case 'angV2': {
          const [v, p1] = t.pts;
          t.pts.push(p);
          t.kind = 'ang'; t.mk = (c, opt) => angular3Dim(v, p1, p, c, opt); t.st = 'place';
          ed.setPrompt('DIM AÇI — Ölçü yayının konumu [Yazı(T)/Geri(U)]'); return;
        }
        case 'ordF': {
          const f = p, og = ed.app.ordOrigin || [0, 0];
          t.pts = [f]; t.kind = 'ord'; t.st = 'place';
          t.mk = (c, opt) => ordinateDim(f, c, og, ordinateAxis(f, c), opt);
          ed.setPrompt('DIM KOORDİNAT — Kılavuz ucu (yatay → Y, düşey → X değeri) [Yazı(T)/Geri(U)]'); return;
        }
        default: break;
      }
    },
    onValue(s) {
      if (t.askText) { textValue(ed, t, s); return true; }
      if (t.st === 'layer') {
        const v = s.trim();
        if (v === '.' || v === '') { smartDimSettings.layer = null; msg(ed, 'Ölçüler geçerli katmana çizilecek'); }
        else { smartDimSettings.layer = v; if (!ed.doc.layers.has(v)) { ed.doc.addLayer(v); ed.app?.onLayers?.(); } msg(ed, `Ölçü katmanı: ${v}`); }
        t.props = null; t.reset(); return true;
      }
      const v = up(s);
      // tanınmayan tek harf: komut değiştirmek yerine uyarı (AutoCAD "geçersiz seçenek")
      const bad = () => { if (/^[A-Z]$/.test(v)) { msg(ed, `Geçersiz seçenek: ${s.trim()}`); return true; } return false; };
      if (t.st === 'main') {
        if (v === 'A') { t.st = 'angSel'; ed.setPrompt('DIM AÇI — Yay, daire veya çizgi seçin ya da köşe noktası (Enter: köşe belirt)'); return true; }
        if (v === 'B') { t.startChain('baseline'); return true; }
        if (v === 'C') { t.startChain('continue'); return true; }
        if (v === 'O') { t.st = 'ordF'; ed.setPrompt('DIM KOORDİNAT — Özellik noktası'); return true; }
        if (v === 'L') { t.st = 'layer'; ed.setPrompt(`DIM KATMAN — Ölçü katmanı adı (. = geçerli katman) <${smartDimSettings.layer || 'geçerli'}>`); return true; }
        if (v === 'U') {
          const ids = t.made.pop();
          if (!ids) { msg(ed, 'Geri alınacak ölçü yok'); return true; }
          undoDims(ed, ids); t.count = Math.max(0, t.count - 1); msg(ed, 'Son ölçü geri alındı'); return true;
        }
        return bad();
      }
      if (v === 'U') { t.reset('Seçim geri alındı'); return true; }
      if (t.st !== 'place') return bad();
      if (v === 'T') { askText(ed, t, t.prompt); return true; }
      if (t.kind === 'line' || t.kind === 'pts') {
        if (v === 'H' || v === 'Y') { t.lock = 'H'; msg(ed, 'Yatay ölçü'); return true; }
        if (v === 'V' || v === 'D') { t.lock = 'V'; msg(ed, 'Düşey ölçü'); return true; }
        if (v === 'A') { t.lock = 'A'; msg(ed, 'Hizalı ölçü'); return true; }
        if (v === 'R') { t.askRot = true; ed.setPrompt('DIM — Ölçü çizgisi açısı (°)'); return true; }
        if (t.askRot) {
          const a = +s.replace(',', '.');
          if (!Number.isFinite(a)) return false;
          t.askRot = false; t.lock = (a * Math.PI) / 180 + (ed.ucs?.a || 0);
          ed.setPrompt(t.kind === 'line' ? P_LINE : P_PTS); return true;
        }
        return bad();
      }
      if (t.kind === 'round') {
        const m = v === 'R' || v === 'Y' ? 'rad' : v === 'D' || v === 'C' ? 'dia' : v === 'L' ? 'arclen' : v === 'A' ? 'ang' : null;
        if (!m) return bad();
        if ((m === 'arclen' || m === 'ang') && t.src.pk.kind !== 'arc') { msg(ed, 'Yay boyu ve açı yalnız yayda', true); return true; }
        t.rmode = m; ed.setPrompt(P_CIRC(m, t.src.pk.kind === 'arc')); return true;
      }
      return bad();
    },
    finish() {
      if (t.askText) { textValue(ed, t, ''); return; }
      if (t.askRot) { t.askRot = false; ed.setPrompt(t.kind === 'line' ? P_LINE : P_PTS); return; }
      if (t.st === 'main') { ed.finishTool(t.count ? `DIM: ${t.count} ölçü` : ''); return; }
      if (t.st === 'angSel') { t.st = 'angV'; ed.setPrompt('DIM AÇI — Açı köşesi'); return; }
      if (t.st === 'layer') { t.reset(); return; }
      t.reset();
    },
    preview(ctx, r, c) {
      if (t.askText) return;
      if (t.st === 'main' || t.st === 'angSel') {
        const o = pickObject(ed, c);
        if (o) { drawPick(ctx, r, o.pk); drawLabel(ctx, r, c, t.st === 'main' ? pickLabel(o.pk) : 'Açısal ölçü'); }
        return;
      }
      if (t.st === 'p2' || t.st === 'angV1' || t.st === 'angV2') { linePath(ctx, r, [t.pts.at(-1), c]); if (t.st === 'angV2') linePath(ctx, r, [t.pts[0], c]); return; }
      if (t.st === 'angL2') { if (t.l1) drawPick(ctx, r, { kind: 'line', a: t.l1.a, b: t.l1.b }); const o = pickObject(ed, c, { anySnap: true }); if (o?.pk.kind === 'line') drawPick(ctx, r, o.pk); return; }
      if (t.st === 'angC2') { linePath(ctx, r, [t.pts[0], t.pts[1]]); linePath(ctx, r, [t.pts[0], c]); return; }
      if (t.st === 'place') {
        if (t.src) drawPick(ctx, r, t.src.pk);
        if (t.kind === 'line') {
          const o = pickObject(ed, c, { types: new Set(['LINE', 'LWPOLYLINE', 'POLYLINE2D']) });
          if (o && o.pk.kind === 'line' && !(o.id === t.src.id && o.pk.seg === t.src.pk.seg)
            && angularLinesDim({ a: t.src.pk.a, b: t.src.pk.b, pick: t.src.w }, { a: o.pk.a, b: o.pk.b, pick: o.w }, c)) { drawPick(ctx, r, o.pk); drawLabel(ctx, r, c, 'Açısal ölçü (2. çizgi)'); return; }
        }
        const e = t.make(c);
        prev(ctx, r, ed, e);
        if (e) drawLabel(ctx, r, c, valText(e));
      }
    },
  };
  return t;
}

// ---------------- DIMBASELINE / DIMCONTINUE ----------------

/**
 * Taban çizgili / sürekli ölçü aracı. opts.back: DIM içinden çağrıldığında dönüş; opts.onMade(ids): oluşturulan ölçüler.
 */
export function chainTool(ed, mode, opts = {}) {
  const NAME = mode === 'baseline' ? 'TABAN ÖLÇÜ (DIMBASELINE)' : 'SÜREKLİ ÖLÇÜ (DIMCONTINUE)';
  const pPick = (ch) => (ch?.kind === 'ord'
    ? `${NAME} — Özellik noktası [Seç(S)/Geri al(U)] <Seç>`
    : `${NAME} — 2. uzatma çizgisi başlangıcı [Seç(S)/Geri al(U)] <Seç>`);
  const pSel = `${NAME} — Taban ölçüsünü seçin (doğrusal, hizalı, açısal, koordinat) (Enter: bitir)`;
  const t = {
    st: 'sel', chain: null, hist: [], made: [], count: 0, pts: [],
    base: () => (t.chain?.kind === 'linear' ? t.chain.from : t.chain?.kind === 'ang' ? t.chain.c : null),
    begin(e, pick, quiet = false) {
      const style = styleOf(e, curProps(ed));
      const ch = startChain(e, mode, pick, style);
      if (!ch) return false;
      t.chain = ch; t.dli = dliFor(ed, style);
      t.hist = []; t.st = 'pick';
      if (quiet) t.prompt = pPick(ch); else ed.setPrompt(pPick(ch));
      return true;
    },
    end() {
      if (opts.back) { opts.back(); if (t.count) msg(ed, `${t.count} ölçü eklendi`); return; }
      ed.finishTool(t.count ? `${NAME}: ${t.count} ölçü` : '');
    },
    onPoint(p) {
      if (t.st === 'sel') {
        const w = isPointer(ed, p) ? rawWorld(ed, p) : p;
        const id = ed.hitTest(w[0], w[1], ed.tol(8), (it) => it.e.type === 'DIMENSION');
        if (id == null) { msg(ed, 'Ölçü seçin'); return; }
        const e = ed.doc.items.get(id).e;
        if (!isChainable(e) || !t.begin(e, w)) { msg(ed, 'Bu ölçü türü zincirlenemez (doğrusal, hizalı, açısal veya koordinat ölçü seçin)', true); return; }
        return;
      }
      const r = chainNext(t.chain, p, { dli: t.dli });
      if (!r) { msg(ed, 'Bu noktayla ölçü oluşmaz (sıfır değer)', true); return; }
      const ids = addDims(ed, mode === 'baseline' ? 'Taban ölçü' : 'Sürekli ölçü', [r.ent], t.made);
      opts.onMade?.(ids);
      t.hist.push(t.chain); t.chain = r.chain; t.count++;
      msg(ed, `Ölçü: ${valText(r.ent)}`);
    },
    onValue(s) {
      const v = up(s);
      if (v === 'S' && t.st === 'pick') { t.st = 'sel'; ed.setPrompt(pSel); return true; }
      if (v === 'U') {
        const ids = t.made.pop();
        if (!ids) { msg(ed, 'Geri alınacak ölçü yok'); return true; }
        undoDims(ed, ids); t.count = Math.max(0, t.count - 1);
        if (t.hist.length) t.chain = t.hist.pop();
        msg(ed, 'Son ölçü geri alındı');
        return true;
      }
      if (/^[A-Z]$/.test(v)) { msg(ed, `Geçersiz seçenek: ${s.trim()}`); return true; }
      return false;
    },
    finish() { if (t.st === 'pick') { t.st = 'sel'; ed.setPrompt(pSel); return; } t.end(); },
    preview(ctx, r, c) {
      if (t.st === 'sel') { const id = !ed.snap ? ed.hitTest(c[0], c[1], ed.tol(8), (it) => it.e.type === 'DIMENSION') : null; if (id != null) drawLabel(ctx, r, c, isChainable(ed.doc.items.get(id).e) ? 'Taban ölçüsü' : 'Desteklenmeyen ölçü'); return; }
      const res = chainNext(t.chain, c, { dli: t.dli });
      if (res) { prev(ctx, r, ed, res.ent); drawLabel(ctx, r, c, valText(res.ent)); }
    },
  };
  const L = lastDim(ed);
  if (!(L && t.begin(L.e, null, true))) { t.st = 'sel'; t.prompt = pSel; }
  return t;
}

// ---------------- QDIM ----------------

const QNAMES = { continuous: 'Sürekli', staggered: 'Kademeli', baseline: 'Taban', ordinate: 'Koordinat', radius: 'Yarıçap', diameter: 'Çap' };

export function qdimTool(ed) {
  const ents = [...ed.sel].map((id) => ed.doc.items.get(id)?.e).filter(Boolean);
  const sel = qdimCollect(ents);
  if (!sel.points.length && !sel.circles.length) {
    msg(ed, 'QDIM: seçimde ölçülecek geometri yok (çizgi, polyline, daire, yay, blok, nokta)', true);
    return { prompt: 'QDIM — Ölçülecek geometri yok (Enter / Esc)', onPoint() { ed.finishTool(); } };
  }
  const prompt = () => `QDIM (${QNAMES[t.mode]}) — Ölçü çizgisi konumu [Sürekli(C)/Kademeli(S)/Taban(B)/Koordinat(O)/Yarıçap(R)/Çap(D)/Referans noktası(P)]`;
  const t = {
    mode: smartDimSettings.qdimMode in QNAMES ? smartDimSettings.qdimMode : 'continuous', datum: null, st: 'loc', pts: [],
    skipSnapIds: new Set(ed.sel),
    build(c) {
      return qdimBuild(sel, c, { mode: t.mode, ua: ed.ucs?.a || 0, dli: dliFor(ed, t.props || (t.props = curProps(ed))), datum: t.datum, origin: ed.app.ordOrigin || [0, 0], props: t.props });
    },
    onPoint(p) {
      if (t.st === 'datum') { t.datum = p; t.st = 'loc'; ed.setPrompt(prompt()); msg(ed, `Referans noktası: ${fmt(p[0])}, ${fmt(p[1])}`); return; }
      const out = t.build(p);
      if (!out.length) {
        msg(ed, t.mode === 'radius' || t.mode === 'diameter' ? 'QDIM: seçimde daire/yay yok' : 'QDIM: ölçülecek en az iki farklı nokta gerekli', true);
        return;
      }
      ed.doc.addEntities(`QDIM (${QNAMES[t.mode]})`, out);
      ed.sel.clear(); ed.selectionChanged();
      ed.finishTool(`QDIM: ${out.length} ölçü (${QNAMES[t.mode].toLocaleLowerCase('tr-TR')})`);
    },
    onValue(s) {
      const v = up(s);
      if (v === 'P') { t.st = 'datum'; ed.setPrompt('QDIM — Yeni referans noktası (taban ve koordinat ölçüleri için)'); return true; }
      const m = QDIM_MODES[v];
      if (!m) { if (/^[A-Z]$/.test(v)) { msg(ed, `Geçersiz seçenek: ${s.trim()}`); return true; } return false; }
      t.mode = m; smartDimSettings.qdimMode = m; ed.setPrompt(prompt());
      return true;
    },
    finish() { if (t.st === 'datum') { t.st = 'loc'; ed.setPrompt(prompt()); return; } ed.finishTool(); },
    preview(ctx, r, c) {
      if (t.st === 'datum') return;
      const out = t.build(c);
      for (const e of out.slice(0, 300)) prev(ctx, r, ed, e);
      drawLabel(ctx, r, c, `${QNAMES[t.mode]}: ${out.length} ölçü`);
    },
  };
  t.prompt = prompt();
  return t;
}

// ---------------- DIMDLI ----------------

export function dimDliTool(ed) {
  const cur = getDli(ed);
  const auto = dliOf(0, ed.dimProps?.()._dimTxt);
  return {
    prompt: `DIMDLI — Taban çizgisi aralığı <${cur > 0 ? fmt(cur) : `otomatik = ${fmt(auto)}`}> (0: otomatik, 1,5 × yazı yüksekliği)`,
    onValue(s) {
      const v = +String(s).replace(',', '.');
      if (!(v >= 0) || !Number.isFinite(v)) return false;
      setDli(ed, v);
      ed.finishTool(v > 0 ? `DIMDLI = ${fmt(v)}` : `DIMDLI otomatik (şu an ${fmt(auto)})`);
      return true;
    },
    finish() { ed.finishTool(); },
  };
}

