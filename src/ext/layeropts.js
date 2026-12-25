// -LAYER komutunun MATerial, stAte, Description ve rEconcile seçenekleri (src/ext/cmdwrap.js çağırır).
//   Açıklama: katmanın desc alanı → .vcad ve DXF XDATA'sı AcAecLayerStandard (AutoCAD ile aynı yer)
//   Uzlaştırma: LAYEREVAL 1 / 2 iken taban listesinden sonra gelen katmanlar "uzlaştırılmamış" sayılır; taban .vcad'de saklanır
import { registerSysvar, registerNativeHook, registerLayerRename, getSysvar, getHost } from '../ext-api.js';
import { t, tn } from '../i18n.js';
import { prompt } from '../prompt.js';
import { listStates, getState, deleteState, renameState } from '../layerstates.js';
import { saveCurrent, restoreNamed } from './layerstates.js';

/** Malzeme modülü (materials.js kendini tanıtır; salt okunur web görüntüleyicide pakette yoktur) */
let MAT = null;
export const useMaterials = (api) => { MAT = api; };

const msg = (m, err = false) => { const h = getHost(); (h?.app?.message || h?.toast)?.call(h?.app || h, m, err); };
const mdoc = (ed) => getHost()?.modelDoc || ed.doc;
const up = (s) => String(s).toLocaleUpperCase('tr').replace(/İ/g, 'I');

// ---------------------------------------------------------------- uzlaştırma (LAYEREVAL)
const evalDoc = (c) => { const d = c?.doc || getHost()?.modelDoc; return d?._model || d; }; // paftada da modelin kaydı
const names = (doc) => [...(doc?.layers?.keys?.() || [])];
registerSysvar('LAYEREVAL', {
  type: 'int', scope: 'drawing', init: 0, min: 0, max: 2, marksDirty: true, desc: t('Yeni katman denetimi (0 kapalı, 1 yalnız dış referans katmanları, 2 bütün yeni katmanlar)'),
  get: (c) => evalDoc(c)?._layerEval?.mode ?? 0,
  set: (v, c) => { const d = evalDoc(c); if (!d) return; if (!v) { if (d._layerEval) d._layerEval.mode = 0; } else d._layerEval = { mode: v, base: d._layerEval?.base || new Set(names(d)) }; },
});
registerNativeHook({
  key: 'layereval',
  save: (doc) => (doc?._layerEval ? { mode: doc._layerEval.mode, base: [...doc._layerEval.base] } : undefined),
  load: (doc, d) => { if (d && Array.isArray(d.base)) doc._layerEval = { mode: [0, 1, 2].includes(d.mode) ? d.mode : 0, base: new Set(d.base.map(String)) }; else delete doc._layerEval; },
});
registerLayerRename((doc, a, b) => { const s = doc?._layerEval?.base; if (s?.delete(a)) s.add(b); });
export function isUnreconciled(doc, name) {
  const e = doc?._layerEval;
  return !!e?.mode && !e.base.has(name) && (e.mode === 2 || name.includes('|'));
}

// ---------------------------------------------------------------- seçenekler
export function layerExtra(id, { ed, z, T, doc, ask, main }) {
  const str = (text, onValue, o = {}) => prompt(ed, z, text, { title: T, inputKind: 'string', or: false, spaces: true, onEnter: () => { main(); return true; }, ...o, onValue: (s) => { onValue(String(s).trim()); return true; } });
  if (id === 'description') {
    return str(t('Katman açıklamasını girin (silmek için nokta)'), (s) => {
      if (s.length > 255) { msg(t('En çok {n} karakter olmalı', { n: 255 }), true); layerExtra(id, { ed, z, T, doc, ask, main }); return; } // sessizce kesilmez
      const d = s === '.' ? '' : s;
      ask(t('Açıklamanın uygulanacağı katman adlarını girin'), (ls) => ls.forEach((L) => { if (d) L.desc = d; else delete L.desc; }));
    });
  }
  if (id === 'reconcile') {
    const d = doc(), wait = names(d).filter((n) => isUnreconciled(d, n));
    if (!Number(getSysvar('LAYEREVAL', 0)) && !d._layerEval?.mode) { msg(t('Yeni katman denetimi kapalı (LAYEREVAL = 0); uzlaştırılacak katman yok.')); return main(); }
    if (!wait.length) { msg(t('Uzlaştırılmamış katman yok.')); return main(); }
    msg(t('Uzlaştırılmamış katmanlar: {list}', { list: wait.join(', ') }));
    return ask(t('Uzlaştırılacak katman adlarını girin'), (ls) => { const l = ls.filter((L) => isUnreconciled(d, L.name)); for (const L of l) d._layerEval.base.add(L.name); msg(tn('{n} katman uzlaştırıldı', l.length)); }, '*');
  }
  if (id === 'material') {
    if (!MAT) return main();
    const { commitMaterials, materialsStateOf, allMaterials, setLayerRule, removeLayerRule } = MAT;
    const d = mdoc(ed), list = allMaterials(materialsStateOf(d)), label = (m) => (m.builtin ? t(m.name) : m.name);
    return str(t('Malzeme adını girin (?: liste, nokta: atamayı kaldır)'), (s) => {
      if (s === '?') { msg(list.map(label).join(', ')); layerExtra(id, { ed, z, T, doc, ask, main }); return; }
      const m = s === '.' ? null : list.find((x) => up(label(x)) === up(s) || up(x.name) === up(s) || x.id === s.toLowerCase());
      if (s !== '.' && !m) { msg(t('Malzeme bulunamadı: {name}', { name: s }), true); layerExtra(id, { ed, z, T, doc, ask, main }); return; }
      ask(m ? t('"{name}" malzemesinin uygulanacağı katman adlarını girin', { name: label(m) }) : t('Malzeme ataması kaldırılacak katman adlarını girin'), (ls) => {
        commitMaterials(d, t('Katman malzemesi'), (S) => {
          let n = 0;
          for (const L of ls) {
            const i = S.assign.layers.findIndex((r) => r.pattern.toUpperCase() === L.name.toUpperCase());
            if (m) { if (i >= 0 && S.assign.layers[i].mat === m.id) continue; if (setLayerRule(S, L.name, m.id, S.assign.layers[i]?.role) >= 0) n++; else msg(t('Katmana malzeme atanamadı: {name}', { name: L.name }), true); } else if (i >= 0 && removeLayerRule(S, i)) n++;
          }
          return n > 0;
        });
      });
    });
  }
  if (id === 'state') {
    const D = mdoc(ed);
    const need = (s, fn) => { if (getState(D, s)) fn(); else msg(t('"{raw}" katman durumu yok', { raw: s }), true); };
    const show = () => { const l = listStates(D); msg(l.length ? t('Katman durumları: {list}', { list: l.map((x) => x.name).join(', ') }) : t('Kayıtlı katman durumu yok')); };
    const again = () => prompt(ed, z, t('Katman durumu seçeneği'), {
      title: T, inputKind: 'keyword', or: false, onEnter: () => { main(); return true; },
      keywords: [{ key: '?', tr: '?', id: 'list' }, { key: 'Save', tr: 'Kaydet', id: 'save' }, { key: 'Restore', tr: 'Geri yükle', id: 'restore' }, { key: 'Name', tr: 'Ad değiştir', id: 'name' }, { key: 'Delete', tr: 'siL', id: 'del' }],
      onKeyword: (k) => {
        const act = (fn) => (s) => { try { if (s) fn(s); } catch (e) { msg(e.message, true); } };
        if (k === 'list') { show(); again(); return; }
        if (k === 'save') str(t('Kaydedilecek durumun adı'), (s) => { act(() => { const old = getState(D, s); saveCurrent(s, { overwrite: true }); msg(old ? t('Katman durumu güncellendi: {raw}', { raw: s }) : t('Katman durumu kaydedildi: {raw}', { raw: s })); })(s); again(); });
        else if (k === 'restore') str(t('Geri yüklenecek durumun adı'), (s) => { act(() => restoreNamed(s))(s); again(); });
        else if (k === 'del') str(t('Silinecek durumun adı'), (s) => { need(s, () => { deleteState(D, s); msg(t('Silindi: {raw}', { raw: s })); }); again(); });
        else str(t('Yeniden adlandırılacak durumun adı'), (s) => {
          if (!getState(D, s)) { need(s); again(); return; }
          str(t('"{raw}" için yeni ad', { raw: s }), (n) => { act(() => { renameState(D, s, n); msg(t('Yeniden adlandırıldı: {old} → {raw}', { old: s, raw: n })); })(n); again(); });
        });
      },
    });
    return again();
  }
  return false;
}
