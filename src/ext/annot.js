// İlişkisel ölçü (DIMASSOC / DIMREASSOCIATE / DIMDISASSOCIATE) ve yerel MLEADER (MLEADER, MLEADERSTYLE, MLEADEREDIT,
// DEVREBALON) arayüzü. Saf mantık: src/dimassoc.js, src/mleader.js · belge: docs/features/annot.md
// Kalıcılık: ölçü ilişkisi ve MLEADER verisi nesnede (.vcad) ve VOLTCAD XDATA'sında (DXF); MLEADER stilleri .vcad docExt.mleader
// (registerNativeHook) ve isteğe bağlı yerel DXF yazımında MLEADERSTYLE nesneleri.
import './dxfcompat.js';
import {
  registerCommand, registerTool, registerAction, registerMenuItem, registerSysvar, getSysvar, setSysvar, registerXdataField,
  registerInit, registerTxHook, registerNativeHook, registerExploder, registerDxfFinalizer, registerDxfHeaderHook, registerLoadHook,
  registerCommitHook, registerNoteBuilder, registerMLeaderWriter, getHost,
} from '../ext-api.js';
import {
  dimAssocAfterCommit, reassociateIds, disassociateIds, brokenMarks, dimSlots, isAssocCapable, assocSummary, DASSOC_XKEYS,
  dassocXdataPart, dassocXdataSet, ANNOT_PACK,
} from '../dimassoc.js';
import {
  buildMLeader, layoutMLeader, isNativeML, explodeMLeader, writeMLeaderDxf, mleaderFinalize, mlXdataPart, mlXdataSet, ML_XKEYS, styleTable,
  getStyle, normalizeStyle, serializeStyles, loadStyles, ensureBalloonBlock, sectionText, addLeader, removeLeaderNear, styleSizes,
  cleanStyleName, BALLOON_BLOCK, BUILTIN_STYLES,
} from '../mleader.js';
import { nativizeMLeader, canNativize, importStyles, isMLeader } from '../mleader.js';
import { mleaderStyleDialog, editMLeaderText, blockTags } from './mleaderui.js';
import { nativizeDim } from '../dim/nativize.js';
import { currentStyleRec, currentTextStyle, findTextStyle } from '../text/curstyle.js';
import { registerPack, getPack } from '../rules.js';
import { getAttr } from '../electrical.js';
import { sysvarTool } from './gaptol.js';
import { t } from '../i18n.js';

const msg = (s, err = false) => getHost()?.app?.message?.(s, err);
const clone = (o) => (o == null ? o : structuredClone(o));

// ================================================================ sistem değişkenleri
const intIn = (a, b) => (v) => { const x = Math.round(+String(v).replace(',', '.')); if (!(x >= a && x <= b)) throw new Error(t('{a}–{b} arası tam sayı girin', { a, b })); return x; };
const SV = [
  ['DIMASSOC', 'int', 2, t('Ölçü ilişkisi: 2 ilişkisel, 1 ilişkisiz, 0 patlatılmış'), intIn(0, 2), 'drawing'],
  ['MLEADERDXF', 'int', 1, t('MLEADER DXF yazımı: 1 yerel MULTILEADER (varsayılan, AutoCAD gibi), 0 LEADER + MTEXT / INSERT (eski programlarla uyumlu)'), intIn(0, 1), 'registry'], // u2-1-ole: varsayılan 1
  ['NOTEMLEADER', 'int', 1, t('NOT / QLEADER aracı: 1 yerel MLEADER kurar, 0 polyline + ok + yazı (eski)'), intIn(0, 1), 'registry'],
  ['CMLEADERSTYLE', 'string', 'Standard', t('Geçerli MLEADER stili'), (v) => cleanStyleName(v) || 'Standard', 'drawing'],
];
for (const [name, type, init, desc, normalize, scope] of SV) {
  registerSysvar(name, { init, type, desc, normalize, scope });
  registerCommand([name], 'sv_' + name.toLowerCase());
  registerTool('sv_' + name.toLowerCase(), (ed) => sysvarTool(ed, name));
}
registerDxfHeaderHook(() => [['$DIMASSOC', [[280, String(getSysvar('DIMASSOC', 2))]]]]);

// ================================================================ geri alma adımı kancası (ilişkisel ölçü)
registerTxHook({
  after: (doc, changes) => dimAssocAfterCommit(doc, changes, {
    mode: getSysvar('DIMASSOC', 2),
    onBroken: (n) => msg(t('{n} ilişkisel ölçü kopuk (bağlı nesne silindi ya da çözülemedi) — DIMREASSOCIATE ile yeniden bağlayın', { n }), true),
  }),
});

// ================================================================ DXF ve .vcad
DASSOC_XKEYS.forEach((key, k) => registerXdataField({ key, label: t('İlişkisel ölçü'), get: (e) => dassocXdataPart(e, k), set: (e, v) => { const nat = e._native; dassocXdataSet(e, k, v); if (e._native !== nat) e.__annotBuild = 1; } }));
ML_XKEYS.forEach((key, k) => registerXdataField({ key, label: t('Yerel MLEADER'), get: (e) => mlXdataPart(e, k), set: (e, v) => { if (mlXdataSet(e, v, k)) e.__annotBuild = 1; } }));
// u2-1-ole-fix: DWG R2000 yazıcısı MULTILEADER desteklemez → DWG yolu mleaderNative: false ile patlatılmış biçimi (LEADER + MTEXT) zorlar
registerMLeaderWriter((e, owner, w) => writeMLeaderDxf(e, owner, w, { native: w.opts?.mleaderNative ?? (getSysvar('MLEADERDXF', 1) === 1) }));
registerDxfFinalizer((w) => mleaderFinalize(w));
registerNativeHook({ key: 'mleader', save: (doc) => serializeStyles(doc), load: (doc, data) => { loadStyles(doc, data); afterLoad(doc); } });
// dosyadan gelen stillerin özgün değerleri: .vcad'den sonra da DXF kaydı hangi stilin düzenlendiğini bilir (mleader.js editedStyles)
registerNativeHook({ key: 'mleadersrc', save: (doc) => (Object.keys(doc._mlSrc || {}).length ? doc._mlSrc : undefined), load: (doc, v) => { doc._mlSrc = v && typeof v === 'object' ? { ...v } : null; } });
registerExploder('MULTILEADER', (doc, e) => { const x = isNativeML(e) ? e : canNativize(e) ? clone(e) : null; return x && nativizeMLeader(x) ? explodeMLeader(x) : null; });
registerExploder('MLEADER', (doc, e) => { const x = isNativeML(e) ? e : canNativize(e) ? clone(e) : null; return x && nativizeMLeader(x) ? explodeMLeader(x) : null; });

registerLoadHook((db, doc) => {
  const restore = (e) => {
    const dim = nativizeDim(doc, e);
    delete e.__dassocNative;
    return dim || e;
  };
  for (const it of doc.items.values()) if (it.e?.__dassocNative && !it.e.__dimx) {
    it.e = restore(it.e);
    doc._build?.(it);
  }
  for (const L of doc.layouts || []) (L.entities || []).forEach((e, i) => {
    if (e?.__dassocNative && !e.__dimx) L.entities[i] = restore(e);
  });
});

/** Yüklemeden sonra: XDATA'dan geri kurulan nesneler yeniden çizilir, balon bloğu sağlanır */
export function afterLoad(doc) {
  if (!doc?.items) return 0;
  markCache.delete(doc); // yeni dosya: kopuk işaretleri yeniden hesaplanır
  let n = 0;
  for (const it of doc.items.values()) {
    const e = it.e;
    if (!e) continue;
    const ml = isNativeML(e) && e._ml.kind === 'block';
    if (ml && e._ml.block === BALLOON_BLOCK) ensureBalloonBlock(doc);
    if (!e.__annotBuild && !(ml && !e._ml.ins)) continue;
    delete e.__annotBuild;
    if (isNativeML(e)) layoutMLeader(e, doc.blocks);
    doc._build?.(it);
    n++;
  }
  // paftalar (kâğıt alanı nesneleri öğe değil, düz liste): yalnız türetilmiş alanlar ve işaret
  for (const L of doc.layouts || []) for (const e of L.entities || []) {
    if (!e?.__annotBuild) continue;
    delete e.__annotBuild;
    if (isNativeML(e)) { if (e._ml.block === BALLOON_BLOCK) ensureBalloonBlock(doc); layoutMLeader(e, doc.blocks); }
  }
  return n;
}

// ================================================================ kural paketi
try { if (!getPack(ANNOT_PACK.id)) registerPack(ANNOT_PACK); } catch (err) { console.warn('Ölçü kural paketi', err); }

// ================================================================ yardımcılar
/** Ekran kaplamasında çoklu çizgi */
function strokePts(ctx, r, pts, close = false) {
  if (pts.length < 2) return;
  ctx.beginPath();
  pts.forEach((p, i) => { const [x, y] = r.toScreen(p[0], p[1]); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
  if (close) ctx.closePath();
  ctx.stroke();
}
function crossMark(ctx, r, p, s = 7, color = '#ff8c00') {
  const [x, y] = r.toScreen(p[0], p[1]);
  ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(x, y, s, 0, Math.PI * 2); ctx.moveTo(x - s * 0.7, y - s * 0.7); ctx.lineTo(x + s * 0.7, y + s * 0.7); ctx.moveTo(x - s * 0.7, y + s * 0.7); ctx.lineTo(x + s * 0.7, y - s * 0.7); ctx.stroke();
  ctx.restore();
}
const selDims = (ed) => [...ed.sel].filter((id) => ed.doc.items.get(id)?.e?.type === 'DIMENSION');

// ================================================================ DIMREASSOCIATE
registerCommand(['DIMREASSOCIATE', 'DRE', 'OLCUBAGLA', 'ÖLÇÜBAĞLA', 'OLCUILISKILENDIR'], 'dimreassoc');
registerTool('dimreassoc', (ed) => {
  const ids = selDims(ed).filter((id) => isAssocCapable(ed.doc.items.get(id).e));
  const skipped = selDims(ed).length - ids.length;
  const queue = [];
  for (const id of ids) dimSlots(ed.doc.items.get(id).e).forEach((sl, i) => queue.push({ id, i, sl }));
  const picks = new Map(ids.map((id) => [id, dimSlots(ed.doc.items.get(id).e).map(() => 'skip')]));
  let k = 0;
  const tv = {
    prompt: '',
    refresh() {
      const q = queue[k];
      tv.prompt = t('ÖLÇÜYÜ İLİŞKİLENDİR ({v}/{idsCount}) — {label} için nokta seçin <atla> · O=otomatik (kalan tüm noktalar şimdiki yerinde)', { v: ids.indexOf(q.id) + 1, idsCount: ids.length, label: q.sl.label });
      ed.setPrompt(tv.prompt);
    },
    cur() { const q = queue[k]; const e = ed.doc.items.get(q?.id)?.e; const p = e?.[q.sl.key]; return p ? [p.x, p.y] : null; },
    next() { k++; if (k >= queue.length) tv.done(); else tv.refresh(); },
    done() {
      const tol = ed.tol(8);
      const r = reassociateIds(ed.doc, ids, { picks, tol });
      if (r.changes.length) ed.doc.commit(t('{length} ölçü ilişkilendirildi', { length: r.changes.length }), r.changes);
      ed.finishTool(t('{linked} nokta bağlandı{v}{v2}', { linked: r.linked, v: r.failed ? t(', {failed} nokta için nesne bulunamadı', { failed: r.failed }) : '', v2: skipped ? t(' ({skipped} ölçü desteklenmiyor)', { skipped }) : '' }));
    },
    onValue(s) {
      const v = s.trim().toUpperCase();
      if (v === 'O' || v === 'OTOMATIK' || v === 'OTOMATİK' || v === 'A' || v === 'AUTO') {
        for (; k < queue.length; k++) picks.get(queue[k].id)[queue[k].i] = undefined; // şimdiki nokta
        tv.done();
        return true;
      }
      return false;
    },
    onPoint(p) { const q = queue[k]; picks.get(q.id)[q.i] = [p[0], p[1]]; tv.next(); },
    finish() { tv.next(); }, // Enter: bu noktayı atla
    preview(ctx, r) { const p = tv.cur(); if (p) crossMark(ctx, r, p, 8, '#ffb020'); },
  };
  if (!queue.length) {
    setTimeout(() => ed.finishTool(skipped ? t('Seçimde ilişkilendirilebilir ölçü yok (yalnız VoltCAD doğrusal, hizalı, yarıçap, çap, açı ve koordinat ölçüleri)') : t('Ölçü seçilmedi')), 0);
    tv.prompt = t('ÖLÇÜYÜ İLİŞKİLENDİR');
    return tv;
  }
  tv.refresh();
  return tv;
}, { needsSel: true });

registerCommand(['DIMDISASSOCIATE', 'DDA', 'OLCUCOZ', 'ÖLÇÜÇÖZ', 'OLCUILISKIKALDIR'], 'dimdisassoc');
registerAction('dimdisassoc', (ed) => {
  const changes = disassociateIds(ed.doc, selDims(ed));
  if (!changes.length) { msg(t('Seçimde ilişkili ölçü yok')); return; }
  ed.doc.commit(t('{changesCount} ölçünün ilişkisi kaldırıldı', { changesCount: changes.length }), changes);
  msg(t('{changesCount} ölçünün ilişkisi kaldırıldı', { changesCount: changes.length }));
}, { needsSel: true });

registerCommand(['DIMASSOCLIST', 'OLCUILISKI', 'ÖLÇÜİLİŞKİ'], 'dimassoclist');
registerAction('dimassoclist', (ed) => {
  const ids = selDims(ed);
  const src = ids.length ? ids : [...ed.doc.items.keys()].filter((id) => ed.doc.items.get(id).e?.type === 'DIMENSION');
  let assoc = 0, broken = 0, free = 0;
  const lines = [];
  for (const id of src) {
    const e = ed.doc.items.get(id).e;
    const s = assocSummary(e);
    if (!e._dassoc) free++; else if (/KOPUK/.test(s)) broken++; else assoc++;
    if (ids.length && lines.length < 40) lines.push(s);
  }
  const head = t('{srcCount} ölçü: {assoc} ilişkili, {broken} kopuk, {free} ilişkisiz', { srcCount: src.length, assoc, broken, free });
  const H = getHost();
  if (ids.length && H?.app?.showText) H.app.showText(t('Ölçü ilişkileri'), [head, '', ...lines].join('\n')); else msg(head);
});

// ---------------------------------------------------------------- kopuk işaretleri (turuncu)
// Önbellek anahtarı sayılara ek olarak geri alma yığınlarının kimliğini de içerir: main.js her dosya için aynı CadDocument'i
// kullanır, load()/loadNative() commit yapmaz ama yığınları yeni dizilerle değiştirir (önceki dosyanın işaretleri kalmaz).
const markCache = new WeakMap();
export function marksOf(doc) {
  const c = markCache.get(doc);
  const key = `${doc.items.size}|${doc.undoStack?.length}|${doc.redoStack?.length}`;
  if (c && c.key === key && c.us === doc.undoStack && c.rs === doc.redoStack) return c.marks;
  const marks = brokenMarks(doc);
  markCache.set(doc, { key, us: doc.undoStack, rs: doc.redoStack, marks });
  return marks;
}
registerCommitHook(({ doc }) => { markCache.delete(doc); });

// ================================================================ MLEADER
const curStyle = (doc) => getStyle(doc, getSysvar('CMLEADERSTYLE', 'Standard'));
const h0 = (ed) => ed.app?.textHeight || ed.defaultTextHeight();

/** Devre bilgisi: uçtaki sembolün PANO/DEVRE özniteliği ya da güzergâhın devre anahtarı; kesit proje cetvelinden */
export function circuitAt(ed, p) {
  const id = ed.hitTest(p[0], p[1], ed.tol(8));
  const e = id != null ? ed.doc.items.get(id)?.e : null;
  let pano = null, devre = null;
  if (e?.type === 'INSERT') { pano = getAttr(e, 'PANO'); devre = getAttr(e, 'DEVRE'); }
  if ((!pano || !devre) && typeof e?._circuit === 'string' && e._circuit.includes('/')) { const i = e._circuit.lastIndexOf('/'); pano = e._circuit.slice(0, i); devre = e._circuit.slice(i + 1); }
  const P = getHost()?.project?.();
  const pn = pano ? (P?.list || []).find((x) => x?.name === pano) : null;
  const row = pn ? (pn.circuits || []).find((c) => String(c.no) === String(devre)) : null;
  return { pano: pano || '', devre: devre || '', kesit: sectionText(row) };
}

/**
 * MLEADER / DEVREBALON aracı. Akış: ok ucu → (ara köşeler) iniş noktası → ek ok uçları (Enter: içerik) → yazı ya da balon değerleri.
 * @param {'auto'|'balloon'} mode balloon: stil yoksa DEVREBALON
 */
function mleaderTool(ed, mode = 'auto') {
  const doc = ed.doc;
  let st = mode === 'balloon' ? (curStyle(doc).kind === 'block' ? curStyle(doc) : getStyle(doc, 'DEVREBALON')) : curStyle(doc);
  const name = mode === 'balloon' ? 'DEVRE BALONU' : 'MLEADER';
  const textStyle = (s = st) => { const n = s.tstyle ? findTextStyle(doc, s.tstyle) || 'Standard' : currentTextStyle(doc); return { name: n, widthFactor: doc.textStyles?.get(n.toUpperCase())?.widthFactor }; };
  const tags = () => blockTags(doc, st), custom = () => st.kind === 'block' && st.block && st.block !== BALLOON_BLOCK;
  const tv = {
    phase: 'tip', pts: [], leaders: [], landing: null, info: null, vals: {}, first: 'tip', maxPts: st.maxPts, ltype: st.ltype, ti: 0,
    prompt: '',
    base: () => (tv.phase === 'land' ? tv.pts[0] : tv.landing) || null,
    refresh() {
      const sname = t('stil {name}', { name: st.name });
      tv.prompt = tv.phase === 'tip' ? t('{name} ({sname}) — Ok ucu noktası · İ=iniş önce · Y=içerik önce · N=nokta sayısı · T=kılavuz türü · ST=stil', { name, sname })
        : tv.phase === 'npts' ? t('Kılavuzdaki en çok nokta sayısı (0: sınırsız) <{n}>:', { n: tv.maxPts })
        : tv.phase === 'ltype' ? t('Kılavuz türü [Düz(D)/Eğri(E)/Yok(Y)] <{v}>:', { v: [t('Yok'), t('Düz'), t('Eğri')][tv.ltype] })
        : tv.phase === 'land0' ? t('{name} — İniş (kırılma) noktası · O=ok ucu önce', { name })
        : tv.phase === 'land' && tv.maxPts !== 2 ? t('{name} — Sonraki nokta <Enter: son nokta iniştir>', { name })
        : tv.phase === 'att' ? t('{tag} <{v}>:', { tag: tags()[tv.ti]?.prompt || tags()[tv.ti]?.tag, v: tv.vals[tags()[tv.ti]?.tag] || '' })
        : tv.phase === 'land' ? t('{name} — İniş (kırılma) noktası', { name })
          : tv.phase === 'more' ? t('{name} — Ek ok ucu (çoklu kılavuz) <Enter: {v}>', { name, v: st.kind === 'block' ? t('balon değerleri') : t('yazı') })
            : tv.phase === 'devre' ? t('Devre no <{DEVRE}>:', { DEVRE: tv.vals.DEVRE || '' })
              : tv.phase === 'kesit' ? t('Kesit <{KESIT}>:', { KESIT: tv.vals.KESIT || '' })
                : tv.phase === 'style' ? t('Stil adı <{name}> ({v}):', { name: st.name, v: Object.keys(styleTable(doc)).join(', ') }) : name;
      ed.setPrompt(tv.prompt);
    },
    onValue(s) {
      const v = s.trim();
      if (tv.phase === 'style') {
        const n = cleanStyleName(v);
        const tab = styleTable(doc);
        const hit = Object.keys(tab).find((k) => k.toUpperCase() === n.toUpperCase());
        if (!hit) { msg(t('Stil yok: {v}', { v }), true); return true; }
        st = tab[hit]; tv.maxPts = st.maxPts; tv.ltype = st.ltype; setSysvar('CMLEADERSTYLE', hit); tv.phase = 'tip'; tv.refresh(); return true;
      }
      if (tv.phase === 'devre') { tv.vals.DEVRE = v; tv.phase = 'kesit'; tv.refresh(); return true; }
      if (tv.phase === 'kesit') { tv.vals.KESIT = v; tv.make(); return true; }
      if (tv.phase === 'npts') { const n = Math.round(+v); if (!(n === 0 || (n >= 2 && n <= 99))) { msg(t('0 ya da 2–99 arası tam sayı girin'), true); return true; } tv.maxPts = n; tv.phase = 'tip'; tv.refresh(); return true; }
      if (tv.phase === 'ltype') { const k = { D: 1, S: 1, E: 2, P: 2, Y: 0, N: 0 }[v.toUpperCase()[0]]; if (k === undefined) return false; tv.ltype = k; tv.phase = 'tip'; tv.refresh(); return true; }
      if (tv.phase === 'att') { tv.vals[tags()[tv.ti].tag] = v; tv.nextAtt(); return true; }
      if (tv.phase === 'land0' && /^(O|H)$/i.test(v)) { tv.first = 'tip'; tv.phase = 'tip'; tv.refresh(); return true; }
      if (tv.phase === 'tip' && !tv.landing) {
        if (/^[İIL]$/i.test(v)) { tv.first = 'land'; tv.phase = 'land0'; tv.refresh(); return true; }
        if (/^[YC]$/i.test(v)) { if (st.kind === 'block') { msg(t('İçerik önce yalnız yazı içerikli stilde kullanılır'), true); return true; } tv.first = 'land'; tv.phase = 'text'; tv.askText().then((ok) => { if (!ok) { ed.finishTool(); return; } tv.phase = 'land0'; tv.refresh(); }); return true; }
        if (/^N$/i.test(v)) { tv.phase = 'npts'; tv.refresh(); return true; }
        if (/^T$/i.test(v)) { tv.phase = 'ltype'; tv.refresh(); return true; }
      }
      if (tv.phase === 'tip' && /^(ST|S|STIL|STİL|STYLE)$/i.test(v)) { tv.phase = 'style'; tv.refresh(); return true; }
      return false;
    },
    onPoint(p) {
      if (tv.phase === 'land0') { tv.landing = p; tv.phase = 'tip'; tv.refresh(); return; }
      if (tv.phase === 'tip' && tv.landing) { // iniş önce: tek tıkla kılavuz biter
        tv.leaders = [[p]]; if (st.kind === 'block' && !tv.info) tv.info = circuitAt(ed, p);
        tv.phase = 'more'; tv.refresh(); return;
      }
      if (tv.phase === 'tip') {
        tv.pts = [p];
        if (st.kind === 'block' && !tv.info) tv.info = circuitAt(ed, p);
        tv.phase = 'land'; tv.refresh(); return;
      }
      if (tv.phase === 'land' && (tv.maxPts === 0 || tv.pts.length + 1 < tv.maxPts)) { tv.pts.push(p); tv.refresh(); return; }
      if (tv.phase === 'land') { tv.landing = p; tv.leaders = [tv.pts.slice()]; tv.phase = 'more'; tv.refresh(); return; }
      if (tv.phase === 'more') { tv.leaders.push([p]); return; }
    },
    nextAtt() { tv.ti++; if (tv.ti >= tags().length) tv.make(); else tv.refresh(); },
    async askText() {
      const h = styleSizes(st, h0(ed)).h, ts = textStyle(), at = tv.landing || tv.pts[0];
      const res = await editMLeaderText(getHost(), { ed, title: t('Çok kılavuzlu not'), text: '', height: h, style: ts?.name || 'Standard', mask: st.mask, at });
      if (!res || !res.text) return false;
      tv.text = res.text; tv.height = res.height; tv.look = res;
      return true;
    },
    async finish() {
      if (tv.phase === 'npts' || tv.phase === 'ltype') { tv.phase = 'tip'; tv.refresh(); return; }
      if (tv.phase === 'att') { tv.nextAtt(); return; }
      if (tv.phase === 'land0' || tv.phase === 'text') { ed.finishTool(); return; }
      if (tv.phase === 'land' && tv.pts.length > 1) { tv.landing = tv.pts.pop(); tv.leaders = [tv.pts.slice()]; tv.phase = 'more'; tv.refresh(); return; }
      if (tv.phase === 'tip' || tv.phase === 'style') { ed.finishTool(); return; }
      if (tv.phase === 'land') { ed.finishTool(); return; }
      if (tv.phase === 'more') {
        if (custom()) { tv.vals = Object.fromEntries(tags().map((a) => [a.tag, a.def])); if (!tags().length) { tv.make(); return; } tv.phase = 'att'; tv.refresh(); return; }
        if (st.kind === 'block') {
          tv.vals = { DEVRE: tv.info?.devre || '', KESIT: tv.info?.kesit || '' };
          tv.phase = 'devre'; tv.refresh(); return;
        }
        if (tv.text) { tv.make(); return; }
        tv.phase = 'text';
        if (!(await tv.askText())) { ed.finishTool(); return; }
        tv.make();
        return;
      }
      if (tv.phase === 'devre') { tv.phase = 'kesit'; tv.refresh(); return; }
      if (tv.phase === 'kesit') { tv.make(); return; }
      ed.finishTool();
    },
    make() {
      if (st.kind === 'block' && st.block === BALLOON_BLOCK) ensureBalloonBlock(doc);
      const style = { ...st, ltype: tv.ltype, ...(tv.height > 0 && st.kind !== 'block' ? { h: tv.height } : {}) }, L = tv.look;
      if (L?.style && L.style !== (textStyle()?.name || 'Standard')) style.tstyle = L.style;
      if (L) style.mask = !!L.mask;
      const e = buildMLeader({ leaders: tv.leaders, landing: tv.landing, text: tv.text, attrs: tv.vals, style, styleName: st.name, h0: h0(ed), textStyle: textStyle(style), props: ed.newEntityProps(), blocks: doc.blocks });
      doc.addEntities(st.kind === 'block' ? t('Devre balonu') : 'MLEADER', [e]);
      ed.finishTool(st.kind === 'block' ? (custom() ? t('MLEADER eklendi') : t('Devre balonu eklendi ({v} · {v2})', { v: tv.vals.DEVRE || '—', v2: tv.vals.KESIT || '—' })) : t('MLEADER eklendi'));
    },
    preview(ctx, r, c) {
      if (tv.phase === 'land') strokePts(ctx, r, [...tv.pts, c]);
      if (tv.phase === 'tip' && tv.landing) strokePts(ctx, r, [c, tv.landing]);
      if (tv.phase === 'more') {
        for (const L of tv.leaders) strokePts(ctx, r, [...L, tv.landing]);
        strokePts(ctx, r, [c, tv.landing]);
        const z = styleSizes(st, h0(ed)), d = tv.landing[0] >= (tv.leaders[0]?.at(-1)?.[0] ?? tv.landing[0]) ? 1 : -1;
        strokePts(ctx, r, [tv.landing, [tv.landing[0] + d * z.dogleg, tv.landing[1]]]);
      }
    },
  };
  tv.refresh();
  return tv;
}
registerCommand(['MLEADER', 'MLD', 'COKLUNOT', 'ÇOKLUNOT', 'KILAVUZNOT'], 'mleader');
registerTool('mleader', (ed) => mleaderTool(ed, 'auto'));
registerCommand(['DEVREBALON', 'BALON', 'CIRCUITBALLOON'], 'devrebalon');
registerTool('devrebalon', (ed) => mleaderTool(ed, 'balloon'));

// ---------------------------------------------------------------- MLEADEREDIT: kılavuz ekle / kaldır
registerCommand(['MLEADEREDIT', 'MLE', 'NOTDUZENLE', 'NOTDÜZENLE', 'AIMLEADEREDITADD'], 'mleaderedit');
registerTool('mleaderedit', (ed) => {
  const tv = {
    picking: () => tv.id == null,
    id: null, mode: 'add', prompt: '',
    refresh() {
      tv.prompt = tv.id == null ? t('MLEADEREDIT — MLEADER seçin') : tv.mode === 'add' ? t('MLEADEREDIT — Yeni ok ucu <bitir> · S=kılavuz kaldır') : t('MLEADEREDIT — Kaldırılacak kılavuzun ucunu seçin <bitir> · E=kılavuz ekle');
      ed.setPrompt(tv.prompt);
    },
    onValue(s) {
      const v = s.trim().toUpperCase();
      if (v === 'S' || v === 'R' || v === 'SIL' || v === 'SİL') { tv.mode = 'remove'; tv.refresh(); return true; }
      if (v === 'E' || v === 'A' || v === 'EKLE') { tv.mode = 'add'; tv.refresh(); return true; }
      return false;
    },
    onPoint(p) {
      if (tv.id == null) {
        const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => isNativeML(it?.e) || canNativize(it?.e));
        if (id == null) { msg(t('Düzenlenebilir MLEADER bulunamadı'), true); return; }
        tv.id = id; tv.refresh(); return;
      }
      const it = ed.doc.items.get(tv.id);
      if (!it) { tv.id = null; tv.refresh(); return; }
      const x = clone(it.e);
      nativizeMLeader(x);
      const ok = tv.mode === 'add' ? addLeader(x, [p], ed.doc.blocks) : removeLeaderNear(x, p, ed.doc.blocks);
      if (ok) ed.doc.commit(tv.mode === 'add' ? t('MLEADER: kılavuz ekle') : t('MLEADER: kılavuz kaldır'), [{ id: tv.id, before: clone(it.e), after: x }]);
      else msg(tv.mode === 'add' ? t('Kılavuz eklenemedi') : t('Son kılavuz kaldırılamaz'), true);
      tv.refresh();
    },
    finish() { ed.finishTool(); },
  };
  const pre = [...ed.sel].find((id) => { const e = ed.doc.items.get(id)?.e; return isNativeML(e) || canNativize(e); });
  if (pre != null) tv.id = pre;
  tv.refresh();
  return tv;
});

// ---------------------------------------------------------------- MLEADERSTYLE
registerCommand(['MLEADERSTYLE', 'MLS', 'NOTSTILI', 'NOTSTİLİ'], 'mleaderstyle');
registerAction('mleaderstyle', (ed) => mleaderStyleDialog(ed));
export { mleaderStyleDialog };
// ---------------------------------------------------------------- NOT aracı → yerel MLEADER
registerNoteBuilder((ed, { tip, elbow, text, height, props }) => {
  if (!getSysvar('NOTEMLEADER', 1)) return null;
  const st = { ...BUILTIN_STYLES.Standard, h: height };
  return [buildMLeader({ leaders: [[tip]], landing: elbow, text: String(text).split('\n').join('\\P'), style: st, styleName: 'Standard', h0: height, textStyle: ed?.doc ? { name: currentTextStyle(ed.doc), widthFactor: currentStyleRec(ed.doc)?.widthFactor } : null, props })];
});

// ================================================================ arayüz kurulumu
registerInit((H) => {
  // XDATA'dan geri kurulanlar: dxfcompat geri yüklemesinden SONRA çalışsın diye burada kaydedilir
  registerLoadHook((db, doc) => { try { importStyles(doc._model || doc, db?.mlstyles); } catch (err) { console.warn('MLEADERSTYLE', err); } afterLoad(doc); });
  const app = H.app;
  if (app) {
    // çift tık: yerel MLEADER yazısı / balon değerleri
    const prevEdit = app.editEntity;
    app.editEntity = async (id) => {
      const ed = H.editor, it = ed?.doc?.items.get(id);
      if (!isMLeader(it?.e) || !(isNativeML(it.e) || canNativize(it.e))) return prevEdit?.(id);
      const e = clone(it.e);
      nativizeMLeader(e);
      if (e._ml.kind === 'block') {
        const tags = e._ml.block === BALLOON_BLOCK ? ['DEVRE', 'KESIT'] : Object.keys(e._ml.attrs || {});
        if (!tags.length) return;
        const cur = tags.map((k) => e._ml.attrs?.[k] ?? '').join('\n');
        const res = await app.askText({ title: e._ml.block === BALLOON_BLOCK ? t('Devre balonu (1. satır devre no, 2. satır kesit)') : t('Blok öznitelikleri (satır satır): {tags}', { tags: tags.join(', ') }), text: cur, height: e.textHeight, rotation: 0 });
        if (!res) return;
        const v = res.text.split('\n');
        ed.doc.modifyIds(e._ml.block === BALLOON_BLOCK ? t('Devre balonu düzenle') : t('MLEADER öznitelikleri'), [id], (x) => { nativizeMLeader(x); x._ml.attrs = { ...(x._ml.attrs || {}), ...Object.fromEntries(tags.map((k, i) => [k, v[i] ?? ''])) }; layoutMLeader(x, ed.doc.blocks); });
        return;
      }
      const res = await editMLeaderText(H, { ed, title: t('MLEADER yazısı'), text: e.textContent || '', height: e.textHeight, style: e._mlr?.tstyle || 'Standard', mask: !!(e.textFillOn || e.textBackgroundColorOn), at: e.textAnchor && [e.textAnchor.x, e.textAnchor.y] });
      if (!res || !res.text || res.changed === false) return;
      ed.doc.modifyIds(t('MLEADER yazısı'), [id], (x) => {
        nativizeMLeader(x);
        x.textContent = res.text; if (res.height > 0) x.textHeight = res.height;
        if (res.mask !== undefined && res.mask !== !!(x.textFillOn || x.textBackgroundColorOn)) { if (res.mask) x.textFillOn = x.textBackgroundColorOn = true; else { delete x.textFillOn; delete x.textBackgroundColorOn; } }
        if (res.style && res.style !== (x._mlr?.tstyle || 'Standard')) { x._mlr = { ...(x._mlr || {}), tstyle: res.style }; const wf = ed.doc.textStyles?.get(res.style.toUpperCase())?.widthFactor; if (wf > 0 && wf !== 1) x._ml.wf = wf; else delete x._ml.wf; }
        layoutMLeader(x, ed.doc.blocks);
      });
    };
  }
  // kopuk ilişkisel ölçü işaretleri (turuncu daire + çarpı)
  const r = H.renderer;
  if (r) {
    const prev = r.overlay;
    r.overlay = (ctx, rr) => {
      prev?.(ctx, rr);
      try {
        const doc = H.editor?.doc;
        if (!doc?.items) return;
        for (const m of marksOf(doc).slice(0, 2000)) crossMark(ctx, rr, [m.x, m.y]);
      } catch (err) { console.warn('Kopuk ölçü kaplaması', err); }
    };
  }
});

registerMenuItem({ label: t('Çok kılavuzlu not (MLEADER)'), kbd: 'MLEADER', run: () => getHost().editor.run('MLEADER') });
registerMenuItem({ label: t('Devre balonu'), kbd: 'DEVREBALON', run: () => getHost().editor.run('DEVREBALON') });
registerMenuItem({ label: t('MLEADER stilleri…'), kbd: 'MLEADERSTYLE', run: () => getHost().editor.run('MLEADERSTYLE') });
registerMenuItem({ label: t('Ölçüyü geometriye bağla'), kbd: 'DIMREASSOCIATE', run: () => getHost().editor.run('DIMREASSOCIATE') });
registerMenuItem({ label: t('Ölçü ilişkisini kaldır'), kbd: 'DIMDISASSOCIATE', run: () => getHost().editor.run('DIMDISASSOCIATE') });

export const _test = { mleaderTool, circuitAt, marksOf };
