// MLEADER düzenleme araçları (Ü3.8): MLEADERALIGN (MLA) hizala / dağıt / aralık / paralel, MLEADERCOLLECT (MLC) topla,
// AIMLEADEREDITREMOVE (kılavuz kaldır kısayolu). Oluşturma, kılavuz ekleme ve stiller: src/ext/annot.js (MLEADER, MLEADEREDIT,
// MLEADERSTYLE). Saf mantık: src/mleadertools.js · belge: docs/features/dimstyle.md · testler: tests/mleadertools.test.js
import { registerCommand, registerTool, registerMenuItem, getHost } from '../ext-api.js';
import { isNativeML, canNativize, nativizeMLeader, contentPoint, removeLeaderNear, ensureBalloonBlock, moveMLeaderGrip, BALLOON_BLOCK } from '../mleader.js';
import { alignMLeaders, alignTargets, collectMLeaders, nextCollectName, COLLECT_MODES } from '../mleadertools.js';
import { t, tn, parseNum } from '../i18n.js';

const clone = (o) => (o == null ? o : structuredClone(o));
const msg = (ed, s, err = false) => ed.app?.message?.(s, err);
const FOLD = { İ: 'I', Ç: 'C', Ş: 'S', Ğ: 'G', Ü: 'U', Ö: 'O' };
/** Seçenek girişi: büyük harf, Türkçe harfler ASCII karşılığına (dimtxt → DIMTXT, sil → SIL) */
const up = (s) => String(s).trim().toLocaleUpperCase('tr-TR').replace(/[İÇŞĞÜÖ]/g, (c) => FOLD[c]);
const editable = (e) => isNativeML(e) || canNativize(e); // r5: dosyadan okunan MLEADER ilk düzenlemede yerel olur
const native = (e) => { const x = clone(e); nativizeMLeader(x); return x; };
const selML = (ed) => [...ed.sel].filter((id) => editable(ed.doc.items.get(id)?.e));
const pickML = (ed, p) => ed.hitTest(p[0], p[1], ed.tol(8), (it) => editable(it?.e));

// ================================================================ MLEADERALIGN
registerCommand(['MLEADERALIGN', 'MLA', 'NOTHIZALA', 'NOTHİZALA'], 'mleaderalign');
registerTool('mleaderalign', (ed) => mleaderAlignTool(ed), { needsSel: true });

/**
 * Akış (AutoCAD gibi): seçili MLEADER'lar → başvuru MLEADER'ı seç veya [Seçenekler(O)] → yön noktası.
 * Seçenekler: Dağıt(D) iki nokta arasında eşit · Paralel(P) son kılavuz parçaları başvuruya paralel · Aralık(S) değer ·
 * Geçerli(U) hizala (varsayılan).
 */
export function mleaderAlignTool(ed) {
  const ids = selML(ed);
  if (ids.length < 2) {
    msg(ed, t('MLEADERALIGN: en az iki yerel MLEADER seçin'), true);
    return { prompt: t('MLEADERALIGN — En az iki MLEADER gerekli (Esc)'), onPoint() { ed.finishTool(); } };
  }
  const NAMES = { align: t('Hizala'), distribute: t('Dağıt'), parallel: t('Paralel'), spacing: t('Aralık') };
  const tv = {
    picking: () => tv.st === 'ref',
    st: 'ref', mode: 'align', spacing: 0, refIndex: null, ref: null, p1: null,
    skipSnapIds: new Set(ids),
    refresh() {
      const P = {
        ref: t('MLEADERALIGN ({m}) — Başvuru MLEADER\'ını seçin veya [Seçenekler(O)]', { m: NAMES[tv.mode] }),
        opt: t('MLEADERALIGN — [Dağıt(D)/Paralel(P)/Aralık(S)/Hizala(U)] <{m}>', { m: NAMES[tv.mode] }),
        sp: t('MLEADERALIGN — İçerik aralığı'),
        dir: t('MLEADERALIGN — Yön noktası (başvurudan)'),
        d1: t('MLEADERALIGN Dağıt — 1. nokta'),
        d2: t('MLEADERALIGN Dağıt — 2. nokta'),
      };
      ed.setPrompt(P[tv.st]);
    },
    ents() { return ids.map((id) => native(ed.doc.items.get(id).e)); },
    commit(o) {
      const ents = tv.ents();
      const changed = alignMLeaders(ents, o, ed.doc.blocks);
      if (changed.length) ed.doc.commit(`MLEADERALIGN (${NAMES[tv.mode]})`, changed.map((i) => ({ id: ids[i], before: clone(ed.doc.items.get(ids[i]).e), after: ents[i] })));
      ed.finishTool(tn('MLEADERALIGN: {n} MLEADER taşındı', changed.length));
    },
    onValue(raw) {
      const v = up(raw);
      if (tv.st === 'ref' && v === 'O') { tv.st = 'opt'; tv.refresh(); return true; }
      if (tv.st === 'opt') {
        if (v === 'D') { tv.mode = 'distribute'; tv.st = 'd1'; tv.refresh(); return true; }
        if (v === 'P') { tv.mode = 'parallel'; tv.st = 'ref'; tv.refresh(); return true; }
        if (v === 'S') { tv.st = 'sp'; tv.refresh(); return true; }
        if (v === 'U' || v === '') { tv.mode = 'align'; tv.st = 'ref'; tv.refresh(); return true; }
        msg(ed, t('Geçersiz seçenek: {s}', { s: String(raw).trim() })); return true;
      }
      if (tv.st === 'sp') {
        const x = parseNum(raw);
        if (!(x > 0)) { msg(ed, t('Pozitif bir aralık girin'), true); return true; }
        tv.spacing = x; tv.mode = 'spacing'; tv.st = 'ref'; tv.refresh(); return true;
      }
      return false;
    },
    onPoint(p) {
      if (tv.st === 'ref') {
        const id = pickML(ed, p);
        const i = ids.indexOf(id);
        if (i < 0) { msg(ed, t('Seçimdeki bir MLEADER\'ı seçin')); return; }
        tv.refIndex = i; tv.ref = contentPoint(native(ed.doc.items.get(id).e));
        if (tv.mode === 'parallel') { tv.commit({ mode: 'parallel', refIndex: i }); return; }
        tv.st = 'dir'; tv.refresh(); return;
      }
      if (tv.st === 'dir') {
        const a = Math.atan2(p[1] - tv.ref[1], p[0] - tv.ref[0]);
        if (Math.hypot(p[0] - tv.ref[0], p[1] - tv.ref[1]) < 1e-12) return;
        tv.commit({ mode: tv.mode, refIndex: tv.refIndex, ref: tv.ref, angle: a, spacing: tv.spacing });
        return;
      }
      if (tv.st === 'd1') { tv.p1 = p; tv.st = 'd2'; tv.refresh(); return; }
      if (tv.st === 'd2') tv.commit({ mode: 'distribute', p1: tv.p1, p2: p });
    },
    finish() { if (tv.st === 'opt' || tv.st === 'sp') { tv.st = 'ref'; tv.refresh(); return; } ed.finishTool(); },
    preview(ctx, r, c) {
      let tg = null;
      if (tv.st === 'dir' && tv.ref) tg = alignTargets(tv.ents(), { mode: tv.mode, refIndex: tv.refIndex, ref: tv.ref, angle: Math.atan2(c[1] - tv.ref[1], c[0] - tv.ref[0]), spacing: tv.spacing });
      else if (tv.st === 'd2' && tv.p1) tg = alignTargets(tv.ents(), { mode: 'distribute', p1: tv.p1, p2: c });
      if (!tg) return;
      ctx.save(); ctx.strokeStyle = 'rgba(80,200,255,.9)'; ctx.setLineDash([5, 4]);
      const from = tv.st === 'd2' ? tv.p1 : tv.ref, A = r.toScreen(from[0], from[1]), B = r.toScreen(c[0], c[1]);
      ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.stroke();
      ctx.setLineDash([]);
      for (const q of tg) if (q) { const s = r.toScreen(q[0], q[1]); ctx.strokeRect(s[0] - 4, s[1] - 4, 8, 8); }
      ctx.restore();
    },
  };
  tv.prompt = t('MLEADERALIGN ({m}) — Başvuru MLEADER\'ını seçin veya [Seçenekler(O)]', { m: NAMES[tv.mode] });
  return tv;
}

// ================================================================ MLEADERCOLLECT
registerCommand(['MLEADERCOLLECT', 'MLC', 'NOTTOPLA'], 'mleadercollect');
registerTool('mleadercollect', (ed) => mleaderCollectTool(ed), { needsSel: true });

const CNAMES = { vertical: t('Düşey'), horizontal: t('Yatay'), wrap: t('Sarmalı') };
/** Seçim sırası: ed.sel ekleme sırasındadır (Set); ilk seçilenin kılavuzu kalır */
export function mleaderCollectTool(ed) {
  const ids = selML(ed);
  const fail = (s) => { msg(ed, s, true); return { prompt: t('MLEADERCOLLECT — {s} (Esc)', { s }), onPoint() { ed.finishTool(); } }; };
  if (ids.length < 2) return fail(t('en az iki yerel MLEADER seçin'));
  const ents0 = ids.map((id) => native(ed.doc.items.get(id).e));
  if (!ents0.every((e) => e._ml.kind === ents0[0]._ml.kind)) return fail(t('hepsi yazı ya da hepsi blok içerikli olmalı'));
  const tv = {
    mode: 'horizontal', wrap: 0, keep: false, st: 'loc', skipSnapIds: new Set(ids),
    refresh() {
      ed.setPrompt(tv.st === 'wrap'
        ? t('MLEADERCOLLECT — Sarma genişliği (0: üç öğe)')
        : t('MLEADERCOLLECT ({m}{k}) — İçerik konumu [Düşey(V)/Yatay(H)/Sarmalı(W)/Kılavuzlar(L)]', { m: CNAMES[tv.mode], k: tv.keep ? t(', tüm kılavuzlar') : '' }));
    },
    onValue(raw) {
      const v = up(raw);
      if (tv.st === 'wrap') {
        const x = String(raw).trim() === '' ? 0 : parseNum(raw);
        if (!(x >= 0)) return false;
        tv.wrap = x; tv.mode = 'wrap'; tv.st = 'loc'; tv.refresh(); return true;
      }
      if (v === 'V' || v === 'D') { tv.mode = 'vertical'; tv.refresh(); return true; }
      if (v === 'H' || v === 'Y') { tv.mode = 'horizontal'; tv.refresh(); return true; }
      if (v === 'W' || v === 'S') { tv.st = 'wrap'; tv.refresh(); return true; }
      if (v === 'L' || v === 'K') { tv.keep = !tv.keep; tv.refresh(); return true; }
      if (/^[A-Z]$/.test(v)) { msg(ed, t('Geçersiz seçenek: {s}', { s: String(raw).trim() })); return true; }
      return false;
    },
    onPoint(p) {
      if (tv.st !== 'loc') return;
      const r = collectAt(ed, ids, ents0, tv, p);
      if (r.error) { msg(ed, t('MLEADERCOLLECT yapılamadı'), true); return; }
      ed.sel.clear(); ed.sel.add(ids[0]); ed.selectionChanged?.();
      ed.finishTool(tn('MLEADERCOLLECT: {n} MLEADER toplandı', ids.length));
    },
    finish() { if (tv.st === 'wrap') { tv.st = 'loc'; tv.refresh(); return; } ed.finishTool(); },
  };
  tv.prompt = t('MLEADERCOLLECT ({m}{k}) — İçerik konumu [Düşey(V)/Yatay(H)/Sarmalı(W)/Kılavuzlar(L)]', { m: CNAMES[tv.mode], k: '' });
  return tv;
}

/**
 * Toplamayı uygular: ilk MLEADER toplanmış hâle gelir (içerik p'ye taşınır), diğerleri silinir — tek geri alma adımı.
 * Blok kipinde içerik bloğu (VC_MLCOLLECT_n) blok tablosuna eklenir (blok tablosu geri alma dışıdır; PURGE temizler).
 */
export function collectAt(ed, ids, ents0, o, p = null) {
  const doc = ed.doc;
  if (ents0.some((e) => e._ml.block === BALLOON_BLOCK)) ensureBalloonBlock(doc);
  const r = collectMLeaders(ents0.map(clone), { mode: o.mode, wrap: o.wrap, keepLeaders: o.keep, blocks: doc.blocks, blockName: nextCollectName(doc.blocks) });
  if (r.error) return r;
  if (r.blockDef) doc.blocks.set(r.blockDef.name, r.blockDef);
  if (p) moveMLeaderGrip(r.entity, 'mlt', p, doc.blocks); // içerik tıklanan noktaya (ok uçları yerinde)
  const was = (id) => clone(doc.items.get(id).e); // ents0 çevrilmiş kopyalardır: geri alma özgün nesneyi getirmeli
  const changes = [{ id: ids[0], before: was(ids[0]), after: r.entity }, ...ids.slice(1).map((id) => ({ id, before: was(id), after: null }))];
  doc.commit(t('MLEADERCOLLECT'), changes);
  return r;
}

// ================================================================ AIMLEADEREDITREMOVE (kılavuz kaldır kısayolu)
registerCommand(['AIMLEADEREDITREMOVE', 'MLEADERREMOVE', 'KILAVUZKALDIR'], 'mleaderremove');
registerTool('mleaderremove', (ed) => {
  const tv = {
    picking: () => tv.id == null,
    id: selML(ed)[0] ?? null,
    refresh() { ed.setPrompt(tv.id == null ? t('Kılavuz kaldır — MLEADER seçin') : t('Kılavuz kaldır — Kaldırılacak kılavuzun ucunu seçin <bitir>')); },
    onPoint(p) {
      if (tv.id == null) { const id = pickML(ed, p); if (id == null) { msg(ed, t('Yerel MLEADER bulunamadı'), true); return; } tv.id = id; tv.refresh(); return; }
      const it = ed.doc.items.get(tv.id);
      if (!it) { tv.id = null; tv.refresh(); return; }
      const x = native(it.e);
      if (removeLeaderNear(x, p, ed.doc.blocks)) ed.doc.commit(t('MLEADER: kılavuz kaldır'), [{ id: tv.id, before: clone(it.e), after: x }]);
      else msg(ed, t('Son kılavuz kaldırılamaz'), true);
    },
    finish() { ed.finishTool(); },
  };
  tv.prompt = tv.id == null ? t('Kılavuz kaldır — MLEADER seçin') : t('Kılavuz kaldır — Kaldırılacak kılavuzun ucunu seçin <bitir>');
  return tv;
});

registerMenuItem({ label: t('MLEADER hizala (MLEADERALIGN)'), kbd: 'MLA', run: () => getHost().editor.run('mleaderalign') });
registerMenuItem({ label: t('MLEADER topla (MLEADERCOLLECT)'), kbd: 'MLC', run: () => getHost().editor.run('mleadercollect') });

export const _test = { COLLECT_MODES };
