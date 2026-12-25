// Ek açıklama ölçeği (AutoCAD CANNOSCALE / ANNOTATIVE / OBJECTSCALE benzeri) — arayüz ve komutlar.
// Saf mantık: src/annoscale.js · belge: docs/features/annoscale.md · testler: tests/annoscale*.test.js
//   CANNOSCALE / EKOLCEK / EKÖLÇEK          geçerli ek açıklama ölçeği (komut satırında ad ya da oran; Enter: diyalog)
//   ANNOTATIVE / EKACIKLAMALI / EKAÇIKLAMALI seçili yazı / ölçü / MLEADER'ı ek açıklamalı yap ya da kaldır
//   OBJECTSCALE / NESNEOLCEK / NESNEÖLÇEK    seçili ek açıklamalı nesnelerin ölçek listesi (ekle / çıkar)
//   -OBJECTSCALE (komut satırı), AIOBJECTSCALEADD / AIOBJECTSCALEREMOVE (geçerli ölçeği ekle / çıkar)
//   ANNOUPDATE / EKGUNCELLE                   kâğıt boyutlarını geçerli ölçekte yeniden uygula (seçim yoksa tümü)
//   ANNORESET / EKSIFIRLA                     ölçek başına ayrı konumları kaldırır (hepsi geçerli temsilin yerine)
//   ANNOAUTOSCALE, ANNOALLVISIBLE, VCANNONEW, SELECTIONANNODISPLAY  sistem değişkenleri (SETVAR ile de)
// Durum çubuğu: geçerli ölçek seçicisi, GÖR (ANNOALLVISIBLE) ve OTO (ANNOAUTOSCALE) düğmeleri.
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerNativeHook, registerTxHook, registerXdataField, registerInit,
  registerLoadHook, registerSysvar, registerPropsSection, getHost, getSysvar, onActiveDoc,
} from '../ext-api.js';
import {
  cfgOf, cfgRef, setCurRaw, sanitizeCfg, setCannoscale, reconcileChanges, annotateNew, annoKind, isAnno, makeAnno, clearAnno, curK, curN, nOfName,
  addScaleTo, removeScaleFrom, planAnnoUpdate, paperHeight, setPaperHeight, annoXdataPart, annoXdataSet, ANNO_XKEYS, finishDxfLoad,
  markImportedAnnotative, supportsN, DEFAULT_CFG, annoCapable, allVisOf, setAllVis, kOfN, nameOfN,
} from '../annoscale.js';
import { addRep, resetReps, hasOwnPositions } from '../anno/reps.js'; // ölçek başına konum
import { selAnnoDisplay } from '../anno/seldisplay.js';
import { readContexts, addFileScale } from '../dxf/annoctx.js'; // Ü2.10b: AutoCAD bağlam verisi (ölçek listesi, ölçek başına konum)
import { scaleListOf, resolveScale, fmtNum } from '../scalelist.js';
import { foreignAppNames } from '../dxfcompat.js';
import { scalePicker } from './scalelist.js';
import { sysvarTool } from './gaptol.js';
import { toNumber } from '../sysvars.js';
import { t, tc } from '../i18n.js';

const say = (m, bad = false) => { const H = getHost(); if (H?.app?.message) H.app.message(m, bad); else H?.toast?.(m, bad); };
const md = () => getHost()?.modelDoc || null;
const refresh = () => { const H = getHost(); H?.renderer?.request?.(); updateStatus(); };
/** Etkin pafta (model sekmesinde null): ANNOALLVISIBLE alana özgüdür */
const activeLayout = () => { const a = getHost()?.app; return a?.inLayout ? md()?.layouts?.[a.layoutIndex] || null : null; };
const clone = (o) => (o == null ? o : structuredClone(o));

// ================================================================ .vcad ve DXF
registerNativeHook({
  key: 'annoscale',
  save: (doc) => (doc?.annoscale ? sanitizeCfg(doc.annoscale, doc) : undefined),
  load: (doc, data) => { if (!doc) return; if (data && typeof data === 'object') doc.annoscale = sanitizeCfg(data, doc); else delete doc.annoscale; },
});
ANNO_XKEYS.forEach((key, k) => registerXdataField({
  key, label: t('Ek açıklama ölçeği'), inBlocks: true, geometry: true, // blok tanımındaki ek açıklamalı ATTDEF kâğıt boyutunu korur
  get: (e, doc) => (doc?.isPaper ? undefined : annoXdataPart(e, k, doc)),
  set: (e, v) => { annoXdataSet(e, v, k); },
}));

/** DXF/DWG yüklemesi sonrası (dxfcompat XDATA geri yüklemesinden sonra): ayar sıfırlanır, ölçek çıkarılır, AcadAnnotative işaretlenir */
export function afterDxfLoad(doc) {
  if (!doc?.items) return { count: 0, marked: 0 };
  delete doc.annoscale;
  const r = finishDxfLoad(doc);
  const ctx = readContexts(doc, { voted: r.count > 0 });
  const cn = doc._nat?.canno; // dosyanın geçerli ölçeği (VoltCAD verisi ya da bağlam verisi belirlemediyse)
  if (!r.count && !ctx && cn) {
    if (!(nOfName(doc, cn) > 0)) addFileScale(doc, cn); // "1:N" biçiminde olmayan ad (ör. "Detay"): dosyanın SCALE kaydından
    if (nOfName(doc, cn) > 0) setCurRaw(doc, cn, nOfName(doc, cn));
  }
  const marked = markImportedAnnotative(doc, foreignAppNames) + ctx;
  for (const it of doc.items.values()) if (it.e._anno && it.e._pass && foreignAppNames(it.e).some((s) => /^acadannotative$/i.test(s))) it.e._pass.ann = 1;
  if (r.count || marked) {
    cfgRef(doc); // ek açıklamalı nesne var: ayar çizime yazılsın
    for (const it of doc.items.values()) if (it.e._anno || it.__annoRebuild) { delete it.__annoRebuild; doc._build(it); }
  }
  if (doc._nat && (!cn || !r.count)) doc._nat.cannoN = curN(doc); // src/dxf/canno.js: kullanıcı değiştirmedikçe dosyanın kaydına dokunulmaz
  return { count: r.count, marked };
}

// ================================================================ geri alma adımı kancası
// Yeni nesne oluşturma araçları (VCANNONEW = 1 iken bunların ürettiği yazı / ölçü / MLEADER ek açıklamalı olur)
export const CREATE_TOOLS = new Set(['text', 'dtext', 'mtextnew', 'note', 'mleader', 'devrebalon', 'dimlin', 'dimal', 'dimrad', 'dimdia', 'dimang', 'dimarc', 'dimord', 'dimjogged',
  'smartdim', 'dimbaseline', 'dimcontinue', 'qdim']);
const ASK_PAPER_TOOLS = new Set(['text', 'note', 'mleader']); // yazı isteminde girilen yükseklik kâğıt yüksekliğidir
const MODEL_H_TOOLS = new Set(['dtext', 'mtextnew']); // istemdeki kâğıt yüksekliğini model boyutuna kendileri çevirir (textedit.js): yazıldığı gibi kalır
const pending = { paper: false, tool: null, restoreH: undefined };

/** Commit öncesi: kâğıt alanında _anno kaldırılır; yeni nesneler (VCANNONEW) ek açıklamalı yapılır; boyutlar uzlaştırılır */
export function annoBeforeCommit(doc, changes, { tool = null } = {}) {
  if (doc?.isPaper) { for (const c of changes) if (c?.after?._anno) delete c.after._anno; return 0; }
  let made = 0;
  if (cfgOf(doc).newAnno && tool && CREATE_TOOLS.has(tool)) {
    const paperGiven = pending.paper && pending.tool === tool;
    for (const c of changes) {
      const e = c?.after;
      if (c.before || !e || e._anno || '_srcUid' in e || !annoKind(e)) continue;
      if (MODEL_H_TOOLS.has(tool) ? makeAnno(doc, e) : annotateNew(doc, e, { paperGiven })) made++;
    }
  }
  if (pending.paper && pending.tool === tool) {
    const app = getHost()?.app;
    if (app && pending.restoreH !== undefined) app.textHeight = pending.restoreH; // araç model yazı yüksekliğine kâğıt değerini yazmasın
    pending.paper = false; pending.tool = null; pending.restoreH = undefined;
  }
  const n = reconcileChanges(doc, changes);
  if (!doc.annoscale && changes.some((c) => c?.after?._anno)) cfgRef(doc); // geçerli ölçek çizime ve dosyaya yazılsın (ekleme, yapıştırma)
  return made + n;
}
registerTxHook({ before: (doc, changes) => { annoBeforeCommit(doc, changes, { tool: getHost()?.editor?.tool?.name || null }); } });

// ================================================================ sistem değişkenleri
const bool01 = (name) => (v) => { const x = toNumber(v); if (x !== 0 && x !== 1) throw new Error(t('{name}: 0 ya da 1 girin', { name })); return x; };
registerSysvar('CANNOSCALE', {
  type: 'string', scope: 'drawing', transient: true, init: '1:100', desc: t('Geçerli ek açıklama ölçeği (model alanı; ölçek listesindeki ad ya da 1:N)'),
  normalize: (v) => { const d = md(); const r = resolveScale(scaleListOf(d), v); if (!r) throw new Error(t('CANNOSCALE: geçerli bir ölçek girin (ör. 1:50)')); return String(v).trim(); },
  get: () => { const d = md(); return d ? cfgOf(d).cur : undefined; },
  set: (v) => { const d = md(); if (d && !setCannoscale(d, v)) throw new Error(t('CANNOSCALE: ölçek çözülemedi')); refresh(); },
});
registerSysvar('CANNOSCALEVALUE', { type: 'real', readOnly: true, desc: t('Geçerli ek açıklama ölçeğinin değeri (kâğıt / çizim; 1:50 → 0,02)'), get: () => { const d = md(); return d ? 1 / curN(d) : undefined; } });
registerSysvar('ANNOAUTOSCALE', {
  type: 'int', scope: 'drawing', transient: true, init: 1, desc: t('Ek açıklama ölçeği değişince yeni ölçek ek açıklamalı nesnelere eklenir (1) / eklenmez (0)'), normalize: bool01('ANNOAUTOSCALE'),
  get: () => { const d = md(); return d ? cfgOf(d).auto : undefined; },
  set: (v) => { const d = md(); if (d) { cfgRef(d).auto = v; d.dirty = true; } refresh(); },
});
registerSysvar('ANNOALLVISIBLE', {
  type: 'int', scope: 'drawing', transient: true, init: 1, desc: t('Ek açıklamalı nesneler: 1 hepsi görünür, 0 yalnız geçerli (pencerede pencere) ölçeğini destekleyenler'), normalize: bool01('ANNOALLVISIBLE'),
  get: () => { const d = md(); return d ? allVisOf(d, activeLayout()) : undefined; },
  set: (v) => { const d = md(); if (d) { setAllVis(d, activeLayout(), v); d.emit?.('change'); } refresh(); },
});
registerSysvar('VCANNONEW', {
  type: 'int', scope: 'drawing', transient: true, init: 0, desc: t('Yeni yazı / ölçü / MLEADER ek açıklamalı (1) — yazı yüksekliği kâğıt mm olarak sorulur'), normalize: bool01('VCANNONEW'),
  get: () => { const d = md(); return d ? cfgOf(d).newAnno : undefined; },
  set: (v) => { const d = md(); if (d) { cfgRef(d).newAnno = v; d.dirty = true; } refresh(); },
});
const PREF_SAD = 'voltcad.selectionannodisplay';
try { if (globalThis.localStorage?.getItem(PREF_SAD) === '0') selAnnoDisplay.on = 0; } catch { /* depolama yok */ }
registerSysvar('SELECTIONANNODISPLAY', {
  type: 'int', init: selAnnoDisplay.on, desc: t('Seçili ek açıklamalı nesnenin öteki ölçek temsilleri soluk gösterilir (1) / gösterilmez (0)'), normalize: bool01('SELECTIONANNODISPLAY'),
  onChange: (v) => { selAnnoDisplay.on = v ? 1 : 0; try { globalThis.localStorage?.setItem(PREF_SAD, v ? '1' : '0'); } catch { /* yok say */ } refresh(); },
});
for (const name of ['ANNOAUTOSCALE', 'ANNOALLVISIBLE', 'VCANNONEW', 'SELECTIONANNODISPLAY']) {
  registerTool('sv_' + name.toLowerCase(), (ed) => sysvarTool(ed, name));
  registerCommand([name], 'sv_' + name.toLowerCase());
}

// ================================================================ CANNOSCALE komutu
/** Ölçeği ayarlar ve bildirir */
export function applyCannoscale(name, doc = md()) {
  if (!doc) { say(t('Açık çizim yok'), true); return null; }
  const r = setCannoscale(doc, name);
  if (!r) { say(t('Geçersiz ölçek: {name}', { name }), true); return null; }
  say(t('Ek açıklama ölçeği: {name}{v}', { name: r.name, v: r.count ? t(' — {count} ek açıklamalı nesne yeniden boyutlandı', { count: r.count }) : '' }));
  refresh();
  return r;
}

/** Ayar diyaloğu: geçerli ölçek + ANNOAUTOSCALE / ANNOALLVISIBLE / yeni nesneler ek açıklamalı + kâğıt yükseklikleri */
export function annoScaleDialog(H = getHost()) {
  const doc = md();
  if (!doc || !H?.openDlg) { say(t('Açık çizim yok'), true); return null; }
  const { h } = H;
  const c = cfgOf(doc);
  return H.openDlg((f, resolve, close) => {
    const pk = scalePicker(H, { N: curN(doc) });
    const cb = (v) => h('input', { type: 'checkbox', checked: !!v, style: 'width:auto' });
    const auto = cb(c.auto), vis = cb(allVisOf(doc, activeLayout())), nw = cb(c.newAnno);
    const th = h('input', { type: 'number', step: 'any', min: '0', value: String(c.textH), style: 'width:80px' });
    const dt = h('input', { type: 'number', step: 'any', min: '0', value: String(c.dimTxt), style: 'width:80px' });
    const n = [...doc.items.values()].filter((it) => isAnno(it.e)).length;
    const ok = () => {
      const r = pk.read();
      if (!r || !(r.N > 0)) { say(t('Geçerli bir ölçek seçin'), true); return; }
      if (!(+th.value > 0) || !(+dt.value > 0)) { say(t('Kâğıt yükseklikleri sıfırdan büyük olmalı'), true); return; }
      const R = cfgRef(doc), same = Math.abs(r.N / curN(doc) - 1) < 5e-6; // seçicide yuvarlanmış ad: ölçek değişmedi
      R.auto = auto.checked ? 1 : 0; R.newAnno = nw.checked ? 1 : 0;
      if (!!allVisOf(doc, activeLayout()) !== vis.checked) setAllVis(doc, activeLayout(), vis.checked);
      R.textH = +th.value; R.dimTxt = +dt.value;
      doc.dirty = true;
      applyCannoscale(same ? cfgOf(doc).cur : r.label);
      resolve(true); close();
    };
    f.append(h('h2', {}, t('Ek açıklama ölçeği (CANNOSCALE)')),
      h('p', { class: 'muted' }, t('Ek açıklamalı yazı, ölçü ve MLEADER\'lar kâğıt boyutunu korur; model boyutu = kâğıt boyutu × ölçek. Bu çizimde {n} ek açıklamalı nesne var.', { n })),
      h('div', { class: 'row', style: 'align-items:center;gap:8px' }, h('span', {}, t('Geçerli ölçek')), pk.el),
      h('label', { style: 'display:flex;gap:6px;align-items:center' }, auto, t('Ölçek değişince nesnelere ekle (ANNOAUTOSCALE)')),
      h('label', { style: 'display:flex;gap:6px;align-items:center' }, vis, t('Tüm ek açıklamalı nesneleri göster (ANNOALLVISIBLE)')),
      h('label', { style: 'display:flex;gap:6px;align-items:center' }, nw, t('Yeni yazı / ölçü / MLEADER ek açıklamalı (VCANNONEW)')),
      h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, h('label', {}, t('Yeni yazı kâğıt yüksekliği (mm)'), th), h('label', {}, t('Yeni ölçü yazısı kâğıt yüksekliği (mm)'), dt)),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Tamam'))));
  });
}

registerTool('cannoscale', (ed) => {
  const tv = {
    prompt: '', spaces: true, // ölçek adında boşluk olabilir (1/8" = 1'-0")
    ask() { tv.prompt = t('CANNOSCALE — yeni ek açıklama ölçeği (ad ya da oran, ör. 1:50) <{v}> [Enter: diyalog]:', { v: cfgOf(md() || {}).cur }); ed.setPrompt(tv.prompt); },
    onValue(s) {
      const v = s.trim();
      if (!v) return false;
      ed.finishTool();
      applyCannoscale(v);
      return true;
    },
    finish() { ed.finishTool(); annoScaleDialog(); },
  };
  tv.ask();
  return tv;
});
registerCommand(['CANNOSCALE', 'EKOLCEK', 'EKÖLÇEK', 'ANNOSCALE', 'EKACIKLAMAOLCEGI'], 'cannoscale');
registerMenuItem({ label: t('Ek açıklama ölçeği (CANNOSCALE)'), run: () => annoScaleDialog() });

// ================================================================ ANNOTATIVE
/** Seçili uygun nesneleri ek açıklamalı yap (on) / kaldır (off). Değişen sayı. */
export function setAnnotative(doc, ids, on) {
  const k = curK(doc), cur = cfgOf(doc).cur;
  const target = ids.filter((id) => { const e = doc.items.get(id)?.e; return e && annoCapable(doc, e) && (on ? !isAnno(e) : !!e._anno); });
  if (!target.length) return 0;
  doc.modifyIds(on ? t('Ek açıklamalı yap') : t('Ek açıklamayı kaldır'), target, (e) => { if (on) makeAnno(doc, e, { k, scales: [cur], att: e.type === 'INSERT' && !doc.blocks.get(e.name)?.annotative }); else clearAnno(e); });
  if (on && !doc.annoscale) cfgRef(doc);
  return target.length;
}
registerTool('annotative', (ed) => {
  const ids = [...ed.sel];
  const doc = ed.doc;
  const tv = {
    prompt: '',
    ask() { tv.prompt = t('EKAÇIKLAMALI — seçili yazı / ölçü / MLEADER / blok / tarama [Evet/Hayır] <Evet>:'); ed.setPrompt(tv.prompt); },
    run(on) {
      ed.finishTool();
      if (doc.isPaper) { say(t('Pafta (kâğıt) alanında ek açıklama ölçeği kullanılmaz — model sekmesine geçin'), true); return; }
      const cap = ids.filter((id) => annoCapable(doc, doc.items.get(id)?.e)).length;
      const n = setAnnotative(doc, ids, on);
      say(n ? t('{n} nesne {v}', { n, v: on ? t('ek açıklamalı yapıldı (ölçek {v}, geçerli boyut kâğıt boyutu sayıldı)', { v: cfgOf(doc).cur }) : t('ek açıklamasız yapıldı (model boyutu korundu)') }) + (on && cap < ids.length ? ' — ' + t('{n} nesne atlandı: ek açıklamalı yapılamaz', { n: ids.length - cap }) : '')
        : cap ? t('Değişecek nesne yok') : t('Seçimde ek açıklamalı yapılabilecek nesne yok (yazı, VoltCAD ölçüsü, yerel MLEADER, desenli tarama, açıklayıcı ya da öznitelikli blok)'), !n && !cap);
      refresh();
    },
    onValue(s) {
      const v = s.trim().toLocaleUpperCase('tr');
      if (/^(E|EVET|Y|YES|1)$/.test(v)) { tv.run(true); return true; }
      if (/^(H|HAYIR|N|NO|0)$/.test(v)) { tv.run(false); return true; }
      return false;
    },
    finish() { tv.run(true); },
  };
  tv.ask();
  return tv;
}, { needsSel: true });
registerCommand(['ANNOTATIVE', 'EKACIKLAMALI', 'EKAÇIKLAMALI', 'ANNO'], 'annotative');

// ================================================================ OBJECTSCALE
/** Seçimin ölçek listesini değiştirir: add/remove ad listeleri. Değişen nesne sayısı (her nesnede en az bir ölçek kalır). */
export function editObjectScales(doc, ids, { add = [], remove = [] } = {}) {
  const target = ids.filter((id) => isAnno(doc.items.get(id)?.e));
  if (!target.length) return 0;
  let changed = 0;
  const probe = target.filter((id) => {
    const e = clone(doc.items.get(id).e);
    let ch = false;
    for (const nm of add) ch = addScaleTo(e, nm) || ch;
    for (const nm of remove) ch = removeScaleFrom(e, nm) || ch;
    return ch;
  });
  if (!probe.length) return 0;
  doc.modifyIds(t('Nesne ölçekleri'), probe, (e) => { for (const nm of add) if (addScaleTo(e, nm)) addRep(e._anno, kOfN(doc, nOfName(doc, nm))); for (const nm of remove) removeScaleFrom(e, nm); changed++; });
  return probe.length;
}
/** Çıkarma sonrası: ölçek, tek ölçeği olduğu için kaldırılamayan nesneler (yoksa boş dizge) */
function soleNote(doc, ids, names) {
  const U = (s) => s.toLocaleUpperCase('tr'), rm = new Set(names.map(U));
  const n = rm.size ? ids.filter((id) => { const e = doc.items.get(id)?.e; return isAnno(e) && (e._anno.scales || []).some((s) => rm.has(U(s))); }).length : 0;
  return n ? ' — ' + t('{n} nesnede tek ölçek olduğu için kaldı', { n }) : '';
}
export function objectScaleDialog(H = getHost(), ids = [...(H?.editor?.sel || [])]) {
  const doc = H?.editor?.doc;
  if (!doc || !H?.openDlg) return null;
  const ents = ids.map((id) => doc.items.get(id)?.e).filter((e) => isAnno(e));
  if (!ents.length) { say(t('Seçimde ek açıklamalı nesne yok (ANNOTATIVE ile yapın)'), true); return null; }
  const { h } = H;
  const names = scaleListOf(doc).map((s) => s.name);
  for (const e of ents) for (const nm of e._anno.scales || []) if (!names.some((x) => x.toLocaleUpperCase('tr') === nm.toLocaleUpperCase('tr'))) names.push(nm);
  const has = (e, nm) => (e._anno.scales || []).some((x) => x.toLocaleUpperCase('tr') === nm.toLocaleUpperCase('tr'));
  return H.openDlg((f, resolve, close) => {
    const rows = names.map((nm) => {
      const n = ents.filter((e) => has(e, nm)).length;
      const box = h('input', { type: 'checkbox', checked: n === ents.length, style: 'width:auto' });
      box.indeterminate = n > 0 && n < ents.length;
      return { nm, box, n };
    });
    const ok = () => {
      const add = rows.filter((r) => r.box.checked && !r.box.indeterminate && r.n < ents.length).map((r) => r.nm);
      const remove = rows.filter((r) => !r.box.checked && !r.box.indeterminate && r.n > 0).map((r) => r.nm);
      const c = editObjectScales(doc, ids, { add, remove });
      say((c ? t('{c} nesnenin ölçek listesi güncellendi', { c }) : t('Değişiklik yok')) + soleNote(doc, ids, remove));
      refresh(); resolve(true); close();
    };
    f.append(h('h2', {}, t('Nesne ölçekleri (OBJECTSCALE)')),
      h('p', { class: 'muted' }, t('{entsCount} ek açıklamalı nesne. İşaretli ölçeklerde görünür (ANNOALLVISIBLE = 0 iken) ve pafta pencerelerinde o ölçekte çizilir. Her nesnede en az bir ölçek kalır.', { entsCount: ents.length })),
      h('div', { style: 'max-height:320px;overflow:auto;display:grid;grid-template-columns:repeat(3,minmax(90px,1fr));gap:4px 12px' },
        ...rows.map((r) => h('label', { style: 'display:flex;gap:6px;align-items:center' }, r.box, r.nm))),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Tamam'))));
  });
}
registerAction('objectscale', (ed) => objectScaleDialog(getHost(), [...ed.sel]), { needsSel: true });
registerCommand(['OBJECTSCALE', 'NESNEOLCEK', 'NESNEÖLÇEK'], 'objectscale');

/** Ölçek metni → çizimdeki adı (listede yoksa "1:N"); çözülemezse null */
const scaleNameOf = (doc, v) => { const l = scaleListOf(doc), r = resolveScale(l, v); return r ? (l.some((s) => s.name === r.name) ? r.name : nameOfN(doc, nOfName(doc, v))) : null; };
/** Seçimin ölçek listesine ekler / listesinden çıkarır ve bildirir (diyalogsuz yol) */
export function changeObjectScale(doc, ids, name, on) {
  const an = ids.filter((id) => isAnno(doc.items.get(id)?.e));
  if (!an.length) { say(t('Seçimde ek açıklamalı nesne yok (ANNOTATIVE ile yapın)'), true); return 0; }
  const n = editObjectScales(doc, an, on ? { add: [name] } : { remove: [name] });
  say(n ? (on ? t('{name} ölçeği {n} nesneye eklendi', { name, n }) : t('{name} ölçeği {n} nesneden çıkarıldı', { name, n }) + soleNote(doc, an, [name]))
    : on ? t('Seçili nesneler {name} ölçeğini zaten destekliyor', { name }) : t('{name} ölçeği çıkarılamadı: nesnelerde yok ya da tek ölçekleri bu', { name }), !n && !on);
  refresh();
  return n;
}
// AutoCAD: AIOBJECTSCALEADD / AIOBJECTSCALEREMOVE geçerli ölçeği diyalog açmadan ekler / çıkarır
registerAction('objscaleadd', (ed) => { changeObjectScale(ed.doc, [...ed.sel], cfgOf(ed.doc).cur, true); }, { needsSel: true });
registerAction('objscalerem', (ed) => { changeObjectScale(ed.doc, [...ed.sel], cfgOf(ed.doc).cur, false); }, { needsSel: true });
registerCommand(['AIOBJECTSCALEADD'], 'objscaleadd');
registerCommand(['AIOBJECTSCALEREMOVE'], 'objscalerem');
// -OBJECTSCALE: komut satırından (betik, menü makrosu)
registerTool('objectscalecl', (ed) => {
  const ids = [...ed.sel], doc = ed.doc;
  let mode = null; // null: seçenek istemi · true: ekle · false: sil
  const tv = {
    prompt: '', get spaces() { return mode != null; },
    ask() {
      tv.prompt = mode == null ? t('NESNEÖLÇEK — seçenek girin [Ekle/Sil/?] <Ekle>:') : mode ? t('NESNEÖLÇEK — eklenecek ölçeğin adını girin veya [?] <{v}>:', { v: cfgOf(doc).cur }) : t('NESNEÖLÇEK — silinecek ölçeğin adını girin veya [?] <{v}>:', { v: cfgOf(doc).cur });
      ed.setPrompt(tv.prompt);
    },
    list() {
      const own = [...new Set(ids.flatMap((id) => doc.items.get(id)?.e?._anno?.scales || []))];
      say(mode === true ? t('Çizimin ölçekleri: {v}', { v: scaleListOf(doc).map((s) => s.name).join(', ') }) : t('Seçili nesnelerin ölçekleri: {v}', { v: own.join(', ') || '—' }));
    },
    onValue(s) {
      const v = s.trim(), u = v.toLocaleUpperCase('tr');
      if (!v) return false;
      if (v === '?') { tv.list(); return true; }
      if (mode == null) {
        if (/^(E|EKLE|A|ADD)$/.test(u)) mode = true;
        else if (/^(S|S[İI]L|D|DELETE)$/.test(u)) mode = false;
        else return false;
        tv.ask(); return true;
      }
      const nm = scaleNameOf(doc, v);
      if (!nm) { say(t('Geçersiz ölçek: {name}', { name: v }), true); return true; }
      tv.done(nm); return true;
    },
    done(nm) { ed.finishTool(); changeObjectScale(doc, ids, nm, mode); },
    finish() { if (mode == null) { mode = true; tv.ask(); } else tv.done(cfgOf(doc).cur); },
  };
  tv.ask();
  return tv;
}, { needsSel: true });
registerCommand(['-OBJECTSCALE', '-NESNEOLCEK', '-NESNEÖLÇEK'], 'objectscalecl');

// ================================================================ ANNOUPDATE
registerAction('annoupdate', (ed) => {
  const doc = ed.doc;
  const ids = ed.sel?.size ? [...ed.sel] : null;
  const ch = planAnnoUpdate(doc, ids);
  if (ch.length) doc.commit(t('Ek açıklama güncelle'), ch);
  say(ch.length ? t('{chCount} ek açıklamalı nesne geçerli ölçeğe ({v}) göre güncellendi', { chCount: ch.length, v: cfgOf(doc).cur }) : t('Güncellenecek ek açıklamalı nesne yok'));
  refresh();
});
registerCommand(['ANNOUPDATE', 'EKGUNCELLE', 'EKGÜNCELLE'], 'annoupdate');

// ================================================================ ANNORESET
/** Seçili nesnelerin ölçek başına ayrı konumlarını kaldırır; değişen sayı */
export function resetPositions(doc, ids) {
  const target = ids.filter((id) => { const e = doc.items.get(id)?.e; return isAnno(e) && hasOwnPositions(e); });
  if (target.length) doc.modifyIds(t('Ek açıklama konumlarını sıfırla'), target, (e) => { resetReps(e); });
  return target.length;
}
registerAction('annoreset', (ed) => {
  const n = resetPositions(ed.doc, [...(ed.sel || [])]);
  say(n ? t('{n} nesnenin bütün ölçek temsilleri geçerli konuma getirildi', { n }) : t('Seçimde ölçek başına ayrı konumu olan nesne yok'));
  refresh();
}, { needsSel: true });
registerCommand(['ANNORESET', 'EKSIFIRLA'], 'annoreset');

// ================================================================ yazı istemi: kâğıt yüksekliği
export function wrapAskText(H) {
  const app = H.app;
  if (!app || typeof app.askText !== 'function' || app.askText.__anno) return;
  const orig = app.askText;
  const wrapped = async (o = {}) => {
    const ed = H.editor, doc = md();
    const tool = ed?.tool?.name;
    const noteOk = tool !== 'note' || !!getSysvar('NOTEMLEADER', 1); // NOT aracı yalnız yerel MLEADER kurarken (eski polyline notu model boyutlu)
    if (!doc || !cfgOf(doc).newAnno || !ASK_PAPER_TOOLS.has(tool) || !noteOk || ed?.doc?.isPaper) return orig(o);
    const c = cfgOf(doc);
    const prevH = app.textHeight;
    const res = await orig({ ...o, title: t('{v} — ek açıklamalı (Yükseklik = kâğıt yüksekliği, mm · ölçek {cur})', { v: o.title || t('Yazı'), cur: c.cur }), height: c.textH });
    if (res && res.text) {
      cfgRef(doc).textH = res.height > 0 ? res.height : c.textH;
      pending.paper = true; pending.tool = tool; pending.restoreH = prevH;
    }
    return res;
  };
  wrapped.__anno = true;
  app.askText = wrapped;
}

// ================================================================ durum çubuğu
let stEls = null;
function updateStatus() {
  if (!stEls) return;
  const doc = md();
  if (!doc) return;
  const c = cfgOf(doc);
  const list = scaleListOf(doc).map((s) => s.name);
  if (!list.includes(c.cur)) list.push(c.cur);
  const { h } = getHost();
  stEls.sel.replaceChildren(...list.map((nm) => h('option', { value: nm, selected: nm === c.cur }, nm)), h('option', { value: '__dlg' }, t('Ayarlar…')));
  stEls.sel.value = c.cur;
  stEls.sel.title = t('Ek açıklama ölçeği (CANNOSCALE): {cur}', { cur: c.cur });
  stEls.vis.classList.toggle('on', !!allVisOf(doc, activeLayout()));
  stEls.auto.classList.toggle('on', !!c.auto);
}
function initStatus(H) {
  if (typeof document === 'undefined') return;
  let tries = 0;
  const go = () => {
    const anchor = document.getElementById('stSel');
    if (!anchor || !H.modelDoc) { if (++tries < 400) setTimeout(go, 25); return; }
    if (document.getElementById('stAnno')) return;
    if (!document.getElementById('annoscale-style')) {
      const st = document.createElement('style');
      st.id = 'annoscale-style';
      st.textContent = `.status .st-anno { display: inline-flex; gap: 4px; align-items: center; }
.status .st-anno select { font: inherit; background: transparent; color: var(--fg); border: 1px solid var(--line, #3a4352); border-radius: 3px; padding: 0 2px; max-width: 110px; }
.status .st-anno button { font: inherit; font-size: 11px; background: none; border: 0; color: var(--muted); cursor: pointer; padding: 0 3px; }
.status .st-anno button.on { color: var(--link); font-weight: 600; }`;
      document.head.append(st);
    }
    const { h } = H;
    const sel = h('select', { onchange: () => { const v = sel.value; if (v === '__dlg') { updateStatus(); annoScaleDialog(H); return; } applyCannoscale(v); } });
    const vis = h('button', { type: 'button', title: t('ANNOALLVISIBLE: açık → tüm ek açıklamalı nesneler görünür; kapalı → yalnız geçerli ölçeği destekleyenler'), onclick: () => { const d = md(); if (!d) return; const L = activeLayout(); setAllVis(d, L, !allVisOf(d, L)); d.emit('change'); say(`ANNOALLVISIBLE = ${allVisOf(d, L)}`); refresh(); } }, tc('durum', 'GÖR'));
    const auto = h('button', { type: 'button', title: t('ANNOAUTOSCALE: açık → ölçek değişince yeni ölçek ek açıklamalı nesnelere eklenir'), onclick: () => { const d = md(); if (!d) return; cfgRef(d).auto = cfgOf(d).auto ? 0 : 1; d.dirty = true; say(`ANNOAUTOSCALE = ${cfgOf(d).auto}`); refresh(); } }, tc('durum', 'OTO'));
    const wrap = h('span', { id: 'stAnno', class: 'st-anno', title: t('Ek açıklama ölçeği') }, h('span', {}, tc('durum', 'Ö.Ö.')), sel, vis, auto);
    anchor.after(wrap);
    stEls = { sel, vis, auto };
    onActiveDoc((k) => { if (k === 'load' || k === 'change') updateStatus(); }, H);
    updateStatus();
  };
  setTimeout(go, 0);
}

// ================================================================ özellikler paneli
registerPropsSection(({ doc, ids, ents, h, refresh: re }) => {
  updateStatus(); // model ↔ pafta geçişi: GÖR düğmesi etkin alanın ANNOALLVISIBLE'ını gösterir
  if (doc?.isPaper) return null;
  const sec = (rows) => { const g = h('div', { class: 'prop-grid' }); for (const [l, el] of rows) g.append(h('label', {}, l), el); return h('div', {}, h('div', { class: 'section-title' }, t('Ek açıklama')), g); };
  const ro = (tv) => h('div', { class: 'ro' }, tv);
  if (!ids.length) {
    const c = cfgOf(doc);
    const list = scaleListOf(doc).map((s) => s.name);
    if (!list.includes(c.cur)) list.push(c.cur);
    const sel = h('select', { onchange: () => { applyCannoscale(sel.value); re(); } }, ...list.map((nm) => h('option', { value: nm, selected: nm === c.cur }, nm)));
    const nw = h('input', { type: 'checkbox', checked: !!c.newAnno, style: 'width:auto', onchange: (ev) => { cfgRef(doc).newAnno = ev.target.checked ? 1 : 0; doc.dirty = true; } });
    return sec([[t('Ek açıklama ölçeği'), sel], [t('Yeni yazı/ölçü ek açıklamalı'), nw]]);
  }
  const cap = ents.filter((e) => annoCapable(doc, e));
  if (!cap.length) return null;
  const an = cap.filter((e) => isAnno(e));
  const rows = [];
  const toggle = h('input', { type: 'checkbox', checked: an.length === cap.length, style: 'width:auto', onchange: (ev) => { setAnnotative(doc, ids, ev.target.checked); re(); refresh(); } });
  toggle.indeterminate = an.length > 0 && an.length < cap.length;
  rows.push([t('Ek açıklamalı'), h('div', { class: 'row', style: 'align-items:center;gap:6px' }, toggle, h('span', {}, an.length === cap.length ? t('Evet') : an.length ? t('Karışık') : t('Hayır')))]);
  if (an.length) {
    const c = cfgOf(doc);
    const cur = curN(doc);
    if (an.length === 1) {
      const e = an[0];
      const ph = paperHeight(e), sc = 's' in e._anno.paper; // blok ve tarama: ölçek
      rows.push([sc ? t('Kâğıt ölçeği') : t('Kâğıt yüksekliği (mm)'), h('input', { type: 'number', step: 'any', min: '0', value: String(+ph.toFixed(6)), onchange: (ev) => { const v = +ev.target.value; if (v > 0) { const id = ids.find((i) => doc.items.get(i)?.e === e) ?? ids[0]; doc.modifyIds(t('Kâğıt yüksekliği'), [id], (x) => setPaperHeight(x, v, curK(doc), doc.blocks)); } re(); } })]);
      rows.push([sc ? t('Model ölçeği') : t('Model yüksekliği'), ro(fmtNum(ph * e._anno.k))]);
    }
    const all = [...new Set(an.flatMap((e) => e._anno.scales || []))];
    rows.push([t('Ölçekler'), h('div', { class: 'row', style: 'align-items:center;gap:6px;flex-wrap:wrap' }, ro(all.join(', ') || '—'),
      h('button', { class: 'btn small', type: 'button', onclick: () => objectScaleDialog(getHost(), ids) }, t('Düzenle…')))]);
    const own = an.filter((e) => hasOwnPositions(e)).length;
    if (own) rows.push([t('Ölçek konumları'), h('button', { class: 'btn small', type: 'button', title: 'ANNORESET', onclick: () => { resetPositions(doc, ids); re(); refresh(); } }, t('Sıfırla'))]);
    const unsup = an.filter((e) => !supportsN(doc, e, cur)).length;
    if (unsup) rows.push([t('Uyarı'), ro(t('{unsup} nesne geçerli ölçeği ({cur}) desteklemiyor', { unsup, cur: c.cur }))]);
  }
  return sec(rows);
});

// ================================================================ kurulum
registerInit((H) => {
  // XDATA geri yüklemesinden (dxfcompat) sonra çalışsın diye burada kaydedilir
  registerLoadHook((db, doc) => { afterDxfLoad(doc); });
  wrapAskText(H);
  initStatus(H);
});

export { DEFAULT_CFG, nOfName };
