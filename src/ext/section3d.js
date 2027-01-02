// Keyfi kesit düzlemi, 2B kesit ve düz görünüş (FLATSHOT) eklentisi (Dalga 3B, section3d). Belge: docs/features/section3d.md
//   KESITDUZLEM (SECTIONPLANE, KESİTDÜZLEM, KDUZLEM) : kesit düzlemi — Çizgi (plan görünüşünde iki nokta: düşey düzlem),
//       Z (yatay), 3Nokta, Görünüm (3B görünüşe dik), Yüzey (3B'de yüze tıkla), Ters, Kapat. 3B görüntüleyici açıksa hemen
//       uygulanır (kapaklı kesit yüzü); durum .vcad'de saklanır (registerNativeHook 'section3d').
//   KESIT2B (SECTIONPLANETOBLOCK, SECTION2D, KESİT2B) : etkin (ya da sorulan) düzlemde kesit → LWPOLYLINE + ANSI31 HATCH,
//       VC-KESIT katmanı. VSOLID'ler Manifold varsa Manifold.slice, yoksa ortak BVH ile; diğer yüzler BVH ile.
//   FLATSHOT (DUZGORUNUS, DÜZGÖRÜNÜŞ, FSHOT)          : seçilen görünüşün 2B düz izdüşümü — görünür kenarlar VC-FLATSHOT,
//       gizli kenarlar VC-GIZLI (HIDDEN çizgi tipi). Hesap işçide (src/hlrworker.js, src/hlr.js).
// Her komut TEK geri alma adımıdır. Sistem değişkenleri: VCFLATHIDDEN (gizli kenarlar yazılsın mı), VCHLRANGLE (özellik
// kenarı eşiği, derece), VCSECTIONHATCH (kesit taraması 0/1).
import { runSolidJob, cancelled, isAborted } from '../solidjob.js';
import {
  registerCommand, registerTool, registerMenuItem, registerNativeHook, registerView3DAddon, registerSysvar, getSysvar, getHost,
} from '../ext-api.js';
import { linePath } from '../editor.js';
import {
  makePlane, zPlane, flipPlane, planeFromLine2D, planeFrom3Points, sanitizeState, SECTION_LAYER,
} from '../section3d.js';
import { t, tc, numLocale, parseNum } from '../i18n.js';
import { cutNote3D } from '../model3d.js'; // Ü7

const num = (s) => { const v = parseNum(s); return Number.isFinite(v) ? v : null; };
const f3 = (v, d = 3) => (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d, useGrouping: false });
const up = (s) => String(s || '').trim().toLocaleUpperCase('tr-TR').replace(/İ/g, 'I').replace(/Ü/g, 'U').replace(/Ö/g, 'O').replace(/Ş/g, 'S').replace(/Ç/g, 'C').replace(/Ğ/g, 'G');

// ---------------------------------------------------------------- sistem değişkenleri
const bool01 = (name) => (v) => { const n = Math.round(+v); if (n !== 0 && n !== 1) throw new Error(`${name}: 0 ya da 1`); return n; };
registerSysvar('VCFLATHIDDEN', { init: 1, type: 'int', desc: t('FLATSHOT: gizli kenarlar VC-GIZLI katmanına yazılsın mı (0/1)'), normalize: bool01('VCFLATHIDDEN') });
registerSysvar('VCHLRANGLE', {
  init: 30, type: 'real', desc: t('FLATSHOT: özellik kenarı eşiği (derece; komşu yüzler arası açı bundan büyükse kenar çizilir)'),
  normalize: (v) => { const n = +v; if (!(n > 0 && n < 180)) throw new Error(t('VCHLRANGLE 0…180 arası olmalı')); return n; },
});
registerSysvar('VCSECTIONHATCH', { init: 1, type: 'int', desc: t('KESIT2B: dolu kesit bölgeleri ANSI31 ile taransın mı (0/1)'), normalize: bool01('VCSECTIONHATCH') });

// ---------------------------------------------------------------- durum (.vcad) ve 3B görüntüleyici bağı
let viewer = null; // etkin Viewer3D (registerView3DAddon)

/** Belgenin kesit durumu {on, plane, z} ya da null */
export const sectionState = (doc) => sanitizeState(doc?._section3d);

/** Belge kesit durumunu yazar ve görüntüleyiciye uygular */
export function setSectionState(doc, st) {
  doc._section3d = st ? sanitizeState(st) : null;
  const v = viewer;
  if (v && v.doc === doc) {
    const S = doc._section3d;
    if (!S) v.setClip(false, v.clip.z);
    else if (S.plane) v.setSectionPlane(S.plane, S.on);
    else v.setClip(S.on, S.z);
  }
  return doc._section3d;
}

registerNativeHook({
  key: 'section3d',
  save: (doc) => { const S = sectionState(doc); return S && (S.on || S.plane) ? { on: S.on, plane: S.plane, z: S.z } : undefined; },
  load: (doc, data) => { doc._section3d = data ? sanitizeState(data) : null; },
});

const samePlane = (a, b) => !!a && !!b && Math.abs(a.c - b.c) < 1e-12 * Math.max(1, Math.abs(a.c)) && a.n.every((x, i) => Math.abs(x - b.n[i]) < 1e-12);

registerView3DAddon((v) => {
  viewer = v;
  let applying = false, synced = null; // synced: durumu görüntüleyiciyle eşitlenmiş belge (yeni belge kurulurken yazma yapılmaz)
  return {
    onBuild() {
      // belgede kayıtlı kesit görüntüleyiciye; kayıt yoksa önceki belgeden kalan düzlem ve Z kesiti kaldırılır (kullanıcının açtığı kesit kayıtlıdır: onSection)
      const S = sectionState(v.doc);
      applying = true;
      try {
        if (S?.plane) { if (!samePlane(S.plane, v.clip.plane) || S.on !== v.clip.on) v.setSectionPlane(S.plane, S.on); }
        else {
          if (v.clip.plane) v.setSectionPlane(null, false);
          if (S?.on ? !v.clip.on || v.clip.z !== S.z : v.clip.on) v.setClip(!!S?.on, S?.on ? S.z : v.clip.z);
        }
      } finally { applying = false; synced = v.doc; }
    },
    onSection() {
      if (applying || !v.doc || v.doc !== synced) return;
      const c = v.clip;
      v.doc._section3d = c.plane || c.on ? { on: !!c.on, plane: c.plane ? { n: c.plane.n.slice(), c: c.plane.c } : null, z: c.z } : null;
    },
    dispose() { if (viewer === v) viewer = null; },
  };
});

/** Etkin kesit düzlemi {n, c} (görüntüleyici ya da belge durumu; kapalıysa null) */
export function activeSectionPlane(doc) {
  if (viewer && viewer.doc === doc && viewer.clip.on) return viewer.sectionPlane;
  const S = sectionState(doc);
  if (!S?.on) return null;
  return S.plane || zPlane(S.z);
}

// ---------------------------------------------------------------- hesaplar (ağır modüller isteğe bağlı yüklenir)
const ensureLayer = (doc, name, color, props = {}) => { if (!doc.layers.has(name)) doc.addLayer(name, color, props); };

/** Varsayılan yerleştirme: çizim sınırlarının sağı */
function defaultInsert(doc) {
  const e = doc.extents?.();
  if (!e || !e.every(Number.isFinite)) return [0, 0];
  const w = Math.max(e[2] - e[0], e[3] - e[1], 1);
  return [e[2] + w * 0.15, e[1]];
}

/**
 * KESIT2B: belgenin plane düzlemindeki kesiti → VC-KESIT (LWPOLYLINE + ANSI31 HATCH), tek geri alma adımı.
 * @returns {Promise<{ok, msg, ids, res?}>}
 */
export async function section2dCommand(doc, plane, { insert = null, hatch = getSysvar('VCSECTIONHATCH', 1) === 1, manifold = undefined, signal = null } = {}) {
  const pl = makePlane(plane);
  if (!pl) return { ok: false, msg: t('KESIT2B: geçersiz kesit düzlemi'), ids: [] };
  const [S, V, K] = await Promise.all([import('../section3d.js'), import('../view3d.js'), import('../kernel3d/api.js')]);
  let W = manifold;
  if (W === undefined) { try { W = await (await import('../kernel3d/manifold-backend.js')).loadManifold(); } catch { W = null; } }
  const res = S.computeSection(doc, pl, { collect3D: V.collect3D, solidWorldMesh: K.solidWorldMesh, isSolid: K.isSolid, manifold: W });
  if (!res.loops.length) return { ok: false, msg: t('KESIT2B: düzlem hiçbir 3B yüzü kesmiyor (3DFACE, kalınlıklı nesne ya da katı yok mu?)'), ids: [], res };
  const ents = S.sectionEntities(res, { insert: insert || defaultInsert(doc), hatch });
  if (isAborted(signal)) return cancelled('KESIT2B');
  ensureLayer(doc, SECTION_LAYER, '#ff5050');
  const ids = doc.addEntities('KESIT2B', ents);
  const nFill = res.regions.length, nOpen = res.loops.filter((L) => !L.closed).length;
  return {
    ok: true, ids, res,
    msg: t('KESIT2B: {n} kesit çizgisi, {nFill} dolu bölge, alan {area}{v}', { n: res.loops.length, nFill, area: f3(res.area, 4), v: nOpen ? t(', {nOpen} açık çizgi (kapalı olmayan yüzey)', { nOpen }) : '' })
      + `${res.stats.manifold ? t(' — {manifold} katı Manifold ile', { manifold: res.stats.manifold }) : ''} → ${SECTION_LAYER}${cutTail(res.stats)}`,
  };
}

const cutTail = (stats) => { const s = cutNote3D(stats); return s ? ` — ${s}` : ''; }; // Ü7
let hlrClient = null;
/** FLATSHOT girdi verisi: dünya üçgenleri ve tel parçaları */
export async function flatshotInput(doc) {
  const V = await import('../view3d.js');
  const data = V.collect3D(doc, () => 'k');
  const cat = (m) => { const arrs = [...m.values()]; const out = new Float64Array(arrs.reduce((s, a) => s + a.length, 0)); let o = 0; for (const a of arrs) { out.set(a, o); o += a.length; } return out; };
  return { tris: cat(data.faces), lines: cat(data.lines), stats: data.stats };
}

/**
 * FLATSHOT: view {dir, up} görünüşünün gizli çizgili 2B izdüşümü (tek geri alma adımı).
 * @returns {Promise<{ok, msg, ids, res?}>}
 */
export async function flatshotCommand(doc, view, { insert = null, hidden = getSysvar('VCFLATHIDDEN', 1) === 1, featureAngle = getSysvar('VCHLRANGLE', 30), client = null, signal = null } = {}) {
  const H = await import('../hlr.js');
  const input = await flatshotInput(doc);
  if (input.tris.length < 9 && input.lines.length < 6) return { ok: false, msg: t('FLATSHOT: 3B geometri yok'), ids: [] };
  const cl = client || (hlrClient ||= H.createHlrClient());
  const res = await cl.run({ tris: input.tris, lines: input.lines, dir: view.dir, up: view.up || [0, 0, 1], featureAngle, hidden });
  const ents = H.flatshotEntities(res, { insert: insert || defaultInsert(doc) });
  if (!ents.length) return { ok: false, msg: t('FLATSHOT: görünüşte kenar yok'), ids: [], res };
  if (isAborted(signal)) return cancelled('FLATSHOT');
  ensureLayer(doc, H.FLAT_LAYER, '#ffffff');
  if (hidden) ensureLayer(doc, H.HIDDEN_LAYER, '#a0a0a0', { lt: 'HIDDEN' });
  const ids = doc.addEntities('FLATSHOT', ents);
  return {
    ok: true, ids, res,
    msg: t('FLATSHOT: {n} görünür{v} kenar parçası ({triangles} üçgen) → {FLAT_LAYER}{v1}', { n: res.visible.length, v: hidden ? t(', {n} gizli', { n: res.hidden.length }) : '', triangles: res.stats.triangles, FLAT_LAYER: H.FLAT_LAYER, v1: hidden ? ` / ${H.HIDDEN_LAYER}` : '' }) + cutTail(input.stats),
  };
}

/** Görüntüleyicinin geçerli görünüşü {dir, up} ya da null */
function currentView() {
  const v = viewer;
  if (!v?.camera) return null;
  const c = v.camera, tt = v.controls?.target;
  if (!tt) return null;
  const d = [tt.x - c.position.x, tt.y - c.position.y, tt.z - c.position.z];
  c.updateMatrixWorld?.();
  const e = c.matrixWorld?.elements;
  const u = e ? [e[4], e[5], e[6]] : [0, 0, 1]; // kameranın yerel +Y ekseni
  return Math.hypot(...d) > 0 ? { dir: d, up: u } : null;
}

const report = (ed, r) => {
  if (r.ok && r.ids?.length) { ed.sel.clear(); for (const id of r.ids) ed.sel.add(id); ed.selectionChanged(); }
  ed.app.message(r.msg, !r.ok);
};

// ---------------------------------------------------------------- KESITDUZLEM
const SP_PROMPT = t('KESITDUZLEM — Kesit çizgisinin ilk noktası (düşey düzlem) [Z / 3Nokta / Görünüm / Yüzey / Ters / Kapat]');
registerTool('sectionPlane', (ed) => {
  const doc = ed.doc;
  const o = { mode: 'line', pts: [] };
  const apply = (pl, label) => {
    if (!pl) { ed.app.message(t('KESITDUZLEM: düzlem tanımlanamadı (noktalar çakışık / doğrusal)'), true); return; }
    setSectionState(doc, pl.n[0] === 0 && pl.n[1] === 0 && pl.n[2] === 1 ? { on: true, plane: null, z: pl.c } : { on: true, plane: pl, z: sectionState(doc)?.z ?? 0 });
    ed.finishTool();
    ed.app.message(t('KESITDUZLEM: {label} — n = ({n}), n·x ≤ {c} korunur', { label, n: pl.n.map((x) => f3(x, 4)).join('; '), c: f3(pl.c, 4) }) + (viewer ? '' : t(' (3B görünümde uygulanır)')));
  };
  const via3D = async (mode) => {
    ed.finishTool();
    if (!ed.app.in3D) await ed.app.toggle3D?.(true);
    if (!viewer?.tools?.setSectionMode) { ed.app.message(t('KESITDUZLEM: 3B görünüm açılamadı'), true); return; }
    viewer.tools.setSectionMode(mode);
    ed.app.message(mode === 'face' ? t('KESITDUZLEM: 3B görünümde bir yüze tıklayın') : t('KESITDUZLEM: düzlem görünüşe dik kuruldu'));
  };
  const tt = {
    prompt: SP_PROMPT,
    base: () => (o.mode === 'line' || o.mode === 'p3' ? o.pts[o.pts.length - 1] || null : null),
    onValue(s) {
      const u = up(s);
      if (o.mode === 'z') { const v = num(s); if (v == null) return false; apply(zPlane(v), t('Z = {v} yatay kesit', { v: f3(v) })); return true; }
      if (o.pts.length) return false;
      if (u === 'Z') { o.mode = 'z'; ed.setPrompt(t('KESITDUZLEM — Kesit yüksekliği (Z) <{v}>', { v: f3(sectionState(doc)?.z ?? 0) })); return true; }
      if (u === '3' || u === '3N' || u === '3NOKTA' || u === '3P' || u === '3POINT') { o.mode = 'p3'; ed.setPrompt(t('KESITDUZLEM — 1. nokta (3B koordinat: x,y,z)')); return true; }
      if (u === 'G' || u === 'GORUNUM' || u === 'V' || u === 'VIEW') { via3D('view'); return true; }
      if (u === 'Y' || u === 'YUZEY' || u === 'F' || u === 'FACE') { via3D('face'); return true; }
      if (u === 'T' || u === 'TERS' || u === 'R' || u === 'REVERSE') {
        const pl = activeSectionPlane(doc) || (sectionState(doc)?.plane ?? null);
        if (!pl) { ed.app.message(t('KESITDUZLEM: ters çevrilecek kesit düzlemi yok'), true); return true; }
        setSectionState(doc, { on: true, plane: flipPlane(pl), z: sectionState(doc)?.z ?? 0 });
        ed.finishTool(t('KESITDUZLEM: kesit yönü ters çevrildi'));
        return true;
      }
      if (u === 'K' || u === 'KAPAT' || u === 'O' || u === 'OFF') { const S = sectionState(doc); setSectionState(doc, S ? { ...S, on: false } : null); ed.finishTool(t('KESITDUZLEM: kesit kapatıldı')); return true; }
      return false;
    },
    onPoint(p) {
      const P = [p[0], p[1], p[2] || 0];
      if (o.mode === 'z') { apply(zPlane(P[2]), t('Z = {v} yatay kesit', { v: f3(P[2]) })); return; }
      o.pts.push(P);
      if (o.mode === 'line') {
        if (o.pts.length === 1) { ed.setPrompt(t('KESITDUZLEM — Kesit çizgisinin ikinci noktası (sağ taraf gizlenir)')); return; }
        apply(planeFromLine2D(o.pts[0], o.pts[1]), t('düşey kesit (çizgi)'));
        return;
      }
      if (o.pts.length < 3) { ed.setPrompt(t('KESITDUZLEM — {n}. nokta (3B koordinat: x,y,z)', { n: o.pts.length + 1 })); return; }
      apply(planeFrom3Points(o.pts[0], o.pts[1], o.pts[2], [o.pts[0][0], o.pts[0][1], o.pts[0][2] + 1e9]), t('3 noktalı düzlem'));
    },
    finish() {
      if (o.mode === 'z') { const z = sectionState(doc)?.z ?? 0; apply(zPlane(z), t('Z = {z} yatay kesit', { z: f3(z) })); return; }
      ed.finishTool(t('KESITDUZLEM iptal edildi'));
    },
    preview(ctx, r, c) { if (o.mode === 'line' && o.pts.length === 1) linePath(ctx, r, [o.pts[0], c]); },
  };
  return tt;
});

// ---------------------------------------------------------------- KESIT2B
registerTool('section2d', (ed) => {
  const doc = ed.doc;
  const o = { plane: activeSectionPlane(doc), pts: [], busy: false, z: false };
  const askInsert = () => ed.setPrompt(t('KESIT2B — Yerleştirme noktası (sol alt köşe; Enter: çizimin sağına)'));
  const tt = {
    prompt: o.plane ? t('KESIT2B — Yerleştirme noktası (sol alt köşe; Enter: çizimin sağına) [Düzlem: yeni düzlem]') : t('KESIT2B — Kesit çizgisinin ilk noktası (düşey düzlem) [Z: yatay kesit]'),
    base: () => (!o.plane && o.pts.length ? o.pts[0] : null),
    onValue(s) {
      if (o.busy) return false;
      const u = up(s);
      if (o.z) { const v = num(s); if (v == null) return false; o.z = false; o.plane = zPlane(v); askInsert(); return true; }
      if (!o.plane && !o.pts.length && u === 'Z') { o.z = true; ed.setPrompt(t('KESIT2B — Kesit yüksekliği (Z)')); return true; }
      if (o.plane && (u === 'D' || u === 'DUZLEM' || u === 'P' || u === 'PLANE')) { o.plane = null; o.pts = []; ed.setPrompt(t('KESIT2B — Kesit çizgisinin ilk noktası (düşey düzlem) [Z: yatay kesit]')); return true; }
      return false;
    },
    onPoint(p) {
      if (o.busy) return;
      if (o.z) { o.z = false; o.plane = zPlane(p[2] || 0); askInsert(); return; }
      if (!o.plane) {
        o.pts.push([p[0], p[1]]);
        if (o.pts.length === 1) { ed.setPrompt(t('KESIT2B — Kesit çizgisinin ikinci noktası')); return; }
        o.plane = planeFromLine2D(o.pts[0], o.pts[1]);
        if (!o.plane) { o.pts = []; ed.app.message(t('KESIT2B: iki nokta aynı olamaz'), true); return; }
        askInsert(); return;
      }
      tt.run([p[0], p[1]]);
    },
    finish() { if (o.plane && !o.busy) tt.run(null); else if (!o.busy) ed.finishTool(t('KESIT2B iptal edildi')); },
    run(ins) {
      o.busy = true;
      runSolidJob(ed, tt, 'KESIT2B', (signal) => section2dCommand(doc, o.plane, { insert: ins, signal }), report);
    },
    preview(ctx, r, c) { if (!o.plane && o.pts.length === 1) linePath(ctx, r, [o.pts[0], c]); },
  };
  return tt;
});

// ---------------------------------------------------------------- FLATSHOT
const VIEW_KEYS = { ON: 'front', FRONT: 'front', A: 'back', ARKA: 'back', BACK: 'back', SOL: 'left', LEFT: 'left', SAG: 'right', RIGHT: 'right', U: 'top', UST: 'top', TOP: 'top', ALT: 'bottom', BOTTOM: 'bottom', I: 'iso', IZO: 'iso', ISO: 'iso', IZOKD: 'isoNE' };
registerTool('flatshot', (ed) => {
  const doc = ed.doc;
  const o = { view: null, named: null, busy: false };
  const cur = viewer && ed.app.in3D ? currentView() : null;
  const askInsert = () => ed.setPrompt(t('FLATSHOT — Yerleştirme noktası (sol alt köşe; Enter: çizimin sağına)'));
  const tt = {
    prompt: t('FLATSHOT — Görünüş [{v}Ön / Arka / Sol / Sağ / Üst / Alt / İzo] <{v1}>', { v: cur ? `${t('Geçerli(G)')} / ` : '', v1: cur ? tc('görünüş', 'Geçerli') : tc('görünüş', 'Ön') }),
    onValue(s) {
      if (o.busy) return false;
      const u = up(s);
      if (o.view || o.named) return false;
      if ((u === 'G' || u === 'GECERLI' || u === 'C' || u === 'CURRENT') && cur) { o.view = cur; askInsert(); return true; }
      const k = VIEW_KEYS[u];
      if (!k) return false;
      o.named = k; askInsert(); // yönü run çözer: ardından hemen gelen nokta / Enter varsayılan görünüşe düşmesin
      return true;
    },
    onPoint(p) {
      if (o.busy) return;
      if (!o.view && !o.named) { o.view = cur || { dir: [0, 1, 0], up: [0, 0, 1] }; }
      tt.run([p[0], p[1]]);
    },
    finish() {
      if (o.busy) return;
      if (!o.view && !o.named) { o.view = cur || { dir: [0, 1, 0], up: [0, 0, 1] }; askInsert(); return; }
      tt.run(null);
    },
    run(ins) {
      o.busy = true;
      runSolidJob(ed, tt, 'FLATSHOT', async (signal) => flatshotCommand(doc, o.view || (await import('../hlr.js')).NAMED_VIEWS[o.named], { insert: ins, signal }), report, { stop: () => { hlrClient?.terminate(); hlrClient = null; } });
    },
  };
  return tt;
});

// ---------------------------------------------------------------- komutlar ve menü
registerCommand(['KESITDUZLEM', 'KESİTDÜZLEM', 'SECTIONPLANE', 'KDUZLEM'], 'sectionPlane');
registerCommand(['KESIT2B', 'KESİT2B', 'SECTIONPLANETOBLOCK', 'SECTION2D'], 'section2d');
registerCommand(['FLATSHOT', 'DUZGORUNUS', 'DÜZGÖRÜNÜŞ', 'FSHOT'], 'flatshot');
registerMenuItem({ label: t('3B: Kesit düzlemi (KESITDUZLEM)'), kbd: 'KESITDUZLEM', run: () => getHost().editor.run('KESITDUZLEM') });
registerMenuItem({ label: t('3B: 2B kesit çıkar — VC-KESIT (KESIT2B)'), kbd: 'KESIT2B', run: () => getHost().editor.run('KESIT2B') });
registerMenuItem({ label: t('3B: Düz görünüş / gizli çizgi (FLATSHOT)'), kbd: 'FLATSHOT', run: () => getHost().editor.run('FLATSHOT') });
