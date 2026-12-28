// Çapraz kontrol — sonucun görünümü ve ondan üretilen PDF / CSV. Pencere (src/ext/crosscheckui.js) ve rapor aynı görünümü (buildView) kullanır:
// rapor pencereden fazlasını söylemez. Saf mantık, DOM yok. Belge: docs/features/capraz-kontrol.md
import { PdfDoc } from '../pdfdoc.js';
import { csvRow } from '../csvout.js';
import { tOut, tnOut } from '../i18n.js';
import { dateTimeOut, dateTimeUi } from '../i18nout.js';
import { boardKey, CERTAIN } from './values.js';
import { UI, OUT } from './text.js';

/** Çelişkinin kimliği: yeri + iki tarafın değerleri. Değerlerden biri değişince kimlik de değişir, "biliniyor" işareti düşer */
export function knownId(x) {
  const side = (o) => `${o.source}${o.at ? `@${o.at}` : ''}=${o.missing ? '-' : JSON.stringify(o.v ?? o.text ?? null)}`;
  return `${[x.field, boardKey(x.board || ''), x.circuit || '', x.child || '', x.feeder ? 'f' : ''].join('|')}#${[...new Set(x.values.map(side))].sort().join(';')}`;
}

/**
 * @param {object} res crossCheck / startCheck sonucu
 * @param {{known?: object, stale?: boolean, at?: number, file?: string, spaces?: string[], panels?: boolean}} o
 *  known: {knownId: …}; spaces: bakılan çizim alanları ('' model); panels: PANO verisi de katıldı mı
 * @param {boolean} out çıktı dilinde mi (PDF / CSV)
 */
export function buildView(res, o = {}, out = false) {
  const L = out ? OUT : UI, { t, tn } = L, place = (s) => s || t('Model alanı');
  const docs = res.documents.map((D) => ({
    kind: D.kind, what: L.placeName(D.kind), name: D.name || t('adı okunamayan pano'), place: D.kind === 'project' ? '' : place(D.space), rows: D.rows, status: D.status, statusText: L.statusName(D.status),
    why: [...(D.area ? [t('elle gösterilen alan')] : []), ...D.why.map(L.whyDoc)].join('; '), ids: D.ids || [], box: D.box, space: D.space,
  }));
  for (const x of res.unread) docs.push({ kind: x.kind, what: L.placeName(x.kind), name: x.name || '', place: place(x.space), rows: 0, status: x.skipped ? 'skip' : 'none', statusText: x.skipped ? t('karşılaştırılmadı') : L.statusName('none'), why: L.unreadText(x), ids: x.ids || [], box: x.box || null, space: x.space || '' });
  const ORD = ['schedule', 'diagram', 'riser', 'plan', 'project'];
  docs.sort((a, b) => ORD.indexOf(a.kind) - ORD.indexOf(b.kind));
  // hiç bulunmayan tür de söylenir: susmak "bakıldı, sorun yok" sanılır
  const absent = ORD.filter((k) => (k !== 'project' || o.panels !== false) && !docs.some((d) => d.kind === k)).map(L.placeName);
  const n = (s) => docs.filter((d) => d.status === s && d.kind !== 'project').length;
  const side = (x, v) => ({ label: v.at ? `${L.placeName(v.source)} (${v.at})` : L.placeName(v.source), text: L.found(x, v), conf: L.confName(v), ids: v.missing ? [] : v.ids || [] });
  /** Aynı belgede aynı yazan değerler tek satırdır */
  const sides = (x) => {
    const seen = new Map();
    for (const v of x.values) { const s = side(x, v), k = `${s.label}|${s.text}|${s.conf}`, w = seen.get(k); if (w) w.ids = [...new Set([...w.ids, ...s.ids])]; else seen.set(k, s); }
    return [...seen.values()];
  };
  const all = res.conflicts.map((x) => {
    const id = knownId(x);
    return { id, known: Object.hasOwn(o.known || {}, id), severity: x.severity, severityText: L.severityName(x.severity), conf: x.conf === CERTAIN ? t('kesin') : t('olası'), message: L.message(x), sides: sides(x) };
  });
  const groups = new Map();
  for (const x of res.unknown) { if (!groups.has(x.reason)) groups.set(x.reason, []); groups.get(x.reason).push(x); }
  const known = all.filter((x) => x.known);
  return {
    title: t('Çapraz kontrol'), notice: t('Deneme: sonuç elle denetimin yerine geçmez'), file: o.file || '', at: o.at ? (out ? dateTimeOut : dateTimeUi)(o.at) : '',
    scope: [...(o.spaces || []).map(place), ...(o.panels === false ? [] : [L.placeName('project')])].join(', '),
    stale: o.stale ? t('Eski sonuç: çizim ya da proje verisi bu denetimden sonra değişti.') : '',
    docs, absent: absent.length ? t('Bulunamadı: {list}.', { list: absent.join(', ') }) : '',
    count: t('Çizimdeki belgeler: {a} okundu, {b} kısmen okundu, {c} okunamadı.', { a: n('ok'), b: n('part'), c: n('none') }),
    summary: L.summaryText(res.summary) + (known.length ? ` ${tn('Çelişkilerin {n} tanesi biliniyor olarak işaretli.', known.length)}` : ''),
    conflicts: all.filter((x) => !x.known), known,
    unknown: [...groups].sort((a, b) => b[1].length - a[1].length).map(([reason, list]) => ({ reason, text: L.reason(reason), items: list.map((x) => ({ message: L.message(x), sides: sides(x) })) })),
  };
}

const sideText = (s) => `${s.label}: ${s.text} (${s.conf})`;

/** CSV (ayırıcı ve ondalık çıktı dilinde) */
export function crosscheckCsv(res, o) {
  const V = buildView(res, o, true), R = [];
  R.push([V.title, V.notice]);
  if (V.stale) R.push(['', V.stale]);
  R.push([tOut('Tarih'), V.at], [tOut('Çizim'), V.file], [tOut('Bakılan yerler'), V.scope], [tOut('Sonuç'), V.summary], ['', V.count]);
  if (V.absent) R.push(['', V.absent]);
  R.push([], [tOut('Belge'), tOut('Pano'), tOut('Yer'), tOut('Satır'), tOut('Durum'), tOut('Neden')]);
  for (const d of V.docs) R.push([d.what, d.name, d.place, d.rows ? String(d.rows) : '', d.statusText, d.why]);
  const n = Math.max(2, ...[...V.conflicts, ...V.known, ...V.unknown.flatMap((g) => g.items)].map((x) => x.sides.length));
  R.push([], [tOut('Tür'), tOut('Önem'), tOut('Güven'), tOut('Açıklama'), ...Array.from({ length: n }, (_, i) => tOut('Taraf {n}', { n: i + 1 }))]);
  for (const x of V.conflicts) R.push([tOut('çelişki'), x.severityText, x.conf, x.message, ...x.sides.map(sideText)]);
  for (const x of V.known) R.push([tOut('biliniyor'), x.severityText, x.conf, x.message, ...x.sides.map(sideText)]);
  for (const g of V.unknown) for (const x of g.items) R.push([tOut('karşılaştırılamadı'), '', '', x.message, ...x.sides.map(sideText)]);
  return '\ufeff' + R.map((r) => csvRow(r)).join('\r\n') + '\r\n';
}

const RED = '0.75 0.1 0.1', AMBER = '0.65 0.45 0', GREY = '0.4 0.4 0.45';
/** @returns {Promise<Uint8Array>} */
export async function buildCrosscheckPdf(res, o) {
  const V = buildView(res, o, true);
  const D = new PdfDoc({ header: `VoltCAD — ${V.title}`, footer: [V.file, V.notice].filter(Boolean).join(' · ').slice(0, 120), title: V.title });
  D.heading(V.title, 1);
  D.para(V.notice, 10.5, { bold: true, color: AMBER });
  if (V.stale) D.para(V.stale, 10, { bold: true, color: RED });
  D.kv([[tOut('Tarih'), V.at], [tOut('Çizim'), V.file], [tOut('Bakılan yerler'), V.scope]]);
  D.heading(tOut('Okunan ve okunamayan belgeler'), 2);
  D.para([V.count, V.absent].filter(Boolean).join(' '), 9);
  const col = { part: AMBER, none: RED, skip: GREY };
  if (V.docs.length) {
    D.table([{ t: tOut('Belge'), w: 28 }, { t: tOut('Pano'), w: 26 }, { t: tOut('Yer'), w: 28 }, { t: tOut('Satır'), w: 12, align: 'right' }, { t: tOut('Durum'), w: 22 }, { t: tOut('Neden'), w: 58 }],
      V.docs.map((d) => ({ cells: [d.what, d.name, d.place, d.rows ? String(d.rows) : '', d.statusText, d.why], colors: [null, null, null, null, col[d.status] || null] })), { pt: 8 });
  }
  D.heading(tOut('Sonuç'), 2);
  D.para(V.summary, 10.5, { bold: true, color: V.conflicts.length ? RED : null });
  const table = (list) => D.table([{ t: tOut('Önem'), w: 16 }, { t: tOut('Güven'), w: 14 }, { t: tOut('Açıklama'), w: 74 }, { t: tOut('Belgelerde yazan'), w: 70 }],
    list.map((x) => ({ cells: [x.severityText, x.conf, x.message, x.sides.map(sideText).join('; ')] })), { pt: 7.5 });
  if (V.conflicts.length) { D.heading(tOut('Çelişkiler'), 2); table(V.conflicts); }
  if (V.known.length) { D.heading(tOut('Biliniyor olarak işaretlenenler'), 2); table(V.known); }
  if (V.unknown.length) {
    D.heading(tOut('Karşılaştırılamayanlar'), 2);
    for (const g of V.unknown) {
      D.para(`${g.text}: ${tnOut('{n} madde', g.items.length)}`, 9, { bold: true });
      D.table([{ t: tOut('Açıklama'), w: 104 }, { t: tOut('Belgelerde yazan'), w: 70 }], g.items.map((x) => ({ cells: [x.message, x.sides.map(sideText).join('; ')] })), { pt: 7 });
    }
  }
  return D.build();
}
