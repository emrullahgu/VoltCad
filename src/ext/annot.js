// İlişkisel ölçü (DIMASSOC / DIMREASSOCIATE / DIMDISASSOCIATE) ve yerel MLEADER (MLEADER, MLEADERSTYLE, MLEADEREDIT,
// DEVREBALON) arayüzü. Saf mantık: src/dimassoc.js, src/mleader.js · belge: docs/features/annot.md
// Kalıcılık: ölçü ilişkisi ve MLEADER verisi nesnede (.vcad) ve VOLTCAD XDATA'sında (DXF); MLEADER stilleri .vcad docExt.mleader
// (registerNativeHook) ve isteğe bağlı yerel DXF yazımında MLEADERSTYLE nesneleri.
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
import { registerPack, getPack } from '../rules.js';
import { getAttr } from '../electrical.js';
import { sysvarTool } from './gaptol.js';
import { t } from '../i18n.js';

const msg = (s, err = false) => getHost()?.app?.message?.(s, err);
const clone = (o) => (o == null ? o : structuredClone(o));

// ================================================================ sistem değişkenleri
const intIn = (a, b) => (v) => { const x = Math.round(+String(v).replace(',', '.')); if (!(x >= a && x <= b)) throw new Error(t('{a}–{b} arası tam sayı girin', { a, b })); return x; };
const SV = [
  ['DIMASSOC', 'int', 2, t('Ölçü ilişkisi: 2 ilişkisel (geometri değişince güncellenir), 1 ilişkisiz, 0 patlatılmış (VoltCAD: 1 gibi)'), intIn(0, 2), 'drawing'],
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
registerExploder('MULTILEADER', (doc, e) => (isNativeML(e) ? explodeMLeader(e) : null));
registerExploder('MLEADER', (doc, e) => (isNativeML(e) ? explodeMLeader(e) : null));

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
  const tv = {
    phase: 'tip', pts: [], leaders: [], landing: null, info: null, vals: {},
    prompt: '',
    base: () => (tv.phase === 'land' ? tv.pts[0] : tv.landing) || null,
    refresh() {
      const sname = t('stil {name}', { name: st.name });
      tv.prompt = tv.phase === 'tip' ? t('{name} ({sname}) — Ok ucu noktası · ST=stil seç', { name, sname })
        : tv.phase === 'land' ? t('{name} — İniş (kırılma) noktası', { name })
          : tv.phase === 'more' ? t('{name} — Ek ok ucu (çoklu kılavuz) <Enter: {v}>', { name, v: st.kind === 'block' ? t('balon değerleri') : t('yazı') })
            : tv.phase === 'devre' ? t('Devre no <{DEVRE}>:', { DEVRE: tv.vals.DEVRE || '' })
              : tv.phase === 'kesit' ? t('Kesit <{KESIT}>:', { KESIT: tv.vals.KESIT || '' })
                : tv.phase === 'style' ? t('Stil adı <{name}> ({v}):', { name: st.name, v: Object.keys(styleTable(doc)).join(', ') }) : name;
      ed.setPrompt(tv.prompt);
    },
    get textInput() { return ['style', 'devre', 'kesit'].includes(tv.phase); }, // devre no 1/2 sayıya çevrilmez (editor.legacyLength)
    onValue(s) {
      const v = s.trim();
      if (tv.phase === 'style') {
        const n = cleanStyleName(v);
        const tab = styleTable(doc);
        const hit = Object.keys(tab).find((k) => k.toUpperCase() === n.toUpperCase());
        if (!hit) { msg(t('Stil yok: {v}', { v }), true); return true; }
        st = tab[hit]; setSysvar('CMLEADERSTYLE', hit); tv.phase = 'tip'; tv.refresh(); return true;
      }
      if (tv.phase === 'devre') { tv.vals.DEVRE = v; tv.phase = 'kesit'; tv.refresh(); return true; }
      if (tv.phase === 'kesit') { tv.vals.KESIT = v; tv.make(); return true; }
      if (tv.phase === 'tip' && /^(ST|S|STIL|STİL|STYLE)$/i.test(v)) { tv.phase = 'style'; tv.refresh(); return true; }
      return false;
    },
    onPoint(p) {
      if (tv.phase === 'tip') {
        tv.pts = [p];
        if (st.kind === 'block' && !tv.info) tv.info = circuitAt(ed, p);
        tv.phase = 'land'; tv.refresh(); return;
      }
      if (tv.phase === 'land') { tv.landing = p; tv.leaders = [tv.pts.slice()]; tv.phase = 'more'; tv.refresh(); return; }
      if (tv.phase === 'more') { tv.leaders.push([p]); return; }
    },
    async finish() {
      if (tv.phase === 'tip' || tv.phase === 'style') { ed.finishTool(); return; }
      if (tv.phase === 'land') { ed.finishTool(); return; }
      if (tv.phase === 'more') {
        if (st.kind === 'block') {
          tv.vals = { DEVRE: tv.info?.devre || '', KESIT: tv.info?.kesit || '' };
          tv.phase = 'devre'; tv.refresh(); return;
        }
        tv.phase = 'text';
        const res = await ed.app.askText({ title: t('Çok kılavuzlu not'), text: '', height: styleSizes(st, h0(ed)).h, rotation: 0 });
        if (!res || !res.text) { ed.finishTool(); return; }
        tv.text = res.text.split('\n').join('\\P');
        tv.height = res.height;
        tv.make();
        return;
      }
      if (tv.phase === 'devre') { tv.phase = 'kesit'; tv.refresh(); return; }
      if (tv.phase === 'kesit') { tv.make(); return; }
      ed.finishTool();
    },
    make() {
      if (st.kind === 'block' && st.block === BALLOON_BLOCK) ensureBalloonBlock(doc);
      const style = tv.height > 0 && st.kind !== 'block' ? { ...st, h: tv.height } : st;
      const e = buildMLeader({ leaders: tv.leaders, landing: tv.landing, text: tv.text, attrs: tv.vals, style, styleName: st.name, h0: h0(ed), props: ed.newEntityProps(), blocks: doc.blocks });
      doc.addEntities(st.kind === 'block' ? t('Devre balonu') : 'MLEADER', [e]);
      ed.finishTool(st.kind === 'block' ? t('Devre balonu eklendi ({v} · {v2})', { v: tv.vals.DEVRE || '—', v2: tv.vals.KESIT || '—' }) : t('MLEADER eklendi'));
    },
    preview(ctx, r, c) {
      if (tv.phase === 'land') strokePts(ctx, r, [...tv.pts, c]);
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
        const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => isNativeML(it?.e));
        if (id == null) { msg(t('Yerel MLEADER bulunamadı (dosyadan okunan MLEADER yalnız taşınabilir)'), true); return; }
        tv.id = id; tv.refresh(); return;
      }
      const it = ed.doc.items.get(tv.id);
      if (!it) { tv.id = null; tv.refresh(); return; }
      const x = clone(it.e);
      const ok = tv.mode === 'add' ? addLeader(x, [p], ed.doc.blocks) : removeLeaderNear(x, p, ed.doc.blocks);
      if (ok) ed.doc.commit(tv.mode === 'add' ? t('MLEADER: kılavuz ekle') : t('MLEADER: kılavuz kaldır'), [{ id: tv.id, before: clone(it.e), after: x }]);
      else msg(tv.mode === 'add' ? t('Kılavuz eklenemedi') : t('Son kılavuz kaldırılamaz'), true);
      tv.refresh();
    },
    finish() { ed.finishTool(); },
  };
  const pre = [...ed.sel].find((id) => isNativeML(ed.doc.items.get(id)?.e));
  if (pre != null) tv.id = pre;
  tv.refresh();
  return tv;
});

// ---------------------------------------------------------------- MLEADERSTYLE
registerCommand(['MLEADERSTYLE', 'MLS', 'NOTSTILI', 'NOTSTİLİ'], 'mleaderstyle');
registerAction('mleaderstyle', (ed) => mleaderStyleDialog(ed));
export function mleaderStyleDialog(ed) {
  const H = getHost(), h = H.h, doc = ed.doc;
  const tab = styleTable(doc);
  const work = clone(tab);
  let cur = getSysvar('CMLEADERSTYLE', 'Standard');
  if (!work[cur]) cur = 'Standard';
  return H.openDlg((f, resolve, close) => {
    const list = h('select', { size: 6, style: 'min-width:160px' });
    const fill = () => list.replaceChildren(...Object.keys(work).map((k) => h('option', { value: k, selected: k === cur }, k + (k === getSysvar('CMLEADERSTYLE', 'Standard') ? t(' (geçerli)') : ''))));
    const numIn = () => h('input', { type: 'number', step: 'any', min: '0', style: 'width:7em' });
    const F = { kind: h('select', {}, h('option', { value: 'mtext' }, t('Yazı (MTEXT)')), h('option', { value: 'block' }, t('Blok (devre balonu)'))), h: numIn(), asz: numIn(), dogleg: numIn(), gap: numIn(), bs: numIn(), block: h('input', { type: 'text', style: 'width:12em' }), doglegOn: h('input', { type: 'checkbox', style: 'width:auto' }), desc: h('input', { type: 'text', style: 'width:16em' }) };
    const show = () => {
      const s = work[cur];
      F.kind.value = s.kind; for (const k of ['h', 'asz', 'dogleg', 'gap', 'bs']) F[k].value = String(s[k] || 0);
      F.block.value = s.block || ''; F.doglegOn.checked = s.doglegOn !== false; F.desc.value = s.desc || '';
    };
    const read = () => { work[cur] = normalizeStyle({ kind: F.kind.value, h: F.h.value, asz: F.asz.value, dogleg: F.dogleg.value, gap: F.gap.value, bs: F.bs.value, block: F.block.value || (F.kind.value === 'block' ? BALLOON_BLOCK : ''), doglegOn: F.doglegOn.checked, desc: F.desc.value }, cur); };
    for (const el of Object.values(F)) el.addEventListener('change', read);
    list.addEventListener('change', () => { read(); cur = list.value; show(); });
    const btn = (label, fn) => h('button', { class: 'btn small', type: 'button', onclick: fn }, label);
    const newName = h('input', { type: 'text', placeholder: t('Yeni stil adı'), style: 'width:10em' });
    const add = btn(t('Kopyala'), () => {
      read();
      const n = cleanStyleName(newName.value || `${cur}_KOPYA`);
      if (!n || work[n]) { if (n) H.toast?.(t('Bu adda stil var'), true); return; }
      work[n] = normalizeStyle({ ...work[cur] }, n); cur = n; fill(); show();
    });
    const del = btn(t('Sil'), () => {
      if (BUILTIN_STYLES[cur]) { H.toast?.(t('Yerleşik stil silinemez'), true); return; }
      const used = [...doc.items.values()].some((it) => it.e?._ml?.style === cur);
      if (used) { H.toast?.(t('Stil çizimde kullanılıyor'), true); return; }
      delete work[cur]; cur = 'Standard'; fill(); show();
    });
    const setCur = btn(t('Geçerli yap'), () => { read(); setSysvar('CMLEADERSTYLE', cur); fill(); });
    const row = (label, el, hint) => h('label', { title: hint || '' }, label, el);
    f.append(h('h2', {}, t('MLEADER stilleri')),
      h('div', { style: 'display:flex;gap:12px;flex-wrap:wrap' },
        h('div', {}, list, h('div', { class: 'row' }, newName, add), h('div', { class: 'row' }, del, setCur)),
        h('div', { style: 'flex:1;min-width:280px' },
          row(t('İçerik'), F.kind), row(t('Açıklama'), F.desc),
          h('div', { class: 'row' }, row(t('Yazı yüksekliği'), F.h, t('0: geçerli yazı yüksekliği')), row(t('Ok boyu'), F.asz, t('0: yazı yüksekliği'))),
          h('div', { class: 'row' }, row(t('Kırılma boyu'), F.dogleg, t('0: 2 × yazı yüksekliği')), row(t('Yazı boşluğu'), F.gap, t('0: yazı yüksekliğinin yarısı'))),
          h('div', { class: 'row' }, row(t('Blok'), F.block, t('Blok içerik adı (devre balonu: {block})', { block: BALLOON_BLOCK })), row(t('Balon yarıçapı / blok ölçeği'), F.bs, t('0: 1,6 × yazı yüksekliği'))),
          h('label', { class: 'chk' }, F.doglegOn, t(' Kırılma (iniş) çizgisi')),
          h('p', { class: 'muted', style: 'font-size:11px;max-width:340px' }, t('DXF kaydında varsayılan olarak yerel MULTILEADER ve MLEADERSTYLE nesneleri yazılır; MLEADERDXF = 0 ile LEADER + MTEXT / INSERT yazılır.')))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { read(); doc._mlStyles = work; styleTable(doc); doc.dirty = true; resolve(work); close(); msg(t('MLEADER stilleri kaydedildi ({v})', { v: Object.keys(work).length })); } }, t('Tamam'))));
    fill(); show();
  });
}

// ---------------------------------------------------------------- NOT aracı → yerel MLEADER
registerNoteBuilder((ed, { tip, elbow, text, height, props }) => {
  if (!getSysvar('NOTEMLEADER', 1)) return null;
  const st = { ...BUILTIN_STYLES.Standard, h: height };
  return [buildMLeader({ leaders: [[tip]], landing: elbow, text: String(text).split('\n').join('\\P'), style: st, styleName: 'Standard', h0: height, props })];
});

// ================================================================ arayüz kurulumu
registerInit((H) => {
  // XDATA'dan geri kurulanlar: dxfcompat geri yüklemesinden SONRA çalışsın diye burada kaydedilir
  registerLoadHook((db, doc) => { afterLoad(doc); });
  const app = H.app;
  if (app) {
    // çift tık: yerel MLEADER yazısı / balon değerleri
    const prevEdit = app.editEntity;
    app.editEntity = async (id) => {
      const ed = H.editor, it = ed?.doc?.items.get(id);
      if (!isNativeML(it?.e)) return prevEdit?.(id);
      const e = it.e;
      if (e._ml.kind === 'block') {
        const cur = `${e._ml.attrs?.DEVRE ?? ''}\n${e._ml.attrs?.KESIT ?? ''}`;
        const res = await app.askText({ title: t('Devre balonu (1. satır devre no, 2. satır kesit)'), text: cur, height: e.textHeight, rotation: 0 });
        if (!res) return;
        const [d, k] = res.text.split('\n');
        ed.doc.modifyIds(t('Devre balonu düzenle'), [id], (x) => { x._ml.attrs = { ...(x._ml.attrs || {}), DEVRE: d ?? '', KESIT: k ?? '' }; layoutMLeader(x, ed.doc.blocks); });
        return;
      }
      const res = await app.askText({ title: t('MLEADER yazısı'), text: String(e.textContent || '').split('\\P').join('\n'), height: e.textHeight, rotation: 0 });
      if (!res || !res.text) return;
      ed.doc.modifyIds(t('MLEADER yazısı'), [id], (x) => { x.textContent = res.text.split('\n').join('\\P'); if (res.height > 0) x.textHeight = res.height; layoutMLeader(x, ed.doc.blocks); });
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
