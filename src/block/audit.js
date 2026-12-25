// Ü3.9 AUDIT — çizim denetimi: rapor + onarım. Saf mantık, DOM yok.
// Nesne düzeyi denetim (NaN koordinat, geçersiz ölçek / yükseklik / renk, katmansız nesne, eksik katman, tanımsız bloğa
// başvuru, boş blok eklemesi; blok tanımlarının içi dahil) src/hygiene.js auditStage'dir (HIJYEN ile aynı kurallar).
// Bu modül blok yapısına özgü denetimleri ekler:
//   cycle         döngüsel blok başvurusu (A → B → A): döngüyü kapatan iç ekleme tanımdan kaldırılır
//   badBase       sonlu olmayan taban noktası → 0,0
//   missingAttrib eklemede, sabit olmayan bir ATTDEF'in özniteliği yok → varsayılan değerle eklenir (ATTSYNC; değerler korunur)
//   orphanAttrib  eklemedeki özniteliğin tanımı yok → yalnız rapor (veri silinmez; BATTMAN ile tanım eklenebilir)
//   dupTag        aynı blokta yinelenen ATTDEF etiketi → yalnız rapor
//   badName       geçersiz blok adı → yalnız rapor (yeniden adlandırma kullanıcıya bırakılır)
// Arayüz: src/ext/blocks.js · Testler: tests/block-audit.test.js
import { runHygiene, commitHygiene, reportRows } from '../hygiene.js';
import { blockNameOk } from '../ops.js';
import { attdefList, syncChanges, commitBlocks, userBlocks, dropEntities } from './core.js';
import { combineOps, isGroupOpen } from '../undomem.js';
import { t, N_ } from '../i18n.js';

const U = (s) => String(s ?? '').trim().toUpperCase();
export const ISSUE_LABELS = {
  cycle: N_('Döngüsel blok başvurusu'),
  badBase: N_('Geçersiz blok taban noktası'),
  missingAttrib: N_('Eklemede eksik öznitelik'),
  orphanAttrib: N_('Tanımı olmayan öznitelik'),
  dupTag: N_('Yinelenen öznitelik etiketi'),
  badName: N_('Geçersiz blok adı'),
};
export const AUDIT_OPTS = Object.freeze({ audit: true, degenerate: false, emptyText: false, emptyBlockRefs: true, overkill: false, gaps: false, joinPlines: false, closePlines: false, purge: false, standards: false });

/** Döngü kenarları: [{block, index, target}] — DFS geri kenarları (kaldırılınca döngü kalmaz) */
function cycleEdges(blocks) {
  const state = new Map(); // 1: yolda, 2: bitti
  const edges = [];
  // Yinelemeli: binlerce düzey iç içe blokta (bozuk / kasıtlı dosya) özyineleme yığını taşırıp KURTAR ve DENETLE'yi düşürüyordu
  const visit = (root) => {
    const open = (n) => { state.set(n, 1); return { n, ents: blocks.get(n)?.entities || [], i: 0 }; };
    const stack = [open(root)];
    while (stack.length) {
      const f = stack[stack.length - 1];
      if (f.i >= f.ents.length) { state.set(f.n, 2); stack.pop(); continue; }
      const index = f.i++, e = f.ents[index];
      if (e?.type !== 'INSERT' || typeof e.name !== 'string' || !blocks.has(e.name)) continue;
      const s = state.get(e.name);
      if (s === 1) edges.push({ block: f.n, index, target: e.name });
      else if (!s) stack.push(open(e.name));
    }
  };
  for (const n of blocks.keys()) if (!state.has(n)) visit(n);
  return edges;
}

/**
 * Blok yapısı denetimi (belge değişmez).
 * @returns {{issues:{code, block?, id?, tag?, desc, fixable}[]}}
 */
export function blockAudit(doc) {
  const issues = [];
  for (const e of cycleEdges(doc.blocks)) issues.push({ code: 'cycle', block: e.block, index: e.index, desc: t('"{block}" → "{target}" döngü oluşturuyor', e), fixable: true });
  for (const [name, b] of doc.blocks) {
    if (/^\*/.test(name)) continue;
    const bp = b?.basePoint;
    if (bp && (!Number.isFinite(+bp.x || 0) || !Number.isFinite(+bp.y || 0) || [bp.x, bp.y].some((v) => v != null && !Number.isFinite(v)))) issues.push({ code: 'badBase', block: name, desc: t('"{name}" taban noktası sonlu değil', { name }), fixable: true });
    if (!blockNameOk(name)) issues.push({ code: 'badName', block: name, desc: t('"{name}" geçersiz karakter içeriyor', { name }), fixable: false });
    const seen = new Set();
    for (const a of attdefList(b)) {
      const T = U(a.tag);
      if (seen.has(T)) issues.push({ code: 'dupTag', block: name, tag: T, desc: t('"{name}" bloğunda "{tag}" etiketi birden çok', { name, tag: T }), fixable: false });
      seen.add(T);
    }
  }
  const defsOf = new Map();
  for (const [id, it] of doc.items) {
    const e = it.e;
    if (e?.type !== 'INSERT' || !doc.blocks.has(e.name)) continue;
    let d = defsOf.get(e.name);
    if (!d) { const L = attdefList(doc.blocks.get(e.name)); d = { all: new Set(L.map((x) => U(x.tag))), need: L.filter((x) => !x.modes.constant).map((x) => U(x.tag)) }; defsOf.set(e.name, d); }
    const have = new Set((e.attribs || []).filter((a) => a && a.type !== 'ATTDEF').map((a) => U(a.tag)));
    const miss = d.need.filter((tg) => !have.has(tg));
    if (miss.length) issues.push({ code: 'missingAttrib', block: e.name, id, desc: t('"{name}" eklemesinde eksik: {tags}', { name: e.name, tags: miss.join(', ') }), fixable: true });
    const orphan = [...have].filter((tg) => !d.all.has(tg));
    if (orphan.length) issues.push({ code: 'orphanAttrib', block: e.name, id, desc: t('"{name}" eklemesinde tanımsız: {tags}', { name: e.name, tags: orphan.join(', ') }), fixable: false });
  }
  return { issues };
}

/**
 * Tam denetim raporu: nesne düzeyi (hygiene) + blok yapısı.
 * @returns {{hygiene:object, rows:object[], blocks:object[], total:number, fixable:number}}
 */
export function auditReport(doc) {
  const hy = runHygiene(doc, AUDIT_OPTS, {});
  const rows = reportRows(hy.report);
  const { issues } = blockAudit(doc);
  const hyN = rows.reduce((s, r) => s + r.count, 0);
  return { hygiene: hy, rows, blocks: issues, total: hyN + issues.length, fixable: hyN + issues.filter((i) => i.fixable).length };
}

/**
 * Etkin alanın dışındaki (model / öteki paftalar) nesne sorunları: rapor yalnız etkin alanı kapsadığından "sorun yok" denmeden bildirilir.
 * Ortak blok tanımlarının sorunları ve rep'te zaten bulunan eksik katmanlar sayılmaz.
 * @param {object} model @param {object} doc etkin belge @param {object} rep doc'un auditReport sonucu
 * @returns {{name:string, total:number}[]}  name '' → model
 */
export function auditElsewhere(model, doc, rep) {
  const items = (hy) => hy.report.steps.flatMap((s) => s.items);
  const had = new Set(items(rep.hygiene).filter((x) => x.type === 'LAYER').map((x) => x.name)), out = [];
  for (const [name, d] of [['', model], ...(model.layouts || []).filter((L) => L._doc || L.entities?.length).map((L) => [L.name, model.paperDoc(L)])]) {
    if (d === doc) continue;
    const r = auditReport(d), total = items(r.hygiene).filter((x) => x.id != null || (x.type === 'LAYER' && !had.has(x.name))).length + r.blocks.filter((i) => i.id != null).length;
    if (total) out.push({ name, total });
  }
  return out;
}

/**
 * Onarım: önce blok yapısı (döngü, taban noktası, eksik öznitelik), sonra nesne düzeyi; TEK geri alma adımı.
 * @returns {{blocks:number, entities:number}|null}
 */
export function auditFix(doc, o = {}) {
  const label = o.label || t('Denetim (AUDIT) onarımı');
  const st = doc.undoStack;
  const ops = [];
  const { issues } = blockAudit(doc);
  const blockChanges = new Map();
  const defOf = (n) => blockChanges.get(n)?.after || doc.blocks.get(n);
  const setDef = (n, def) => { const prev = blockChanges.get(n); blockChanges.set(n, { name: n, before: prev?.before ?? doc.blocks.get(n), after: def }); };
  let fixedBlocks = 0;
  // döngü: aynı bloktaki kaldırılacak dizinler birlikte (büyükten küçüğe)
  const cut = new Map();
  for (const i of issues) if (i.code === 'cycle') { if (!cut.has(i.block)) cut.set(i.block, new Set()); cut.get(i.block).add(i.index); }
  for (const [n, idx] of cut) { const b = defOf(n); setDef(n, dropEntities(b, (_, k) => idx.has(k))); fixedBlocks += idx.size; }
  for (const i of issues) if (i.code === 'badBase') { const b = defOf(i.block); setDef(i.block, { ...b, basePoint: { x: 0, y: 0, z: 0 } }); fixedBlocks++; }
  const changes = [];
  const missing = new Map();
  for (const i of issues) if (i.code === 'missingAttrib') { if (!missing.has(i.block)) missing.set(i.block, []); missing.get(i.block).push(i.id); }
  for (const [n, ids] of missing) changes.push(...syncChanges(doc, n, { ids, blk: defOf(n), keepOrphans: true }));
  if (blockChanges.size || changes.length) {
    const top = st[st.length - 1];
    commitBlocks(doc, label, [...blockChanges.values()], changes, { onRestore: o.onRestore, model: o.model });
    if (st[st.length - 1] !== top) ops.push(st[st.length - 1]);
  }
  const hy = runHygiene(doc, AUDIT_OPTS, {});
  const ent = reportRows(hy.report).reduce((s, r) => s + r.count, 0);
  if (ent) {
    const top = st[st.length - 1];
    if (commitHygiene(doc, hy, { label, onRestore: o.onRestore }) && st[st.length - 1] !== top) ops.push(st[st.length - 1]);
  }
  if (!ops.length) return null;
  if (ops.length > 1 && !isGroupOpen(doc) && ops.every((op, i) => st[st.length - ops.length + i] === op)) {
    st.splice(st.length - ops.length, ops.length);
    st.push(combineOps(doc, ops, label));
  }
  return { blocks: fixedBlocks + changes.length, entities: ent };
}

/** Rapor metni (komut satırı / metin penceresi / CSV yerine düz liste) */
export function auditText(rep, tr = t) {
  const lines = [];
  for (const r of rep.rows) lines.push(`${r.fixLabel}: ${r.count}`);
  for (const i of rep.blocks) lines.push(`${tr(ISSUE_LABELS[i.code])}: ${i.desc}${i.fixable ? '' : ' ' + tr('(yalnız rapor)')}`);
  if (!lines.length) lines.push(tr('Sorun bulunamadı ✓'));
  return lines.join('\n');
}
/** auditElsewhere sonucu → uyarı metni ('' : öteki alanlarda sorun yok) */
export const elsewhereText = (l) => (l.length ? t('Öteki alanlarda da sorun var: {alanlar}. O sekmeye geçip DENETLE çalıştırın.', { alanlar: l.map((x) => `${x.name || t('Model')} (${x.total})`).join(', ') }) : '');
export { userBlocks };
