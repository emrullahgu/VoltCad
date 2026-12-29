// Kural paketi "tray3d": 3B kablo tavası doluluğu ve güzergâh bulguları (Dalga 3C sweeptray) — saf mantık, DOM yok.
// Çizimden (`_tray` etiketli tava parçaları) ve belge durumundan (doc._tray3d: ayarlar, seçili kablolar, çizim birimi)
// okur; proje DEĞİŞMEZ. Paket src/ext/sweeptray.js tarafından kaydedilir (registerTray3dPack). Belge: docs/features/sweeptray.md
import { findingId, registerPack, getPack } from '../rules.js';
import { analyzeTrays, trayStateOf, unroutedOf } from '../tray3d.js';
import { t, numLocale } from '../i18n.js';

export const TRAY_CLAUSE = t('Doluluk = Σ π·d²/4 ÷ (w·h·faydalı oran); sınır proje girdisidir (yaygın uygulama %40–50, doğrulanmalı). ')
  + t('Tava ürün/deney standardı IEC 61537 doluluk sınırı vermez; grup azaltma katsayıları IEC 60364-5-52 Tablo B.52.20/B.52.21.');

export const TRAY_CODES = {
  'TAVA.DOLULUK': { severity: 'error', title: t('Kablo tavası doluluğu proje sınırını aşıyor'), clause: TRAY_CLAUSE, fix: t('Daha geniş / yüksek tava seçin, kabloları başka tavaya dağıtın ya da sınırı proje şartnamesine göre gözden geçirin (TAVADOLULUK)') },
  'TAVA.DOLULUK.ESIK': { severity: 'warning', title: t('Kablo tavası doluluğu uyarı eşiğinin üstünde'), clause: TRAY_CLAUSE, fix: t('Genişleme payı için tava boyutunu gözden geçirin (TAVADOLULUK)') },
  'TAVA.GUZERGAH': { severity: 'warning', title: t('Kablo tava ağı üzerinden güzergâhlanamadı'), clause: t('TAVA3B: iniş boyu en çok değeri ve ağ bağlantısı'), fix: t('Tava parçalarının birleştiğini (uç / T noktaları) ve pano / yük sembollerinin ağa yakın olduğunu denetleyin (TAVA3B)') },
  'TAVA.BOY': { severity: 'warning', title: t('Cetveldeki kablo boyu 3B tava güzergâhından farklı'), clause: t('Gerilim düşümü (ΔU) cetvel boyuyla hesaplanır: IEC 60364-5-52 madde 525'), fix: t('TAVA3B penceresinde "Devrelere yaz" ile 3B boyu cetvele aktarın') },
  'TAVA.CAP': { severity: 'info', title: t('Doluluk hesabında kablo dış çapı tahmini'), clause: t('Tahmin (kabul) — üretici kataloğundaki dış çap girilmeli'), fix: t('TAVA3B penceresinde kablonun dış çapını (mm) girin') },
};

const fmt = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(), { maximumFractionDigits: d }));
const pct = (v) => `%${fmt(v * 100, 1)}`;

/**
 * Ham bulgular. doc: model belgesi; project: {list}. Tava parçası ya da seçili kablo yoksa boş.
 * @param {{tolL?: number}} o  tolL: TAVA.BOY için mutlak tolerans (m, varsayılan 0,5) — ayrıca %5 bağıl
 */
export function trayFindings(doc, project, { tolL = 0.5 } = {}) {
  if (!doc) return [];
  const st = trayStateOf(doc);
  const sel = st.sel || {};
  if (!Object.values(sel).some((s) => s?.on)) return [];
  let A;
  try { A = analyzeTrays(doc, project, { unitMm: st.unitMm, settings: st.settings, sel }); } catch { return []; }
  if (!A.net.edges.length) return [];
  const out = [];
  const segUid = new Map(A.net.segs.map((s) => [s.id, s.uid]));
  for (const f of A.fills) {
    if (f.status === 'ok') continue;
    const uid = segUid.get(f.segId);
    const refs = { uids: uid ? [uid] : [], panel: null, circuit: null, ents: [{ sheet: 'Model', id: f.segId, uid }] };
    const name = f.tray.name || `${f.tray.w}×${f.tray.h}`;
    if (f.status === 'unk' && !f.unknown.length && !(f.fill > f.warn + 1e-9)) continue; // güzergâhsız kablo: aşağıda tek bulgu
    if (f.unknown.length && f.status === 'unk') {
      out.push({ code: 'TAVA.DOLULUK', severity: 'unchecked', key: `${uid || f.segId}|${f.edge}|boyut`, refs, message: t('Tava {name} (kenar {v1}): doluluk kontrol edilemedi, {n} kablonun kesiti ve dış çapı bilinmiyor', { name, v1: f.edge + 1, n: f.unknown.length }) });
      continue;
    }
    const code = f.status === 'over' ? 'TAVA.DOLULUK' : 'TAVA.DOLULUK.ESIK';
    out.push({
      code, key: `${uid || f.segId}|${f.edge}`, refs, data: { fill: f.fill, limit: f.limit, warn: f.warn, area: f.area, usable: f.usableArea, n: f.keys.length },
      message: t('Tava {name} (kenar {v1}): doluluk {fill} > {v2} — {length} kablo, Σ {area} mm² / {usableArea} mm²', { name, v1: f.edge + 1, fill: pct(f.fill), v2: f.status === 'over' ? t('sınır {limit}', { limit: pct(f.limit) }) : t('uyarı {warn}', { warn: pct(f.warn) }), length: f.keys.length, area: fmt(f.area, 0), usableArea: fmt(f.usableArea, 0) }),
    });
  }
  const eksik = unroutedOf(A.results);
  if (eksik.length) out.push({ code: 'TAVA.DOLULUK', severity: 'unchecked', key: 'guzergahsiz', refs: { uids: [], panel: null, circuit: null, ents: [] }, message: t('Tava doluluğu kontrol edilemedi, güzergâhı bulunamayan kablo: {list}', { list: eksik.map((r) => (r.kind === 'feeder' ? t('{panel} beslemesi', { panel: r.panel }) : `${r.panel}/${r.no}`)).join(', ') }) });
  for (const r of A.results) {
    const refs = { uids: [], panel: r.panel, circuit: r.kind === 'feeder' ? null : r.no, ents: [] };
    const label = r.kind === 'feeder' ? `${r.panel} beslemesi` : `${r.panel}/${r.no}`;
    if (!r.ok || r.failed) {
      out.push({ code: 'TAVA.GUZERGAH', key: `${r.key}|guz`, refs, message: `${label}: ${r.reason || t('güzergâh bulunamadı')}${r.ok ? t(' ({failed} yük için; boy güzergâhı bulunan en uzak yükle hesaplandı)', { failed: r.failed }) : ''}` });
    }
    if (r.ok && !r.failed && r.Lm != null && Math.abs((+r.oldL || 0) - r.Lm) > Math.max(tolL, 0.05 * r.Lm)) {
      out.push({ code: 'TAVA.BOY', key: `${r.key}|boy`, refs, data: { L: +r.oldL || 0, L3d: r.Lm }, message: t('{label}: cetvelde L = {v1} m, 3B tava güzergâhı {Lm} m', { label, v1: fmt(+r.oldL || 0), Lm: fmt(r.Lm) }) });
    }
    if (r.cable?.estimated) {
      out.push({ code: 'TAVA.CAP', key: `${r.key}|cap`, refs, message: t('{label}: dış çap tahmini {od} mm ({v1})', { label, od: fmt(r.cable.od), v1: r.run?.cable || t('kablo adı yok') }) });
    }
  }
  return out;
}

function ctxFindings(ctx) {
  if (ctx._trayF) return ctx._trayF;
  ctx._trayF = trayFindings(ctx?.doc, ctx?.project).map((x) => ({ ...x, clause: TRAY_CODES[x.code]?.clause || '', id: findingId(x.code, x.refs, x.key) }));
  return ctx._trayF;
}

export const TRAY3D_PACK = {
  id: 'tray3d', name: t('3B kablo tavası (doluluk, güzergâh)'), version: '1', source: 'tray3d',
  desc: t('TAVA.DOLULUK / DOLULUK.ESIK (proje sınırı), TAVA.GUZERGAH, TAVA.BOY (cetvel boyu ↔ 3B güzergâh), TAVA.CAP (tahmini çap)'),
  rules: Object.entries(TRAY_CODES).map(([code, x]) => ({
    code, scope: 'project', severity: x.severity, clause: x.clause, fix: x.fix, title: x.title, fixCmd: code.startsWith('TAVA.DOLULUK') ? 'TAVADOLULUK' : 'TAVA3B',
    check: (t, ctx) => ctxFindings(ctx).filter((f) => f.code === code),
  })),
};

/** Paketi yerleşik olarak kaydeder (yinelenen çağrı zararsız) */
export function registerTray3dPack() {
  const cur = getPack(TRAY3D_PACK.id);
  if (!(cur && cur.builtin && cur.rules === TRAY3D_PACK.rules)) registerPack({ ...TRAY3D_PACK, builtin: true });
  return TRAY3D_PACK.id;
}
