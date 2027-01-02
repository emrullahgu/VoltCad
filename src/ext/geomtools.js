// Geometri araçları: BOUNDARY (BO), WIPEOUT, MEASUREGEOM (MEA), gelişmiş MATCHPROP (MA, "A" ayarları).
// Saf hesaplar: src/boundtools.js, src/wipeout.js, src/measuregeom.js, src/matchprop.js
//   BO   iç noktaya tıklayın → kapalı LWPOLYLINE (yaylar geri kazanılır); A = ada algılama aç/kapat, G = son seçimi geri al, Enter = oluştur
//   WIPEOUT  noktalar (Enter: oluştur) | P = kapalı polyline'dan | Ç = çerçeveler AÇIK/KAPALI (çizimdeki tüm maskeler)
//   MEA  M = mesafe (Ç: çoklu nokta) | Y = yarıçap | A = açı (yay, daire, iki çizgi veya Enter: köşe) | L = alan (N nesne, E ekle, Ç çıkar)
//   MA   kaynak nesne (önceden tek nesne seçiliyse o) → hedefler (tıklama veya boş alanda pencere); Ayarlar = temel + özel özellikler
import { refPick } from '../commands/util.js';
import { uL, uA, uD, uLU, unDeg, spaceUnits, showUnitsOf, isFeet, areaText as unitArea } from '../units.js';
import { isTiltedOcs, ocsMatrix, ocsApply, planeCopy } from '../ocs.js';
import { registerCommand, registerTool, registerAction, registerMenuItem, getHost, getSysvar } from '../ext-api.js';
import { linePath, previewEntity, drawLabel, newId } from '../editor.js';
import { bulgePts } from '../geometry.js';
import { regionPolylines, ringArea } from '../boundtools.js';
import { pickRegion } from '../gaptol.js';
import { gapTolOption, gapTolEnter } from './gaptol.js';
import '../raster/register.js'; // Ü2.4: IMAGE + IMAGEDEF okuma / DXF yazımı (docs/features/resimler.md)
import { makeWipeout } from '../wipeout.js';
import { slopeText, areaZText, distanceInfo, pathLength, polygonInfo, radiusInfo, arcAngle, angleAtVertex, angleBetweenLines, lineSegmentAt, polySegmentAt, entityAreaInfo, toSquareMeters, AreaTotal } from '../measuregeom.js';
import { MATCH_PROPS, defaultMatchSettings, matchProps, settingsSummary } from '../matchprop.js';
import { colorValue, colorText, lwIndex, LW_OPTIONS, transValue } from '../props/common.js';
import { prompt } from '../prompt.js';
import { forView } from '../infline.js'; // XLINE / RAY
import { t, tn, numLocale } from '../i18n.js';

const clone = (o) => structuredClone(o);
/** Sayı biçimi (tr-TR, üstel gösterim yok): 23.497.345,175 */
export const fmt = (v, d = 3) => (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d });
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

registerCommand(['BO', 'BOUNDARY', '-BOUNDARY', 'BPOLY', 'SINIR', 'SINIROLUSTUR'], 'boundary');
registerCommand(['WIPEOUT', 'MASKE', 'ORTU'], 'wipeout');
registerCommand(['MEA', 'MEASUREGEOM', 'GEOOLC', 'OLCGEO'], 'measuregeom');
registerCommand(['MATCHPROPAYAR', 'OZELLIKAYAR'], 'matchpropset');
registerTool('boundary', (ed) => boundaryTool(ed));
registerTool('wipeout', (ed) => wipeoutTool(ed));
registerTool('measuregeom', (ed) => measureGeomTool(ed));
registerTool('matchprop', (ed) => matchPropTool(ed));
registerAction('matchpropset', () => { openMatchSettings(); });
registerMenuItem({ label: t('Sınır oluştur — iç noktadan polyline (BOUNDARY)'), kbd: 'BO', run: () => getHost().editor.run('boundary') });
registerMenuItem({ label: t('Maske / Wipeout'), kbd: 'WIPEOUT', run: () => getHost().editor.run('wipeout') });
registerMenuItem({ label: t('Geometri ölç — mesafe, yarıçap, açı, alan (MEASUREGEOM)'), kbd: 'MEA', run: () => getHost().editor.run('measuregeom') });
registerMenuItem({ label: t('Özellik eşle ayarları…'), kbd: 'MA → A', cmd: 'MATCHPROPAYAR', run: () => openMatchSettings() });

// ---------------- ortak yardımcılar ----------------
const msg = (ed, s, err = false) => ed.app.message?.(s, err);
const ptsOf = (flat) => { const o = []; for (let i = 0; i < flat.length; i += 2) o.push([flat[i], flat[i + 1]]); return o; };
const centroid = (pts) => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];

/** Alan metni: "12,5 mm² = 0,0000125 m²" (birim biliniyorsa m² karşılığı) */
export function areaText(ed, A) {
  if (isFeet(showUnitsOf(ed.doc))) return unitArea(ed.doc, A);
  const u = ed.unitName?.() || '';
  const su = spaceUnits(ed.doc), m2 = toSquareMeters(A, su);
  return `${fmt(A)}${u ? ' ' + u + '²' : ''}${m2 != null && su !== 6 ? ` = ${fmt(m2, Math.abs(m2) < 1 ? 6 : 3)} m²` : ''}`;
}
const lenText = uLU;
/** Etkin UCS: X ekseni açısı (rad) ve dünya → UCS nokta dönüşümü (UCS yoksa dünya) */
const ucsRot = (ed) => +ed.ucs?.a || 0;
const toUcs = (ed, p) => (ed.ucs && ed.toU ? ed.toU(p) : p);
const ucsTag = (ed) => (ed.ucs ? ' (UCS)' : '');

function ringPath(ctx, r, ring, append = false) {
  if (!append) ctx.beginPath();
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
  for (const p of forView(it.prims, r)) {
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
  const tool = {
    picking: true, // r6: iç nokta yakalanmaz
    prompt: '',
    refresh() {
      tool.prompt = tn('SINIR (BO) [ada algılama: {v}] — İç noktaya tıklayın ({n} bölge) · A=Ada algılama G=Geri al T=Boşluk toleransı ({v2}) · Enter: oluştur', picks.length, { v: geomSettings.islands ? t('AÇIK') : t('KAPALI'), v2: fmt(getSysvar('HPGAPTOL', 0), 6) });
      ed.setPrompt(tool.prompt);
    },
    onPoint(p) {
      const reg = compute(p);
      if (reg?.tooMany) { msg(ed, t('Ekranda çok fazla nesne var — bölgeye yakınlaştırıp tekrar deneyin'), true); return; }
      if (!reg) { msg(ed, t('Kapalı sınır bulunamadı (bölge kapalı olmalı{v})', { v: getSysvar('HPGAPTOL', 0) > 0 ? t(' veya açıklıklar HPGAPTOL = {v} değerinden küçük olmalı', { v: fmt(getSysvar('HPGAPTOL', 0), 6) }) : t('; açıklıklar için T ile boşluk toleransı verin') }), true); return; }
      if (picks.some((q) => sameRing(q.region.outer, reg.outer))) { msg(ed, t('Bu bölge zaten seçildi')); return; }
      picks.push({ p, region: reg });
      msg(ed, t('Bölge {n}: net alan {value}{v}{v2}{v3}', { n: picks.length, value: areaText(ed, regionPolylines(reg, { arcs: geomSettings.arcs }).area), v: reg.islands.length ? tn(' ({n} ada düşüldü)', reg.islands.length) : '', v2: reg.bridges?.length ? tn(' — {n} boşluk köprülendi', reg.bridges.length) : '', v3: reg.expanded ? t(' — bölge ekran dışına taşıyor, tüm sınır kullanıldı') : '' }));
      tool.refresh();
    },
    onValue(s) {
      // T: boşluk toleransı (HPGAPTOL); seçilmiş bölgeler yeni değerle yeniden hesaplanır
      if (gapTolOption(ed, s, tool, () => { for (const q of picks) q.region = compute(q.p) || q.region; tool.refresh(); })) return true;
      const v = up(s);
      if (/^(A|ADA|I|ISLAND)$/.test(v)) {
        geomSettings.islands = !geomSettings.islands;
        for (const q of picks) q.region = compute(q.p) || q.region; // seçilmiş bölgeler yeni ayarla yeniden hesaplanır
        msg(ed, t('Ada algılama {v}', { v: geomSettings.islands ? t('AÇIK — iç kapalı halkalar ayrı sınır olur') : t('KAPALI — yalnız dış sınır') }));
        tool.refresh(); return true;
      }
      if (/^(G|U|GERI|UNDO)$/.test(v)) { if (!picks.pop()) msg(ed, t('Geri alınacak seçim yok')); tool.refresh(); return true; }
      return false;
    },
    undoStep: () => gapTolEnter(tool, () => tool.refresh()) || tool.onValue('U'), // Ctrl+Z / Geri al düğmesi
    finish() {
      if (gapTolEnter(tool, () => tool.refresh())) return; // T alt isteminde Enter: değer korunur, BO sürer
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
      ed.doc.addEntities(tn('Sınır (BOUNDARY) — {n} polyline', ents.length), ents);
      ed.finishTool(tn('BOUNDARY: {v} sınır{v2} polyline oluşturuldu — net alan {value}', ents.length - nIsl, { v: ents.length - nIsl, v2: nIsl ? tn(' + {n} ada', nIsl) : '', value: areaText(ed, net) }));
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
  tool.refresh();
  return tool;
}

// ==================== WIPEOUT ====================
/** Yeni maskelerin çerçeve durumu: çizimdeki mevcut maskelerle aynı (AutoCAD'de çizim geneli ayardır) */
export function frameDefault(doc) {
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
  doc.commit(t('Wipeout çerçeveleri {v}', { v: on ? t('açık') : t('kapalı') }), changes, inBlocks.length ? { undo: () => apply(!on), redo: () => apply(on) } : null);
  return changes.length + inBlocks.length;
}

/** Kapalı polyline köşelerinden (yaylar parçalanarak) dünya noktaları */
export function polylinePoints(e) {
  if (isTiltedOcs(e)) { const M = ocsMatrix(e); return polylinePoints(planeCopy(e)).map((p) => ocsApply(M, p)); }
  const f = e.extrusionDirection?.z < -0.5 ? -1 : 1;
  const v = (e.vertices || []).filter((q) => !(q.flag & 16)).map((q) => ({ x: q.x * f, y: q.y, bulge: (q.bulge || 0) * f }));
  return ptsOf(bulgePts(v, true));
}

export function wipeoutTool(ed) {
  const isClosedPl = (it) => (it.e.type === 'LWPOLYLINE' || it.e.type === 'POLYLINE2D') && (it.e.flag & 1) === 1;
  const tool = {
    picking: () => tool.phase === 'pline', // r6: nesne seçerken yakalama yok
    phase: 'pts', // 'pts' | 'pline' | 'erase' | 'frames'
    pts: [], plId: null,
    prompt: '',
    base: () => (tool.phase === 'pts' ? tool.pts[tool.pts.length - 1] ?? null : null),
    refresh() {
      const P = {
        pts: tool.pts.length ? t('WIPEOUT — Sonraki nokta ({n}) · G=Geri al · Enter: oluştur', { n: tool.pts.length }) : t('WIPEOUT — İlk nokta veya [P=Polyline Ç=Çerçeveler] <Polyline: Enter>'),
        pline: t('WIPEOUT — Kapalı polyline seçin'),
        erase: t('WIPEOUT — Polyline silinsin mi? [E=Evet H=Hayır] <Hayır>'),
        frames: t('WIPEOUT çerçeveleri [A=Açık K=Kapalı] <{doc}>', { doc: frameDefault(ed.doc) ? t('AÇIK') : t('KAPALI') }),
      };
      tool.prompt = P[tool.phase]; ed.setPrompt(tool.prompt);
    },
    create(points, eraseId = null) {
      const w = makeWipeout(points, ed.newEntityProps(), { frame: frameDefault(ed.doc) });
      if (!w) { msg(ed, t('Maske için alanı sıfırdan büyük en az 3 farklı nokta gerekir'), true); return false; }
      const changes = [{ id: newId(), before: null, after: w }];
      if (eraseId != null) changes.push({ id: eraseId, before: clone(ed.doc.items.get(eraseId).e), after: null });
      ed.doc.commit('Wipeout', changes);
      ed.finishTool(tn('Wipeout oluşturuldu ({n} köşe{v}) — altında kalan nesneler çizim sırasına göre örtülür', points.length, { v: eraseId != null ? t(', polyline silindi') : '' }));
      return true;
    },
    onPoint(p) {
      if (tool.phase === 'pts') { tool.pts.push(p); tool.refresh(); return; }
      if (tool.phase === 'pline') {
        const id = pick(ed, p, isClosedPl);
        if (id == null) { msg(ed, t('Kapalı polyline (LWPOLYLINE) seçin'), true); return; }
        tool.plId = id; tool.phase = 'erase'; tool.refresh();
      }
    },
    onValue(s) {
      const v = up(s);
      if (tool.phase === 'erase') {
        if (/^(E|EVET|Y|YES)$/.test(v)) { tool.create(polylinePoints(ed.doc.items.get(tool.plId).e), tool.plId); return true; }
        if (/^(H|HAYIR|N|NO)$/.test(v)) { tool.create(polylinePoints(ed.doc.items.get(tool.plId).e)); return true; }
        return false;
      }
      if (tool.phase === 'frames') {
        if (/^(A|AC|ACIK|ON)$/.test(v) || /^(K|KAPA|KAPALI|OFF)$/.test(v)) {
          const on = /^(A|AC|ACIK|ON)$/.test(v);
          const n = setWipeoutFrames(ed.doc, on);
          ed.finishTool(t('Wipeout çerçeveleri {v}{v2}', { v: on ? t('AÇIK') : t('KAPALI'), v2: n ? tn(' — {n} maske güncellendi', n) : '' }));
          return true;
        }
        return false;
      }
      if (tool.phase === 'pts') {
        if (/^(G|U|GERI|UNDO)$/.test(v) && tool.pts.length) { tool.pts.pop(); ed.lastPoint = tool.pts.at(-1); tool.refresh(); return true; }
        if (!tool.pts.length && /^(P|POLYLINE)$/.test(v)) { tool.phase = 'pline'; tool.refresh(); return true; }
        if (!tool.pts.length && /^(C|F|CERCEVE|CERCEVELER|FRAMES)$/.test(v)) { tool.phase = 'frames'; tool.refresh(); return true; }
      }
      return false;
    },
    undoStep: () => (tool.phase === 'pts' ? tool.onValue('U') : false),
    finish() {
      if (tool.phase === 'pts') {
        if (!tool.pts.length) { tool.phase = 'pline'; tool.refresh(); return; }
        if (tool.pts.length < 3) { msg(ed, t('En az 3 nokta gerekli'), true); return; }
        tool.create(tool.pts); return;
      }
      if (tool.phase === 'erase') { tool.create(polylinePoints(ed.doc.items.get(tool.plId).e)); return; }
      if (tool.phase === 'frames') { ed.finishTool(); return; }
      ed.finishTool();
    },
    preview(ctx, r, c) {
      if (tool.phase === 'pts' && tool.pts.length) {
        const pts = [...tool.pts, c];
        ctx.save(); ctx.fillStyle = 'rgba(255,255,255,.18)'; ringPath(ctx, r, pts.flat()); ctx.fill(); ctx.restore();
        linePath(ctx, r, [...pts, pts[0]]);
      }
      if (tool.phase === 'erase' && tool.plId != null) { const e = ed.doc.items.get(tool.plId)?.e; if (e) previewEntity(ctx, r, ed, e); }
    },
  };
  tool.refresh();
  return tool;
}

// ==================== MEASUREGEOM (MEA) ====================
const MEA_OPTS = t('M=Mesafe Y=Yarıçap A=Açı L=Alan X=Çık');
const RX = {
  dist: /^(M|D|MESAFE|DISTANCE)$/, rad: /^(Y|R|YARICAP|RADIUS)$/, ang: /^(A|ACI|ANGLE)$/, area: /^(L|AR|ALAN|AREA)$/,
  exit: /^(X|CIK|EXIT)$/, multi: /^(C|COKLU|M|MULTIPLE)$/, undo: /^(G|U|GERI|UNDO)$/,
  obj: /^(N|O|NESNE|OBJECT)$/, add: /^(E|EKLE|ADD)$/, sub: /^(C|S|CIKAR|SUBTRACT)$/,
};

export function measureGeomTool(ed) {
  const total = new AreaTotal();
  const tool = {
    picking: () => tool.mode === 'rad' || (tool.mode === 'ang' && (tool.phase === 0 || tool.phase === 'line2')) || (tool.mode === 'area' && tool.phase === 'obj'), // r6
    snapZ: 2, mode: 'dist', phase: 0, pts: [], multi: false,
    areaMode: 0,     // 0: tek ölçüm, +1: ekle, −1: çıkar
    areaRings: [],   // [{ring, sign}] kaplamada gösterilen alanlar
    angRef: null,    // açı ölçümünde ilk seçim
    last: null,      // son sonuç (etiket)
    prompt: '',
    base: () => (tool.mode === 'dist' || (tool.mode === 'area' && tool.phase === 'pts') || (tool.mode === 'ang' && (tool.phase === 'v1' || tool.phase === 'v2' || tool.phase === 'circle2')) ? tool.pts[tool.pts.length - 1] ?? null : null),
    refresh() {
      let p;
      if (tool.mode === 'dist') p = !tool.pts.length ? t('ÖLÇ (MEA) Mesafe — Birinci nokta [{MEA_OPTS}]', { MEA_OPTS }) : tool.multi ? t('ÖLÇ Mesafe — Sonraki nokta (toplam {value}) · G=Geri al · Enter: bitir', { value: lenText(ed, pathLength(tool.pts)) }) : t('ÖLÇ Mesafe — İkinci nokta [Ç=Çoklu nokta]');
      else if (tool.mode === 'rad') p = t('ÖLÇ (MEA) Yarıçap — Yay, daire veya polyline yayı seçin [{MEA_OPTS}]', { MEA_OPTS });
      else if (tool.mode === 'ang') {
        p = { 0: t('ÖLÇ (MEA) Açı — Yay, daire veya çizgi seçin; köşe için Enter [{MEA_OPTS}]', { MEA_OPTS }), line2: t('ÖLÇ Açı — İkinci çizgiyi seçin'), circle2: t('ÖLÇ Açı — Açının ikinci ucu (daire üzerinde)'), vtx: t('ÖLÇ Açı — Açının köşesi'), v1: t('ÖLÇ Açı — Birinci uç noktası'), v2: t('ÖLÇ Açı — İkinci uç noktası') }[tool.phase];
      } else {
        const m = tool.areaMode > 0 ? t('EKLE') : tool.areaMode < 0 ? t('ÇIKAR') : '';
        const tot = tool.areaMode ? t(' · toplam {value}', { value: areaText(ed, total.total) }) : '';
        p = tool.phase === 'pts' && tool.pts.length ? t('ÖLÇ Alan{v} — Sonraki köşe ({n}) · G=Geri al · Enter: hesapla{tot}', { v: m ? ' (' + m + ')' : '', n: tool.pts.length, tot })
          : tool.phase === 'obj' ? t('ÖLÇ Alan{v} — Nesne seçin (daire, polyline, elips, tarama…){tot}', { v: m ? ' (' + m + ')' : '', tot })
            : t('ÖLÇ (MEA) Alan{v} — İlk köşe [N=Nesne E=Ekle Ç=Çıkar{v2}] <Nesne: Enter>{tot}', { v: m ? ' (' + m + ')' : '', v2: m ? '' : ' ' + MEA_OPTS, tot });
      }
      tool.prompt = p; ed.setPrompt(p);
    },
    setMode(m) { tool.mode = m; tool.phase = m === 'area' ? 'start' : 0; tool.pts = []; tool.multi = false; tool.angRef = null; if (m !== 'area') tool.areaMode = 0; tool.refresh(); },
    show(lines, geom) {
      tool.last = lines;
      ed.measure = { ...geom, label: lines.join('\n') };
      msg(ed, lines.join('  |  '));
    },

    // ---- mesafe ----
    distPoint(p) {
      tool.pts.push(p);
      if (tool.pts.length < 2) { tool.refresh(); return; }
      if (tool.multi) {
        const L = pathLength(tool.pts), di = distanceInfo(tool.pts[tool.pts.length - 2], p, ucsRot(ed));
        tool.show([tn('Toplam uzunluk: {value} ({v} parça)', tool.pts.length - 1, { value: lenText(ed, L), v: tool.pts.length - 1 }), unDeg(t('Son parça: {value}  ∠{angle}°', { value: lenText(ed, di.d), angle: uD(ed, di.angle) }))], { pts: [...tool.pts], at: p });
        tool.refresh(); return;
      }
      const a = tool.pts[0], di = distanceInfo(a, p, ucsRot(ed)), dz = (p[2] || 0) - (a[2] || 0);
      tool.show([t('Mesafe: {value}', { value: lenText(ed, di.d) }), unDeg(t('XY düzlemindeki açı{ucs}: {angle}°', { ucs: ucsTag(ed), angle: uD(ed, di.angle) })), `ΔX: ${uL(ed, di.dx)}  ΔY: ${uL(ed, di.dy)}`, ...(dz ? [slopeText(dz, Math.hypot(di.d, dz), (v) => uL(ed, v))] : [])], { pts: [a, p], at: p });
      tool.pts = []; tool.refresh();
    },

    // ---- yarıçap ----
    radPick(p) {
      const id = refPick(ed, p, (it) => ['CIRCLE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D'].includes(it.e.type));
      const info = id != null ? radiusInfo(ed.doc.items.get(id).e, p) : null;
      if (!info) { msg(ed, t('Yay, daire veya polyline yay parçası seçin'), true); return; }
      const c = info.center, a = Math.atan2(p[1] - c[1], p[0] - c[0]);
      const onC = [c[0] + info.r * Math.cos(a), c[1] + info.r * Math.sin(a)];
      const cu = toUcs(ed, c);
      tool.show([t('Yarıçap: {value}', { value: lenText(ed, info.r) }), t('Çap: {value}', { value: lenText(ed, info.d) }), t('Merkez{ucs}: {x}; {y}', { ucs: ucsTag(ed), x: fmt(cu[0]), y: fmt(cu[1]) })], { pts: [c, onC], at: onC });
    },

    // ---- açı ----
    angPick(p) {
      if (tool.phase === 'vtx') { tool.pts = [p]; tool.phase = 'v1'; tool.refresh(); return; }
      if (tool.phase === 'v1') { tool.pts.push(p); tool.phase = 'v2'; tool.refresh(); return; }
      if (tool.phase === 'v2' || tool.phase === 'circle2') {
        const [v, p1] = tool.phase === 'v2' ? [tool.pts[0], tool.pts[1]] : [tool.angRef.center, tool.angRef.p1];
        const a = angleAtVertex(v, p1, p);
        if (a == null) { msg(ed, t('Uç nokta köşeyle çakışamaz'), true); return; }
        tool.show([unDeg(t('Açı: {a}°', { a: uA(ed, a) }))], { pts: [p1, v, p], at: v });
        tool.phase = 0; tool.pts = []; tool.angRef = null; tool.refresh(); return;
      }
      const id = refPick(ed, p, (it) => ['ARC', 'CIRCLE', 'LINE', 'LWPOLYLINE', 'POLYLINE2D'].includes(it.e.type));
      if (tool.phase === 'line2') {
        const e = id != null ? ed.doc.items.get(id).e : null;
        const seg = e && lineSegmentAt(e, p);
        if (!seg) { msg(ed, t('İkinci çizgiyi (LINE veya polyline düz parçası) seçin'), true); return; }
        const r = angleBetweenLines(tool.angRef.seg, tool.angRef.p1, seg, p);
        if (!r) return;
        if (r.parallel) tool.show([t('Açı: 0° (çizgiler paralel)')], { pts: [...tool.angRef.seg, ...seg], at: p });
        else tool.show([unDeg(t('Açı: {angle}°', { angle: uA(ed, r.angle) })), unDeg(t('Bütünler açı: {v}°', { v: uA(ed, 180 - r.angle) }))], { pts: [tool.angRef.p1, r.vertex, p], at: r.vertex });
        tool.phase = 0; tool.angRef = null; tool.refresh(); return;
      }
      if (id == null) { msg(ed, t('Yay, daire veya çizgi seçin (köşe yöntemi için Enter)')); return; }
      const e = ed.doc.items.get(id).e;
      if (e.type === 'ARC') {
        const M = ocsMatrix(e), end = (a, r = e.radius) => ocsApply(M, [e.center.x + r * Math.cos(a), e.center.y + r * Math.sin(a)]), c = end(0, 0);
        tool.show([unDeg(t('Yay açısı: {v}°', { v: uA(ed, arcAngle(e)) })), t('Yay uzunluğu: {value}', { value: lenText(ed, (e.radius * arcAngle(e) * Math.PI) / 180) })], { pts: [end(e.startAngle), c, end(e.endAngle)], at: c });
        return;
      }
      if (e.type === 'CIRCLE') {
        tool.angRef = { center: ocsApply(ocsMatrix(e), [e.center.x, e.center.y]), p1: p }; tool.pts = [tool.angRef.center]; tool.phase = 'circle2'; tool.refresh(); return;
      }
      if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') {
        const s = polySegmentAt(e, p);
        if (s?.kind === 'arc') { const a = Math.abs((s.theta * 180) / Math.PI); tool.show([unDeg(t('Yay açısı: {a}°', { a: uA(ed, a) })), t('Yay uzunluğu: {value}', { value: lenText(ed, s.r * Math.abs(s.theta)) })], { pts: [s.a, s.center, s.b], at: s.center }); return; }
      }
      const seg = lineSegmentAt(e, p);
      if (!seg) { msg(ed, t('Bu nesnede açı ölçülemez'), true); return; }
      tool.angRef = { seg, p1: p }; tool.phase = 'line2'; tool.refresh();
    },

    // ---- alan ----
    areaResult(A, P, label, ring, closed = true, islands = [], note = '') {
      // açık nesne (yay, açık polyline/spline): alan uçları birleştiren kirişle; boy kirişi içermez (AutoCAD "Length")
      const lines = [`${label}`, t('Alan: {value}', { value: areaText(ed, A) }), closed ? t('Çevre: {value}', { value: lenText(ed, P) }) : t('Uzunluk (kiriş hariç): {value}', { value: lenText(ed, P) })];
      if (tool.areaMode) {
        total.add(A, P, tool.areaMode, label);
        tool.areaRings.push({ ring, islands, sign: tool.areaMode });
        lines.push(tn('{v} → Toplam alan: {value} ({n} ölçüm)', total.items.length, { v: tool.areaMode > 0 ? t('Eklendi') : t('Çıkarıldı'), value: areaText(ed, total.total) }));
      } else tool.areaRings = [{ ring, islands, sign: 0 }];
      if (note) lines.push(note);
      const pts = ptsOf(ring);
      tool.show(lines, { pts, closed: true, at: centroid(pts) });
    },
    areaPolygon() {
      if (tool.pts.length < 3) { msg(ed, t('Alan için en az 3 köşe gerekli'), true); return; }
      const g = polygonInfo(tool.pts);
      tool.areaResult(g.area, g.perimeter, tn('Çokgen ({n} köşe)', tool.pts.length), tool.pts.flatMap((p) => [p[0], p[1]]), true, [], areaZText(tool.pts.map((p) => p[2] || 0), (z) => lenText(ed, z)));
      tool.pts = []; tool.phase = 'start'; tool.refresh();
    },
    areaObject(p) {
      const id = refPick(ed, p);
      const e = id != null ? ed.doc.items.get(id).e : null;
      const info = e && entityAreaInfo(e, ed.doc.blocks);
      if (!info) { msg(ed, t('Alanı hesaplanabilen nesne seçin (daire, polyline, elips, yay, spline, tarama){v}', { v: e ? t(' — {type} alan taşımaz', { type: e.type }) : '' }), true); return; }
      const it = ed.doc.items.get(id);
      const pl = it.prims.find((q) => q.t === 'pl' && q.pts.length >= 4) || it.prims.find((q) => q.t === 'fill');
      const ring = pl ? (pl.t === 'pl' ? pl.pts : pl.rings[0]) : [];
      const islands = pl?.t === 'fill' ? pl.rings.slice(1) : [];
      tool.areaResult(info.area, info.perimeter, `${info.kind}${info.exact ? '' : t(' (çizim çokgeninden, yaklaşık)')}`, ring, info.closed !== false, islands);
      if (!tool.areaMode) { tool.phase = 'start'; tool.refresh(); } else tool.refresh();
    },

    onPoint(p) {
      if (tool.mode === 'dist') return tool.distPoint(p);
      if (tool.mode === 'rad') return tool.radPick(p);
      if (tool.mode === 'ang') return tool.angPick(p);
      if (tool.phase === 'obj') return tool.areaObject(p);
      tool.phase = 'pts'; tool.pts.push(p); tool.refresh();
    },
    onValue(s) {
      const v = up(s);
      // alt seçenekler önce (ör. Ç: mesafede çoklu nokta, alanda çıkar)
      if (tool.mode === 'dist' && tool.pts.length === 1 && !tool.multi && RX.multi.test(v)) { tool.multi = true; tool.refresh(); return true; }
      if (tool.mode === 'dist' && tool.multi && RX.undo.test(v)) { tool.pts.pop(); ed.lastPoint = tool.pts.at(-1); if (!tool.pts.length) tool.multi = false; tool.refresh(); return true; }
      if (tool.mode === 'area') {
        if (tool.phase === 'pts' && RX.undo.test(v)) { tool.pts.pop(); ed.lastPoint = tool.pts.at(-1); if (!tool.pts.length) tool.phase = 'start'; tool.refresh(); return true; }
        if (tool.phase !== 'pts') {
          if (RX.obj.test(v)) { tool.phase = 'obj'; tool.refresh(); return true; }
          if (RX.add.test(v)) { tool.areaMode = 1; tool.phase = 'start'; tool.refresh(); msg(ed, t('Ekle modu — toplam {value}', { value: areaText(ed, total.total) })); return true; }
          if (RX.sub.test(v)) { tool.areaMode = -1; tool.phase = 'start'; tool.refresh(); msg(ed, t('Çıkar modu — toplam {value}', { value: areaText(ed, total.total) })); return true; }
          if (RX.undo.test(v) && total.items.length) { total.undo(); tool.areaRings.pop(); msg(ed, t('Son ölçüm geri alındı — toplam {value}', { value: areaText(ed, total.total) })); tool.refresh(); return true; }
        }
      }
      if (RX.exit.test(v)) { tool.finish(true); return true; }
      // ana seçenekler her zaman: yarım kalan giriş bırakılır
      if (RX.dist.test(v)) { tool.setMode('dist'); return true; }
      if (RX.rad.test(v)) { tool.setMode('rad'); return true; }
      if (RX.ang.test(v)) { tool.setMode('ang'); return true; }
      if (RX.area.test(v)) { tool.setMode('area'); return true; }
      return false;
    },
    undoStep: () => tool.onValue('U'),
    finish(exit = false) {
      if (!exit) {
        if (tool.mode === 'dist' && tool.multi && tool.pts.length >= 2) { tool.pts = []; tool.multi = false; tool.refresh(); return; }
        if (tool.mode === 'ang' && tool.phase === 0) { tool.phase = 'vtx'; tool.refresh(); return; }
        if (tool.mode === 'area' && tool.phase === 'pts') { tool.areaPolygon(); return; }
        if (tool.mode === 'area' && tool.phase === 'start' && !tool.areaMode) { tool.phase = 'obj'; tool.refresh(); return; }
        if (tool.mode === 'area' && tool.areaMode && tool.phase !== 'start') { tool.phase = 'start'; tool.refresh(); return; }
        if (tool.mode === 'area' && tool.areaMode) { // ekle/çıkar modundan çık; toplam korunur
          tool.areaMode = 0; tool.phase = 'start';
          msg(ed, tn('Toplam alan: {value} ({n} ölçüm)', total.items.length, { value: areaText(ed, total.total) })); tool.refresh(); return;
        }
      }
      ed.finishTool(tool.last ? tool.last.join('  |  ') : '');
    },
    preview(ctx, r, c) {
      ctx.save();
      for (const { ring, islands, sign } of tool.areaRings) {
        if (!ring.length) continue;
        ctx.fillStyle = sign < 0 ? 'rgba(229,83,75,.22)' : sign > 0 ? 'rgba(0,200,120,.20)' : 'rgba(255,79,216,.12)';
        ctx.strokeStyle = sign < 0 ? '#e5534b' : sign > 0 ? '#00c878' : '#ff4fd8';
        ringPath(ctx, r, ring);
        for (const island of islands) ringPath(ctx, r, island, true);
        ctx.fill('evenodd'); ctx.stroke();
      }
      ctx.restore();
      if (tool.mode === 'dist' && tool.pts.length) {
        linePath(ctx, r, [...tool.pts, c]);
        const di = distanceInfo(tool.pts[tool.pts.length - 1], c, ucsRot(ed));
        drawLabel(ctx, r, c, tool.multi ? `Σ ${lenText(ed, pathLength([...tool.pts, c]))}` : unDeg(`${lenText(ed, di.d)}  ∠${uD(ed, di.angle)}°`));
      } else if (tool.mode === 'area' && tool.phase === 'pts' && tool.pts.length) {
        const pts = [...tool.pts, c];
        ctx.save(); ctx.fillStyle = tool.areaMode < 0 ? 'rgba(229,83,75,.15)' : 'rgba(255,176,32,.15)'; ringPath(ctx, r, pts.flat()); ctx.fill(); ctx.stroke(); ctx.restore();
        if (pts.length >= 3) drawLabel(ctx, r, c, areaText(ed, polygonInfo(pts).area));
      } else if (tool.mode === 'ang' && (tool.phase === 'v2' || tool.phase === 'circle2')) {
        const [v, p1] = tool.phase === 'v2' ? [tool.pts[0], tool.pts[1]] : [tool.angRef.center, tool.angRef.p1];
        linePath(ctx, r, [p1, v, c]);
        const a = angleAtVertex(v, p1, c);
        if (a != null) drawLabel(ctx, r, c, unDeg(`${uA(ed, a)}°`));
      } else if (tool.mode === 'ang' && tool.phase === 'v1') linePath(ctx, r, [tool.pts[0], c]);
      if (tool.mode === 'area' && tool.areaMode) tag(ctx, r, c, [t('Toplam: {value}', { value: areaText(ed, total.total) })], '#9be9a8', 36);
    },
    total,
  };
  tool.refresh();
  return tool;
}

// ==================== MATCHPROP (MA) ====================
/** Kaynak nesnenin temel özellik değerleri (ayar kutusunda gösterilir) */
export function matchSourceValues(e) {
  if (!e) return {};
  const by = (v) => (v === 'BYLAYER' ? 'ByLayer' : v === 'BYBLOCK' ? 'ByBlock' : String(v));
  return {
    color: colorText(colorValue(e)), layer: e.layer || '0', linetype: by(String(e.lineType || 'BYLAYER').toUpperCase()), ltscale: fmt(e.lineTypeScale || 1, 6),
    lineweight: LW_OPTIONS().find(([k]) => k === lwIndex(e))[1], transparency: by(transValue(e)), thickness: fmt(e.thickness || 0, 6), plotstyle: e.plotStyleName || 'ByColor',
  };
}
/** Özellik ayarları iletişim kutusu (AutoCAD "Özellik Ayarları"): temel ve özel özellikler; Tamam → ayarlar saklanır. src: kaynak nesne */
export function openMatchSettings(src = null) {
  const H = getHost();
  if (!H?.openDlg) return Promise.resolve(null);
  const { h } = H;
  return H.openDlg((f, resolve, close) => {
    const cur = geomSettings.matchprop, vals = matchSourceValues(src);
    const boxes = MATCH_PROPS.map((p) => { const cb = h('input', { type: 'checkbox', 'data-key': p.key }); cb.checked = cur[p.key] !== false; return [p, cb]; });
    const setAll = (v) => boxes.forEach(([, cb]) => { cb.checked = v; });
    const ok = () => {
      for (const [p, cb] of boxes) cur[p.key] = cb.checked;
      saveMatchSettings(cur);
      resolve({ ...cur }); close();
    };
    f.append(
      h('h2', {}, t('Özellik eşle — ayarlar')),
      h('p', { class: 'muted' }, t('Kaynak nesneden hedef nesnelere aktarılacak özellikler. Yazı, ölçü, tarama ve kalınlık yalnız kaynak ve hedef aynı türden (veya bu özelliği taşıyabilen türden) olduğunda uygulanır.')),
      ...[['basic', t('Temel özellikler')], ['special', t('Özel özellikler')]].flatMap(([g, title]) => [
        h('div', { class: 'section-title' }, title),
        h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:2px 12px' }, ...boxes.filter(([p]) => p.group === g).map(([p, cb]) => {
          cb.style.width = 'auto';
          return h('label', { style: 'display:flex;gap:8px;align-items:center;margin:2px 0' }, cb, h('span', { style: 'flex:1' }, p.label), vals[p.key] != null ? h('span', { class: 'muted' }, vals[p.key]) : null);
        })),
      ]),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => setAll(true) }, t('Tümü')),
        h('button', { class: 'btn', type: 'button', onclick: () => setAll(false) }, t('Hiçbiri')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: ok }, t('Tamam'))),
    );
  });
}

const SETTINGS_KW = { key: 'Settings', tr: 'Ayarlar', id: 'settings' };
export function matchPropTool(ed) {
  const st = geomSettings.matchprop;
  const tool = {
    picking: true, // r6: seçim ve seçim penceresi yakalamadan etkilenmez
    src: null, srcId: null, win: null, applied: 0,
    prompt: '',
    base: () => tool.win,
    refresh() {
      const o = { title: t('ÖZELLİK EŞLE'), keywords: [SETTINGS_KW], onKeyword: () => tool.onValue('S') };
      if (!tool.src) prompt(ed, tool, t('Kaynak nesneyi seçin'), { ...o, hideKeywords: true });
      else if (tool.win) prompt(ed, tool, t('Karşı köşeyi belirtin'), { title: o.title });
      else prompt(ed, tool, t('Hedef nesneleri seçin'), o);
    },
    setSource(id) {
      tool.srcId = id; tool.src = clone(ed.doc.items.get(id).e);
      ed.sel.clear(); ed.selectionChanged();
      msg(ed, t('Geçerli etkin ayarlar: {st}', { st: settingsSummary(st) }));
      tool.refresh();
    },
    apply(ids) {
      const changes = [];
      const used = new Set();
      for (const id of ids) {
        if (id === tool.srcId) continue;
        const it = ed.doc.items.get(id);
        if (!it || ed.doc.isLocked?.(it)) continue;
        const { e, changed } = matchProps(tool.src, it.e, { ...st, hpInherit: getSysvar('HPINHERIT', 0) });
        if (!changed.length || JSON.stringify(e) === JSON.stringify(it.e)) continue;
        changed.forEach((k) => used.add(k));
        changes.push({ id, before: clone(it.e), after: e });
      }
      if (!changes.length) { msg(ed, t('Değişen özellik yok (ayarları A ile kontrol edin)')); return 0; }
      ed.doc.commit(t('Özellik eşle ({n})', { n: changes.length }), changes);
      tool.applied += changes.length;
      msg(ed, tn('{n} nesneye uygulandı: {v}', changes.length, { v: MATCH_PROPS.filter((p) => used.has(p.key)).map((p) => p.short).join(', ') }));
      return changes.length;
    },
    onPoint(p) {
      if (tool.win) {
        const a = tool.win; tool.win = null;
        const box = [Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[0], p[0]), Math.max(a[1], p[1])];
        tool.apply(ed.boxSelect(box, p[0] < a[0]));
        tool.refresh(); return;
      }
      const id = tool.src ? pick(ed, p) : refPick(ed, p);
      if (!tool.src) { if (id != null) tool.setSource(id); return; }
      if (id == null) { tool.win = p; tool.refresh(); return; }
      tool.apply([id]);
    },
    onValue(s) {
      if (/^_?(A|AYAR|AYARLAR|S|SETTINGS)$/.test(up(s))) {
        openMatchSettings(tool.src).then((r) => { if (r) msg(ed, t('Etkin ayarlar: {st}', { st: settingsSummary(st) })); tool.refresh(); });
        return true;
      }
      return false;
    },
    finish() {
      if (tool.win) { tool.win = null; tool.refresh(); return; }
      ed.finishTool(tool.applied ? tn('Özellik eşle: {applied} nesne güncellendi', tool.applied, { applied: tool.applied }) : '');
    },
    preview(ctx, r, c) {
      const srcIt = tool.src && ed.doc.items.get(tool.srcId);
      if (srcIt) highlightItem(ctx, r, ed, srcIt);
      if (tool.win) {
        const a = tool.win, crossing = c[0] < a[0];
        ctx.save(); ctx.setLineDash(crossing ? [5, 4] : []); ctx.strokeStyle = crossing ? '#3cc85a' : '#3c78ff';
        linePath(ctx, r, [a, [c[0], a[1]], c, [a[0], c[1]], a]); ctx.restore();
      }
    },
  };
  if (ed.sel?.size === 1) tool.setSource([...ed.sel][0]); else tool.refresh();
  return tool;
}

