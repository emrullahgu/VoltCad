// Ortak tablodaki bir ad değişince (RENAME: blok, katman, çizgi tipi, yazı stili) o adı kullanan bütün nesneler, hangi sekmede olurlarsa
// olsunlar, aynı anda yeni ada geçer: canlı nesneler ve geri al / yinele adımlarında saklanan hâlleri. Saf mantık, DOM yok.
// Ad tanımın kimliği değildir: eski ad sonradan başka bir tanıma verilmiş olabilir. Bu yüzden
//  · adımın yazıldığı belgenin kendi adımlarına dokunulmaz: öncekiler eski adı, sonrakiler yeni adı zaten doğru taşır;
//  · öteki belgelerde, adım işlerken hedef adı zaten taşıyan başvurular (başka tanımın) not edilir ve ters yönde çevrilmez;
//  · öteki belgelerin yığınındaki ad değiştirme adımları da izler (hooks.names): sekmeler arası sırasız geri alma boşta ad bırakmaz.
import { eachChange } from './undomem.js';
import { registry as EXT } from './ext-api.js';
import { t } from './i18n.js';

const up = (s) => String(s ?? '').toUpperCase();
const DIM_STYLED = new Set(['DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'LEADER', 'TOLERANCE', 'MULTILEADER', 'MLEADER']);
const foldOf = (kind) => (kind === 'blocks' || kind === 'layers' ? (s) => s : up);
/** Nesnedeki ad başvuruları, hep aynı sırayla: [nesne, alan] */
function refsOf(kind, e) {
  const out = [], put = (o, k) => { if (o && typeof o[k] === 'string') out.push([o, k]); };
  if (kind === 'blocks') { if (e.type !== 'IMAGE') put(e, 'name'); if (e._ml) { put(e._ml.ins, 'name'); put(e._ml, 'block'); } return out; }
  const one = (x) => {
    if (kind === 'layers') put(x, 'layer'); else if (kind === 'ltypes') put(x, 'lineType');
    else { if (!DIM_STYLED.has(x.type)) put(x, 'styleName'); put(x, 'textStyle'); put(x._mlr, 'tstyle'); if (x.text && typeof x.text === 'object') put(x.text, 'styleName'); }
  };
  one(e); for (const a of e.attribs || []) one(a);
  return out;
}
/** Bir yöndeki çevirici: map eski → yeni; skip: önceki (ters) yönün notları (yer → sıra → çevrildi mi); next: bu yönün notları */
function turner(kind, pairs, skip, next) {
  const fold = foldOf(kind), map = new Map(pairs.map(([a, b]) => [fold(a), kind === 'ltypes' ? up(b) : b])), dst = new Set(pairs.map(([, b]) => fold(b))), dead = new Set();
  /** refs içinden çevrilecek sıralar */
  const pick = (refs, slot) => {
    const was = skip.get(slot), hit = []; let mark = null; // was: ters yönde çevrilen (true) ve başka tanımın olan (false) sıralar; dead: yığının bu derinliğinde ad başka tanımındır
    refs.forEach(([o, k], i) => {
      const v = fold(o[k]), w = was?.get(i);
      if (map.has(v) && (w ?? !dead.has(v))) { hit.push(i); (mark ||= new Map()).set(i, true); } else if (dst.has(v)) (mark ||= new Map()).set(i, false);
    });
    if (mark) next.set(slot, mark); else next.delete(slot);
    return hit;
  };
  return {
    dead, fold,
    /** Kopyada çevirir → yeni nesne | null */
    copy(e, slot) { const hit = pick(refsOf(kind, e), slot); if (!hit.length) return null; const c = structuredClone(e), r = refsOf(kind, c); for (const i of hit) r[i][0][r[i][1]] = map.get(fold(r[i][0][r[i][1]])); return c; },
    /** Yerinde çevirir */
    here(refs, slot) { const hit = pick(refs, slot); for (const i of hit) refs[i][0][refs[i][1]] = map.get(fold(refs[i][0][refs[i][1]])); return hit.length; },
    /** Nesne listesi (blok içi, açılmamış pafta) → yeni liste | null */
    list(l) { let any = false; const out = (l || []).map((e) => { const c = e && this.copy(e, e); if (!c) return e; any = true; const k = next.get(e); if (k) next.set(c, k); return c; }); return any ? out : null; },
  };
}
const sideOf = (c, k) => { let m = SLOT.get(c); if (!m) SLOT.set(c, m = { before: {}, after: {} }); return m[k]; }, SLOT = new WeakMap(); // {id, before, after} kaydının iki yüzü
const leaves = (ops, back) => { const l = back ? [...ops].reverse() : ops; return l.flatMap((o) => (o.ops ? leaves(o.ops, back) : [o])); }; // yığının üstünden: geri alırken grubun sonuncusu, yinelerken ilki önce
/**
 * Geri al (undo) / yinele adımlarında saklanan nesneler ve ad değiştirme adımlarının adları. En yakın adımdan uzağa gidilir: adı alan ya da
 * bırakan bir ad değiştirme adımının ötesinde aynı ad başka tanımı gösterir, orada çevrilmez.
 */
function sweepOps(ops, kind, T, undo) {
  const near = undo ? 'after' : 'before', far = undo ? 'before' : 'after', field = { before: 'from', after: 'to' };
  T.dead.clear();
  for (const op of leaves(undo ? ops : [...ops].reverse(), undo)) {
    const steps = op.hooks?.names?.kind === kind ? op.hooks.names.steps : [], cut = steps.filter((s) => s.from !== s.to).flatMap((s) => [s.from, s.to]);
    for (const k of [near, far]) {
      for (const c of eachChange(op)) { const q = c[k] && T.copy(c[k], sideOf(c, k)); if (q) c[k] = q; }
      for (const s of steps) T.here([[s, field[k]]], sideOf(s, k));
      if (k === near) for (const n of cut) T.dead.add(T.fold(n));
    }
  }
  T.dead.clear();
}

/**
 * Ad değiştirme adımı: hemen uygular ve active belgesine tek adım olarak yazar.
 * @param {{model:object, active:object, label:string, own:object[], table:(fwd:boolean, pairs:[string,string][])=>void, refresh?:Function}} o
 *   own: etkin belgenin değişiklikleri · table: tablolar (nesnelerden önce) · refresh(blokların içi değişti mi)
 * @param {{from:string, to:string}[]} steps
 */
export function commitRename({ model, active, label, own, table, refresh = () => {} }, kind, steps) {
  const map = model[kind], fold = foldOf(kind), id = kind === 'layers' ? (s) => s : kind === 'blocks' ? (s) => s : up;
  const docs = () => new Set([model, active, ...(model.layouts || []).map((L) => L._doc).filter(Boolean)]);
  let skip = new WeakMap(), live = new Map(), op = null;
  const pairsOf = (fwd) => steps.map((s) => (fwd ? [s.from, s.to] : [s.to, s.from]));
  /** Tanım başka sekmede silindi ya da ad artık başka tanımın mı → o ad | null */
  const clash = (fwd) => {
    const P = pairsOf(fwd), src = new Set(P.map(([a]) => id(a)));
    for (const [a, b] of P) { if (id(a) === id(b)) continue; if (!map.has(id(a))) return a; const x = map.get(id(a)), y = map.get(id(b)); if (y && !src.has(id(b)) && x !== y && !(x.uid && x.uid === y.uid)) return b; }
    return null;
  };
  const run = (fwd) => {
    const P = pairsOf(fwd), moved = P.filter(([a, b]) => a !== b), next = new WeakMap(), nextLive = new Map();
    const T = turner(kind, moved, skip, next), ren = new Map(moved.map(([a, b]) => [id(a), id(b)]));
    let inner = false;
    if (moved.length) {
      const all = [...map], dst = new Set(ren.values()); // sıra ve kayıt nesnesi korunur
      map.clear(); for (const [k, v] of all) if (ren.has(k)) map.set(ren.get(k), v); else if (!dst.has(k)) map.set(k, v);
    }
    table(fwd, P);
    if (moved.length) {
      for (const b of model.blocks.values()) { const a = b && T.list(b.entities); if (a) { b.entities = a; inner = true; } }
      for (const L of model.layouts || []) if (!L._doc) {
        const a = T.list(L.entities); if (a) L.entities = a;
        if (kind === 'layers') for (const v of L.viewports || []) T.here([[v, 'layer']], v); // pencere nesneleri başvuruyla tutulur
      }
      for (const d of docs()) if (d !== active) {
        sweepOps(d.undoStack || [], kind, T, true); sweepOps(d.redoStack || [], kind, T, false);
        const ch = [], was = live.get(d) || new Map(), now = new Map(), TL = turner(kind, moved, was, now);
        for (const [i, it] of d.items) { const after = TL.copy(it.e, i); if (after) ch.push({ id: i, before: it.e, after }); }
        nextLive.set(d, now);
        if (ch.length) { d._applyChanges(ch, 'after'); d.dirty = true; d.emit?.('change'); }
      }
    }
    skip = next; live = nextLive;
    return inner;
  };
  /** İşlemeden önce: ad çakışıyorsa adım adı değiştirmez, etkin belgenin saklı nesneleri tanımın bugünkü adına geçer (boşta ad kalmaz) */
  const before = (dir) => {
    const fwd = dir === 'redo', bad = clash(fwd);
    if (bad == null) return;
    const T = turner(kind, pairsOf(!fwd).filter(([a, b]) => a !== b), new WeakMap(), new WeakMap());
    const [k, f] = fwd ? ['after', 'to'] : ['before', 'from'];
    for (const c of eachChange(op)) { const q = c[k] && T.copy(c[k], sideOf(c, k)); if (q) c[k] = q; }
    for (const s of steps) T.here([[s, f]], sideOf(s, k));
    sweepOps(fwd ? active.redoStack : active.undoStack, kind, T, !fwd);
    active.stepNote = t('"{name}" adı başka sekmedeki bir işlemle değişti; bu ad değişikliği atlandı.', { name: bad });
  };
  const veto = (later) => { const bad = later ? null : clash(false); // later: birleşik adımın sonraki parçaları (aynı komutta eski adla yeni katman) önce geri alınır; çakışma sürerse before atlar ve söyler
    return bad == null ? null : t('Ad değişikliği geri alınamaz: "{name}" adı başka sekmedeki bir işlemle değişti. Önce o sekmede geri alın; adımı atlamak için yeniden U.', { name: bad }); };
  EXT.sideState?.settle(active); // bekleyen tablo değişikliği kendi adımına; bu adımın tabloları yalnız burada geri alınır (src/sidestate.js)
  const inner = run(true);
  op = active.commit(label, own, { names: { kind, steps }, veto, before, skip: () => before('undo'), undo: () => refresh(run(false)), redo: () => refresh(run(true)) }) || null;
  EXT.sideState?.accept(active);
  refresh(inner);
  return op;
}
export { refsOf };
