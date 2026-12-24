// Ü3.3 — Sıcak tutamaç: ESNET → TAŞI → DÖNDÜR → ÖLÇEKLE → AYNALA (AutoCAD). DOM yok. Ayrıntı: docs/features/tutamac.md.
// Tutamaç konumları ve esnetme kuralları: src/grips.js. Menü ve Ctrl tuşu: src/ext/gripsqp.js. Testler: tests/u3-tutamac.test.js.
//
// Editor (src/editor.js) buraya yönlendirir:
//   gripsOf / allGrips / gripAt      seçili nesnelerin tutamaçları (GRIPS, GRIPOBJLIMIT, GRIPSIZE)
//   startGrip(ed, g, {opt})          tutamacı ısıtır ve 'gripmode' aracını başlatır (opt: çok işlevli seçenek)
//   toggleHot(ed, g)                 Shift+tık: birden çok sıcak tutamaç (ed.hotGrips: 'kimlik:anahtar')
//   escape(ed)                       Esc: önce tutamaç kipini, sonra sıcak tutamaçları bırakır; seçim kalır
//   drawGrips(ctx, r, ed)            tutamaçları çizer (GRIPCOLOR / GRIPHOT / GRIPHOVER / GRIPCONTOUR)
import { uR, uLU, unDeg } from './units.js';
import { t, tn } from './i18n.js';
import { SYSVARS } from './sysvars.js';
import { ACI } from './colors.js';
import { prompt, promptTool } from './prompt.js';
import { freshIdentity } from './dxfident.js';
import { nextGripMode, gripModeOf, gripModeMatrix } from './gripedit.js';
import { entityGrips, stretchByGrips, gripOptions, applyGripOption, gripCenter } from './grips.js';
import { noteRepMove } from './anno/reps.js'; // ek açıklama: ölçek başına konum
import { kOfN, nOfName } from './annoscale.js';
import { isSelecting } from './selectobj.js';
import { CLICK_PX } from './selection.js';
import { softRequest } from './render/surface.js';
import { previewEntity, previewPrims, linePath, drawLabel, fmt } from './editor.js'; // döngüsel içe aktarma: yalnız çalışma anında kullanılır

const int = (init, extra, desc) => ({ type: 'int', scope: 'registry', init, ...extra, desc });
import { gv } from './cmdvars.js';
export const GRIP_SYSVARS = {
  GRIPS: int(2, { values: [0, 1, 2] }, t('Tutamaçlar: 0 gizli, 1 açık, 2 açık ve polyline parçalarının ortasında da')),
  GRIPSIZE: int(5, { min: 1, max: 255 }, t('Tutamaç kutusunun boyu (piksel, merkezden kenara)')),
  GRIPCOLOR: int(150, { min: 1, max: 255 }, t('Seçilmemiş tutamacın rengi (ACI)')),
  GRIPHOT: int(12, { min: 1, max: 255 }, t('Sıcak (seçili) tutamacın rengi (ACI)')),
  GRIPHOVER: int(11, { min: 1, max: 255 }, t('İmleç altındaki tutamacın rengi (ACI)')),
  GRIPCONTOUR: int(251, { min: 1, max: 255 }, t('Tutamaç çerçevesinin rengi (ACI)')),
  GRIPOBJLIMIT: int(100, { min: 0, max: 32767 }, t('Seçimde bundan çok nesne varsa tutamaç gösterilmez (0: sınır yok)')),
  GRIPMULTIFUNCTIONAL: int(3, { min: 0, max: 3 }, t('Çok işlevli tutamaç (bit maskesi): 1 Ctrl ile seçenek değiştirme, 2 üzerinde bekleyince menü')),
};
for (const [k, spec] of Object.entries(GRIP_SYSVARS)) if (!SYSVARS.has(k)) SYSVARS.define(k, { ...spec, default: spec.init });
const sv = (n) => SYSVARS.get(n) ?? GRIP_SYSVARS[n].init;

// ---------------------------------------------------------------- tutamaç listesi
const CACHE = new WeakMap(); // öğe → {e, prims, mid, grips}: büyük seçimde her fare hareketinde yeniden hesaplanmaz
const SPLINE_VIEW = new WeakMap(); // belge → Map kimlik → 'fit' | 'cv': spline'da gösterilen noktalar (çizimi değiştirmez)
/** Spline tutamaçlarını uydurma / denetim noktaları arasında değiştirir */
function setSplineView(ed, id, mode) {
  if (!SPLINE_VIEW.has(ed.doc)) SPLINE_VIEW.set(ed.doc, new Map());
  SPLINE_VIEW.get(ed.doc).set(id, mode);
  CACHE.delete(ed.doc.items.get(id));
  ed.hotGrips?.clear(); ed._gh = null;
  ed.r.requestOverlay?.();
}
export function gripsOf(ed, id) {
  const it = ed.doc.items.get(id);
  if (!it) return [];
  const mid = sv('GRIPS') === 2, c = CACHE.get(it);
  if (c && c.e === it.e && c.prims === it.prims && c.mid === mid) return c.grips;
  const grips = entityGrips(it.e, { bbox: it.bbox, mid, px: 1 / ed.r.view.s, id, doc: ed.doc, spline: SPLINE_VIEW.get(ed.doc)?.get(id) });
  for (const g of grips) { g.id = id; g.origin = [g.x, g.y]; }
  if (it.e.type !== 'XLINE' && it.e.type !== 'RAY') CACHE.set(it, { e: it.e, prims: it.prims, mid, grips }); // yön tutamacı görünüme bağlı
  return grips;
}

export function allGrips(ed) {
  const n = ed.sel.size, lim = sv('GRIPOBJLIMIT');
  if (!n || !sv('GRIPS') || (lim && n > lim) || isSelecting(ed)) return []; // "Nesneleri seçin" isteminde tutamaç yok (tık nesneyi seçer)
  const out = [];
  for (const id of ed.sel) {
    const it = ed.doc.items.get(id);
    if (it && !ed.doc.isLocked(it)) for (const g of gripsOf(ed, id)) out.push(g); // AutoCAD: kilitli katmandaki nesnede tutamaç yok
  }
  return out;
}

/** Tutamacın tıklama payı (piksel, merkezden kenara) */
const tolOf = (touch) => Math.max(sv('GRIPSIZE') + 1, touch ? 14 : 6);
/** İmleç altındaki tutamaç (en yakın) */
export function gripAt(ed, sx, sy, touch = false) {
  const tol = tolOf(touch);
  let best = null, bd = Infinity;
  for (const g of allGrips(ed)) {
    const [x, y] = ed.r.toScreen(g.x, g.y), dx = Math.abs(x - sx), dy = Math.abs(y - sy);
    if (dx > tol || dy > tol) continue;
    const d = Math.hypot(dx, dy);
    if (d < bd - 1e-9) { bd = d; best = g; }
  }
  return best;
}

const key = (g) => g.id + ':' + g.k;
/** Aynı noktadaki tutamaçlar birlikte ısınır (AutoCAD: iki çizginin ortak ucu birlikte esner) */
function coincident(ed, g) {
  const eps = 1e-9 + 32 * Number.EPSILON * Math.max(Math.abs(g.x), Math.abs(g.y)); // yalnız yuvarlama payı: metre çizimde 4 mm aralıklı uçlar birlikte esnemez
  const out = allGrips(ed).filter((q) => Math.abs(q.x - g.x) <= eps && Math.abs(q.y - g.y) <= eps);
  return out.some((q) => key(q) === key(g)) ? out : [g, ...out];
}
/** Shift+tık: tutamacı sıcak kümeye ekler / çıkarır (komut başlamaz) */
export function toggleHot(ed, g) {
  const hot = (ed.hotGrips ||= new Set()), ks = coincident(ed, g).map(key), on = hot.has(key(g));
  for (const k of ks) { if (on) hot.delete(k); else hot.add(k); }
  ed.r.requestOverlay?.();
}
/** Seçimden çıkan nesnenin sıcak tutamaçları unutulur */
export function prune(ed) {
  if (ed.hotGrips?.size) for (const k of ed.hotGrips) if (!ed.sel.has(+k.slice(0, k.indexOf(':')))) ed.hotGrips.delete(k);
}

/** Esc. true: tutamaç kipi ya da sıcak tutamaçlar bırakıldı, seçim korunur */
export function escape(ed) {
  if (ed.tool?.name === 'gripmode') { ed.finishTool(); return true; }
  if (!ed.tool && ed.hotGrips?.size) { ed.hotGrips.clear(); ed.r.requestOverlay?.(); return true; }
  return false;
}

/** Tek tutamacı p noktasına esnetir (tek geri alma adımı). Dönüş: uygulandı mı */
export function applyGrip(ed, g, p) { return commitStretch(ed, [g], p[0] - g.x, p[1] - g.y); }

/** Sıcak tutamaçlar nesnelerine göre: Map kimlik → tutamaçlar */
function byEntity(grips) {
  const m = new Map();
  for (const g of grips) { if (!m.has(g.id)) m.set(g.id, []); m.get(g.id).push(g); }
  return m;
}
/** Esnetilmiş varlıklar [{id, before, after}]; biri bile esnetilemezse null */
function stretched(ed, grips, dx, dy) {
  const out = [];
  for (const [id, gs] of byEntity(grips)) {
    const it = ed.doc.items.get(id);
    if (!it || ed.doc.isLocked(it)) continue;
    const e = structuredClone(it.e);
    if (!stretchByGrips(e, gs, dx, dy)) return null;
    out.push({ id, e0: it.e, e });
  }
  return out;
}
function commitStretch(ed, grips, dx, dy, copy = false) {
  const res = stretched(ed, grips, dx, dy);
  if (!res?.length) return false;
  if (copy) { for (const r of res) freshIdentity(ed.doc, r.e); ed.doc.addEntities(t('Tutamaç: esnet (kopya)'), res.map((r) => r.e)); return true; }
  if (!ed.doc.isPaper) for (const r of res) noteRepMove(r.e0, r.e, (nm) => kOfN(ed.doc, nOfName(ed.doc, nm))); // ek açıklama: yalnız geçerli ölçeğin temsili taşınır
  ed.doc.commit(t('Tutamaç: esnet'), res.map((r) => ({ id: r.id, before: structuredClone(r.e0), after: r.e })));
  ed.selectionChanged();
  return true;
}

// ---------------------------------------------------------------- çok işlevli seçenekler
export const optionsOf = (ed, g) => gripOptions(ed.doc.items.get(g.id)?.e, g.k);

/** Tutamacın nesnesi kilitli katmandaysa iletiyle true */
function lockedGrip(ed, g) {
  const it = ed.doc.items.get(g.id);
  if (!it || !ed.doc.isLocked(it)) return false;
  ed.app.message(t('Nesne kilitli katmanda: tutamaçla değiştirilemez'), true);
  return true;
}

/** Seçeneği uygular. p yoksa seçenek anında uygulanır (Köşe sil, Doğruya dönüştür…) */
export function applyOption(ed, g, opt, p = null) {
  const doc = ed.doc, it = doc.items.get(g.id);
  if (!it || opt.disabled || lockedGrip(ed, g)) return false;
  if (opt.view) { setSplineView(ed, g.id, opt.view); return true; }
  const e = structuredClone(it.e);
  if (!applyGripOption(e, g.k, opt.id, p)) { ed.app.message(p && !opt.now ? t('Bu noktayla işlem yapılamaz (çakışık veya doğrusal nokta)') : t('Tutamaç seçeneği uygulanamadı'), true); return false; }
  doc.commit(t('Tutamaç: {label}', { label: opt.label }), [{ id: g.id, before: structuredClone(it.e), after: e }]);
  ed.hotGrips?.clear(); // köşe numaraları değişmiş olabilir
  ed.selectionChanged();
  return true;
}

// ---------------------------------------------------------------- sıcak tutamaç aracı
const KW = {
  base: { key: 'Base point', id: 'base', tr: 'Baz nokta', alias: ['BAZ', 'BASE'] },
  copy: { key: 'Copy', tr: 'Kopya' },
  undo: { key: 'Undo', tr: 'Geri al' },
  ref: { key: 'Reference', tr: 'Referans' },
  exit: { key: 'eXit', tr: 'Çıkış', alias: ['X', 'CIKIS'] },
};
const modeName = (m) => ({ stretch: t('ESNET'), move: t('TAŞI'), rotate: t('DÖNDÜR'), scale: t('ÖLÇEKLE'), mirror: t('AYNALA') }[m]);
const modeAsk = (m) => ({
  stretch: t('Esnetme noktasını belirtin'), move: t('Taşıma noktasını belirtin'), rotate: t('Dönme açısını belirtin'),
  scale: t('Ölçek çarpanını belirtin'), mirror: t('İkinci noktayı belirtin'),
}[m]);
const doneText = (m, n) => ({
  stretch: tn('{n} nesne esnetildi — geri almak için Ctrl+Z', n), move: tn('{n} nesne taşındı — geri almak için Ctrl+Z', n),
  rotate: tn('{n} nesne döndürüldü — geri almak için Ctrl+Z', n), scale: tn('{n} nesne ölçeklendi — geri almak için Ctrl+Z', n),
  mirror: tn('{n} nesne aynalandı — geri almak için Ctrl+Z', n),
}[m]);
const opLabel = (m) => ({ move: t('Tutamaç: taşı'), rotate: t('Tutamaç: döndür'), scale: t('Tutamaç: ölçekle'), mirror: t('Tutamaç: aynala') }[m]);
const D2R = Math.PI / 180;

/**
 * Tutamacı ısıtır: önceden Shift ile seçilmiş sıcak tutamaçlar ve aynı noktadaki tutamaçlar birlikte esner.
 * @param {{opt?: string}} [o] opt: çok işlevli seçenek kimliği (gripOptions); 'now' seçeneği hemen uygulanır
 */
export function startGrip(ed, g, { opt = 'stretch' } = {}) {
  const doc = ed.doc;
  if (ed.tool || !ed.sel.has(g.id) || !doc.items.has(g.id) || lockedGrip(ed, g)) return false;
  const all = optionsOf(ed, g).filter((o) => !o.disabled);
  const first = all.find((o) => o.id === opt), opts = all.filter((o) => !o.view);
  if (!first) return false;
  if (first.view) return applyOption(ed, g, first);
  if (first.now) { if (applyOption(ed, g, first)) ed.app.message(t('{label} tamamlandı — geri almak için Ctrl+Z', { label: first.label })); return true; }
  const ids = [...ed.sel].filter((id) => { const it = doc.items.get(id); return it && !doc.isLocked(it); });
  if (!ids.length) return false;
  const coin = coincident(ed, g), picked = new Set([...(ed.hotGrips || []), ...coin.map(key)]);
  const hot = allGrips(ed).filter((q) => picked.has(key(q)));
  if (!hot.length) hot.push(g);
  const moving = new Set(ids);
  const gs = { mode: 'stretch', opt: first, base: [g.x, g.y], copy: false, copies: 0, ref: null, hist: [], sub: null, refPt: null };
  const at0 = ed.cursorScreen && [...ed.cursorScreen]; // tutamacı ısıtan tıklamanın yeri
  /**
   * İmleç sıcak tutamacın üstündeyse tam tutamaca oturur (AutoCAD): yerinde ikinci tık sıfır ötelemedir. Başka bir OSNAP noktası ancak
   * fare gerçekten kıpırdamışsa, kullanıcının açıkça istediği yakalama ya da kilitli DYN değeri ise her zaman üstündür.
   */
  const settle = (p, touch = false) => {
    const c = ed.cursorScreen;
    if (!c || !plainBase() || (gs.mode !== 'stretch' && gs.mode !== 'move') || ed.snapOverride || ed.inputLock) return p;
    const [x, y] = ed.r.toScreen(g.x, g.y), tol = tolOf(touch);
    if (Math.abs(x - c[0]) > tol || Math.abs(y - c[1]) > tol) return p;
    if (ed.snap && !(at0 && Math.hypot(c[0] - at0[0], c[1] - at0[1]) <= CLICK_PX)) return p;
    return [g.x, g.y];
  };
  const plainBase = () => !gs.sub && gs.base[0] === g.x && gs.base[1] === g.y;
  const e0 = () => doc.items.get(g.id)?.e;
  const plain = () => gs.opt.id === 'stretch';
  const delta = (p) => [p[0] - gs.base[0], p[1] - gs.base[1]];
  /** Çok işlevli seçenek ve çeyrek tutamacı: taban nokta değişmişse hedef aynı ötelemeyle kaydırılır */
  const target = (p) => { const [dx, dy] = delta(p); return [g.x + dx, g.y + dy]; };
  const ua = () => ed.ucs?.a || 0; // açılar etkin UCS'nin X ekseninden ölçülür
  const angleTo = (p) => { const [dx, dy] = delta(p); return Math.hypot(dx, dy) > 1e-12 ? Math.atan2(dy, dx) - ua() : null; };
  /** p noktasının (ya da yazılan değerin) matrisi; geçersizse null */
  const matrix = (p, val = null) => {
    if (gs.mode === 'rotate') { const a = val ?? angleTo(p); return a == null ? null : gripModeMatrix('rotate', gs.base, gs.base, { angle: a - (gs.ref ?? 0) }); }
    if (gs.mode === 'scale') return gripModeMatrix('scale', gs.base, gs.base, { factor: (val ?? Math.hypot(...delta(p))) / (gs.ref ?? 1) });
    return gripModeMatrix(gs.mode, gs.base, p);
  };
  const exit = (msg) => { ed.hotGrips?.clear(); ed.finishTool(msg || ''); ed.selectionChanged(); };
  const copiesText = () => tn('{n} kopya oluşturuldu', gs.copies);
  const title = () => (gs.mode === 'stretch' && !plain() ? `** ${gs.opt.label} **` : gs.copy ? t('** {mode} (çoklu) **', { mode: modeName(gs.mode) }) : `** ${modeName(gs.mode)} **`);

  const applied = (op) => { // kopya: komut sürer; değilse biter
    if (!gs.copy) { exit(doneText(gs.mode, gs.mode === 'stretch' ? new Set(hot.map((q) => q.id)).size : ids.length)); return; }
    gs.copies++; gs.hist.push({ op });
    ed.app.message(tn('{n}. kopya oluşturuldu — Enter: bitir', gs.copies)); ed.r.request();
  };
  const apply = (p, val = null) => {
    if (p && !gs.copy && !gs.opt.now && (gs.mode === 'stretch' || gs.mode === 'move') && Math.hypot(...delta(p)) === 0) { exit(); return; } // yerinde tık: değişiklik yok
    if (gs.mode === 'stretch') {
      if (!plain()) { const o = gs.opt; if (applyOption(ed, g, o, o.now ? null : target(p))) exit(t('{label} tamamlandı — geri almak için Ctrl+Z', { label: o.label })); return; }
      if (!commitStretch(ed, hot, ...delta(p), gs.copy)) { ed.app.message(t('Bu noktayla esnetilemez'), true); return; }
    } else {
      const M = matrix(p, val), free = ids.filter((id) => { const it = doc.items.get(id); return it && !doc.isLocked(it); }); // katman bu arada kilitlenmiş olabilir
      if (!free.length) { lockedGrip(ed, g); return; }
      if (!M) { ed.app.message(t('Geçersiz nokta/değer (sıfır çarpan veya çakışık ayna ekseni)'), true); return; }
      doc.transformIds(gs.copy ? t('{label} (kopya)', { label: opLabel(gs.mode) }) : opLabel(gs.mode), free, M, gs.copy); // yazılar MIRRTEXT'e göre: document.js transformIds
    }
    applied(doc.undoStack.at(-1));
  };
  const undo = () => {
    const h = gs.hist.at(-1);
    if (!h) { ed.app.message(t('Bu tutamaç işleminde geri alınacak adım yok'), true); return; }
    if (h.op) {
      if (doc.undoStack.at(-1) !== h.op) { ed.app.message(t('Geri alınamadı: çizimde başka bir değişiklik yapılmış'), true); return; }
      doc.undo(); gs.copies--;
    } else gs.base = h.base;
    gs.hist.pop();
    ask();
  };
  const setMode = (m) => { gs.mode = m; gs.ref = null; gs.opt = opts[0]; ask(); };

  let tool = null;
  /** Ara istem (baz nokta, referans): bitince ana isteme döner */
  const subAsk = (sub, text, o) => { gs.sub = sub; prompt(ed, tool, text, { title: title(), ...o }); ed.r.requestOverlay?.(); };
  const askBase = () => subAsk('base', t('Baz noktasını belirtin'), { onPoint: (p) => { gs.hist.push({ base: gs.base }); gs.base = [p[0], p[1]]; ask(); }, onEnter: ask });
  const askRef = () => {
    const rot = gs.mode === 'rotate', set = (v) => { gs.ref = v; ask(); };
    subAsk('ref', rot ? t('Referans açısını belirtin') : t('Referans uzunluğunu belirtin'), {
      inputKind: rot ? 'angle' : 'distance', angle: 'dir', points: true, positive: !rot, default: rot ? 0 : 1,
      onValue: (v) => set(rot ? v * D2R : v),
      onPoint: (p) => {
        gs.refPt = [p[0], p[1]];
        subAsk('ref2', t('İkinci noktayı belirtin'), {
          onPoint: (q) => {
            const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy);
            if (!(L > 1e-12)) { ed.app.message(t('Noktalar çakışık'), true); return; }
            set(rot ? Math.atan2(dy, dx) - ua() : L);
          },
          onEnter: ask,
        });
      },
    });
  };
  function ask() {
    gs.sub = null; gs.refPt = null;
    const m = gs.mode, rs = m === 'rotate' || m === 'scale', opt = m === 'stretch' && !plain();
    const text = opt ? (gs.opt.now ? t('Uygulamak için tıklayın') : gs.opt.prompt)
      : gs.ref != null ? (m === 'rotate' ? t('Yeni açıyı belirtin') : t('Yeni uzunluğu belirtin')) : modeAsk(m);
    prompt(ed, tool, text, {
      title: title(),
      keywords: [KW.base, opt ? null : KW.copy, KW.undo, rs ? KW.ref : null, KW.exit],
      inputKind: m === 'rotate' ? 'angle' : m === 'scale' ? 'real' : 'point', angle: 'rot', points: true, positive: m === 'scale',
      onPoint: (p, ev) => {
        if (ev && (ev.ctrlKey || ev.metaKey) && !opt) gs.copy = true; // Ctrl basılı tık: çoklu kopya
        apply(ev ? settle(p, ev.pointerType === 'touch') : p);
      },
      onValue: rs ? (v) => apply(null, m === 'rotate' ? v * D2R : v) : null,
      onKeyword: (k) => {
        if (k === 'base') askBase();
        else if (k === 'copy') { gs.copy = !gs.copy; ask(); }
        else if (k === 'undo') undo();
        else if (k === 'reference') askRef();
        else if (k === 'exit') exit(gs.copies ? copiesText() : '');
      },
      onText: (s) => {
        const gm = gripModeOf(s);
        if (gm) { setMode(gm); return true; }
        // çeyrek tutamacı / yarıçap: yazılan sayı merkezden ölçülür (daire yarıçapı)
        const c = m === 'stretch' && e0() ? gripCenter(e0(), g.k, gs.opt.id) : null;
        if (c && /^(\d+([.,]\d*)?|[.,]\d+)$/.test(s) && !gs.hist.some((h) => h.base)) {
          const v = +s.replace(',', '.'), dx = g.x - c[0], dy = g.y - c[1], L = Math.hypot(dx, dy);
          if (v > 0 && L > 0) { apply([c[0] + (dx / L) * v, c[1] + (dy / L) * v]); return true; }
        }
        return false;
      },
      onEnter: () => { // Boşluk / Enter: sonraki kip; çoklu kopyada bitirir
        if (gs.copies) { exit(copiesText()); return; }
        setMode(nextGripMode(gs.mode));
      },
    });
    ed.r.requestOverlay?.();
  }

  ed.cancel(true);
  tool = promptTool(ed, {
    name: 'gripmode', start() {}, pts: [], hotKeys: new Set(hot.map(key)), gs,
    base: () => (gs.sub === 'ref2' ? gs.refPt : gs.sub ? null : gs.base),
    get skipSnapIds() { return gs.mode === 'move' && !gs.copy && !gs.sub ? moving : null; },
    /** Ctrl'a basıp bırakmak: çok işlevli tutamaçta sıradaki seçenek, ötekilerde çoklu kopya aç/kapa */
    ctrlTap() {
      if (gs.sub) return;
      if (gs.mode === 'stretch' && opts.length > 1 && !gs.copy && hot.length === coin.length && sv('GRIPMULTIFUNCTIONAL') & 1) gs.opt = opts[(opts.indexOf(gs.opt) + 1) % opts.length];
      else gs.copy = !gs.copy;
      ask();
    },
    /** Sağ tık menüsü (AutoCAD): kipler ve çok işlevli seçenekler */
    menuItems: () => (gs.sub ? [] : [
      ...(gs.mode === 'stretch' && opts.length > 1 && sv('GRIPMULTIFUNCTIONAL') & 1 ? [...opts.map((o) => ({ id: 'gopt:' + o.id, label: o.label, checked: gs.opt === o, act: { type: 'tool', fn: () => { gs.opt = o; ask(); } } })), '-'] : []),
      ...all.filter((o) => o.view).map((o) => ({ id: 'gopt:' + o.id, label: o.label, act: { type: 'tool', fn: () => { exit(); applyOption(ed, g, o); } } })),
      ...['stretch', 'move', 'rotate', 'scale', 'mirror'].map((m) => ({ id: 'gmode:' + m, label: { stretch: t('Esnet'), move: t('Taşı'), rotate: t('Döndür'), scale: t('Ölçekle'), mirror: t('Aynala') }[m], checked: gs.mode === m, act: { type: 'tool', fn: () => setMode(m) } })),
    ]),
    preview(ctx, r, c) {
      if (gs.sub) { if (gs.sub === 'ref2') linePath(ctx, r, [gs.refPt, c]); return; }
      c = settle(c);
      ctx.save(); ctx.setLineDash([4, 3]); linePath(ctx, r, [gs.base, c]); ctx.restore();
      if (gs.mode === 'stretch') {
        if (plain()) { for (const s of stretched(ed, hot, ...delta(c)) || []) previewEntity(ctx, r, ed, s.e); return; }
        const src = e0(); if (!src) return;
        const e = structuredClone(src);
        if (applyGripOption(e, g.k, gs.opt.id, gs.opt.now ? null : target(c))) previewEntity(ctx, r, ed, e);
        return;
      }
      const M = matrix(c);
      if (!M) return;
      previewPrims(ctx, r, ed, ids, M);
      if (gs.mode === 'rotate') drawLabel(ctx, r, c, unDeg(`${uR(ed, (((angleTo(c) - (gs.ref ?? 0)) / D2R) % 360 + 360) % 360)}°`));
      else if (gs.mode === 'scale') drawLabel(ctx, r, c, `×${fmt(M[0], 4)}`);
      else if (gs.mode === 'move') drawLabel(ctx, r, c, uLU(ed, Math.hypot(...delta(c))));
    },
  });
  ed.tool = tool;
  ask();
  ed.app.onTool?.('gripmode');
  softRequest(ed.r);
  return true;
}

/** Tuşu bırakılan Ctrl (arada başka tuş ya da tık yok). Dönüş: işlendi mi */
export function ctrlTap(ed) {
  if (ed.tool?.name !== 'gripmode') return false;
  ed.tool.ctrlTap();
  return true;
}

// ---------------------------------------------------------------- çizim
export function drawGrips(ctx, r, ed) {
  const list = allGrips(ed);
  if (!list.length) return;
  const s = sv('GRIPSIZE'), hotKeys = ed.tool?.name === 'gripmode' ? ed.tool.hotKeys : ed.hotGrips, hov = !ed.tool && ed._gh ? key(ed._gh) : null;
  const col = (n) => ACI[sv(n)] || '#2f7cf6';
  const cold = col('GRIPCOLOR'), hot = col('GRIPHOT'), hover = col('GRIPHOVER');
  ctx.save();
  ctx.lineWidth = 1; ctx.strokeStyle = col('GRIPCONTOUR');
  let prev = null; // denetim çokgeni (CV spline)
  ctx.setLineDash([3, 3]);
  for (const g of list) { if (g.cv && prev?.id === g.id) linePath(ctx, r, [[prev.x, prev.y], [g.x, g.y]]); prev = g.cv ? g : null; }
  ctx.setLineDash([]);
  const late = [];
  const one = (g, fill) => {
    const [x, y] = r.toScreen(g.x, g.y);
    if (x < -s || y < -s || x > r.W + s || y > r.H + s) return;
    ctx.fillStyle = fill;
    const h = g.mid ? s * 0.6 : s;
    ctx.fillRect(x - s, y - h, 2 * s, 2 * h);
    ctx.strokeRect(x - s - 0.5, y - h - 0.5, 2 * s + 1, 2 * h + 1);
  };
  for (const g of list) { const k = key(g); if (hotKeys?.has(k)) late.push([g, hot]); else if (k === hov) late.push([g, hover]); else one(g, cold); }
  for (const [g, c] of late) one(g, c); // sıcak ve vurgulu tutamaç üstte kalır
  ctx.restore();
}
