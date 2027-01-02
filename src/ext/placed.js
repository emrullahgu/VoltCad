// Çizime yerleştirilen şemaların güncelliği: KORUMA grafiği kuralı, yazdırmadan önceki uyarı ve SEMAGUNCELLE (eskiyenleri yerinde yeniden çizer).
// Saf mantık: src/panelmark.js · Türleri kaydeden: cabinet.js (tek hat + cetvel, kolon), mvprot.js (KORUMA), tccview.js (TCC), pvelec.js (GESSLD), bu dosya (METRAJ) · Belge: docs/features/pano-tutarlilik.md
import { registry, registerCommand, registerAction, registerMenuItem, getHost } from '../ext-api.js';
import { registerPack, listPacks, evaluate, createContext } from '../rules.js';
import { PLACED, PLACED_FLAG, parsePlaced, FRONT, hash, stalePlaced, unmarkedPlaced, redrawPlaced } from '../panelmark.js';
import { projectBoq, boqEntities } from '../boq.js';
import { sheetEntities } from '../netgraph.js';
import { transformEntity } from '../document.js';
import { rotate, translate, mul } from '../geometry.js';
import { projectElecItems } from '../rules/pv-protection.js';
import { evalOptions } from './rules.js';
import { t, tn, N_, withOutLang } from '../i18n.js';

/** METRAJ tablosunun güncellik işareti: satırlar, eksik / eski veri uyarıları ve sayılmayan dış referanslar; Türkçe üretilir, belge dilini değiştirmek tabloyu eski yapmaz. Sonundaki 'pano': tabloda pano projesinin kalemleri de var */
export const boqMark = (list, doc, src) => withOutLang('tr', () => { const b = projectBoq(list, doc, src); return `metraj|${hash(JSON.stringify([b.rows.map((r) => [r.grp, r.item, r.qty, r.unit]), b.notes.filter((n) => /^(DİKKAT|Dış referans)/.test(n))]))}|${list.length ? 'pano' : ''}`; });
const boqNow = new WeakMap(); // kural bağlamı → işaret: çizimdeki her tablo için metraj yeniden alınmaz
PLACED.metraj = {
  mark: boqMark, // main.js: yerleştirirken
  k: 1.4,
  now: (ctx, name) => {
    if (name && !ctx.list().length) return null; // çizim pano projesi olmadan açılmış: yenilemek kablo, şalt ve pano kalemlerini silerdi
    if (!boqNow.has(ctx)) { let m = ''; try { m = boqMark(ctx.list(), ctx.doc, ctx.project?.source); } catch { /* metraj alınamıyor: tablo güncel sayılmaz, yenileme nedeni yazar */ } boqNow.set(ctx, m); }
    return boqNow.get(ctx);
  },
  draw: (ctx, _, at, h) => boqEntities(ctx.doc, projectBoq(ctx.list(), ctx.doc, ctx.project?.source), at, h, boqMark(ctx.list(), ctx.doc, ctx.project?.source)),
};

/** Paftaya kopyalanmış eski METRAJ tabloları (SEMAGUNCELLE yalnız modeldekini yeniler) */
const sheetBoqs = (ctx) => (!ctx.doc?.layouts?.length ? [] : sheetEntities(ctx.doc).filter(({ e, sheet }) => { const m = sheet !== 'Model' && ctx.list().length && parsePlaced(e?.[PLACED_FLAG]); return m?.kind === 'metraj' && PLACED.metraj.now(ctx, m.name) !== e[PLACED_FLAG]; }));
const nowOf = (ctx) => (m, old) => PLACED[m.kind].now(ctx, m.name, old);

registerPack({
  id: 'cizim-guncel', name: t('Çizimdeki koruma grafiğinin güncelliği'), version: '1', source: 'placed',
  desc: t('KORUMA ayarları değiştikten sonra yenilenmemiş zaman–akım grafiği'),
  rules: [{
    code: 'PROT.CIZIMESKI', scope: 'project', severity: 'warning', title: t('Çizimdeki KORUMA grafiği eski'), fix: t('SEMAGUNCELLE ile yerinde yenileyin'), fixCmd: 'SEMAGUNCELLE',
    check: (_, ctx) => [
      ...stalePlaced(ctx.doc, nowOf(ctx), ['koruma']).map((x) => ({
        key: `koruma|${x.uid}`, refs: { uids: x.uid ? [x.uid] : [] },
        message: x.gone ? t('Çizimdeki KORUMA grafiğinin cihazları projede yok ya da grafik hesaplanamıyor') : t('Çizimdeki KORUMA grafiği eski: cihazlar, ayarlar ya da arıza akımları grafikten sonra değişti'),
      })),
      ...unmarkedPlaced(ctx.doc).filter((x) => x.kind === 'koruma').map((x) => ({
        severity: 'unchecked', key: `eski|koruma|${x.uid}`, refs: { uids: x.uid ? [x.uid] : [] }, fix: t('Grafiği silip KORUMA penceresinden yeniden yerleştirin'), fixCmd: 'KORUMA',
        message: t('{what}: güncelliği kontrol edilemedi (eski sürümde yerleştirilmiş ya da başlığı silinmiş)', { what: t('KORUMA grafiği') }),
      })),
    ],
  }, {
    code: 'TCC.CIZIMESKI', scope: 'project', severity: 'warning', title: t('Çizimdeki TCC grafiği eski'), fix: t('SEMAGUNCELLE ile yerinde yenileyin'), fixCmd: 'SEMAGUNCELLE',
    check: (_, ctx) => {
      const old = stalePlaced(ctx.doc, nowOf(ctx), ['tcc']), marked = (ctx.doc?.order || []).map((id) => ctx.doc.items.get(id)?.e).find((e) => e?.[PLACED_FLAG] && parsePlaced(e[PLACED_FLAG])?.kind === 'tcc'), drift = marked ? PLACED.tcc?.drift(ctx) : '';
      return [
        ...old.map((x) => ({
          key: `tcc|${x.uid}`, refs: { uids: x.uid ? [x.uid] : [] },
          message: x.gone ? t('Çizimdeki TCC grafiğinin cihazları projede yok') : t('Çizimdeki TCC grafiği eski: cihazlar, ayarlar ya da kısa devre akımları grafikten sonra değişti'),
        })),
        ...(drift ? [{ key: 'tcc|ik', refs: { uids: marked.uid ? [marked.uid] : [] }, message: `${t('Çizimdeki TCC grafiği')}: ${drift}`, fix: t('TCC penceresinde "Ik al" ile yenileyip SEMAGUNCELLE çalıştırın'), fixCmd: 'TCC' }] : []),
        ...unmarkedPlaced(ctx.doc).filter((x) => x.kind === 'tcc').map((x) => ({
          severity: 'unchecked', key: `eski|tcc|${x.uid}`, refs: { uids: x.uid ? [x.uid] : [] }, fix: t('Grafiği silip TCC penceresinden yeniden yerleştirin'), fixCmd: 'TCC',
          message: t('{what}: güncelliği kontrol edilemedi (eski sürümde yerleştirilmiş ya da başlığı silinmiş)', { what: t('TCC grafiği') }),
        })),
      ];
    },
  }, {
    code: 'METRAJ.CIZIMESKI', scope: 'project', severity: 'warning', title: t('Çizimdeki METRAJ tablosu eski'), fix: t('SEMAGUNCELLE ile yerinde yenileyin'), fixCmd: 'SEMAGUNCELLE',
    check: (_, ctx) => [
      ...stalePlaced(ctx.doc, nowOf(ctx), ['metraj']).map((x) => ({
        key: `metraj|${x.uid}`, refs: { uids: x.uid ? [x.uid] : [] }, message: x.gone ? `${t('METRAJ tablosu')}: ${t('kaynağı projede yok')}` : t('Çizimdeki METRAJ tablosu eski: çizim ya da pano cetveli tablodan sonra değişti'),
        ...(x.gone ? { fix: t('Pano projesini açın ya da tabloyu silip METRAJ penceresinden yeniden yerleştirin'), fixCmd: 'METRAJ' } : {}),
      })),
      ...sheetBoqs(ctx).map(({ e, sheet }) => ({
        key: `metraj|${sheet}|${e.uid || ''}`, refs: { uids: e.uid ? [e.uid] : [] }, fix: t('Modeldeki tabloyu SEMAGUNCELLE ile yenileyip paftaya yeniden kopyalayın'),
        message: t('{sheet} paftasındaki METRAJ tablosu eski: çizim ya da pano cetveli tablodan sonra değişti', { sheet }),
      })),
      ...unmarkedPlaced(ctx.doc).filter((x) => x.kind === 'metraj').map((x) => ({
        severity: 'unchecked', key: `eski|metraj|${x.uid}`, refs: { uids: x.uid ? [x.uid] : [] }, fix: t('Tabloyu silip METRAJ penceresinden yeniden yerleştirin'), fixCmd: 'METRAJ',
        message: t('{what}: güncelliği kontrol edilemedi (eski sürümde yerleştirilmiş ya da başlığı silinmiş)', { what: t('METRAJ tablosu') }),
      })),
    ],
  }, {
    code: 'GES.CIZIMESKI', scope: 'project', severity: 'warning', title: t('FV tek hat şeması güncel hesaptan farklı'), fix: t('Eski şemayı silip GESSLD ile yeniden çizin'), fixCmd: 'GESSLD',
    check: (_, ctx) => { // tasarımı projede olan şemayı PVE.SLD denetler
      const has = new Set(projectElecItems(ctx.project).map((x) => String(x.design.id))), gone = new Map();
      for (const id of ctx.doc?.order || []) { const e = ctx.doc.items.get(id)?.e, tag = e?.type === 'TEXT' && typeof e.pvSld === 'string' ? e.pvSld : ''; if (tag && !has.has(tag.slice(0, tag.lastIndexOf('|')))) gone.set(tag, gone.get(tag) ?? (e.uid || '')); }
      return [
        ...[...gone].map(([tag, uid]) => ({ key: `ges|${tag}`, refs: { uids: uid ? [uid] : [] }, message: `${t('FV tek hat şeması')}: ${t('kaynağı projede yok')}` })),
        ...unmarkedPlaced(ctx.doc).filter((x) => x.kind === 'ges' && !x.name).map((x) => ({
          severity: 'unchecked', key: `eski|ges|${x.uid}`, refs: { uids: x.uid ? [x.uid] : [] },
          message: t('{what}: güncelliği kontrol edilemedi (eski sürümde yerleştirilmiş ya da başlığı silinmiş)', { what: t('FV tek hat şeması') }),
        })),
      ];
    },
  }],
});

// ---------------- yazdırmadan önce ----------------
/** Çizimdeki sonuç, yazı ya da şemanın eskidiğini (ya da güncelliğinin bilinmediğini) söyleyen kurallar */
export const STALE_CODES = new Set(['PANO.CIZIMESKI', 'PANO.SEMAESKI', 'PROT.CIZIMESKI', 'TCC.CIZIMESKI', 'METRAJ.CIZIMESKI', 'GES.CIZIMESKI', 'AYDG.BAYAT', 'ARC.LABEL', 'LPS.STALE', 'PVE.SLD', 'VAZIYET.CIZIMESKI']);
/** Yazdırma uyarısı ('' : hepsi güncel). Kapatılmış ve yok sayılmış bulgular sayılmaz */
registry.staleDrawing = () => {
  const H = getHost(), doc = H?.modelDoc, project = H?.project?.() || null;
  if (!doc || !project) return '';
  try {
    const packList = listPacks().map((p) => ({ ...p, rules: p.rules.filter((r) => STALE_CODES.has(r.code)) })).filter((p) => p.rules.length);
    const l = evaluate(createContext({ doc, project }), { ...evalOptions(H), packList, prev: [], keepFixed: false }).findings.filter((f) => f.state !== 'ignored');
    if (!l.length) return '';
    return '⚠ ' + tn('Çizimde güncel olmayan ya da güncelliği bilinmeyen {n} sonuç var: {list}. Ayrıntı: MESAJLAR; şemaları yerinde yenilemek için: SEMAGUNCELLE.', l.length, { list: l.slice(0, 3).map((f) => f.message).join(' · ') + (l.length > 3 ? ' …' : '') });
  } catch (err) { console.warn('Güncellik denetimi', err); return '⚠ ' + t('Çizimdeki sonuçların güncelliği kontrol edilemedi: {msg}', { msg: err.message }); }
};

// ---------------- SEMAGUNCELLE ----------------
const KIND = { tek: N_('tek hat ve cetvel'), kolon: N_('kolon şeması'), koruma: N_('KORUMA grafiği'), tcc: N_('TCC grafiği'), ges: N_('FV tek hat şeması'), gorunus: N_('pano ön görünüşü'), metraj: N_('METRAJ tablosu') };
const WHY = {
  gone: N_('kaynağı projede yok'), old: N_('eski sürümde yerleştirilmiş, parçaları tanınmıyor; silip yeniden yerleştirin'), locked: N_('kilitli katman'),
  moved: N_('çoğu silinmiş, parçaları ayrı ayrı taşınmış ya da aynalanmış; silip yeniden yerleştirin'), error: N_('hesaplanamadı'), edited: N_('blok elle değiştirilmiş; silip yeniden yerleştirin'),
};
const nameOf = (x) => x.text || ((x.kind === 'tek' || x.kind === 'gorunus') && x.name ? `${x.name}: ${t(KIND[x.kind])}` : t(KIND[x.kind]));

/** Eskiyen bütün şemaları yerinde, tek geri alma adımıyla yeniden çizer → {done, left} */
export function refreshPlaced() {
  const H = getHost(), doc = H.modelDoc;
  if (H.app.inLayout) { H.app.message(t('Tek hat şeması model alanına yerleştirilir — Model sekmesine geçin'), true); return { done: [], left: [] }; } // geri alma adımı modelin yığınındadır
  const ctx = createContext({ doc, project: H.project?.() || { list: [] } });
  const list = stalePlaced(doc, nowOf(ctx), Object.keys(PLACED));
  const r = redrawPlaced(doc, list, ctx, (e, a, [x, y]) => transformEntity(e, mul(translate(x, y), mul(rotate(a), translate(-x, -y)))));
  const g = FRONT.renew ? FRONT.renew(ctx, FRONT.stale(ctx)) : { done: [], left: [], hooks: null };
  r.done.push(...g.done); r.left.push(...g.left);
  if (g.hooks) g.hooks.redo();
  if (r.ents.length || r.gone.length) {
    doc.addEntities(t('Şemaları güncelle'), r.ents, r.gone);
    const op = doc.undoStack?.at(-1), prev = op?.hooks; // görünüşlerin blok tanımı aynı geri alma adımındadır
    if (g.hooks && op) op.hooks = { ...prev, undo: () => { prev?.undo?.(); g.hooks.undo(); }, redo: () => { g.hooks.redo(); prev?.redo?.(); } };
  } else if (g.hooks) doc.commit(t('Şemaları güncelle'), [], g.hooks);
  if (r.done.length) { H.renderLayers?.(); H.editor?.sel?.clear?.(); H.editor?.selectionChanged?.(); }
  const left = [...r.left, ...unmarkedPlaced(doc).filter((x) => !(x.kind === 'ges' && x.name && PLACED.ges.now(ctx, x.name) === `ges|00|${x.name}`)).map((x) => ({ ...x, why: 'old' }))]; // izli FV şeması yazılarından güncel bulunduysa söylenecek bir şey yok
  H.app.message([
    r.done.length ? tn('{n} şema yerinde yenilendi: {list}. Geri almak için U.', r.done.length, { list: r.done.map(nameOf).join(', ') }) : left.length ? '' : t('Yenilenecek şema yok: çizimdekiler güncel.'),
    left.length ? t('Yenilenemedi: {list}.', { list: left.map((x) => `${nameOf(x)} (${t(WHY[x.why])}${x.msg ? `: ${x.msg}` : ''})`).join('; ') }) : '',
  ].filter(Boolean).join(' '), !!left.length);
  return { done: r.done, left };
}
registerCommand(['SEMAGUNCELLE', 'ŞEMAGÜNCELLE', 'SEMAYENILE', 'ŞEMAYENİLE', 'UPDATEDIAGRAMS'], 'semaguncelle');
registerAction('semaguncelle', () => { refreshPlaced(); });
registerMenuItem({ label: t('Çizimdeki eski şemaları yerinde yenile'), kbd: 'SEMAGUNCELLE', run: () => getHost()?.editor.run('semaguncelle') });
