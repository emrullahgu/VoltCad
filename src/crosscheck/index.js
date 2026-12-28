// Çapraz kontrol — bitmiş projenin parçaları (plan, pano cetveli, tek hat, kolon şeması, PANO verisi) birbirini tutuyor mu.
// Yapay zekâ yok, ağ yok, çizime dokunmaz; yalnız okur ve karşılaştırır. Saf mantık, DOM yok.
// Belge: docs/arastirma/2026-12-28-capraz-kontrol.md
import { t, fmtNum } from '../i18n.js';
import { flattenDrawing } from './flatten.js';
import { readSchedules } from './schedule.js';
import { readDiagrams, readRiser } from './diagram.js';
import { readPlan } from './plan.js';
import { readProject } from './project.js';
import { compareDocs, rank } from './compare.js';
import { boardKey, CERTAIN } from './values.js';

/**
 * Çizimdeki belgeler (karşılaştırmadan): pencerede "ne okundu" listesi için.
 * @returns {{docs: object[], plan: object|null, unread: object[], entities: number}}
 */
export function readDocuments(doc, { panels = null, source = null } = {}) {
  const spaces = flattenDrawing(doc), docs = [], unread = [], boxes = new Map();
  for (const S of spaces) {
    const c = readSchedules(S);
    const d = readDiagrams(S, c.list), r = readRiser(S);
    c.list = c.list.filter((x) => !x.taken); // şemanın altındaki şerit cetvel şemanın parçasıdır
    for (const D of c.list) docs.push({ ...D, kind: 'schedule', form: D.kind, space: S.space });
    for (const D of [...d.list, ...r]) docs.push({ ...D, space: S.space });
    unread.push(...c.unread.map((x) => ({ ...x, kind: 'schedule', space: S.space })), ...d.unread.map((x) => ({ ...x, kind: 'diagram', space: S.space })));
    boxes.set(S, [...c.list, ...d.list].map((x) => x.box));
  }
  const project = panels ? readProject(panels, source) : [];
  const known = new Set([...docs, ...project].filter((D) => D.name?.v).map((D) => boardKey(D.name.v)));
  // plan: en çok linyesi olan çizim alanı (model ya da pafta); ötekiler ikinci kopya olabilir, toplanmaz
  let plan = null;
  const others = [];
  for (const S of spaces) { const p = readPlan(S, boxes.get(S), known); if (!p) continue; p.space = S.space; if (!plan || p.circuits.size > plan.circuits.size) { if (plan) others.push(plan); plan = p; } else others.push(p); }
  for (const p of others) if (p.circuits.size) unread.push({ kind: 'plan', name: '', ids: [], text: '', space: p.space, skipped: true });
  if (plan) {
    const by = new Map();
    for (const c of plan.circuits.values()) { if (!by.has(c.board)) by.set(c.board, []); by.get(c.board).push(c); }
    const all = plan.total.priz + plan.total.aydinlatma, partial = plan.unassigned.priz + plan.unassigned.aydinlatma > all * 0.1 || !all;
    for (const [k, list] of by) {
      const name = plan.names.get(k) || docs.concat(project).find((D) => D.name?.v && boardKey(D.name.v) === k)?.name.v || k, conf = list.some((c) => c.conf === CERTAIN) ? CERTAIN : 'probable';
      docs.push({ kind: 'plan', space: plan.space, partial, ids: [], rcdSeen: false, name: { v: name, text: name, ids: list.flatMap((c) => c.ids).slice(0, 50), conf }, rows: list.map((c) => ({ ids: c.ids, no: { v: c.no, text: c.no, ids: c.ids, conf: c.conf }, breaker: c.breaker, cable: c.cable, P: c.P, rcd: c.rcd, phase: c.phase, L: c.L, nPriz: c.nPriz, nLight: c.nLight })) });
    }
  }
  docs.push(...project);
  return { docs, plan, unread, entities: spaces.reduce((a, S) => a + S.count, 0) };
}

/**
 * Bütün karşılaştırma.
 * @param {object} doc çizim (CadDocument); yabancı çizim de olur
 * @param {{panels?: object[], source?: object}} o PANO verisi (varsa)
 * @returns {{items, conflicts, unknown, summary: {compared, same, conflicts, unknown, reasons}, text, documents, unread, orphans}}
 *  items: {field, board, circuit, outcome, conf, severity, values: [{source, v, text, ids, conf, odd, missing}], message}
 */
export function crossCheck(doc, o = {}) {
  const R = readDocuments(doc, o);
  const { items } = compareDocs(R.docs, { tags: R.plan?.tags || [] });
  for (const x of items) x.message = message(x);
  const conflicts = rank(items.filter((x) => x.outcome === 'conflict')), unknown = rank(items.filter((x) => x.outcome === 'unknown')), same = items.length - conflicts.length - unknown.length;
  const reasons = {};
  for (const x of unknown) reasons[x.reason] = (reasons[x.reason] || 0) + 1;
  const summary = { compared: same + conflicts.length, same, conflicts: conflicts.length, unknown: unknown.length, reasons };
  return {
    items: [...conflicts, ...unknown, ...rank(items.filter((x) => x.outcome === 'same'))], conflicts, unknown, summary, text: summaryText(summary),
    documents: R.docs.map((D) => ({ kind: D.kind, form: D.form, space: D.space || '', name: D.name?.v || '', rows: D.rows.length, ids: D.ids, badRows: D.badRows || 0, guessed: !!D.nameGuess })),
    unread: R.unread.map((x) => ({ ...x, message: unreadText(x) })), orphans: R.plan?.orphans || [], entities: R.entities,
  };
}

// ------------------------------------------------------------------ cümleler

const field = (x) => {
  if (x.feeder) return { section: t('besleme kablosu kesiti'), type: t('besleme kablosu tipi'), L: t('besleme uzunluğu') }[x.field];
  return {
    main: t('ana şalter akımı'), mainRcd: t('ana KAK'), In: t('koruma akımı'), curve: t('açma eğrisi'), section: t('kablo kesiti'), type: t('kablo tipi'), rcd: t('KAK'), phase: t('faz'), P: t('güç'), L: t('uzunluk'),
    nPriz: t('priz adedi'), nLight: t('armatür adedi'), sum: t('toplam güç'), demand: t('talep gücü'), parent: t('beslendiği pano'), name: t('pano adı'), no: t('linye numarası'), circuit: t('linye'), board: t('pano'),
  }[x.field];
};
const num = (v) => fmtNum(+v, 3);
/** Değer kısa ve ortak biçimde (özgün yazı values[].text içindedir) */
function shown(x, o) {
  const v = o.v;
  switch (x.field) {
    case 'main': case 'In': return `${num(v)} A`;
    case 'P': case 'sum': case 'demand': return `${num(v)} kW`;
    case 'L': return `${num(v)} m`;
    case 'rcd': case 'mainRcd': return v.idn === 0 ? t('yok') : v.idn == null ? t('var (değeri yazmıyor)') : `${v.idn} mA${v.type ? ` ${v.type}` : ''}`;
    case 'phase': return v.n === 3 ? '3F' : v.ph || '1F';
    case 'section': return v.raw || `${v.n > 1 ? `${v.n}x` : ''}${v.n > 1 ? '(' : ''}${v.cores ? `${v.cores}x` : ''}${num(v.S)}${v.red.map((s) => `+${num(s)}`).join('')}${v.n > 1 ? ')' : ''} mm²`;
    case 'type': return v.join(' / ');
    case 'parent': return o.shown || o.text;
    case 'name': case 'no': return o.text.length <= 40 ? o.text : v;
    default: return String(v);
  }
}
function at(o, v) {
  if (o.computed) return t('satırların toplamı {v}', { v });
  const s = { schedule: t('pano cetvelinde {v}', { v }), diagram: t('tek hat şemasında {v}', { v }), riser: t('kolon şemasında {v}', { v }), plan: t('planda {v}', { v }), project: t('PANO verisinde {v}', { v }) }[o.source];
  return o.at ? t('{where} ({name} çıkışı)', { where: s, name: o.at }) : s;
}
const placeName = (s) => ({ schedule: t('pano cetveli'), diagram: t('tek hat şeması'), riser: t('kolon şeması'), plan: t('plan'), project: t('PANO verisi') }[s]);
const names = (list) => [...new Set(list.map((o) => placeName(o.source)))].join(', ');

const whereText = (x) => {
  const board = x.board || t('adı okunamayan pano');
  return x.child ? t('{board}, {name} çıkışı', { board, name: x.child }) : x.circuit ? t('{board}, linye {no}', { board, no: x.circuit }) : board;
};
/** Bir maddenin düz cümlesi */
export function message(x) {
  const where = whereText(x), f = field(x);
  if (x.outcome === 'conflict') {
    const gone = x.values.filter((o) => o.missing), have = x.values.filter((o) => !o.missing);
    let s = gone.length ? t('{where}: şurada var: {have}; şurada yok: {gone}.', { where, have: names(have), gone: names(gone) }) : null;
    if (!s) {
      const seen = new Set(), list = [];
      for (const o of have) { if (o.v == null || o.conf === 'unreadable') continue; const q = at(o, shown(x, o)); if (!seen.has(q)) { seen.add(q); list.push(q); } }
      s = t('{where}: {field} birbirini tutmuyor: {list}.', { where, field: f, list: list.join(', ') });
    }
    return x.conf === CERTAIN ? s : `${s} ${t('(Olası: okunan değerlerden biri kesin değil.)')}`;
  }
  if (x.outcome === 'same') return t('{where}: {field} aynı ({src}).', { where, field: f, src: names(x.values) });
  const why = {
    single: t('yalnız bir yerde yazıyor'), unreadable: t('değer okunamadı'), notation: t('yazılışlar karşılaştırılabilir değil'), noname: t('belgenin pano adı okunamadı'),
    duplicate: t('aynı numara birden çok satırda geçiyor'), spare: t('yedek devre'), weak: t('plandaki numaranın linye olduğu kesin değil'), explained: t('güç çelişkisi giderilince yeniden bakılmalı'),
    systematic: t('sütun bütün linyelerde farklı: başka bir şeyi gösteriyor ya da yanlış okunmuş olabilir'), partial: t('belge bütünüyle okunmamış olabilir: birçok linyesi eksik görünüyor'),
    doubtful: t('okunan değerler kendi içinde tutarsız: sütun ya da birim yanlış anlaşılmış olabilir'), twins: t('aynı adı taşıyan iki belgenin içeriği büsbütün ayrı'), shifted: t('değerler komşu linyedekilerle aynı: numaralar bir belgede kaymış ya da yazılar yanlış linyeyle eşleşmiş olabilir'), absent: t('öteki belgelerde bu pano bulunamadı ya da adı okunamadı'),
  }[x.reason];
  return t('{where}: {field} karşılaştırılamadı ({src}): {why}.', { where, field: f, src: names(x.values), why });
}
/** Okumanın kendisinden kuşkulanılan nedenler: "çelişki yok" cümlesi bunları gizlemez */
const DOUBT = ['shifted', 'systematic', 'partial', 'doubtful', 'twins'];
function summaryText(q) {
  const k = DOUBT.reduce((a, r) => a + (q.reasons[r] || 0), 0), s = countText(q);
  return k ? `${s} ${t('{k} maddede okuma kuşkulu: bunlara gözle bakın.', { k })}` : s;
}
function countText({ compared, conflicts, unknown }) {
  if (!compared) return t('Karşılaştırılacak ortak bilgi bulunamadı; {m} madde karşılaştırılamadı.', { m: unknown });
  if (!conflicts) return t('Çelişki yok: {n} madde karşılaştırıldı, {m} madde karşılaştırılamadı.', { n: compared, m: unknown });
  return t('{c} çelişki bulundu: {n} madde karşılaştırıldı, {m} madde karşılaştırılamadı.', { c: conflicts, n: compared, m: unknown });
}
const unreadText = (x) => (x.skipped ? t('{space} paftasındaki plan karşılaştırmaya katılmadı: linyeleri başka bir çizim alanından okundu.', { space: x.space || 'Model' })
  : x.kind === 'schedule' ? t('{name}: cetvel başlığı var, satırları okunamadı.', { name: x.name }) : t('{name}: tek hat şeması başlığı var, çıkışları okunamadı.', { name: x.name }));
