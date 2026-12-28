// Sürüm geri yüklemenin nesne dışındaki bölümü: paftalar, kısıtlamalar, gruplar, çizgi tipi ve yazı stilleri, çizimle saklanan veriler (ağ modeli,
// revizyonlar, hesap sonuçları…), çizim değişkenleri ve pano projesi. Nesne, katman ve bloklar: src/versions.js diffToOps. Çağıran: src/ext/journal.js.
// Saf mantık, DOM yok.
import { registry as EXT, extContent } from './ext-api.js';
import { DXF_LACKS } from './docdata.js';
import { SYSVARS } from './sysvars.js';
import { restoreGroups, serializeGroups } from './groups.js';
import { linkVps } from './layout/vp.js';
import { normHandle } from './dxfident.js';
import { ensureUid } from './uid.js';
import { safeJson } from './histstore.js';
import { t, N_ } from './i18n.js';

/** Geri yüklenmeyen ve söylenen: açılan dosyanın kendisine ait kayıtlar */
const KEPT = { cloud: DXF_LACKS.cloud.label, srcHdr: 1, dxfpass: 1, dxfnative: 1, x2: 1 };
const SOURCE = N_('kaynak DWG / DXF dosyasından aynen taşınan veriler');
/** Çizim içeriği olmayan (oturum, süre, dosya sürümü); actrec ayrıca ele alınır */
const SESSION = new Set(['time', 'version', 'openguard', 'dxfpatch', 'rasterui', 'fieldsopen', 'layerp', 'recover', 'xref', 'vpoff', 'bedit', 'proxyloss', 'compare', 'actrec']);
const LABEL = {
  mleader: N_('çoklu kılavuz stilleri'), dimstyle: N_('ölçü stilleri'), constraints2: N_('parametreler ve geometrik kısıtlar'), raster: N_('resim ayarları'), pagesetups: N_('sayfa ayarları'),
  limits: N_('çizim sınırları'), annoscale: N_('ek açıklama ölçeği'), refdes: N_('sayfa ve referans kayıtları'), plc: N_('PLC kartları'), views: N_('adlandırılmış görünümler'),
  tablestyles: N_('tablo stilleri'), lispdict: N_('LISP verisi'), plotstyle: DXF_LACKS.plotstyle.label, layerstates: N_('katman durumları ve filtreleri'),
};
const json = (v) => (v == null ? null : JSON.parse(safeJson(v)));
const same = (a, b) => a === b || safeJson(a ?? null) === safeJson(b ?? null);
const noView = (x) => { if (!x) return null; const { views, ovr, vps, ...r } = x; void views; void ovr; void vps; return Object.keys(r).length ? r : null; };
const labelOf = (k) => t(LABEL[k] || DXF_LACKS[k]?.label || k);

/** Programın yazdığı günlük (src/tabs/projects.js LOGS): kullanıcı verisi değildir */
const LOGS = new Set(['dwgout', 'dwginplace']);
/** Pano projesinin kullanıcı verisi farklı mı; kendiliğinden oluşan hesap ayarı fark sayılmaz (projectSig: src/sidestate.js; görüntüleyici paketine girmesin diye oradan) */
function projectDiffers(a, b) {
  const own = ({ list, source, meta }) => (EXT.sideState?.projectSig || safeJson)({ list, source, meta }), A = a.ext || {}, B = b.ext || {};
  return own(a) !== own(b) || [...new Set([...Object.keys(A), ...Object.keys(B)])].some((k) => !LOGS.has(k) && (B[k] === undefined ? true : A[k] === undefined ? extContent(B[k]) !== undefined : !same(A[k], B[k])));
}

/**
 * @param {object} doc model belgesi @param {object} native sürümün .vcad nesnesi
 * @param {{project?: object|null, setProject?: (p) => void, live?: {key: string, label: string, now: any, put: (v) => void}[]}} o project: açık pano projesi (yerinde değişir)
 *   live: düzenleyicide duran çizim ayarları (native[key]: geçerli katman / renk / yazı yüksekliği, UCS); sürümde kaydı yoksa dokunulmaz
 * @returns {{parts: string[], left: string[], commit: (op: object|null, label: string) => string[]}} parts: değişecek bölümler; left: geri gelmeyen farklı bölümler;
 *   commit: değişiklikleri uygular ve nesne adımına (op) ekler; nesne adımı yoksa kendi adımını açar; dönüş: hata verip geri gelmeyen bölümler
 */
export function planRest(doc, native, { project = null, setProject = null, live = [] } = {}) {
  const parts = [], left = [], refs = [], data = [], snap = native.docExt || {};
  const uidOfOld = new Map((native.idMap || []).map((id, i) => [id, native.entities?.[i]?.uid])), uidOf = (id) => doc.items.get(id)?.e?.uid;
  const add = (list, label, act) => { parts.push(label); list.push({ ...act, label }); };
  const swap = (key, make) => { let a, b; return { do: () => { a = doc[key]; doc[key] = b ??= make(); }, undo: () => { doc[key] = a; } }; };
  const idMap = () => { const by = new Map(); for (const [id, it] of doc.items) if (it.e?.uid) by.set(it.e.uid, id); return new Map([...uidOfOld].map(([id, u]) => [id, by.get(u)]).filter(([, id]) => id != null)); };

  const sheetsNow = (doc.layouts || []).map(({ _doc, ...l }) => safeJson({ ...l, entities: _doc ? _doc.order.map((id) => _doc.items.get(id).e) : l.entities })), sheets = (native.layouts || []).map((l) => safeJson(l));
  if (!same(sheetsNow, sheets)) add(refs, t('paftalar'), swap('layouts', () => {
    const now = doc.layouts || [], out = sheets.map((s) => { const i = sheetsNow.indexOf(s); return i >= 0 ? now[i] : JSON.parse(s); }); // değişmeyen pafta kendi geri alma geçmişiyle kalır
    linkVps(out.filter((l) => !now.includes(l)), snap.x2?.vps, normHandle, ensureUid, true);
    return out;
  }));
  const consOf = (l, uid) => (l || []).map((c) => ({ ...c, a: { ...c.a, id: uid(c.a?.id) }, b: c.b ? { ...c.b, id: uid(c.b.id) } : undefined }));
  if (!same(consOf(doc.constraints, uidOf), consOf(native.constraints, (id) => uidOfOld.get(id)))) add(refs, t('kısıtlamalar'), swap('constraints', () => { const m = idMap(); return consOf(native.constraints, (id) => m.get(id)).filter((c) => c.a.id != null && (!c.b || c.b.id != null)); }));
  const groupsOf = (l, uid) => (l || []).map((g) => ({ ...g, ids: (g.ids || []).map(uid) }));
  if (!same(groupsOf(serializeGroups(doc), uidOf), groupsOf(native.groups, (id) => uidOfOld.get(id)))) add(refs, t('gruplar'), swap('groups', () => { const old = doc.groups, G = restoreGroups(doc, native.groups, idMap()); doc.groups = old; return G; }));

  // tanımlar: sürümdeki hâline döner, sonradan eklenen fazladan tanım kalır (blok gibi)
  let redraw = false;
  const defs = (map, list, label) => {
    if (map === doc.textStyles && map.has('STANDARD') && !list.some(([k]) => k === 'STANDARD')) list.push(['STANDARD', undefined]); // adsız yazılar da onu kullanır: fazladan kalamaz
    const ch = list.filter(([k, v]) => !same(map.get(k), v)).map(([k, v]) => ({ k, a: map.has(k) ? structuredClone(map.get(k)) : null, b: v }));
    const put = (side) => { for (const c of ch) { const o = map.get(c.k), v = c[side]; if (!v) map.delete(c.k); else if (o) { for (const x of Object.keys(o)) delete o[x]; Object.assign(o, structuredClone(v)); } else map.set(c.k, structuredClone(v)); } };
    if (ch.length) { redraw = true; add(data, label, { do: () => put('b'), undo: () => put('a') }); }
  };
  defs(doc.ltypes, (native.ltypes || []).filter((x) => x?.key && x.def).map((x) => [x.key, x.def]), t('çizgi tipi tanımları'));
  defs(doc.textStyles, (native.textStyles || []).filter((s) => s?.name).map((s) => [String(s.name).toUpperCase(), s]), t('yazı stili tanımları'));
  { // sonradan eklenen tanımlar silinmez (başka yerde kullanılıyor olabilir): adıyla söylenir
    const has = (l, f) => new Set((l || []).map(f)), up = (n) => String(n).toUpperCase(), L = has(native.layers, (x) => up(x.name)), S = has(native.textStyles, (x) => up(x?.name)), T = has(native.ltypes, (x) => up(x?.key)), B = has(native.blocks, (x) => x?.name);
    const extra = [...[...doc.layers.keys()].filter((n) => !L.has(up(n))), ...[...doc.textStyles.values()].map((x) => x?.name).filter((n) => n && up(n) !== 'STANDARD' && !S.has(up(n))), ...[...doc.ltypes.keys()].filter((n) => !T.has(up(n)) && !/^(BYLAYER|BYBLOCK|CONTINUOUS)$/i.test(n)), ...[...doc.blocks.keys()].filter((n) => !n.startsWith('*') && !B.has(n))];
    if (extra.length) left.push(t('sürümden sonra eklenen katman, stil ve blok tanımları ({list})', { list: extra.slice(0, 8).join(', ') + (extra.length > 8 ? '…' : '') }));
  }

  const now = {};
  for (const k of EXT.nativeHooks || []) if (!SESSION.has(k.key)) { try { now[k.key] = json(k.save(doc)); } catch { /* okunamayan veri değiştirilmez */ } }
  for (const k of EXT.nativeHooks || []) {
    if (!(k.key in now)) continue;
    const a = now[k.key], b = snap[k.key] ?? null;
    if (k.key in KEPT) { if (!same(noView(a), noView(b))) { const l = KEPT[k.key] === 1 ? t(SOURCE) : t(KEPT[k.key]); if (!left.includes(l)) left.push(l); } continue; }
    if (same(a, b)) continue;
    if (k.key === 'dimstyle' || k.key === 'mleader' || k.key === 'tablestyles') redraw = true;
    const load = (v) => k.load(doc, v == null ? undefined : structuredClone(v));
    add(data, labelOf(k.key), { do: () => load(b), undo: () => load(a) });
  }

  const vars = (EXT.nativeHooks || []).find((k) => k.key === 'actrec');
  if (vars) {
    const A = json(vars.save(doc))?.sysvars || {}, B = snap.actrec?.sysvars || {}, names = [...new Set([...Object.keys(A), ...Object.keys(B)])].filter((n) => !same(A[n], B[n]) && SYSVARS.entry(n));
    const put = (o) => SYSVARS.restore(Object.fromEntries(names.map((n) => [n, o[n] ?? SYSVARS.entry(n).default])), { ctx: { doc }, scope: 'drawing', source: 'undo' });
    if (names.length) add(data, t('çizim değişkenleri'), { do: () => put(B), undo: () => put(A) });
  }

  for (const { key, label, now: a, put } of live) if (native[key] !== undefined && !same(a, native[key])) add(data, label, { do: () => put(native[key]), undo: () => put(a) });

  if (project && !native.panels?.list?.length) { if (project.list?.length) left.push(t('pano projesi (sürümde kayıtlı değil)')); }
  else if (project && projectDiffers(native.panels, project)) {
    let other = structuredClone(json(native.panels));
    if (!same(native.panels.ext?.progress, project.ext?.progress)) parts.push(t('hak ediş ölçümleri'));
    const act = () => { const was = { ...project }; for (const k of Object.keys(project)) delete project[k]; Object.assign(project, other); other = was; project.cur = Math.max(0, Math.min(project.cur || 0, project.list.length - 1)); setProject?.(project); };
    add(data, t('pano projesi (cetveller, devreler, hesap ayarları)'), { do: act, undo: act });
  }

  const bad = [];
  const run = (list, dir) => { for (const a of dir === 'do' ? list : [...list].reverse()) try { a[dir](); } catch (err) { console.warn('Sürüm geri yükleme', a.label, err); bad.push(a.label); } };
  const after = () => { if (redraw) { doc.rebuildAll(); for (const L of doc.layouts || []) L._doc?.rebuildAll(); } else doc.emit('change'); };
  return {
    parts, left,
    commit(op, label) {
      if (!refs.length && !data.length) return bad;
      const bytes = 2 * (safeJson(native.layouts || []).length + safeJson(snap).length + safeJson(native.panels || null).length);
      const mine = (a) => ({
        ...a, bytes: (a?.bytes || 0) + bytes,
        undo: () => { run(refs, 'undo'); a?.undo?.(); run(data, 'undo'); after(); },
        redo: () => { a?.redo?.(); run(refs, 'do'); run(data, 'do'); after(); },
      });
      run(refs, 'do'); run(data, 'do');
      if (op) op.hooks = mine(op.hooks); else doc.commit(label, [], mine(null));
      after();
      return bad;
    },
  };
}
