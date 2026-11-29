// Geometri araçları: BOUNDARY (BO), WIPEOUT, MEASUREGEOM (MEA), gelişmiş MATCHPROP (MA, "A" ayarları).
// Saf hesaplar: src/boundtools.js, src/wipeout.js, src/measuregeom.js, src/matchprop.js
//   BO   iç noktaya tıklayın → kapalı LWPOLYLINE (yaylar geri kazanılır); A = ada algılama aç/kapat, G = son seçimi geri al, Enter = oluştur
//   WIPEOUT  noktalar (Enter: oluştur) | P = kapalı polyline'dan | Ç = çerçeveler AÇIK/KAPALI (çizimdeki tüm maskeler)
//   MEA  M = mesafe (Ç: çoklu nokta) | Y = yarıçap | A = açı (yay, daire, iki çizgi veya Enter: köşe) | L = alan (N nesne, E ekle, Ç çıkar)
//   MA   kaynak nesne → hedefler (tıklama veya boş alanda pencere); A = Özellik ayarları (onay kutuları)
import { registerCommand, registerTool, registerAction, registerMenuItem, registerDxfWriter, registerDxfFinalizer, getHost, getSysvar } from '../ext-api.js';
import { linePath, previewEntity, drawLabel, newId } from '../editor.js';
import { bulgePts } from '../geometry.js';
import { regionPolylines, ringArea } from '../boundtools.js';
import { pickRegion } from '../gaptol.js';
import { gapTolOption, gapTolEnter } from './gaptol.js';
import { makeWipeout, wipeoutDxfWriter, wipeoutDxfFinalizer } from '../wipeout.js';
import { distanceInfo, pathLength, polygonInfo, radiusInfo, arcAngle, angleAtVertex, angleBetweenLines, lineSegmentAt, polySegmentAt, entityAreaInfo, toSquareMeters, AreaTotal } from '../measuregeom.js';
import { MATCH_PROPS, defaultMatchSettings, matchProps, settingsSummary } from '../matchprop.js';

const clone = (o) => structuredClone(o);
/** Sayı biçimi (tr-TR, üstel gösterim yok): 23.497.345,175 */
export const fmt = (v, d = 3) => (+(+v).toFixed(d)).toLocaleString('tr-TR', { maximumFractionDigits: d });
const FOLD = { İ: 'I', Ç: 'C', Ş: 'S', Ğ: 'G', Ü: 'U', Ö: 'O' };
/** Seçenek girişi: büyük harf, Türkçe harfler ASCII karşılığına (ç→C, ı/i→I …) */
const up = (s) => s.trim().toLocaleUpperCase('tr-TR').replace(/[İÇŞĞÜÖ]/g, (c) => FOLD[c]);
const PREF_KEY = 'voltcad.matchprop';

function loadMatchSettings() {
  const d = defaultMatchSettings();
  try { const o = JSON.parse(globalThis.localStorage?.getItem(PREF_KEY) || 'null'); if (o && typeof o === 'object') for (const k of Object.keys(d)) if (typeof o[k] === 'boolean') d[k] = o[k]; } catch { /* yok say */ }
  return d;
}
function saveMatchSettings(s) { try { globalThis.localStorage?.setItem(PREF_KEY, JSON.stringify(s)); } catch { /* yok say */ } }

/** Oturum ayarları (komutlar arasında korunur) */
export const geomSettings = { islands: true, arcs: true, wipeFrame: true, matchprop: loadMatchSettings() };

registerCommand(['BO', 'BOUNDARY', 'BPOLY', 'SINIR', 'SINIROLUSTUR'], 'boundary');
registerCommand(['WIPEOUT', 'MASKE', 'ORTU'], 'wipeout');
registerCommand(['MEA', 'MEASUREGEOM', 'GEOOLC', 'OLCGEO'], 'measuregeom');
registerCommand(['MATCHPROPAYAR', 'OZELLIKAYAR'], 'matchpropset');
registerTool('boundary', (ed) => boundaryTool(ed));
registerTool('wipeout', (ed) => wipeoutTool(ed));
registerTool('measuregeom', (ed) => measureGeomTool(ed));
registerTool('matchprop', (ed) => matchPropTool(ed));
registerAction('matchpropset', () => { openMatchSettings(); });
registerMenuItem({ label: 'Sınır oluştur — iç noktadan polyline (BOUNDARY)', kbd: 'BO', run: () => getHost().editor.run('boundary') });
registerMenuItem({ label: 'Maske / Wipeout', kbd: 'WIPEOUT', run: () => getHost().editor.run('wipeout') });
registerMenuItem({ label: 'Geometri ölç — mesafe, yarıçap, açı, alan (MEASUREGEOM)', kbd: 'MEA', run: () => getHost().editor.run('measuregeom') });
registerMenuItem({ label: 'Özellik eşle ayarları…', kbd: 'MA → A', run: () => openMatchSettings() });
registerDxfWriter(wipeoutDxfWriter);
registerDxfFinalizer(wipeoutDxfFinalizer);

// ---------------- ortak yardımcılar ----------------
const msg = (ed, s, err = false) => ed.app.message?.(s, err);
const ptsOf = (flat) => { const o = []; for (let i = 0; i < flat.length; i += 2) o.push([flat[i], flat[i + 1]]); return o; };
const centroid = (pts) => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];

/** Alan metni: "12,5 mm² = 0,0000125 m²" (birim biliniyorsa m² karşılığı) */
export function areaText(ed, A) {
  const u = ed.unitName?.() || '';
  const m2 = toSquareMeters(A, ed.doc.units);
  return `${fmt(A)}${u ? ' ' + u + '²' : ''}${m2 != null && ed.doc.units !== 6 ? ` = ${fmt(m2, Math.abs(m2) < 1 ? 6 : 3)} m²` : ''}`;
}
const lenText = (ed, d) => `${fmt(d)}${ed.unitName?.() ? ' ' + ed.unitName() : ''}`;
/** Etkin UCS: X ekseni açısı (rad) ve dünya → UCS nokta dönüşümü (UCS yoksa dünya) */
const ucsRot = (ed) => +ed.ucs?.a || 0;
const toUcs = (ed, p) => (ed.ucs && ed.toU ? ed.toU(p) : p);
const ucsTag = (ed) => (ed.ucs ? ' (UCS)' : '');

function ringPath(ctx, r, ring) {
  ctx.beginPath();
  for (let i = 0; i < ring.length; i += 2) { const [x, y] = r.toScreen(ring[i], ring[i + 1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
  ctx.closePath();
}

/** Çok satırlı sonuç etiketi (kaplama) */
function tag(ctx, r, at, lines, color = '#ffd27a', dy = 0) {
  const [x, y0] = r.toScreen(at[0], at[1]);
  const y = y0 + dy;
  ctx.save(); ctx.font = '12px system-ui, sans-serif';
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 12;
  ctx.fillStyle = 'rgba(20,20,28,.88)'; ctx.fillRect(x + 12, y - 8, w, lines.length * 16 + 8);
  ctx.fillStyle = color; lines.forEach((l, i) => ctx.fillText(l, x + 18, y + 10 + i * 16));
  ctx.restore();
}

/** Nesnenin çizim ilkellerini kesikli turuncu vurgular (yazılar önizleme ile) */
function highlightItem(ctx, r, ed, it) {
  if (it.prims.some((p) => p.t === 'text') && it.prims.length < 50) { previewEntity(ctx, r, ed, it.e); return; }
  const path = new Path2D();
  let budget = 100000;
  for (const p of it.prims) {
    const rings = p.t === 'pl' ? [p.pts] : p.t === 'fill' || p.t === 'wipe' ? p.rings : [];
    for (const rg of rings) for (let i = 0; i < rg.length && budget-- > 0; i += 2) { const [x, y] = r.toScreen(rg[i], rg[i + 1]); i ? path.lineTo(x, y) : path.moveTo(x, y); }
  }
  ctx.save(); ctx.strokeStyle = 'rgba(255,176,32,.95)'; ctx.lineWidth = 2; ctx.setLineDash([6, 3]); ctx.stroke(path); ctx.restore();
}

/** Nesneyi tıklanan noktadan seç (kilitli/görünmez katmanlar hariç) */
const pick = (ed, p, filter = null) => ed.hitTest(p[0], p[1], ed.tol(8), filter);

// ==================== BOUNDARY (BO) ====================
const sameRing = (a, b) => a.length === b.length && Math.abs(ringArea(a) - ringArea(b)) <= 1e-9 * Math.abs(ringArea(a)) && a.every((v, i) => Math.abs(v - b[i]) <= 1e-9 * (Math.abs(v) + 1));

export function boundaryTool(ed) {
  const picks = []; // {p, region}
  // HPGAPTOL > 0: tolerans içindeki açıklıklar düz köprüyle kapatılır; bölge ekrana sığmıyorsa arama büyütülür (src/gaptol.js)
  const compute = (p) => pickRegion(ed.doc, p[0], p[1], ed.r?.viewRect?.() || ed.doc.extents?.(false) || [-1e9, -1e9, 1e9, 1e9], { islands: geomSettings.islands, gapTol: getSysvar('HPGAPTOL', 0) });
  const t = {
    prompt: '',
    refresh() {
      t.prompt = `SINIR (BO) [ada algılama: ${geomSettings.islands ? 'AÇIK' : 'KAPALI'}] — İç noktaya tıklayın (${picks.length} bölge) · A=Ada algılama G=Geri al T=Boşluk toleransı (${fmt(getSysvar('HPGAPTOL', 0), 6)}) · Enter: oluştur`;
      ed.setPrompt(t.prompt);
    },
    onPoint(p) {
      const reg = compute(p);
      if (reg?.tooMany) { msg(ed, 'Ekranda çok fazla nesne var — bölgeye yakınlaştırıp tekrar deneyin', true); return; }
      if (!reg) { msg(ed, `Kapalı sınır bulunamadı (bölge kapalı olmalı${getSysvar('HPGAPTOL', 0) > 0 ? ` veya açıklıklar HPGAPTOL = ${fmt(getSysvar('HPGAPTOL', 0), 6)} değerinden küçük olmalı` : '; açıklıklar için T ile boşluk toleransı verin'})`, true); return; }
      if (picks.some((q) => sameRing(q.region.outer, reg.outer))) { msg(ed, 'Bu bölge zaten seçildi'); return; }
      picks.push({ p, region: reg });
      msg(ed, `Bölge ${picks.length}: net alan ${areaText(ed, regionPolylines(reg, { arcs: geomSettings.arcs }).area)}${reg.islands.length ? ` (${reg.islands.length} ada düşüldü)` : ''}${reg.bridges?.length ? ` — ${reg.bridges.length} boşluk köprülendi` : ''}${reg.expanded ? ' — bölge ekran dışına taşıyor, tüm sınır kullanıldı' : ''}`);
      t.refresh();
    },
    onValue(s) {
      // T: boşluk toleransı (HPGAPTOL); seçilmiş bölgeler yeni değerle yeniden hesaplanır
      if (gapTolOption(ed, s, t, () => { for (const q of picks) q.region = compute(q.p) || q.region; t.refresh(); })) return true;
      const v = up(s);
      if (/^(A|ADA|I|ISLAND)$/.test(v)) {
        geomSettings.islands = !geomSettings.islands;
        for (const q of picks) q.region = compute(q.p) || q.region; // seçilmiş bölgeler yeni ayarla yeniden hesaplanır
        msg(ed, `Ada algılama ${geomSettings.islands ? 'AÇIK — iç kapalı halkalar ayrı sınır olur' : 'KAPALI — yalnız dış sınır'}`);
        t.refresh(); return true;
      }
      if (/^(G|U|GERI|UNDO)$/.test(v)) { if (!picks.pop()) msg(ed, 'Geri alınacak seçim yok'); t.refresh(); return true; }
      return false;
    },
    finish() {
      if (gapTolEnter(t, () => t.refresh())) return; // T alt isteminde Enter: değer korunur, BO sürer
      if (!picks.length) { ed.finishTool(); return; }
      const props = ed.newEntityProps();
      const ents = [];
      let nIsl = 0, net = 0;
      const seen = [];
      for (const { region } of picks) {
        const pl = regionPolylines(region, { arcs: geomSettings.arcs });
        const list = [[region.outer, pl.outer, false], ...region.islands.map((r, i) => [r, pl.islands[i], true])];
        for (const [ring, vertices, isl] of list) {
          if (seen.some((x) => sameRing(x, ring))) continue;
          seen.push(ring);
          ents.push({ type: 'LWPOLYLINE', ...props, flag: 1, constantWidth: 0, vertices });
          if (isl) nIsl++;
        }
        net += pl.area;
      }
      ed.doc.addEntities(`Sınır (BOUNDARY) — ${ents.length} polyline`, ents);
      ed.finishTool(`BOUNDARY: ${ents.length - nIsl} sınır${nIsl ? ` + ${nIsl} ada` : ''} polyline oluşturuldu — net alan ${areaText(ed, net)}`);
    },
    preview(ctx, r) {
      ctx.save();
      for (const { region } of picks) {
        ctx.fillStyle = 'rgba(0,200,120,.16)'; ctx.strokeStyle = '#00c878'; ctx.lineWidth = 2;
        ctx.beginPath();
        for (const ring of [region.outer, ...region.islands]) {
          for (let i = 0; i < ring.length; i += 2) { const [x, y] = r.toScreen(ring[i], ring[i + 1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
          ctx.closePath();
        }
        ctx.fill('evenodd'); ctx.stroke();
        if (region.bridges?.length) { // köprülenen boşluklar: kesikli kırmızı
          ctx.save(); ctx.strokeStyle = '#ff4d4d'; ctx.lineWidth = 3; ctx.setLineDash([4, 3]); ctx.beginPath();
          for (const b of region.bridges) { const [x1, y1] = r.toScreen(b[0], b[1]), [x2, y2] = r.toScreen(b[2], b[3]); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }
          ctx.stroke(); ctx.restore();
        }
      }
      ctx.restore();
    },
  };
  t.refresh();
  return t;
}

// ==================== WIPEOUT ====================
/** Yeni maskelerin çerçeve durumu: çizimdeki mevcut maskelerle aynı (AutoCAD'de çizim geneli ayardır) */
function frameDefault(doc) {
  for (const it of doc.items.values()) if (it.e.type === 'WIPEOUT') return it.e._frame !== false;
  return geomSettings.wipeFrame;
}

/** Çizimdeki (ve blok tanımlarındaki) tüm maskelerin çerçevesini aç/kapat — geri alınabilir */
export function setWipeoutFrames(doc, on) {
  geomSettings.wipeFrame = on;
  const changes = [];
  for (const [id, it] of doc.items) if (it.e.type === 'WIPEOUT' && (it.e._frame !== false) !== on) changes.push({ id, before: clone(it.e), after: { ...clone(it.e), _frame: on } });
  const inBlocks = [];
  for (const b of doc.blocks.values()) for (const be of b.entities || []) if (be.type === 'WIPEOUT' && (be._frame !== false) !== on) inBlocks.push(be);
  if (!changes.length && !inBlocks.length) return 0;
  // blok tanımları model ve pafta (kâğıt alanı) dokümanlarınca paylaşılır: blok içi maske değişince hepsi yeniden kurulur
  const shared = () => {
    const md = getHost()?.modelDoc, out = new Set([doc]);
    if (md && md.blocks === doc.blocks) { out.add(md); for (const L of md.layouts || []) if (L._doc?.blocks === doc.blocks) out.add(L._doc); }
    return out;
  };
  const apply = (v) => { for (const be of inBlocks) be._frame = v; if (inBlocks.length) for (const d of shared()) d.rebuildAll(); };
  apply(on);
  doc.commit(`Wipeout çerçeveleri ${on ? 'açık' : 'kapalı'}`, changes, inBlocks.length ? { undo: () => apply(!on), redo: () => apply(on) } : null);
  return changes.length + inBlocks.length;
}

/** Kapalı polyline köşelerinden (yaylar parçalanarak) dünya noktaları */
export function polylinePoints(e) {
  const f = e.extrusionDirection?.z < -0.5 ? -1 : 1;
  const v = (e.vertices || []).filter((q) => !(q.flag & 16)).map((q) => ({ x: q.x * f, y: q.y, bulge: (q.bulge || 0) * f }));
  return ptsOf(bulgePts(v, true));
}

export function wipeoutTool(ed) {
  const isClosedPl = (it) => (it.e.type === 'LWPOLYLINE' || it.e.type === 'POLYLINE2D') && (it.e.flag & 1) === 1;
  const t = {
    phase: 'pts', // 'pts' | 'pline' | 'erase' | 'frames'
    pts: [], plId: null,
    prompt: '',
    base: () => (t.phase === 'pts' ? t.pts[t.pts.length - 1] ?? null : null),
    refresh() {
      const P = {
        pts: t.pts.length ? `WIPEOUT — Sonraki nokta (${t.pts.length}) · G=Geri al · Enter: oluştur` : 'WIPEOUT — İlk nokta veya [P=Polyline Ç=Çerçeveler] <Polyline: Enter>',
        pline: 'WIPEOUT — Kapalı polyline seçin',
        erase: 'WIPEOUT — Polyline silinsin mi? [E=Evet H=Hayır] <Hayır>',
        frames: `WIPEOUT çerçeveleri [A=Açık K=Kapalı] <${frameDefault(ed.doc) ? 'Açık' : 'Kapalı'}>`,
      };
      t.prompt = P[t.phase]; ed.setPrompt(t.prompt);
    },
    create(points, eraseId = null) {
      const w = makeWipeout(points, ed.newEntityProps(), { frame: frameDefault(ed.doc) });
      if (!w) { msg(ed, 'Maske için alanı sıfırdan büyük en az 3 farklı nokta gerekir', true); return false; }
      const changes = [{ id: newId(), before: null, after: w }];
      if (eraseId != null) changes.push({ id: eraseId, before: clone(ed.doc.items.get(eraseId).e), after: null });
      ed.doc.commit('Wipeout', changes);
      ed.finishTool(`Wipeout oluşturuldu (${points.length} köşe${eraseId != null ? ', polyline silindi' : ''}) — altında kalan nesneler çizim sırasına göre örtülür`);
      return true;
    },
    onPoint(p) {
      if (t.phase === 'pts') { t.pts.push(p); t.refresh(); return; }
      if (t.phase === 'pline') {
        const id = pick(ed, p, isClosedPl);
        if (id == null) { msg(ed, 'Kapalı polyline (LWPOLYLINE) seçin', true); return; }
        t.plId = id; t.phase = 'erase'; t.refresh();
      }
    },
    onValue(s) {
      const v = up(s);
      if (t.phase === 'erase') {
        if (/^(E|EVET|Y|YES)$/.test(v)) { t.create(polylinePoints(ed.doc.items.get(t.plId).e), t.plId); return true; }
        if (/^(H|HAYIR|N|NO)$/.test(v)) { t.create(polylinePoints(ed.doc.items.get(t.plId).e)); return true; }
        return false;
      }
      if (t.phase === 'frames') {
        if (/^(A|AC|ACIK|ON)$/.test(v) || /^(K|KAPA|KAPALI|OFF)$/.test(v)) {
          const on = /^(A|AC|ACIK|ON)$/.test(v);
          const n = setWipeoutFrames(ed.doc, on);
          ed.finishTool(`Wipeout çerçeveleri ${on ? 'AÇIK' : 'KAPALI'}${n ? ` — ${n} maske güncellendi` : ''}`);
          return true;
        }
        return false;
      }
      if (t.phase === 'pts') {
        if (/^(G|U|GERI|UNDO)$/.test(v) && t.pts.length) { t.pts.pop(); t.refresh(); return true; }
        if (!t.pts.length && /^(P|POLYLINE)$/.test(v)) { t.phase = 'pline'; t.refresh(); return true; }
        if (!t.pts.length && /^(C|F|CERCEVE|CERCEVELER|FRAMES)$/.test(v)) { t.phase = 'frames'; t.refresh(); return true; }
      }
      return false;
    },
    finish() {
      if (t.phase === 'pts') {
        if (!t.pts.length) { t.phase = 'pline'; t.refresh(); return; }
        if (t.pts.length < 3) { msg(ed, 'En az 3 nokta gerekli', true); return; }
        t.create(t.pts); return;
      }
      if (t.phase === 'erase') { t.create(polylinePoints(ed.doc.items.get(t.plId).e)); return; }
      if (t.phase === 'frames') { ed.finishTool(); return; }
      ed.finishTool();
    },
    preview(ctx, r, c) {
      if (t.phase === 'pts' && t.pts.length) {
        const pts = [...t.pts, c];
        ctx.save(); ctx.fillStyle = 'rgba(255,255,255,.18)'; ringPath(ctx, r, pts.flat()); ctx.fill(); ctx.restore();
        linePath(ctx, r, [...pts, pts[0]]);
      }
      if (t.phase === 'erase' && t.plId != null) { const e = ed.doc.items.get(t.plId)?.e; if (e) previewEntity(ctx, r, ed, e); }
    },
  };
  t.refresh();
  return t;
}

// ==================== MEASUREGEOM (MEA) ====================
const MEA_OPTS = 'M=Mesafe Y=Yarıçap A=Açı L=Alan X=Çık';
const RX = {
  dist: /^(M|D|MESAFE|DISTANCE)$/, rad: /^(Y|R|YARICAP|RADIUS)$/, ang: /^(A|ACI|ANGLE)$/, area: /^(L|AR|ALAN|AREA)$/,
  exit: /^(X|CIK|EXIT)$/, multi: /^(C|COKLU|M|MULTIPLE)$/, undo: /^(G|U|GERI|UNDO)$/,
  obj: /^(N|O|NESNE|OBJECT)$/, add: /^(E|EKLE|ADD)$/, sub: /^(C|S|CIKAR|SUBTRACT)$/,
};

export function measureGeomTool(ed) {
  const total = new AreaTotal();
  const t = {
    mode: 'dist', phase: 0, pts: [], multi: false,
    areaMode: 0,     // 0: tek ölçüm, +1: ekle, −1: çıkar
    areaRings: [],   // [{ring, sign}] kaplamada gösterilen alanlar
    angRef: null,    // açı ölçümünde ilk seçim
    last: null,      // son sonuç (etiket)
    prompt: '',
    base: () => (t.mode === 'dist' || (t.mode === 'area' && t.phase === 'pts') || (t.mode === 'ang' && (t.phase === 'v1' || t.phase === 'v2' || t.phase === 'circle2')) ? t.pts[t.pts.length - 1] ?? null : null),
    refresh() {
      let p;
      if (t.mode === 'dist') p = !t.pts.length ? `ÖLÇ (MEA) Mesafe — Birinci nokta [${MEA_OPTS}]` : t.multi ? `ÖLÇ Mesafe — Sonraki nokta (toplam ${lenText(ed, pathLength(t.pts))}) · G=Geri al · Enter: bitir` : 'ÖLÇ Mesafe — İkinci nokta [Ç=Çoklu nokta]';
      else if (t.mode === 'rad') p = `ÖLÇ (MEA) Yarıçap — Yay, daire veya polyline yayı seçin [${MEA_OPTS}]`;
      else if (t.mode === 'ang') {
        p = { 0: `ÖLÇ (MEA) Açı — Yay, daire veya çizgi seçin; köşe için Enter [${MEA_OPTS}]`, line2: 'ÖLÇ Açı — İkinci çizgiyi seçin', circle2: 'ÖLÇ Açı — Açının ikinci ucu (daire üzerinde)', vtx: 'ÖLÇ Açı — Açının köşesi', v1: 'ÖLÇ Açı — Birinci uç noktası', v2: 'ÖLÇ Açı — İkinci uç noktası' }[t.phase];
      } else {
        const m = t.areaMode > 0 ? 'EKLE' : t.areaMode < 0 ? 'ÇIKAR' : '';
        const tot = t.areaMode ? ` · toplam ${areaText(ed, total.total)}` : '';
        p = t.phase === 'pts' && t.pts.length ? `ÖLÇ Alan${m ? ' (' + m + ')' : ''} — Sonraki köşe (${t.pts.length}) · G=Geri al · Enter: hesapla${tot}`
          : t.phase === 'obj' ? `ÖLÇ Alan${m ? ' (' + m + ')' : ''} — Nesne seçin (daire, polyline, elips, tarama…)${tot}`
            : `ÖLÇ (MEA) Alan${m ? ' (' + m + ')' : ''} — İlk köşe [N=Nesne E=Ekle Ç=Çıkar${m ? '' : ' ' + MEA_OPTS}] <Nesne: Enter>${tot}`;
      }
      t.prompt = p; ed.setPrompt(p);
    },
    setMode(m) { t.mode = m; t.phase = m === 'area' ? 'start' : 0; t.pts = []; t.multi = false; t.angRef = null; if (m !== 'area') t.areaMode = 0; t.refresh(); },
    show(lines, geom) {
      t.last = lines;
      ed.measure = { ...geom, label: lines.join('\n') };
      msg(ed, lines.join('  |  '));
    },

    // ---- mesafe ----
    distPoint(p) {
      t.pts.push(p);
      if (t.pts.length < 2) { t.refresh(); return; }
      if (t.multi) {
        const L = pathLength(t.pts), di = distanceInfo(t.pts[t.pts.length - 2], p, ucsRot(ed));
        t.show([`Toplam uzunluk: ${lenText(ed, L)} (${t.pts.length - 1} parça)`, `Son parça: ${lenText(ed, di.d)}  ∠${fmt(di.angle, 2)}°`], { pts: [...t.pts], at: p });
        t.refresh(); return;
      }
      const a = t.pts[0], di = distanceInfo(a, p, ucsRot(ed));
      t.show([`Mesafe: ${lenText(ed, di.d)}`, `XY düzlemindeki açı${ucsTag(ed)}: ${fmt(di.angle, 2)}°`, `ΔX: ${fmt(di.dx)}  ΔY: ${fmt(di.dy)}`], { pts: [a, p], at: p });
      t.pts = []; t.refresh();
    },

    // ---- yarıçap ----
    radPick(p) {
      const id = pick(ed, p, (it) => ['CIRCLE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D'].includes(it.e.type));
      const info = id != null ? radiusInfo(ed.doc.items.get(id).e, p) : null;
      if (!info) { msg(ed, 'Yay, daire veya polyline yay parçası seçin', true); return; }
      const c = info.center, a = Math.atan2(p[1] - c[1], p[0] - c[0]);
      const onC = [c[0] + info.r * Math.cos(a), c[1] + info.r * Math.sin(a)];
      const cu = toUcs(ed, c);
      t.show([`Yarıçap: ${lenText(ed, info.r)}`, `Çap: ${lenText(ed, info.d)}`, `Merkez${ucsTag(ed)}: ${fmt(cu[0])}; ${fmt(cu[1])}`], { pts: [c, onC], at: onC });
    },

    // ---- açı ----
    angPick(p) {
      if (t.phase === 'vtx') { t.pts = [p]; t.phase = 'v1'; t.refresh(); return; }
      if (t.phase === 'v1') { t.pts.push(p); t.phase = 'v2'; t.refresh(); return; }
      if (t.phase === 'v2' || t.phase === 'circle2') {
        const [v, p1] = t.phase === 'v2' ? [t.pts[0], t.pts[1]] : [t.angRef.center, t.angRef.p1];
        const a = angleAtVertex(v, p1, p);
        if (a == null) { msg(ed, 'Uç nokta köşeyle çakışamaz', true); return; }
        t.show([`Açı: ${fmt(a, 3)}°`], { pts: [p1, v, p], at: v });
        t.phase = 0; t.pts = []; t.angRef = null; t.refresh(); return;
      }
      const id = pick(ed, p, (it) => ['ARC', 'CIRCLE', 'LINE', 'LWPOLYLINE', 'POLYLINE2D'].includes(it.e.type));
      if (t.phase === 'line2') {
        const e = id != null ? ed.doc.items.get(id).e : null;
        const seg = e && lineSegmentAt(e, p);
        if (!seg) { msg(ed, 'İkinci çizgiyi (LINE veya polyline düz parçası) seçin', true); return; }
        const r = angleBetweenLines(t.angRef.seg, t.angRef.p1, seg, p);
        if (!r) return;
        if (r.parallel) t.show(['Açı: 0° (çizgiler paralel)'], { pts: [...t.angRef.seg, ...seg], at: p });
        else t.show([`Açı: ${fmt(r.angle, 3)}°`, `Bütünler açı: ${fmt(180 - r.angle, 3)}°`], { pts: [t.angRef.p1, r.vertex, p], at: r.vertex });
        t.phase = 0; t.angRef = null; t.refresh(); return;
      }
      if (id == null) { msg(ed, 'Yay, daire veya çizgi seçin (köşe yöntemi için Enter)'); return; }
      const e = ed.doc.items.get(id).e;
      if (e.type === 'ARC') {
        const f = e.extrusionDirection?.z < -0.5 ? -1 : 1, c = [e.center.x * f, e.center.y];
        const end = (a) => [c[0] + e.radius * Math.cos(a) * f, c[1] + e.radius * Math.sin(a)];
        t.show([`Yay açısı: ${fmt(arcAngle(e), 3)}°`, `Yay uzunluğu: ${lenText(ed, (e.radius * arcAngle(e) * Math.PI) / 180)}`], { pts: [end(e.startAngle), c, end(e.endAngle)], at: c });
        return;
      }
      if (e.type === 'CIRCLE') {
        const f = e.extrusionDirection?.z < -0.5 ? -1 : 1;
        t.angRef = { center: [e.center.x * f, e.center.y], p1: p }; t.pts = [t.angRef.center]; t.phase = 'circle2'; t.refresh(); return;
      }
      if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') {
        const s = polySegmentAt(e, p);
        if (s?.kind === 'arc') { const a = Math.abs((s.theta * 180) / Math.PI); t.show([`Yay açısı: ${fmt(a, 3)}°`, `Yay uzunluğu: ${lenText(ed, s.r * Math.abs(s.theta))}`], { pts: [s.a, s.center, s.b], at: s.center }); return; }
      }
      const seg = lineSegmentAt(e, p);
      if (!seg) { msg(ed, 'Bu nesnede açı ölçülemez', true); return; }
      t.angRef = { seg, p1: p }; t.phase = 'line2'; t.refresh();
    },

    // ---- alan ----
    areaResult(A, P, label, ring, closed = true) {
      // açık nesne (yay, açık polyline/spline): alan uçları birleştiren kirişle; boy kirişi içermez (AutoCAD "Length")
      const lines = [`${label}`, `Alan: ${areaText(ed, A)}`, closed ? `Çevre: ${lenText(ed, P)}` : `Uzunluk (kiriş hariç): ${lenText(ed, P)}`];
      if (t.areaMode) {
        total.add(A, P, t.areaMode, label);
        t.areaRings.push({ ring, sign: t.areaMode });
        lines.push(`${t.areaMode > 0 ? 'Eklendi' : 'Çıkarıldı'} → Toplam alan: ${areaText(ed, total.total)} (${total.items.length} ölçüm)`);
      } else t.areaRings = [{ ring, sign: 0 }];
      const pts = ptsOf(ring);
      t.show(lines, { pts, closed: true, at: centroid(pts) });
    },
    areaPolygon() {
      if (t.pts.length < 3) { msg(ed, 'Alan için en az 3 köşe gerekli', true); return; }
      const g = polygonInfo(t.pts);
      t.areaResult(g.area, g.perimeter, `Çokgen (${t.pts.length} köşe)`, t.pts.flat());
      t.pts = []; t.phase = 'start'; t.refresh();
    },
    areaObject(p) {
      const id = pick(ed, p);
      const e = id != null ? ed.doc.items.get(id).e : null;
      const info = e && entityAreaInfo(e, ed.doc.blocks);
      if (!info) { msg(ed, `Alanı hesaplanabilen nesne seçin (daire, polyline, elips, yay, spline, tarama)${e ? ` — ${e.type} alan taşımaz` : ''}`, true); return; }
      const it = ed.doc.items.get(id);
      const pl = it.prims.find((q) => q.t === 'pl' && q.pts.length >= 4) || it.prims.find((q) => q.t === 'fill');
      const ring = pl ? (pl.t === 'pl' ? pl.pts : pl.rings[0]) : [];
      t.areaResult(info.area, info.perimeter, `${info.kind}${info.exact ? '' : ' (çizim çokgeninden, yaklaşık)'}`, ring, info.closed !== false);
      if (!t.areaMode) { t.phase = 'start'; t.refresh(); } else t.refresh();
    },

    onPoint(p) {
      if (t.mode === 'dist') return t.distPoint(p);
      if (t.mode === 'rad') return t.radPick(p);
      if (t.mode === 'ang') return t.angPick(p);
      if (t.phase === 'obj') return t.areaObject(p);
      t.phase = 'pts'; t.pts.push(p); t.refresh();
    },
    onValue(s) {
      const v = up(s);
      // alt seçenekler önce (ör. Ç: mesafede çoklu nokta, alanda çıkar)
      if (t.mode === 'dist' && t.pts.length === 1 && !t.multi && RX.multi.test(v)) { t.multi = true; t.refresh(); return true; }
      if (t.mode === 'dist' && t.multi && RX.undo.test(v)) { t.pts.pop(); if (!t.pts.length) t.multi = false; t.refresh(); return true; }
      if (t.mode === 'area') {
        if (t.phase === 'pts' && RX.undo.test(v)) { t.pts.pop(); if (!t.pts.length) t.phase = 'start'; t.refresh(); return true; }
        if (t.phase !== 'pts') {
          if (RX.obj.test(v)) { t.phase = 'obj'; t.refresh(); return true; }
          if (RX.add.test(v)) { t.areaMode = 1; t.phase = 'start'; t.refresh(); msg(ed, `Ekle modu — toplam ${areaText(ed, total.total)}`); return true; }
          if (RX.sub.test(v)) { t.areaMode = -1; t.phase = 'start'; t.refresh(); msg(ed, `Çıkar modu — toplam ${areaText(ed, total.total)}`); return true; }
          if (RX.undo.test(v) && total.items.length) { total.undo(); t.areaRings.pop(); msg(ed, `Son ölçüm geri alındı — toplam ${areaText(ed, total.total)}`); t.refresh(); return true; }
        }
      }
      if (RX.exit.test(v)) { t.finish(true); return true; }
      // ana seçenekler her zaman: yarım kalan giriş bırakılır
      if (RX.dist.test(v)) { t.setMode('dist'); return true; }
      if (RX.rad.test(v)) { t.setMode('rad'); return true; }
      if (RX.ang.test(v)) { t.setMode('ang'); return true; }
      if (RX.area.test(v)) { t.setMode('area'); return true; }
      return false;
    },
    finish(exit = false) {
      if (!exit) {
        if (t.mode === 'dist' && t.multi && t.pts.length >= 2) { t.pts = []; t.multi = false; t.refresh(); return; }
        if (t.mode === 'ang' && t.phase === 0) { t.phase = 'vtx'; t.refresh(); return; }
        if (t.mode === 'area' && t.phase === 'pts') { t.areaPolygon(); return; }
        if (t.mode === 'area' && t.phase === 'start' && !t.areaMode) { t.phase = 'obj'; t.refresh(); return; }
        if (t.mode === 'area' && t.areaMode && t.phase !== 'start') { t.phase = 'start'; t.refresh(); return; }
        if (t.mode === 'area' && t.areaMode) { // ekle/çıkar modundan çık; toplam korunur
          t.areaMode = 0; t.phase = 'start';
          msg(ed, `Toplam alan: ${areaText(ed, total.total)} (${total.items.length} ölçüm)`); t.refresh(); return;
        }
      }
      ed.finishTool(t.last ? t.last.join('  |  ') : '');
    },
    preview(ctx, r, c) {
      ctx.save();
      for (const { ring, sign } of t.areaRings) {
        if (!ring.length) continue;
        ctx.fillStyle = sign < 0 ? 'rgba(229,83,75,.22)' : sign > 0 ? 'rgba(0,200,120,.20)' : 'rgba(255,79,216,.12)';
        ctx.strokeStyle = sign < 0 ? '#e5534b' : sign > 0 ? '#00c878' : '#ff4fd8';
        ringPath(ctx, r, ring); ctx.fill(); ctx.stroke();
      }
      ctx.restore();
      if (t.mode === 'dist' && t.pts.length) {
        linePath(ctx, r, [...t.pts, c]);
        const di = distanceInfo(t.pts[t.pts.length - 1], c, ucsRot(ed));
        drawLabel(ctx, r, c, t.multi ? `Σ ${lenText(ed, pathLength([...t.pts, c]))}` : `${lenText(ed, di.d)}  ∠${fmt(di.angle, 1)}°`);
      } else if (t.mode === 'area' && t.phase === 'pts' && t.pts.length) {
        const pts = [...t.pts, c];
        ctx.save(); ctx.fillStyle = t.areaMode < 0 ? 'rgba(229,83,75,.15)' : 'rgba(255,176,32,.15)'; ringPath(ctx, r, pts.flat()); ctx.fill(); ctx.stroke(); ctx.restore();
        if (pts.length >= 3) drawLabel(ctx, r, c, areaText(ed, polygonInfo(pts).area));
      } else if (t.mode === 'ang' && (t.phase === 'v2' || t.phase === 'circle2')) {
        const [v, p1] = t.phase === 'v2' ? [t.pts[0], t.pts[1]] : [t.angRef.center, t.angRef.p1];
        linePath(ctx, r, [p1, v, c]);
        const a = angleAtVertex(v, p1, c);
        if (a != null) drawLabel(ctx, r, c, `${fmt(a, 2)}°`);
      } else if (t.mode === 'ang' && t.phase === 'v1') linePath(ctx, r, [t.pts[0], c]);
      if (t.mode === 'area' && t.areaMode) tag(ctx, r, c, [`Toplam: ${areaText(ed, total.total)}`], '#9be9a8', 36);
    },
    total,
  };
  t.refresh();
  return t;
}

// ==================== MATCHPROP (MA) ====================
/** Özellik ayarları iletişim kutusu (AutoCAD "Özellik Ayarları"): onay kutuları; Tamam → ayarlar saklanır */
export function openMatchSettings() {
  const H = getHost();
  if (!H?.openDlg) return Promise.resolve(null);
  const { h } = H;
  return H.openDlg((f, resolve, close) => {
    const cur = geomSettings.matchprop;
    const boxes = MATCH_PROPS.map((p) => { const cb = h('input', { type: 'checkbox', 'data-key': p.key }); cb.checked = cur[p.key] !== false; return [p, cb]; });
    const setAll = (v) => boxes.forEach(([, cb]) => { cb.checked = v; });
    const ok = () => {
      for (const [p, cb] of boxes) cur[p.key] = cb.checked;
      saveMatchSettings(cur);
      resolve({ ...cur }); close();
    };
    f.append(
      h('h2', {}, 'Özellik eşle — ayarlar'),
      h('p', { class: 'muted' }, 'Kaynak nesneden hedef nesnelere aktarılacak özellikler. Yazı, ölçü, tarama ve kalınlık yalnız kaynak ve hedef aynı türden (veya bu özelliği taşıyabilen türden) olduğunda uygulanır.'),
      ...boxes.map(([p, cb]) => h('label', { style: 'display:flex;gap:8px;align-items:center;margin:4px 0' }, cb, p.label)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => setAll(true) }, 'Tümü'),
        h('button', { class: 'btn', type: 'button', onclick: () => setAll(false) }, 'Hiçbiri'),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: ok }, 'Tamam')),
    );
  });
}

export function matchPropTool(ed) {
  const st = geomSettings.matchprop;
  const t = {
    src: null, srcId: null, win: null, applied: 0,
    prompt: '',
    base: () => t.win,
    refresh() {
      t.prompt = !t.src ? 'ÖZELLİK EŞLE — Kaynak nesneyi seçin [A=Ayarlar]'
        : t.win ? 'ÖZELLİK EŞLE — Pencerenin karşı köşesi (soldan sağa: pencere, sağdan sola: kesişen)'
          : `ÖZELLİK EŞLE — Hedef nesneleri seçin (tıklama veya pencere) [A=Ayarlar] · Enter: bitir · Etkin: ${settingsSummary(st)}`;
      ed.setPrompt(t.prompt);
    },
    setSource(id) {
      t.srcId = id; t.src = clone(ed.doc.items.get(id).e);
      ed.sel.clear(); ed.selectionChanged();
      msg(ed, `Kaynak: ${t.src.type} (${t.src.layer}) — etkin ayarlar: ${settingsSummary(st)}`);
      t.refresh();
    },
    apply(ids) {
      const changes = [];
      const used = new Set();
      for (const id of ids) {
        if (id === t.srcId) continue;
        const it = ed.doc.items.get(id);
        if (!it || ed.doc.isLocked?.(it)) continue;
        const { e, changed } = matchProps(t.src, it.e, st);
        if (!changed.length || JSON.stringify(e) === JSON.stringify(it.e)) continue;
        changed.forEach((k) => used.add(k));
        changes.push({ id, before: clone(it.e), after: e });
      }
      if (!changes.length) { msg(ed, 'Değişen özellik yok (ayarları A ile kontrol edin)'); return 0; }
      ed.doc.commit(`Özellik eşle (${changes.length})`, changes);
      t.applied += changes.length;
      msg(ed, `${changes.length} nesneye uygulandı: ${MATCH_PROPS.filter((p) => used.has(p.key)).map((p) => p.short).join(', ')}`);
      return changes.length;
    },
    onPoint(p) {
      if (t.win) {
        const a = t.win; t.win = null;
        const box = [Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[0], p[0]), Math.max(a[1], p[1])];
        t.apply(ed.boxSelect(box, p[0] < a[0]));
        t.refresh(); return;
      }
      const id = pick(ed, p);
      if (!t.src) { if (id != null) t.setSource(id); return; }
      if (id == null) { t.win = p; t.refresh(); return; }
      t.apply([id]);
    },
    onValue(s) {
      if (/^(A|AYAR|AYARLAR|S|SETTINGS)$/.test(up(s))) {
        openMatchSettings().then((r) => { if (r) msg(ed, `Etkin ayarlar: ${settingsSummary(st)}`); t.refresh(); });
        return true;
      }
      return false;
    },
    finish() {
      if (t.win) { t.win = null; t.refresh(); return; }
      ed.finishTool(t.applied ? `Özellik eşle: ${t.applied} nesne güncellendi` : '');
    },
    preview(ctx, r, c) {
      const srcIt = t.src && ed.doc.items.get(t.srcId);
      if (srcIt) highlightItem(ctx, r, ed, srcIt);
      if (t.win) {
        const a = t.win, crossing = c[0] < a[0];
        ctx.save(); ctx.setLineDash(crossing ? [5, 4] : []); ctx.strokeStyle = crossing ? '#3cc85a' : '#3c78ff';
        linePath(ctx, r, [a, [c[0], a[1]], c, [a[0], c[1]], a]); ctx.restore();
      }
    },
  };
  if (ed.sel?.size === 1) t.setSource([...ed.sel][0]); else t.refresh();
  return t;
}

