// Çapraz kontrol — bitmiş projenin parçaları (plan, pano cetveli, tek hat, kolon şeması, PANO verisi) birbirini tutuyor mu.
// Yapay zekâ yok, ağ yok, çizime dokunmaz; yalnız okur ve karşılaştırır. Saf mantık, DOM yok.
// Okuma: read.js (işçide de çalışır: worker.js) · cümleler: text.js · pencere: src/ext/crosscheckui.js · rapor: report.js
// Belge: docs/arastirma/2026-12-28-capraz-kontrol.md
import { flattenSteps } from './flatten.js';
import { readSteps, checkSteps } from './read.js';
import { readProject } from './project.js';
import { rank } from './compare.js';
import { UI } from './text.js';

const runAll = (g) => { for (;;) { const r = g.next(); if (r.done) return r.value; } };
const input = (doc, { panels = null, source = null, areas = [], spaces = null }) => [runAll(flattenSteps(doc, spaces)), { project: panels ? readProject(panels, source) : [], areas }];

/**
 * Çizimdeki belgeler (karşılaştırmadan): pencerede "ne okundu" listesi için.
 * @returns {{docs: object[], plan: object|null, unread: object[], entities: number}}
 */
export function readDocuments(doc, o = {}) { return runAll(readSteps(...input(doc, o))); }

/**
 * Bütün karşılaştırma (tek seferde; pencere run.js ile dilimler halinde ya da işçide çalıştırır).
 * @param {object} doc çizim (CadDocument); yabancı çizim de olur
 * @param {{panels?: object[], source?: object, areas?: object[], spaces?: string[]}} o PANO verisi (varsa), elle gösterilen alanlar (read.js),
 *   bakılacak çizim alanları ('' model, pafta adları; yoksa hepsi)
 * @returns {{items, conflicts, unknown, summary: {compared, same, conflicts, unknown, unread, reasons}, text, documents, unread, orphans}}
 *  items: {field, board, circuit, outcome, conf, severity, values: [{source, v, text, ids, conf, odd, missing}], message}
 *  documents: {kind, form, space, name, rows, ids, box, badRows, guessed, status: 'ok'|'part', why: [{code, n}], area?}
 */
export function crossCheck(doc, o = {}) { return finish(runAll(checkSteps(...input(doc, o)))); }

/** Ham sonuca (read.js checkSteps) sayıları ve cümleleri ekler */
export function finish(R) {
  const { items } = R;
  for (const x of items) x.message = message(x);
  const conflicts = rank(items.filter((x) => x.outcome === 'conflict')), unknown = rank(items.filter((x) => x.outcome === 'unknown')), same = items.length - conflicts.length - unknown.length;
  const reasons = {};
  for (const x of unknown) reasons[x.reason] = (reasons[x.reason] || 0) + 1;
  const summary = { compared: same + conflicts.length, same, conflicts: conflicts.length, unknown: unknown.length, unread: R.unread.filter((x) => !x.skipped).length, reasons };
  return {
    items: [...conflicts, ...unknown, ...rank(items.filter((x) => x.outcome === 'same'))], conflicts, unknown, summary, text: UI.summaryText(summary),
    documents: R.documents, unread: R.unread.map((x) => ({ ...x, message: UI.unreadText(x) })), orphans: R.orphans, entities: R.entities,
  };
}
/** Bir maddenin düz cümlesi */
export const message = (x) => UI.message(x);
