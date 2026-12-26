// Ajan elektrik araçları — otomatik devre (saf mantık, DOM yok). Ayrıntı: docs/features/agent-tools-elec.md
//
//   elec_circuit_plan     (read)     Seçili / verilen yük sembollerini (priz, aydınlatma) devrelere ayırır: AUTODEVRE ile aynı
//                                    çekirdek (src/autocircuit.js loadItems → planCircuits → circuitNumbers, güzergâh
//                                    circuitRoute). Çizimi değiştirmez.
//   elec_circuit_propose  (propose)  Aynı planı ÖNERİ olarak sunar: sembollere PANO / DEVRE / GUC öznitelikleri, linye
//                                    güzergâhları ve etiketleri (autoCircuitChanges). Değişiklikler çizimin KOPYASINDA
//                                    (cad-lisp sandboxDoc) üretilir ve İşlem API v1 listesine çevrilir; asıl belge değişmez.
// Pano cetveli (proje) bu araçla değişmez: öneri uygulandıktan sonra cetvel PANO komutundaki "çizimden aktar" ile eşitlenir.
// Sınırlar ve sembol güçleri kullanıcı girdisidir (proje kabulü); src/autocircuit.js hiçbir yönetmelik sınırı varsaymaz.
// Etkin KKS (UCS) açısı kullanılmaz: dik açılı güzergâh dünya eksenlerine paraleldir (AUTODEVRE komutu KKS'yi izler).
import {
  loadItems, planCircuits, circuitNumbers, usedNumbers, suggestStartNo, circuitRoute, autoCircuitChanges, CAT_LABEL, DEFAULT_CAT_ORDER, planCat,
} from '../../autocircuit.js';
import { isLoadSymbol, typeKey, getAttr, parsePowerW, panelLocation, polyLength, lengthUnknown, lengthUnknownText, DEFAULT_POWER } from '../../electrical.js';
import { unitToMeter } from '../../calc.js';
import {
  ELEC_SOURCE, ELEC_MAX_BYTES, ELEC_BUDGET, elecMeta, rd, checkInput, fitElec, idIndex, uidOfId, sandboxOps, boxIdGen, rationaleText,
} from './elec-size.js';
import { t } from '../../i18n.js';

export const CIRCUIT_MAX_SYMBOLS = 5000;
const LIMIT = {
  type: 'object', additionalProperties: false,
  properties: {
    max_count: { type: 'integer', minimum: 1, maximum: 1000, description: 'Devre başına en çok sembol' },
    max_W: { type: 'number', exclusiveMinimum: 0, maximum: 100000, description: 'Devre başına en çok güç [W]' },
  },
};
const BASE_PROPS = {
  panel: { type: 'string', minLength: 1, maxLength: 60, description: 'Pano adı (PANO özniteliği), ör. "TP-1"' },
  uids: { type: 'array', items: { type: 'string', maxLength: 64 }, maxItems: CIRCUIT_MAX_SYMBOLS, description: 'Dağıtılacak yük sembollerinin UID\'leri (find_entities ile); verilmezse seçim, all=true ise çizimdeki tüm yük sembolleri' },
  all: { type: 'boolean', description: 'Çizimdeki tüm priz / aydınlatma sembolleri' },
  start: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'Pano noktası [x, y] çizim biriminde; verilmezse PANO özniteliği bu panoya ait pano sembolünün konumu' },
  start_no: { type: 'string', maxLength: 20, description: 'İlk devre numarası (ör. "5", "L01"); verilmezse panonun ilk boş numarası' },
  power_W: { type: 'object', additionalProperties: { type: 'number', minimum: 0, maximum: 100000 }, maxProperties: 200, description: 'Sembol türü anahtarı (blok adı; dinamik blokta "AD|durum") → güç [W/adet]. Verilmeyen türde GUC özniteliği, o da yoksa proje kabulü (priz 300 W) kullanılır.' },
  limits: { type: 'object', additionalProperties: false, properties: { aydinlatma: LIMIT, priz: LIMIT, priz3f: LIMIT }, description: 'Kategori başına devre sınırları (proje kabulü). Verilmeyen kategoride sınır yok: tüm semboller tek devrede.' },
  ortho: { type: 'boolean', description: 'Dik açılı güzergâh (varsayılan true)' },
  reassign: { type: 'boolean', description: 'Zaten PANO/DEVRE atanmış sembolleri de yeniden dağıt (varsayılan false)' },
  skip_used: { type: 'boolean', description: 'Cetvelde satırı olan numaraları atla (varsayılan true)' },
};
export const CIRCUIT_PLAN_SCHEMA = { type: 'object', additionalProperties: false, required: ['panel'], properties: { ...BASE_PROPS } };
export const CIRCUIT_PROPOSE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['panel'],
  properties: {
    ...BASE_PROPS,
    label: { type: 'boolean', description: 'Linye etiketleri yazılsın (varsayılan true)' },
    text_height: { type: 'number', exclusiveMinimum: 0, maximum: 100000, description: 'Etiket yazı yüksekliği (çizim birimi; varsayılan çizim birimine göre 0,2 m)' },
    title: { type: 'string', maxLength: 120, description: 'Öneri başlığı' },
  },
};

const isAssigned = (e) => !!(getAttr(e, 'PANO') && getAttr(e, 'DEVRE'));

/**
 * Ortak plan. doc: CadDocument (salt okunur kullanılır), project: {list}, selection: uid[]
 * Dönüş: {plan, items, missing, start, startFrom, nos, pn, assumptions, warnings, idOf}
 */
export function circuitPlanCore(doc, project, input, selection = []) {
  if (!doc) throw new Error(t('Açık belge yok'));
  const assumptions = [], warnings = [];
  const idx = idIndex(doc);
  let ids;
  if (Array.isArray(input.uids) && input.uids.length) {
    const bad = input.uids.filter((u) => !idx.has(u));
    if (bad.length) throw new Error(t('Bulunamayan UID ({n}): {list}', { n: bad.length, list: bad.slice(0, 10).join(', ') }));
    ids = input.uids.map((u) => idx.get(u));
  } else if (input.all) ids = [...doc.order];
  else {
    ids = (selection || []).map((u) => idx.get(u)).filter((x) => x != null);
    if (!ids.length) throw new Error(t('Sembol verilmedi: uids, all ya da seçim gerekli'));
  }
  ids = ids.filter((id) => isLoadSymbol(doc.items.get(id)?.e));
  if (ids.length > CIRCUIT_MAX_SYMBOLS) throw new Error(t('Çok fazla sembol (en çok {n})', { n: CIRCUIT_MAX_SYMBOLS }));
  const skipped = input.reassign ? 0 : ids.filter((id) => isAssigned(doc.items.get(id).e)).length;
  if (!input.reassign) ids = ids.filter((id) => !isAssigned(doc.items.get(id).e));
  if (skipped) assumptions.push(t('{n} sembol zaten bir devreye atanmış; atlandı (reassign: true ile yeniden dağıtılır)', { n: skipped }));
  if (!ids.length) throw new Error(t('Dağıtılacak yük sembolü yok (priz / aydınlatma sembolü değil ya da hepsi atanmış)'));
  // güç tablosu: girdi > GUC özniteliği > proje kabulü
  const power = new Map();
  const given = input.power_W || {};
  for (const id of ids) {
    const e = doc.items.get(id).e, tk = typeKey(e);
    if (power.has(tk.key)) continue;
    if (Object.prototype.hasOwnProperty.call(given, tk.key)) { power.set(tk.key, +given[tk.key]); continue; }
    const a = parsePowerW(getAttr(e, 'GUC')) ?? NaN;
    if (Number.isFinite(a) && a >= 0) { power.set(tk.key, a); assumptions.push(t('{label}: güç GUC özniteliğinden {W} W', { label: tk.label, W: a })); continue; }
    const pc = planCat(e) === 'priz3f' ? 'priz' : tk.cat;
    if (DEFAULT_POWER[pc] != null) { power.set(tk.key, DEFAULT_POWER[pc]); assumptions.push(t('{label}: güç {W} W/adet alındı (proje kabulü)', { label: tk.label, W: DEFAULT_POWER[pc] })); }
  }
  const { items, missing } = loadItems(doc, ids, power);
  for (const m of missing) warnings.push(t('{label} ({n} adet): güç bilinmiyor — power_W ile "{key}" anahtarına W girin; bu semboller dağıtılmadı', { label: m.label, n: m.n, key: m.key }));
  if (!items.length) throw new Error(t('Gücü bilinen sembol yok: power_W ile sembol türü güçlerini verin'));
  // pano noktası
  let start = Array.isArray(input.start) ? [+input.start[0], +input.start[1]] : null, startFrom = 'input';
  if (!start) { start = panelLocation(doc, input.panel); startFrom = 'panel-symbol'; }
  if (!start) throw new Error(t('Pano noktası yok: start [x, y] verin ya da PANO özniteliği "{name}" olan pano sembolü yerleştirin', { name: input.panel }));
  // sınırlar
  const limits = {};
  for (const [k, v] of Object.entries(input.limits || {})) limits[k] = { maxCount: v.max_count, maxW: v.max_W };
  const cats = [...new Set(items.map((i) => i.cat))];
  for (const c of cats) if (!limits[c] || !(limits[c].maxCount > 0 || limits[c].maxW > 0)) warnings.push(t('{cat}: devre sınırı verilmedi — bu kategorideki tüm semboller tek devrede toplandı', { cat: CAT_LABEL[c] || c }));
  const ortho = input.ortho !== false;
  const plan = planCircuits(items, start, { limits, ortho, angle: 0, catOrder: DEFAULT_CAT_ORDER });
  const pn = (project?.list || []).find((p) => p.name === input.panel) || null;
  if (!pn) warnings.push(t('"{name}" pano projesinde yok: öneriden sonra PANO ile cetvel açılmalı', { name: input.panel }));
  const planIds = new Set(items.map((i) => i.id));
  const used = usedNumbers(doc, pn, input.panel, planIds);
  const startNo = input.start_no || suggestStartNo(doc, pn, input.panel);
  if (!input.start_no) assumptions.push(t('İlk devre numarası {no} (panonun ilk boş numarası)', { no: startNo }));
  const skipUsed = input.skip_used !== false;
  const nos = circuitNumbers(startNo, plan.length, (no) => used.hard.has(no) || (skipUsed && used.soft.has(no)));
  plan.forEach((c, i) => { c.no = nos[i]; });
  for (const c of plan) if (c.over) warnings.push(t('Devre {no}: tek sembol (dizi ekleme) sınırı aşıyor; kendi devresine kondu', { no: c.no }));
  assumptions.push(ortho ? t('Dik açılı güzergâh, dünya eksenlerine paralel (UCS açısı kullanılmadı)') : t('Doğrudan (kuş uçuşu) güzergâh'));
  return { plan, items, missing, start, startFrom, nos, pn, ortho, assumptions, warnings, power };
}

const SOURCES = () => [t('Devre sınırları ve sembol güçleri proje kabulüdür (yönetmelik sınırı varsayılmaz); Elektrik İç Tesisleri Yönetmeliği ve proje şartnamesiyle doğrulanmalı')];
const ENGINE = ['src/autocircuit.js loadItems / planCircuits / circuitNumbers / circuitRoute', 'src/electrical.js'];

/** elec_circuit_plan çekirdeği */
export function circuitPlan(doc, project, input, selection = []) {
  const P = circuitPlanCore(doc, project, input, selection);
  const toM = unitToMeter(doc.units);
  const rows = P.plan.map((c) => {
    const rp = circuitRoute(P.start, c.items, P.ortho, 0);
    const L = rp.length >= 2 ? polyLength(rp) : 0;
    return { no: c.no, cat: c.cat, symbols: c.n, W: rd(c.W, 1), route_length: rd(L, 2), route_m: lengthUnknown(doc) ? null : rd(L * toM, 2), ...(c.over ? { over: c.over } : {}), uids: c.ids.map((id) => uidOfId(doc, id)).filter(Boolean) };
  });
  if (lengthUnknown(doc)) P.warnings.push(lengthUnknownText()); else P.assumptions.push(t('Güzergâh boyu çizim biriminden metreye {k} çarpanıyla (INSUNITS)', { k: toM }));
  const head = {
    panel: input.panel, panel_in_project: !!P.pn, start: P.start.map((v) => rd(v, 3)), start_from: P.startFrom,
    circuits_total: rows.length, symbols_total: P.items.reduce((s, i) => s + i.n, 0), W_total: rd(P.items.reduce((s, i) => s + i.W, 0), 1),
    power_W: Object.fromEntries(P.power), ...(P.missing.length ? { missing_power: P.missing } : {}),
    ...elecMeta({ assumptions: P.assumptions, warnings: P.warnings, sources: SOURCES(), engine: ENGINE }),
  };
  return fitElec(head, rows, 'circuits', ELEC_BUDGET);
}

/** elec_circuit_propose çekirdeği: {ops, label, rationale, ...meta} — asıl belge DEĞİŞMEZ */
export function circuitPropose(doc, project, input, selection = []) {
  const P = circuitPlanCore(doc, project, input, selection);
  const toM = unitToMeter(doc.units);
  const th = +input.text_height > 0 ? +input.text_height : 0.2 / toM;
  if (!(+input.text_height > 0)) P.assumptions.push(t('Etiket yazı yüksekliği 0,2 m alındı'));
  const rowOf = (pano, no) => (project?.list || []).find((p) => p.name === pano)?.circuits?.find((r) => String(r.no) === String(no)) || null;
  // planın kimlikleri asıl belgeye aittir; kum havuzu kopyası aynı kimlikleri taşır (sandboxDoc sırayla _insert eder)
  const { ops, extra } = sandboxOps(doc, (box) => {
    const map = new Map(); // asıl id → kopya id (uid üzerinden)
    const bidx = idIndex(box);
    for (const it of P.items) { const u = uidOfId(doc, it.id); if (u && bidx.has(u)) map.set(it.id, bidx.get(u)); }
    if (map.size !== P.items.length) throw new Error(t('UID\'siz yük sembolleri öneriye alınamıyor (çizimi kaydedip yeniden açın)'));
    const plan = P.plan.map((c) => ({ ...c, items: c.items.map((it) => ({ ...it, id: map.get(it.id) })), ids: c.ids.map((id) => map.get(id)) }));
    const out = autoCircuitChanges(box, plan, { pano: input.panel, start: P.start, newId: boxIdGen(box), ortho: P.ortho, angle: 0, label: input.label !== false, textHeight: th, rowOf });
    box._applyChanges(out.changes, 'after');
    return out;
  });
  if (extra.redrawn.length) P.warnings.push(t('Başka devrelerden alınan semboller nedeniyle yeniden çizilen güzergâhlar: {list}', { list: extra.redrawn.join(', ') }));
  if (extra.emptied.length) P.warnings.push(t('Boşalan (sembolü kalmayan) devreler: {list}', { list: extra.emptied.join(', ') }));
  P.warnings.push(t('Pano cetveli bu öneriyle değişmez: uyguladıktan sonra PANO komutunda çizimden aktarın'));
  const meta = elecMeta({ assumptions: P.assumptions, warnings: P.warnings, sources: SOURCES(), engine: [...ENGINE, 'src/autocircuit.js autoCircuitChanges', 'src/agent/tools/cad-lisp.js sandboxDoc / diffToOps'] });
  const label = (input.title || t('{panel}: {n} devre (otomatik)', { panel: input.panel, n: P.plan.length })).slice(0, 120);
  const head = t('{n} devre: {list}', { n: P.plan.length, list: P.plan.map((c) => `${c.no} (${CAT_LABEL[c.cat] || c.cat}, ${c.n}×, ${rd(c.W, 0)} W)`).join(', ') });
  return { ops, label, rationale: rationaleText(head, meta), circuits: P.plan.map((c) => ({ no: c.no, cat: c.cat, symbols: c.n, W: rd(c.W, 1) })), ...meta };
}

/** deps: {getDoc, getProject, getSelection: () => uid[]} */
export function createElecCircuitTools(deps = {}) {
  const docOf = () => deps.getDoc?.() || null;
  // makeDocView seçim verilmezse [] döndürür (boş dizi truthy): boşsa editör seçimine düş
  const selectionOf = (ctx) => { const s = ctx?.view?.selection?.(); return s?.length ? s : (deps.getSelection?.() || []); };
  return [
    {
      name: 'elec_circuit_plan', title: t('Otomatik devre planı'), kind: 'read', source: ELEC_SOURCE, maxResultBytes: ELEC_MAX_BYTES, timeoutMs: 20000,
      description: 'Priz ve aydınlatma sembollerini (INSERT) bir panonun devrelerine ayırır (AUTODEVRE ile aynı kural: kategoriler karışmaz, her devre panodan başlar, en yakın komşu zinciri, sembol adedi / güç sınırı). Devre numaraları, sembol UID\'leri, toplam güç ve güzergâh boyu döner. Çizimi değiştirmez; uygulamak için elec_circuit_propose kullan. Sınırlar ve sembol güçleri proje kabulüdür: kullanıcıdan al ya da varsayımı açıkça söyle.',
      input_schema: CIRCUIT_PLAN_SCHEMA,
      run: async (input, ctx) => circuitPlan(docOf(), deps.getProject?.() || null, checkInput(CIRCUIT_PLAN_SCHEMA, input), selectionOf(ctx)),
    },
    {
      name: 'elec_circuit_propose', title: t('Otomatik devre önerisi'), kind: 'propose', source: ELEC_SOURCE, maxResultBytes: ELEC_MAX_BYTES, timeoutMs: 30000,
      description: 'elec_circuit_plan ile aynı planı ÖNERİ olarak sunar: sembollere PANO/DEVRE/GUC öznitelikleri, E-LINYE katmanında linye güzergâhları ve etiketleri. Çizim değişmez; kullanıcı önizlemeyi görüp "Uygula" derse tek geri alma adımıyla uygulanır. Pano cetveli değişmez (uygulandıktan sonra PANO komutunda çizimden aktarılır).',
      input_schema: CIRCUIT_PROPOSE_SCHEMA,
      run: async (input, ctx) => circuitPropose(docOf(), deps.getProject?.() || null, checkInput(CIRCUIT_PROPOSE_SCHEMA, input), selectionOf(ctx)),
    },
  ];
}
