// Ajan CAD araçları — metraj (saf mantık, DOM yok). Ayrıntı: docs/features/agent-tools-cad.md
//
//   get_boq (read)  İki kaynak:
//     'drawing'  çizimden: çizgisel nesnelerin (LINE, ARC, CIRCLE, LWPOLYLINE/POLYLINE2D yaylarıyla; diğer eğriler
//                ayrıklaştırılmış yol) toplam boyu ve adedi — katman / tip / katman+tip gruplarıyla; blok yerleşim adetleri
//                src/count.js collectInstances ile (COUNT komutuyla aynı kural: MINSERT sütun × satır, iç içe bloklar
//                varsayılan olarak sayılır, anonim bloklar sayılmaz). Çoklu çizgide spline çerçeve köşeleri (köşe bayrağı
//                16) boya katılmaz (geometry.js çizimiyle aynı).
//     'project'  pano projesinden (src/boq.js projectBoq): kablolar (pano cetvelindeki L değerleri, paralel hatlarda n·L),
//                koruma elemanları, panolar, sembol adetleri ve metraj notları. Hesap boq.js'tedir; bu araç yalnız okur.
// Boylar çizim birimindedir; INSUNITS biliniyorsa metre karşılığı da verilir. Bu araç yeni mühendislik sayısı üretmez:
// geometri toplamı ve mevcut metraj modülünün çıktısını döndürür.
import { tameAngle } from '../../angle.js'; // Ü7
import { projectBoq } from '../../boq.js';
import { pathOf } from '../../modify2.js';
import { collectInstances, insertCount } from '../../count.js';
import { TOOL_SOURCE, MAX_RESULT_BYTES, TOKEN_BUDGET, fitRows, r3, wcmatchFn } from './cad-read.js';
import { t } from '../../i18n.js';

/** INSUNITS → metre çarpanı (DXF başlık değişkeni $INSUNITS kodları: 1 inç, 2 fit, 3 mil, 4 mm, 5 cm, 6 m, 7 km, 10 yarda, 13 mikron, 14 dm, 15 dam, 16 hm); bilinmeyen birimde null */
export const UNIT_TO_M = Object.freeze({ 1: 0.0254, 2: 0.3048, 3: 1609.344, 4: 0.001, 5: 0.01, 6: 1, 7: 1000, 10: 0.9144, 13: 1e-6, 14: 0.1, 15: 10, 16: 100 });
const LINEAR = new Set(['LINE', 'ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE2D', 'POLYLINE3D', 'SPLINE', 'ELLIPSE']);

/** Yay parçası boyu: kiriş c, bulge b (tan(θ/4)) → r·|θ| */
function bulgeLen(c, b) {
  if (!b) return c;
  const th = 4 * Math.atan(Math.abs(b));
  return (c / (2 * Math.sin(th / 2))) * th;
}

/** Nesnenin boyu (çizim birimi); çizgisel değilse 0 */
export function entityLength(e, blocks) {
  if (!e || !LINEAR.has(e.type)) return 0;
  switch (e.type) {
    case 'LINE': return Math.hypot((e.endPoint?.x ?? 0) - (e.startPoint?.x ?? 0), (e.endPoint?.y ?? 0) - (e.startPoint?.y ?? 0), (e.endPoint?.z ?? 0) - (e.startPoint?.z ?? 0));
    case 'CIRCLE': return 2 * Math.PI * (+e.radius || 0);
    case 'ARC': {
      let sw = tameAngle((+e.endAngle || 0) - (+e.startAngle || 0));
      while (sw <= 1e-12) sw += 2 * Math.PI;
      if (sw > 2 * Math.PI) sw = 2 * Math.PI;
      return (+e.radius || 0) * sw;
    }
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      const v = (Array.isArray(e.vertices) ? e.vertices : []).filter((x) => x && !(x.flag & 16)); // spline çerçeve köşeleri çizilmez
      const n = v.length, closed = !!(e.flag & 1);
      let L = 0;
      for (let i = 0; i < (closed ? n : n - 1); i++) {
        const a = v[i], b = v[(i + 1) % n];
        L += bulgeLen(Math.hypot(b.x - a.x, b.y - a.y), +a.bulge || 0);
      }
      return L;
    }
    default: {
      let P = null;
      try { P = pathOf(e, blocks); } catch { P = null; }
      if (!P) return 0;
      let L = 0;
      for (let i = 1; i < P.pts.length; i++) L += Math.hypot(P.pts[i][0] - P.pts[i - 1][0], P.pts[i][1] - P.pts[i - 1][1]);
      return L;
    }
  }
}

/**
 * Çizim metrajı. view: makeDocView. opts: {layer?, group_by: 'layer'|'type'|'layer_type', blocks?: Map (yol hesabı ve iç
 * içe blok sayımı), nested?: true}
 * Dönüş: {lengths: [{group, count, length}], inserts: [{block, count, top, nested}]}
 * Blok adetleri COUNT (src/count.js) kuralıyla: katman süzgeci üst düzey INSERT'e uygulanır, içindeki iç içe bloklar
 * (nested: true iken) o eklemeyle birlikte sayılır. blocks verilmezse iç içe bloklar görülemez (yalnız üst düzey).
 */
export function drawingBoq(view, opts = {}) {
  const by = opts.group_by || 'layer';
  const lens = new Map(), tops = [];
  // katman kalıbı burada eşlenir (görünümün RegExp wcmatch'i modelin kalıbında geri izlemeye girebilir: cad-read wcmatchFn)
  const layerOk = opts.layer ? wcmatchFn(opts.layer) : null;
  const f = { where: (e) => {
    if (layerOk && !layerOk(e.layer ?? '0')) return false;
    if (e.type === 'INSERT') { tops.push(e); return false; }
    if (!LINEAR.has(e.type)) return false;
    const k = by === 'type' ? e.type : by === 'layer_type' ? `${e.layer ?? '0'} | ${e.type}` : (e.layer ?? '0');
    const g = lens.get(k) || { group: k, count: 0, length: 0 };
    g.count++; g.length += entityLength(e, opts.blocks);
    lens.set(k, g);
    return false;
  } };
  view.count(f);
  const lengths = [...lens.values()].map((g) => ({ ...g, length: r3(g.length) })).sort((a, b) => b.length - a.length || a.group.localeCompare(b.group));
  const ins = new Map();
  const add = (name, w, depth) => { const r = ins.get(name) || { block: name, count: 0, top: 0, nested: 0 }; r.count += w; if (depth) r.nested += w; else r.top += w; ins.set(name, r); };
  if (opts.blocks instanceof Map) {
    // count.js ile aynı yürüyüş; görünümün kopyalarından küçük bir sahte belge kurulur (asıl belgeye dokunulmaz)
    const pseudo = { blocks: opts.blocks, items: new Map(tops.map((e, i) => [i, { e }])), order: tops.map((_, i) => i) };
    const { instances } = collectInstances(pseudo, { nested: opts.nested !== false, scope: 'all' }, 0);
    for (const x of instances) add(x.name, x.w, x.depth);
  } else {
    for (const e of tops) if (e.name && !String(e.name).startsWith('*')) add(e.name, insertCount(e), 0);
  }
  const inserts = [...ins.values()].sort((a, b) => b.count - a.count || a.block.localeCompare(b.block));
  return { lengths, inserts };
}

/** Metraj aracı. deps: {getDoc?: () => CadDocument (sembol sayımı), getProject?: () => {list, source}}, opts: {budget?} */
export function createCadBoqTool(deps = {}, opts = {}) {
  const budget = opts.budget ?? TOKEN_BUDGET;
  return {
    name: 'get_boq', title: t('Metraj'), kind: 'read', source: TOOL_SOURCE, maxResultBytes: MAX_RESULT_BYTES, timeoutMs: 30000,
    description: 'Metraj (keşif özeti) döndürür. source "drawing": çizimdeki çizgisel nesnelerin toplam boyu ve adedi (katman/tip gruplarıyla) ve blok yerleşim adetleri (COUNT gibi iç içe bloklar dahil; nested: false ile yalnız üst düzey, satırda top/nested ayrımı); boylar çizim biriminde, INSUNITS biliniyorsa metre karşılığı (length_m) da verilir. source "project": pano projesinden kablo boyları (pano cetvelindeki L değerleri), koruma elemanları, panolar, sembol adetleri ve notlar. Varsayılan "all" ikisini birden verir. Sayıları kendin hesaplama; bu çıktıyı kullan.',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        source: { type: 'string', enum: ['all', 'drawing', 'project'] },
        layer: { type: 'string', maxLength: 500, description: 'Çizim metrajı için katman wcmatch kalıbı' },
        group_by: { type: 'string', enum: ['layer', 'type', 'layer_type'] },
        block: { type: 'string', maxLength: 255, description: 'Blok adı kalıbı (blok adetlerini süzer)' },
        nested: { type: 'boolean', description: 'Blokların içindeki iç içe blokları da say (varsayılan true, COUNT komutu gibi)' },
      },
    },
    run: async (input, ctx) => {
      const view = ctx?.view;
      const source = input.source || 'all';
      const out = {};
      if (source !== 'project') {
        if (!view) throw new Error(t('Açık belge yok'));
        const s = view.summary();
        const k = UNIT_TO_M[s.units] ?? null;
        const d = drawingBoq(view, { layer: input.layer, group_by: input.group_by, blocks: deps.getDoc?.()?.blocks, nested: input.nested });
        const bm = input.block ? wcmatchFn(input.block) : null;
        const rows = [
          ...d.lengths.map((g) => ({ kind: 'length', group: g.group, count: g.count, length: g.length, ...(k ? { length_m: r3(g.length * k) } : {}) })),
          ...d.inserts.filter((x) => !bm || bm(x.block)).map((x) => ({ kind: 'insert', block: x.block, count: x.count, ...(x.nested ? { top: x.top, nested: x.nested } : {}) })),
        ];
        out.drawing = fitRows({ units: s.units, unitName: s.unitName }, rows, Math.floor(budget * (source === 'all' ? 0.5 : 1)), 'rows');
      }
      if (source !== 'drawing') {
        const p = deps.getProject?.();
        const list = Array.isArray(p?.list) ? p.list : [];
        if (!list.length) out.project = { available: false, reason: t('Pano projesi yok') };
        else {
          const b = projectBoq(list, deps.getDoc?.() || null, p.source || null);
          const rows = b.rows.map((r) => ({ grp: r.grp, item: r.item, qty: r.qty, unit: r.unit, ...(r.note ? { note: String(r.note).slice(0, 200) } : {}) }));
          // notlar başlıkta (fitRows yalnız satırları kısaltır): sayı ve boy sınırlı tutulur, bütçe aşılmasın
          const notes = (b.notes || []).slice(0, 10).map((n) => String(n).slice(0, 300));
          out.project = fitRows({ available: true, notes, ...(b.notes?.length > 10 ? { notes_total: b.notes.length } : {}) }, rows, Math.floor(budget * (source === 'all' ? 0.5 : 1)), 'rows');
        }
      }
      return out;
    },
  };
}
