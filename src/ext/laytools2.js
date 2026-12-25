// R6 — Katman araçları (ikinci bölüm): LAYERP / LAYERPMODE (yalnız katman ayarlarını geri al), COPYTOLAYER, LAYVPI.
// Belge: docs/features/katman-araclari.md
import { registerCommand, registerAction, registerTool, registerMenuItem, registerSysvar, registerCommitHook, registerLayerRename, registerInit, registerLoadHook, registerNativeHook, getHost, getSysvar } from '../ext-api.js';
import { t, tn } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { namesMatching } from '../layerstates.js';
import { layerNamed } from '../props/current.js';
import { transformEntity } from '../document.js';
import { newId } from '../editor.js';
import { translate } from '../geometry.js';
import { freshIdentity } from '../dxfident.js';
import { applyLayerEdits } from '../layertable.js';
import { layerTargetError } from '../laytools.js';
import { applyVpOp, editVpLayers } from '../vplayers.js';
import { pickMany, pickPreview, hitAt, rawPoint } from '../props/picker.js';

const mdoc = (ed) => getHost()?.modelDoc || ed?.app?.doc || ed?.doc;
const say = (ed, m, err = false) => ed.app?.message?.(m, err);
const refresh = (ed) => { ed.app?.onLayers?.(); ed.r?.request?.(); };

// ------------------------------------------------------------------ LAYERP: katman ayarı geçmişi
/** LAYERP'in izlediği alanlar (AutoCAD: ad değişikliği, silme ve ekleme izlenmez) */
const FIELDS = ['color', 'aci', 'off', 'frozen', 'locked', 'lt', 'lw', 'transparency', 'plot', 'desc', 'vpFrozenNew'];
const MAX = 200;
const hist = new WeakMap(); // katman tablosu (Map) → {base, stack}
const norm = (L, k) => (['off', 'frozen', 'locked', 'vpFrozenNew'].includes(k) ? !!L[k] || undefined : L[k] === '' || L[k] === null ? undefined : L[k]);
const shot = (layers) => new Map([...layers].filter(([n]) => !n.includes('|')).map(([n, L]) => [n, FIELDS.map((k) => norm(L, k))]));
/** Önce / sonra farkı: [{name, keys: [[alan, önce, sonra]]}] — iki tarafta da bulunan katmanlar */
function delta(a, b) {
  const out = [];
  for (const [name, x] of a) {
    const y = b.get(name);
    if (!y) continue;
    const keys = FIELDS.map((k, i) => [k, x[i], y[i]]).filter(([, p, q]) => p !== q);
    if (keys.length) out.push({ name, keys });
  }
  return out;
}
const flip = (edits) => JSON.stringify(edits.map((e) => ({ name: e.name, keys: e.keys.map(([k, a, b]) => [k, b, a]) })));
/** İzlemeyi başlatır (ilk çağrıda) */
export function trackLayers(layers) { let s = hist.get(layers); if (!s) hist.set(layers, (s = { base: shot(layers), stack: [] })); return s; }
let restoring = false;
function onCommit({ doc, kind }) {
  if (!doc?.layers) return;
  const s = hist.get(doc.layers);
  if (!s) { trackLayers(doc.layers); return; }
  const now = shot(doc.layers), d = delta(s.base, now);
  s.base = now;
  if (!d.length || restoring || getSysvar('LAYERPMODE', 1) === 0) return; // izleme kapalıyken yapılan değişiklik sonradan geri alınmaz
  if (kind === 'undo' && s.stack.length && JSON.stringify(s.stack.at(-1)) === flip(d)) { s.stack.pop(); return; } // U ile geri alınan adım
  s.stack.push(d);
  if (s.stack.length > MAX) s.stack.shift();
}
registerCommitHook(onCommit);
// katman adı değişince geçmiş yeni adı izler (AutoCAD: LAYERP adı geri almaz ama özellikleri geri getirir)
registerLayerRename((doc, old, name) => {
  const s = hist.get(doc?.layers);
  if (!s) return;
  if (s.base.has(old)) { s.base.set(name, s.base.get(old)); s.base.delete(old); }
  for (const step of s.stack) for (const e of step) if (e.name === old) e.name = name;
});
// yeni / açılan çizim: geçmiş temizlenir, izleme dosyadaki değerlerden başlar
const restart = (doc) => { if (doc?.layers) { hist.delete(doc.layers); trackLayers(doc.layers); } };
registerInit((h) => restart(h?.modelDoc || h?.doc));
registerLoadHook((db, doc) => restart(doc));
registerNativeHook({ key: 'layerp', load: (doc) => restart(doc), save: () => undefined });
registerSysvar('LAYERPMODE', { type: 'int', init: 1, min: 0, max: 1, scope: 'registry', desc: t('LAYERP için katman değişikliklerini izle (1: açık, 0: kapalı)') });
/** Son katman ayarı değişikliğini geri alır (çizim değişikliklerine dokunmaz); kendisi de U ile geri alınır */
export function layerPrevious(ed) {
  const doc = mdoc(ed), s = trackLayers(doc.layers);
  if (getSysvar('LAYERPMODE', 1) === 0) { say(ed, t('Katman izleme kapalı (LAYERPMODE = 0).'), true); return false; }
  const last = s.stack.pop();
  if (!last) { say(ed, t('Geri alınacak katman değişikliği yok.')); return false; }
  const cur = ed.currentLayer;
  const edits = last.map((e) => ({ name: e.name, keys: e.keys.map(([k, a, b]) => [k, b, a]).filter(([k, , v]) => !(k === 'frozen' && v && e.name === cur)) })); // geçerli katman dondurulmaz
  const run = (side) => { applyLayerEdits(doc, edits, side); refresh(ed); };
  run('after');
  restoring = true;
  try { ed.doc.commit(t('Katman ayarlarını geri al'), [], { undo: () => run('before'), redo: () => run('after') }); } finally { restoring = false; }
  if (ed.doc !== doc) doc.dirty = true;
  say(ed, tn('{n} katmanın önceki ayarı geri geldi', edits.length));
  return true;
}
registerCommand(['LAYERP', 'KATMANONCEKI'], 'layerp');
registerAction('layerp', (ed) => { layerPrevious(ed); });

// ------------------------------------------------------------------ COPYTOLAYER
/** Kopyaları hedef katmanda üretir; d: kaydırma. → yeni kimlikler */
export function copyToLayer(ed, ids, layer, d = [0, 0]) {
  const doc = ed.doc, m = translate(d[0], d[1]), out = [], changes = [];
  for (const id of ids) {
    const it = doc.items.get(id);
    if (!it) continue;
    const e = structuredClone(it.e), from = e.layer;
    e.layer = layer;
    for (const a of e.attribs || []) if (a.layer === from) a.layer = layer;
    if (d[0] || d[1]) transformEntity(e, m);
    freshIdentity(doc, e);
    const nid = newId();
    out.push(nid); changes.push({ id: nid, before: null, after: e });
  }
  if (changes.length) doc.commit(t('Katmana kopyala: {name}', { name: layer }), changes);
  return out;
}
registerCommand(['COPYTOLAYER', 'KATMANAKOPYALA'], 'copytolayer');
registerTool('copytolayer', (ed) => {
  let z = null;
  const title = 'COPYTOLAYER';
  const place = (ids, layer) => prompt(ed, z, t('Baz noktayı belirtin ya da yerinde kopyalamak için Enter'), { title, onEnter: () => { done(ids, layer, [0, 0]); return true; },
    onPoint: (p) => { prompt(ed, z, t('İkinci noktayı belirtin'), { title, onEnter: () => { done(ids, layer, [0, 0]); return true; }, onPoint: (q) => { done(ids, layer, [q[0] - p[0], q[1] - p[1]]); } }); } });
  const done = (ids, layer, d) => { ed.finishTool(); const n = copyToLayer(ed, ids, layer, d).length; say(ed, tn('{n} nesne "{name}" katmanına kopyalandı', n, { name: layer })); };
  const target = (ids) => prompt(ed, z, t('Hedef katmandaki bir nesneyi seçin'), { title, keywords: [{ key: 'Name', tr: 'Ad', id: 'name' }],
    onKeyword: () => {
      prompt(ed, z, t('Hedef katman adı'), { title, inputKind: 'string', spaces: true, onEnter: () => { target(ids); return true; }, onValue: (s) => {
        const n = layerNamed(mdoc(ed), s);
        if (n == null || layerTargetError(n)) say(ed, n == null ? t('"{name}" katmanı bulunamadı.', { name: s }) : layerTargetError(n), true); else place(ids, n);
        return true;
      } });
      return true;
    },
    onPoint: (p, ev) => { const id = hitAt(ed, rawPoint(ed, p, ev), { locked: true }); if (id == null) say(ed, t('Nesne bulunamadı.')); else place(ids, ed.doc.items.get(id).e.layer || '0'); },
    onEnter: () => { ed.finishTool(); return true; } });
  return promptTool(ed, { preview: pickPreview(() => z), start: (x) => {
    z = x;
    const ids = [...ed.sel].filter((id) => ed.doc.items.has(id));
    if (ids.length) target(ids); else pickMany(ed, z, { title, text: t('Kopyalanacak nesneleri seçin'), onDone: (l) => (l.length ? target(l) : ed.finishTool()) });
  } });
});

// ------------------------------------------------------------------ LAYVPI
/** Katmanları vp dışındaki pencerelerde dondurur. vps: öteki pencereler → değişen (pencere, katman) sayısı */
export const isolateInVp = (doc, vp, vps, names) => applyVpOp(doc, vps.filter((v) => v !== vp), names, 'freeze') + applyVpOp(doc, [vp], names, 'thaw');
registerCommand(['LAYVPI', 'PENCEREDEYALIT'], 'layvpi');
registerTool('layvpi', (ed) => {
  const title = 'LAYVPI', doc = mdoc(ed);
  let all = false;
  return promptTool(ed, { start(z) {
    const lay = ed.app?.inLayout ? doc.layouts?.[ed.app.layoutIndex] : null;
    const names = (vp) => prompt(ed, z, t('Yalnız bu pencerede görünecek katman adları (virgülle, * ? kullanılabilir)'), { title, inputKind: 'string', spaces: true, onEnter: () => { ask(); return true; }, onValue: (s) => {
      const l = namesMatching(doc.layers.keys(), s);
      if (!l.length) { say(ed, t('Eşleşen katman yok: {p}', { p: s }), true); return true; }
      const vps = (all ? doc.layouts : [lay]).flatMap((L) => L.viewports || []);
      const n = editVpLayers(doc, ed.doc, t('Pencerede yalıt'), () => isolateInVp(doc, vp, vps, l), () => refresh(ed));
      ed.finishTool(); say(ed, n ? tn('{n} pencere katmanı değişti', n, { n }) : t('Değişiklik yok'));
      return true;
    } });
    const ask = () => prompt(ed, z, all ? t('Pencereye tıklayın (bütün paftalar)') : t('Pencereye tıklayın'), { title, keywords: [{ key: 'All', tr: 'Tüm paftalar', id: 'all' }, { key: 'Current', tr: 'Bu pafta', id: 'cur' }],
      onKeyword: (id) => { all = id === 'all'; ask(); return true; }, onEnter: () => { ed.finishTool(); return true; },
      onPoint: (p) => { const vp = ed.viewportAt(p[0], p[1]); if (vp) names(vp); else say(ed, t('Pencere bulunamadı'), true); } });
    if (!lay) { say(ed, t('LAYVPI pafta sekmesinde çalışır.'), true); prompt(ed, z, title, { onEnter: () => { ed.finishTool(); return true; } }); queueMicrotask(() => { if (ed.tool === z) ed.finishTool(); }); return; }
    ask();
  } });
});

registerMenuItem({ label: t('Önceki katman ayarları'), cmd: 'LAYERP', run: () => getHost().editor.run('LAYERP') });
registerMenuItem({ label: t('Nesneleri katmana kopyala'), cmd: 'COPYTOLAYER', run: () => getHost().editor.run('COPYTOLAYER') });
