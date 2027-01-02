// Ü2.5 — Kayıt biçimleri (saf mantık, DOM yok). Akış: src/savedrawing.js · komutlar: src/ext/filecmds.js · docs/features/kayit-akisi.md
// Yalnız yazıcıların GERÇEKTEN ürettiği biçimler listelenir: DXF 2004 … 2018 (src/dxf2004.js + src/dxf/upgrade.js), DXF R12 (src/dxfwriter.js), .vcad (src/vcadfile.js),
// DWG R2000 dönüşümü (src/ext/dwgout.js, deneysel) ve DWG'nin özgün sürümüyle yerinde kayıt (src/ext/dwginplace.js, koşullu).
import { t } from './i18n.js';
import { extOf, stemOf, baseName } from './filename.js';
import { currentPath } from './checkout.js';
import { allEntities, drawCount, loudObjs } from './lossreport.js';
import { isOle } from './ole.js';
import { DXF_VERSIONS } from './dxf/upgrade.js';
import { canWriteR12Mesh } from './dxf/r12poly.js';
import { r12DocLoss, isHidden, R12_HIDDEN_LAYER } from './dxf/r12tables.js';
import { UNIT_NAMES } from './units.js';
import { hasFields } from './fields.js';
import { circuitOfRoute, isRoutePoly, routeLabels } from './electrical.js';

/** kw: komut satırı seçeneği · code: AutoCAD AcSaveAsType numarası (SAVEFORMAT bunu da kabul eder) · def: varsayılan biçim olabilir mi */
export const FORMATS = Object.freeze([
  { id: 'dxf2018', ext: 'dxf', code: 65, def: true, kw: { key: '2018', id: 'dxf2018', alias: ['DXF2018', '2018DXF'] } },
  { id: 'dxf2013', ext: 'dxf', code: 61, def: true, kw: { key: '2013', id: 'dxf2013', alias: ['DXF2013', '2013DXF'] } },
  { id: 'dxf2010', ext: 'dxf', code: 49, def: true, kw: { key: '2010', id: 'dxf2010', alias: ['DXF2010', '2010DXF'] } },
  { id: 'dxf2007', ext: 'dxf', code: 37, def: true, kw: { key: '2007', id: 'dxf2007', alias: ['DXF2007', '2007DXF'] } },
  { id: 'dxf2004', ext: 'dxf', code: 25, def: true, kw: { key: '2004', id: 'dxf2004', alias: ['DXF', 'DXF2004', '2004DXF'] } },
  { id: 'dxfr12', ext: 'dxf', code: 1, def: true, kw: { key: 'R12', id: 'dxfr12', alias: ['12', 'DXFR12', 'R12DXF'] } },
  { id: 'vcad', ext: 'vcad', def: true, kw: { key: 'Vcad', id: 'vcad' } },
  { id: 'dwgsrc', ext: 'dwg', kw: { key: 'Original', tr: 'Özgün', id: 'dwgsrc', alias: ['DWGSAVEBACK'] } },
  { id: 'dwg2000', ext: 'dwg', code: 12, kw: { key: 'DWG2000', id: 'dwg2000', alias: ['2000', 'DWG', 'R2000', '2000DWG'] } },
]);
export const formatOf = (id) => FORMATS.find((f) => f.id === id) || null;

/** 'dxf2018' → 'AC1032' (DXF 2004 ve sonrası; başka biçimde '') */
export const dxfVerOf = (id) => Object.keys(DXF_VERSIONS).find((v) => 'dxf' + DXF_VERSIONS[v] === id) || '';
/** 'AC1032' → 'dxf2018'. DXF 2000 kaynağı ve bilinmeyen sürüm: dxf2004 (DXF 2000 kaynağında yama özgün sürümü korur) */
export const dxfIdOf = (ver) => 'dxf' + (DXF_VERSIONS[ver] || '2004');

const AC = { AC1009: 'R12', AC1012: 'R13', AC1014: 'R14', AC1015: '2000', AC1018: '2004', AC1021: '2007', AC1024: '2010', AC1027: '2013', AC1032: '2018' };
/** 'AC1032' → '2018' (bilinmeyen kod olduğu gibi) */
export const acName = (v) => AC[String(v || '').toUpperCase()] || String(v || '');
/** Yazılan DXF metninin gerçek sürümü: kaynak yaması özgün sürümü korur, etiket buradan gelir (tahmin edilmez) */
export function dxfVersion(text) { return /\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*(AC\d{4})/.exec(String(text || '').slice(0, 8192))?.[1] || ''; }

/** Biçim adı (kullanıcıya). ver: yazılan DXF'in gerçek $ACADVER'i */
export function formatLabel(id, ver = '') {
  switch (id) {
    case 'dxfr12': return 'DXF R12';
    case 'vcad': return t('VoltCAD projesi (.vcad)');
    case 'dwgsrc': return t('DWG (özgün sürüm)');
    case 'dwg2000': return t('DWG R2000 (deneysel)');
    default: return dxfVerOf(id) ? t('DXF {ver}', { ver: acName(ver || dxfVerOf(id)) }) : String(id || '');
  }
}

/** SAVEFORMAT değeri → 'DXF2018' … 'DXF2004' | 'DXFR12' | 'VCAD'. DWG varsayılan biçim olamaz (AutoCAD'de henüz denetlenmedi). */
export function normSaveFormat(v) {
  const s = String(v ?? '').trim().toUpperCase();
  const f = FORMATS.find((x) => x.def && (x.id.toUpperCase() === s || (x.code != null && String(x.code) === s) || x.kw.key.toUpperCase() === s || x.kw.alias?.includes(s)));
  if (!f) throw new Error(t('SAVEFORMAT şunlardan biri olmalı: {list}', { list: FORMATS.filter((x) => x.def).map((x) => x.id.toUpperCase()).join(', ') }));
  return f.id.toUpperCase();
}
export const idOfSaveFormat = (v) => { try { return normSaveFormat(v).toLowerCase(); } catch { return 'dxf2004'; } };

/**
 * Önerilen dosya adı. DWG / DXF'ten gelen çizimin DXF kopyası "_rev" alır (kaynak dosyanın üzerine yazılmasın);
 * adsız yeni çizim ve .vcad almaz.
 */
export function defaultName(fileName, id, { untitled = false } = {}) {
  const src = extOf(fileName);
  const stem = fileName ? (['dwg', 'dxf', 'vcad'].includes(src) ? stemOf(fileName) : fileName) : 'cizim';
  if (id === 'vcad') return stem.replace(/_rev$/i, '') + '.vcad';
  if (id === 'dwg2000') return stem + '_r2000.dwg';
  if (id === 'dwgsrc') return stem + '.dwg';
  if (untitled || src === 'vcad' || !fileName || /_rev$/i.test(stem)) return stem + '.dxf';
  return stem + '_rev.dxf';
}

/** Komut satırında yazılan yol: tırnaklar atılır, uzantı biçiminkiyle değiştirilir, göreli ad geçerli klasöre eklenir. */
export function typedPath(input, id, dir = '') {
  let p = String(input ?? '').trim().replace(/^"(.*)"$/, '$1').trim();
  if (!p) return null;
  const ext = formatOf(id)?.ext || 'dxf', name = baseName(p);
  if (!name) return null;
  const cur = extOf(name);
  if (cur !== ext) p = (['dwg', 'dxf', 'vcad'].includes(cur) ? p.slice(0, -(cur.length + 1)) : p) + '.' + ext;
  if (!/^([a-z]:[\\/]|[\\/])/i.test(p) && dir) p = dir.replace(/[\\/]+$/, '') + (dir.includes('\\') ? '\\' : '/') + p;
  return p;
}

/** Klasör (sondaki ayraçla; AutoCAD DWGPREFIX gibi). Yol yoksa '' */
export function dwgPrefix(app) {
  const p = String(currentPath(app) || '');
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i >= 0 ? p.slice(0, i + 1) : '';
}

// ---------------------------------------------------------------- kayıp özeti
/** src/dxfwriter.js'in aynı türle yazdığı türler; XLINE / RAY / katı / OLE yazılmaz, kalanı patlatılır */
const R12_SAME = new Set(['LINE', 'CIRCLE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D', 'POLYLINE3D', 'POINT', 'SOLID', 'TRACE', '3DFACE', 'TEXT', 'ATTDEF', 'ATTRIB', 'INSERT']);
const R12_LOST = new Set(['XLINE', 'RAY', '3DSOLID', 'REGION', 'BODY']);
/** R12 _circuit alanını taşımaz: yeniden açılınca etiketten (ya da etiketli kolundan) bulunamayan güzergâhların devreleri */
function r12Routes(doc) {
  const items = new Map(), own = [];
  for (const id of doc?.order || []) {
    const it = doc.items.get(id);
    if (it?.e?._circuit && isRoutePoly(it.e)) { const e = { ...it.e }; delete e._circuit; own.push([it.e._circuit, e]); items.set(id, { ...it, e }); } else if (it) items.set(id, it);
  }
  if (!own.length) return [];
  const bare = { order: doc.order, items }, labels = routeLabels(bare);
  return [...new Set(own.filter(([k, e]) => circuitOfRoute(bare, e, labels) !== k).map(([k]) => k))];
}
/** R12 kayıp raporu: {lost, converted, layouts, images, xdata, xdict, r12: {units, noplot, lwLayers, lwEnts, rgbLayers, rgbEnts, alpha, groups}} */
export function r12Report(doc) {
  const r = { lost: {}, converted: {}, layouts: 0, images: 0, xdata: 0, xdict: 0 };
  const inc = (o, k) => { o[k] = (o[k] || 0) + 1; };
  for (const e of allEntities(doc)) {
    if (!e.type || e.type === 'VIEWPORT') continue;
    if (e._src) { r.images++; continue; }
    if (e._pass?.xd?.length) r.xdata++; // dosya uyumu: R12 yazıcısı başka uygulamaların verisini taşımaz
    if (e._pass?.objs) r.xdict++;
    if (canWriteR12Mesh(e)) continue;
    if (isOle(e) || (R12_LOST.has(e.type) && !(e.type === 'REGION' && Array.isArray(e.loops)))) inc(r.lost, e.type);
    else if (!R12_SAME.has(e.type)) inc(drawCount(e, doc).real ? r.converted : r.lost, e.type); // çizilemeyen (proxy, özel sınıf…) patlatılınca hiçbir şey yazılmaz
  }
  r.layouts = (doc?.layouts || []).filter((L) => (L?._doc?.items?.size ?? L?.entities?.length ?? 0) > 0 || L?.viewports?.length > 0).length; // açılmamış paftada pencereler nesne listesinde yoktur
  const all = [...allEntities(doc)];
  r.r12 = { ...r12DocLoss(doc, all), tables: all.filter((e) => e._tbl).length, anno: all.filter((e) => e._anno).length, fields: all.filter(hasFields).length,
    routes: r12Routes(doc), hidden: [...[...(doc?.items?.values() || [])].map((it) => it.e), ...[...(doc?.blocks || [])].flatMap(([n, b]) => (/^\*(model|paper)_space/i.test(n) || b?._xref ? [] : b?.entities || []))].filter(isHidden).length };
  return r;
}
export const countImages = (doc) => { let n = 0; for (const e of allEntities(doc)) if (e._src) n++; return n; };

const list = (o, max = 6) => { const e = Object.entries(o || {}); return e.slice(0, max).map(([k, n]) => `${k}×${n}`).join(', ') + (e.length > max ? '…' : ''); };
/** Rapor → {lost: [satır], changed: [satır]} (boşsa kayıp yok) */
export function lossLines(rep = {}) {
  const lost = [], changed = [];
  if (rep.data?.lost.length) lost.push(t('Yalnız .vcad dosyasında saklanan proje verisi yazılmaz: {list}', { list: rep.data.lost.join(', ') }));
  if (rep.data?.states.length) lost.push(t('Kullanılmayan blok görünürlük durumları yazılmaz: {list}', { list: rep.data.states.slice(0, 6).join(', ') + (rep.data.states.length > 6 ? '…' : '') }));
  if (rep.data?.settings.length) changed.push(t('Yalnız .vcad dosyasında saklanan ayarlar yazılmaz: {list}', { list: rep.data.settings.join(', ') }));
  if (Object.keys(rep.lost || {}).length) lost.push(t('Yazılmayan nesneler: {list}', { list: list(rep.lost) }));
  const objs = loudObjs(rep.objs);
  if (Object.keys(objs).length) changed.push(t('Yazılamayan çizim verisi: {list}', { list: list(objs) }));
  if (rep.layouts) lost.push(t('Paftalar bu biçimde yazılmaz (yalnız model alanı): {n}', { n: rep.layouts }));
  if (rep.acis) lost.push(t('AutoCAD bu DXF sürümünde katı verisini başka düzende bekler; 3B katılar açılmayabilir (DXF 2010 ya da daha eskisini seçin): {n}', { n: rep.acis }));
  if (Object.keys(rep.src || {}).length) lost.push(t('Sürüm değiştiği için yazılmayan kaynak kayıtları: {list}', { list: list(rep.src) }));
  if (rep.images) lost.push(t('Altlık resimler yalnız .vcad dosyasında saklanır: {n}', { n: rep.images }));
  const R = rep.r12, names = (a) => a.slice(0, 6).join(', ') + (a.length > 6 ? '…' : '');
  if (R?.routes.length) lost.push(t('Güzergâhın devre bilgisi yazılmaz; dosya yeniden açılınca etiketi olmayan şu devrelerin boyu sayılmaz: {list}. Devre etiketlerini ekleyin ya da DXF 2004 ve sonrası bir biçim seçin.', { list: names(R.routes) }));
  if (R?.hidden) changed.push(t('R12\'de gizli nesne yoktur; gizli nesneler dondurulmuş "{layer}" katmanına yazılır: {n}', { layer: R12_HIDDEN_LAYER, n: R.hidden }));
  if (R?.units) lost.push(t('R12\'de çizim birimi yoktur ({u}); AutoCAD dosyayı birimsiz açar', { u: UNIT_NAMES[R.units] || R.units }));
  if (R?.noplot.length) lost.push(t('Yazdırılmayan katman bilgisi yazılmaz, bu katmanlar yazdırılır: {list}', { list: names(R.noplot) }));
  if (R?.lwLayers || R?.lwEnts) lost.push(t('Çizgi kalınlıkları yazılmaz: {n} katman, {m} nesne', { n: R.lwLayers, m: R.lwEnts }));
  if (R?.rgbLayers || R?.rgbEnts) lost.push(t('Gerçek renk yazılmaz, en yakın renk indeksi yazılır: {n} katman, {m} nesne', { n: R.rgbLayers, m: R.rgbEnts }));
  if (R?.alpha) lost.push(t('Saydamlık yazılmaz: {n} katman ya da nesne', { n: R.alpha }));
  if (R?.anno) lost.push(t('Ek açıklama ölçekleri yazılmaz, nesneler şimdiki boyuyla kalır: {n} nesne', { n: R.anno }));
  if (R?.groups.length) lost.push(t('Nesne grupları yazılmaz: {list}', { list: names(R.groups) }));
  if (R?.xrefs?.length) changed.push(t('Dış referanslar yalnız dosya yoluyla yazılır, içerikleri dosyaya girmez: {list}. İçerik gerekiyorsa önce bağlayın (XBAGLA).', { list: names(R.xrefs) }));
  if (Object.keys(rep.converted || {}).length) changed.push(t('Başka nesneye dönüştürülenler: {list}', { list: list(rep.converted) }));
  if (R?.tables) changed.push(t('Tablolar çizgi ve yazıdan oluşan bloğa dönüşür, formülleri yazılmaz: {n}', { n: R.tables }));
  if (R?.fields) changed.push(t('Alanlar düz yazıya dönüşür, artık güncellenmez: {n} nesne', { n: R.fields }));
  if (rep.xdict) changed.push(t('Atılan uzantı sözlüğü: {n}', { n: rep.xdict }));
  if (rep.xdata) changed.push(t('Yazılmayan XDATA: {n} nesne', { n: rep.xdata }));
  return { lost, changed };
}
