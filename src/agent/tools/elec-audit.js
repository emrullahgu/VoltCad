// Ajan elektrik araçları — tesisat denetimi (saf mantık, DOM yok). Ayrıntı: docs/features/agent-tools-elec.md
//
//   elec_audit (read)  TESISATDENETIM ile aynı denetim (src/autocircuit.js auditInstallation): devreye atanmamış semboller,
//                      projede olmayan pano adları, güzergâhı olmayan devreler, sembolü olmayan güzergâhlar, cetvelle
//                      eşleşmeyen (P / L farkı) devreler, çizimde karşılığı kalmamış cetvel satırları ve cetveldeki uygunsuz
//                      devreler (computeProject + src/rules/panel-rows.js: In ≥ Ib, In ≤ Iz′, %e, Σ%e, otomatik kesme).
//                      Nesneler UID ile döner (belge kimliği dışarı verilmez); çizimi değiştirmez.
import { labelText } from '../../routelabel.js';
import { auditInstallation, powerGapText } from '../../autocircuit.js';
import { unitToMeter } from '../../calc.js';
import { ELEC_SOURCE, ELEC_MAX_BYTES, ELEC_BUDGET, elecMeta, srcs, checkInput, fitElec, uidsOfIds } from './elec-size.js';
import { t, tn } from '../../i18n.js';
import { emptyText } from '../../verdict.js';

export const AUDIT_SECTIONS = ['unassigned', 'unknown_panels', 'no_route', 'orphan_routes', 'unsynced', 'labels', 'stale_rows', 'power_gaps', 'bad_rows', 'unchecked_rows'];
export const AUDIT_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    sections: { type: 'array', items: { type: 'string', enum: AUDIT_SECTIONS }, uniqueItems: true, maxItems: AUDIT_SECTIONS.length, description: 'Döndürülecek bölümler (varsayılan hepsi)' },
    max_uids: { type: 'integer', minimum: 0, maximum: 200, description: 'Bulgu başına en çok UID (varsayılan 20)' },
  },
};

/** elec_audit çekirdeği. doc: CadDocument (salt okunur), project: {list, source} */
export function electricalAudit(doc, project, input = {}) {
  if (!doc) throw new Error(t('Açık belge yok'));
  const unitM = unitToMeter(doc.units);
  const a = auditInstallation(doc, project || { list: [] }, { unitM });
  const maxU = input.max_uids ?? 20;
  const want = new Set(input.sections?.length ? input.sections : AUDIT_SECTIONS);
  const U = (ids) => { const u = uidsOfIds(doc, ids); return u.length > maxU ? { uids: u.slice(0, maxU), uids_total: u.length } : { uids: u }; };
  const rows = [];
  const assumptions = [t('Cetvel boyları çizimle {k} m/birim çarpanıyla karşılaştırıldı (INSUNITS); güzergâh payı ve düşey pay pano alanından', { k: unitM })];
  const warnings = [];
  if (!(project?.list || []).length) warnings.push(t('Pano projesi yok: cetvel denetimleri yapılamadı'));
  if (a.error) warnings.push(t('Pano hesabı yapılamadı: {msg}', { msg: a.error }));
  if (want.has('unassigned') && a.unassigned.ids.length) rows.push({ section: 'unassigned', count: a.unassigned.count, text: t('{n} yük sembolü bir devreye atanmamış', { n: a.unassigned.count }), ...U(a.unassigned.ids) });
  if (want.has('unknown_panels')) for (const p of a.unknownPanels) rows.push({ section: 'unknown_panels', panel: p.pano, text: t('"{name}" pano projesinde yok ({loads} yük, {panels} pano sembolü)', { name: p.pano, loads: p.loads, panels: p.panels }), circuits: p.devre.slice(0, 50), ...U(p.ids) });
  if (want.has('no_route')) for (const c of a.noRoute) rows.push({ section: 'no_route', circuit: c.key, text: t('{key}: linye güzergâhı yok ({n} sembol)', { key: c.key, n: c.n }), ...U(c.ids) });
  if (want.has('no_route')) for (const c of a.offRoute) rows.push({ section: 'no_route', circuit: c.key, off_route: true, text: t('{key} — {n} sembol güzergâhından uzakta (taşınmış); L geçersiz, güzergâhı DEVRE ile yeniden çizin', { key: c.key, n: c.n }), ...U(c.ids) });
  if (want.has('orphan_routes')) for (const r of a.orphanRoutes) rows.push({ section: 'orphan_routes', circuit: r.key, text: t('{key}: sembolü olmayan güzergâh / etiket', { key: r.key }), ...U(r.ids) });
  if (want.has('unsynced')) for (const u of a.unsynced) rows.push({ section: 'unsynced', circuit: u.key, missing_row: u.missing, diffs: u.diffs, text: u.missing ? t('{key}: cetvelde satır yok', { key: u.key }) : t('{key}: cetvel çizimle eşleşmiyor ({fields})', { key: u.key, fields: u.diffs.map((d) => d.field).join(', ') }), ...U(u.ids) });
  if (want.has('labels')) for (const d of a.labels) rows.push({ section: 'labels', circuit: d.key, label: d.cable, schedule: d.panel, text: labelText(d), ...U(d.id == null ? [] : [d.id]) });
  if (want.has('stale_rows')) for (const s of a.staleRows) rows.push({ section: 'stale_rows', panel: s.pano, no: s.no, text: t('{panel}/{no}: çizimde sembolü kalmamış cetvel satırı', { panel: s.pano, no: s.no }) });
  if (want.has('power_gaps')) for (const g of a.powerGaps) rows.push({ section: 'power_gaps', circuit: g.key, unreadable: g.bad, nested: g.nested, text: `${g.key}: ${powerGapText(g)}`, ...U(g.ids) });
  if (want.has('bad_rows')) for (const b of a.badRows) rows.push({ section: 'bad_rows', panel: b.pano, no: b.no, virtual: b.virtual, issues: b.issues.map((i) => i.text), text: t('{panel}/{no}: cetvelde uygunsuzluk', { panel: b.pano, no: b.no || '-' }), ...U(b.ids || []) });
  if (want.has('unchecked_rows')) for (const b of a.uncheckedRows) rows.push({ section: 'unchecked_rows', panel: b.pano, no: b.no, virtual: b.virtual, issues: b.issues.map((i) => i.text), text: t('{panel}/{no}: kontrol edilemedi (eksik veri)', { panel: b.pano, no: b.no || '-' }), ...U(b.ids || []) });
  const counts = {
    unassigned: a.unassigned.count, unknown_panels: a.unknownPanels.length, no_route: a.noRoute.length + a.offRoute.length, orphan_routes: a.orphanRoutes.length,
    unsynced: a.unsynced.length, labels: a.labels.length, stale_rows: a.staleRows.length, power_gaps: a.powerGaps.length, bad_rows: a.badRows.length, unchecked_rows: a.uncheckedRows.length,
  };
  if (a.total) warnings.push(t('{n} bulgu: TESISATDENETIM komutu aynı listeyi gösterir ve bulgulara yakınlaştırır', { n: a.total }));
  if (a.uncheckedRows.length) warnings.push(tn('{n} satır kontrol edilemedi', a.uncheckedRows.length));
  if (a.empty) warnings.push(emptyText());
  const head = {
    total: a.total, counts, ...elecMeta({
      assumptions, warnings,
      sources: srcs('overload', 'vd', 'adsTN'),
      engine: ['src/autocircuit.js auditInstallation / unsyncedCircuits', 'src/electrical.js collectCircuits', 'src/panel.js computeProject / rowIssues', 'src/rules/panel-rows.js'],
    }),
  };
  return fitElec(head, rows, 'findings', ELEC_BUDGET);
}

/** deps: {getDoc, getProject} */
export function createElecAuditTool(deps = {}) {
  return {
    name: 'elec_audit', title: t('Tesisat denetimi'), kind: 'read', source: ELEC_SOURCE, maxResultBytes: ELEC_MAX_BYTES, timeoutMs: 30000,
    description: 'Elektrik tesisat çizimini ve pano cetvelini denetler (TESISATDENETIM ile aynı): devreye atanmamış semboller, projede olmayan pano adları, güzergâhı olmayan devreler, sembolsüz güzergâhlar, cetvelle eşleşmeyen devreler (güç / boy farkı), çizimde karşılığı kalmamış cetvel satırları ve cetveldeki uygunsuz devreler (koruma, Iz′, gerilim düşümü, otomatik kesme). Bulgular nesne UID\'leriyle döner; çizimi değiştirmez.',
    input_schema: AUDIT_SCHEMA,
    run: async (input) => electricalAudit(deps.getDoc?.() || null, deps.getProject?.() || null, checkInput(AUDIT_SCHEMA, input)),
  };
}
