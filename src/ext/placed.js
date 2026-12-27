// Çizime yerleştirilen şemaların güncelliği: KORUMA grafiği kuralı, yazdırmadan önceki uyarı ve SEMAGUNCELLE (eskiyenleri yerinde yeniden çizer).
// Saf mantık: src/panelmark.js · Türleri kaydeden: cabinet.js (tek hat + cetvel, kolon), mvprot.js (KORUMA), pvelec.js (GESSLD) · Belge: docs/features/pano-tutarlilik.md
import { registry, registerCommand, registerAction, registerMenuItem, getHost } from '../ext-api.js';
import { registerPack, listPacks, evaluate, createContext } from '../rules.js';
import { PLACED, stalePlaced, unmarkedPlaced, redrawPlaced } from '../panelmark.js';
import { transformEntity } from '../document.js';
import { rotate, translate, mul } from '../geometry.js';
import { evalOptions } from './rules.js';
import { t, tn, N_ } from '../i18n.js';

const nowOf = (ctx) => (m) => PLACED[m.kind].now(ctx, m.name);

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
  }],
});

// ---------------- yazdırmadan önce ----------------
/** Çizimdeki sonuç, yazı ya da şemanın eskidiğini (ya da güncelliğinin bilinmediğini) söyleyen kurallar */
export const STALE_CODES = new Set(['PANO.CIZIMESKI', 'PANO.SEMAESKI', 'PROT.CIZIMESKI', 'AYDG.BAYAT', 'ARC.LABEL', 'LPS.STALE', 'PVE.SLD']);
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
const KIND = { tek: N_('tek hat ve cetvel'), kolon: N_('kolon şeması'), koruma: N_('KORUMA grafiği'), ges: N_('FV tek hat şeması') };
const WHY = {
  gone: N_('kaynağı projede yok'), old: N_('eski sürümde yerleştirilmiş, parçaları tanınmıyor; silip yeniden yerleştirin'), locked: N_('kilitli katman'),
  moved: N_('parçaları ayrı ayrı taşınmış ya da aynalanmış; silip yeniden yerleştirin'), error: N_('hesaplanamadı'),
};
const nameOf = (x) => (x.kind === 'tek' ? `${x.name}: ${t(KIND.tek)}` : x.text || t(KIND[x.kind]));

/** Eskiyen bütün şemaları yerinde, tek geri alma adımıyla yeniden çizer → {done, left} */
export function refreshPlaced() {
  const H = getHost(), doc = H.modelDoc;
  if (H.app.inLayout) { H.app.message(t('Tek hat şeması model alanına yerleştirilir — Model sekmesine geçin'), true); return { done: [], left: [] }; } // geri alma adımı modelin yığınındadır
  const ctx = createContext({ doc, project: H.project?.() || { list: [] } });
  const list = stalePlaced(doc, nowOf(ctx), Object.keys(PLACED));
  const r = redrawPlaced(doc, list, ctx, (e, a, [x, y]) => transformEntity(e, mul(translate(x, y), mul(rotate(a), translate(-x, -y)))));
  if (r.done.length) { doc.addEntities(t('Şemaları güncelle'), r.ents, r.gone); H.renderLayers?.(); H.editor?.sel?.clear?.(); H.editor?.selectionChanged?.(); }
  const left = [...r.left, ...unmarkedPlaced(doc).map((x) => ({ ...x, why: 'old' }))];
  H.app.message([
    r.done.length ? tn('{n} şema yerinde yenilendi: {list}. Geri almak için U.', r.done.length, { list: r.done.map(nameOf).join(', ') }) : left.length ? '' : t('Yenilenecek şema yok: çizimdekiler güncel.'),
    left.length ? t('Yenilenemedi: {list}.', { list: left.map((x) => `${nameOf(x)} (${t(WHY[x.why])}${x.msg ? `: ${x.msg}` : ''})`).join('; ') }) : '',
  ].filter(Boolean).join(' '), !!left.length);
  return { done: r.done, left };
}
registerCommand(['SEMAGUNCELLE', 'ŞEMAGÜNCELLE', 'SEMAYENILE', 'ŞEMAYENİLE', 'UPDATEDIAGRAMS'], 'semaguncelle');
registerAction('semaguncelle', () => { refreshPlaced(); });
registerMenuItem({ label: t('Çizimdeki eski şemaları yerinde yenile'), kbd: 'SEMAGUNCELLE', run: () => getHost()?.editor.run('semaguncelle') });
