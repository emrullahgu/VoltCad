// Elektrik tesisat sembolleri (plan ve tek hat şeması için genel gösterimler).
// Semboller 1 birimlik kutuya göre tanımlanır; ekleme ölçeği = sembol boyu (çizim birimi).
// Renk ByBlock (0), katman 0: eklendiği katmanın/rengin özelliklerini alır.
import { CAD_SANS } from './fontstack.js';
import { N_ } from './i18n.js';
import { effectiveBlockName } from './dxf/effname.js';

const P = { layer: '0', colorIndex: 0 };
const line = (x1, y1, x2, y2) => ({ type: 'LINE', ...P, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
const circle = (x, y, r) => ({ type: 'CIRCLE', ...P, center: { x, y, z: 0 }, radius: r, extrusionDirection: { x: 0, y: 0, z: 1 } });
const arc = (x, y, r, a0, a1) => ({ type: 'ARC', ...P, center: { x, y, z: 0 }, radius: r, startAngle: a0, endAngle: a1, extrusionDirection: { x: 0, y: 0, z: 1 } });
const poly = (pts, closed = true) => ({ type: 'LWPOLYLINE', ...P, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
const rect = (x0, y0, x1, y1) => poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
const solid = (pts) => ({ type: 'SOLID', ...P, corner1: { x: pts[0][0], y: pts[0][1] }, corner2: { x: pts[1][0], y: pts[1][1] }, corner3: { x: pts[3]?.[0] ?? pts[2][0], y: pts[3]?.[1] ?? pts[2][1] }, corner4: { x: pts[2][0], y: pts[2][1] }, extrusionDirection: { x: 0, y: 0, z: 1 } });
const text = (s, x = 0, y = 0, h = 0.3) => ({ type: 'TEXT', ...P, text: s, startPoint: { x, y }, endPoint: { x, y }, textHeight: h, rotation: 0, xScale: 1, halign: 1, valign: 2, styleName: 'Standard' });
const sw = (dir = 1) => [line(0.09 * dir, 0.09, 0.42 * dir, 0.42), line(0.42 * dir, 0.42, 0.42 * dir - 0.12, 0.42 + 0.12)];
const PI = Math.PI;

/** kategori -> önerilen katman */
export const SYMBOL_LAYERS = { priz: 'E-PRIZ', anahtar: 'E-AYDINLATMA', aydinlatma: 'E-AYDINLATMA', pano: 'E-PANO', zayif: 'E-ZAYIF-AKIM', tek_hat: 'E-TEK-HAT', topraklama: 'E-TOPRAKLAMA' };

export const SYMBOLS = [
  { name: 'VC_PRIZ_TOPRAKLI', label: N_('Topraklı priz'), cat: 'priz', ents: [arc(0, 0, 0.4, 0, PI), line(-0.4, 0, 0.4, 0), line(0, 0, 0, -0.35), line(-0.28, 0.4, 0.28, 0.4)] },
  { name: 'VC_PRIZ_CIFT', label: N_('Çift topraklı priz'), cat: 'priz', ents: [arc(0, 0, 0.4, 0, PI), line(-0.4, 0, 0.4, 0), line(0, 0, 0, -0.35), line(-0.28, 0.4, 0.28, 0.4), text('2', 0, 0.17, 0.22)] },
  { name: 'VC_PRIZ_ETANJ', label: N_('Etanj priz (IP44)'), cat: 'priz', ents: [arc(0, 0, 0.4, 0, PI), line(-0.4, 0, 0.4, 0), line(0, 0, 0, -0.35), line(-0.28, 0.4, 0.28, 0.4), solid([[-0.4, 0], [0.4, 0], [0, 0.4]])] },
  { name: 'VC_PRIZ_TRIFAZE', label: N_('Trifaze priz'), cat: 'priz', ents: [arc(0, 0, 0.4, 0, PI), line(-0.4, 0, 0.4, 0), line(0, 0, 0, -0.35), line(-0.15, 0.1, -0.15, 0.32), line(0, 0.1, 0, 0.36), line(0.15, 0.1, 0.15, 0.32)] },
  { name: 'VC_ANAHTAR', label: N_('Adi anahtar'), cat: 'anahtar', ents: [circle(0, 0, 0.12), ...sw()] },
  { name: 'VC_ANAHTAR_KOMUTATOR', label: N_('Komütatör'), cat: 'anahtar', ents: [circle(0, 0, 0.12), ...sw(), line(0.09, 0.09, 0.42, 0.42), line(0.3, 0.3, 0.18, 0.42)] },
  { name: 'VC_ANAHTAR_VAVIEN', label: N_('Vavien'), cat: 'anahtar', ents: [circle(0, 0, 0.12), ...sw(), line(-0.09, -0.09, -0.42, -0.42), line(-0.42, -0.42, -0.3, -0.54)] },
  { name: 'VC_BUTON', label: N_('Buton / otomatik'), cat: 'anahtar', ents: [circle(0, 0, 0.2), circle(0, 0, 0.08)] },
  { name: 'VC_ARMATUR_PANEL', label: N_('LED panel armatür'), cat: 'aydinlatma', ents: [rect(-0.4, -0.4, 0.4, 0.4), line(-0.4, -0.4, 0.4, 0.4), line(-0.4, 0.4, 0.4, -0.4)] },
  { name: 'VC_ARMATUR_LINEER', label: N_('Lineer / floresan'), cat: 'aydinlatma', ents: [rect(-0.5, -0.1, 0.5, 0.1), line(-0.5, 0, 0.5, 0), line(-0.5, -0.18, -0.5, 0.18), line(0.5, -0.18, 0.5, 0.18)] },
  { name: 'VC_SPOT', label: N_('Spot / tavan armatürü'), cat: 'aydinlatma', ents: [circle(0, 0, 0.25), line(-0.18, -0.18, 0.18, 0.18), line(-0.18, 0.18, 0.18, -0.18)] },
  { name: 'VC_APLIK', label: N_('Aplik'), cat: 'aydinlatma', ents: [arc(0, 0, 0.3, 0, PI), line(-0.3, 0, 0.3, 0), line(-0.21, 0.21, 0.21, 0.21)] },
  { name: 'VC_ACIL_AYD', label: N_('Acil aydınlatma'), cat: 'aydinlatma', ents: [rect(-0.4, -0.2, 0.4, 0.2), solid([[-0.4, -0.2], [-0.15, -0.2], [-0.15, 0.2], [-0.4, 0.2]]), text('ACİL', 0.12, 0, 0.16)] },
  { name: 'VC_PROJEKTOR', label: N_('Projektör'), cat: 'aydinlatma', ents: [circle(0, 0, 0.25), line(0.25, 0, 0.5, 0.15), line(0.25, 0, 0.5, -0.15), line(0.5, 0.15, 0.5, -0.15)] },
  { name: 'VC_TALI_PANO', label: N_('Tali pano'), cat: 'pano', ents: [rect(-0.5, -0.25, 0.5, 0.25), solid([[-0.5, -0.25], [0.5, -0.25], [-0.5, 0.25]])] },
  { name: 'VC_ANA_PANO', label: N_('Ana dağıtım panosu'), cat: 'pano', ents: [rect(-0.5, -0.25, 0.5, 0.25), solid([[-0.5, -0.25], [0.5, -0.25], [0.5, 0.25], [-0.5, 0.25]])] },
  { name: 'VC_KOMPANZASYON', label: N_('Kompanzasyon panosu'), cat: 'pano', ents: [rect(-0.5, -0.25, 0.5, 0.25), line(-0.1, -0.15, -0.1, 0.15), line(0.1, -0.15, 0.1, 0.15), line(-0.35, 0, -0.1, 0), line(0.1, 0, 0.35, 0)] },
  { name: 'VC_SAYAC', label: N_('Sayaç'), cat: 'pano', ents: [rect(-0.3, -0.3, 0.3, 0.3), text('kWh', 0, 0, 0.16)] },
  { name: 'VC_BUAT', label: N_('Buat / ek kutusu'), cat: 'pano', ents: [circle(0, 0, 0.15)] },
  { name: 'VC_DATA', label: N_('Data prizi (RJ45)'), cat: 'zayif', ents: [poly([[-0.3, -0.25], [0.3, -0.25], [0, 0.3]]), text('D', 0, -0.04, 0.2)] },
  { name: 'VC_TV', label: N_('TV prizi'), cat: 'zayif', ents: [circle(0, 0, 0.3), text('TV', 0, 0, 0.2)] },
  { name: 'VC_TEL', label: N_('Telefon prizi'), cat: 'zayif', ents: [rect(-0.3, -0.3, 0.3, 0.3), text('T', 0, 0, 0.25)] },
  { name: 'VC_DUMAN', label: N_('Duman dedektörü'), cat: 'zayif', ents: [circle(0, 0, 0.3), text('S', 0, 0, 0.26)] },
  { name: 'VC_ISI', label: N_('Isı dedektörü'), cat: 'zayif', ents: [circle(0, 0, 0.3), text('H', 0, 0, 0.26)] },
  { name: 'VC_KAMERA', label: N_('Kamera'), cat: 'zayif', ents: [rect(-0.35, -0.15, 0.2, 0.15), poly([[0.2, -0.05], [0.4, -0.15], [0.4, 0.15], [0.2, 0.05]])] },
  { name: 'VC_TOPRAKLAMA', label: N_('Topraklama'), cat: 'topraklama', ents: [line(0, 0.4, 0, 0), line(-0.3, 0, 0.3, 0), line(-0.2, -0.12, 0.2, -0.12), line(-0.1, -0.24, 0.1, -0.24)] },
  { name: 'VC_TOPRAKLAMA_ELEKTROT', label: N_('Topraklama elektrodu'), cat: 'topraklama', ents: [circle(0, 0, 0.25), line(-0.18, -0.18, 0.18, 0.18), line(-0.18, 0.18, 0.18, -0.18), line(0, 0.25, 0, 0.45)] },
  { name: 'VC_MOTOR', label: N_('Motor'), cat: 'tek_hat', ents: [circle(0, 0, 0.4), text('M', 0, 0.05, 0.3), text('3~', 0, -0.22, 0.14)] },
  { name: 'VC_TRAFO', label: N_('Transformatör'), cat: 'tek_hat', ents: [circle(0, 0.18, 0.3), circle(0, -0.18, 0.3), line(0, 0.48, 0, 0.7), line(0, -0.48, 0, -0.7)] },
  { name: 'VC_MCB', label: N_('Anahtarlı otomatik sigorta'), cat: 'tek_hat', ents: [line(0, 0.5, 0, 0.2), line(0, 0.2, 0.18, -0.2), line(0, -0.2, 0, -0.5), line(-0.07, 0.13, 0.07, 0.27), line(-0.07, 0.27, 0.07, 0.13)] },
  { name: 'VC_KAK', label: N_('Kaçak akım rölesi'), cat: 'tek_hat', ents: [line(0, 0.5, 0, 0.2), line(0, 0.2, 0.18, -0.2), line(0, -0.2, 0, -0.5), circle(0.25, 0, 0.1), line(0.09, 0, 0.15, 0)] },
  { name: 'VC_SIGORTA', label: N_('Eriyen sigorta'), cat: 'tek_hat', ents: [rect(-0.1, -0.3, 0.1, 0.3), line(0, 0.5, 0, -0.5)] },
  { name: 'VC_KONTAKTOR', label: N_('Kontaktör'), cat: 'tek_hat', ents: [line(0, 0.5, 0, 0.2), line(0, 0.2, 0.18, -0.2), line(0, -0.2, 0, -0.5), arc(0, 0.2, 0.06, PI, 2 * PI)] },
  { name: 'VC_AKIM_TRAFO', label: N_('Akım trafosu'), cat: 'tek_hat', ents: [line(0, 0.5, 0, -0.5), circle(0, 0, 0.18), circle(0, 0, 0.26)] },
  { name: 'VC_KONDANSATOR', label: N_('Kondansatör'), cat: 'tek_hat', ents: [line(0, 0.5, 0, 0.06), line(-0.25, 0.06, 0.25, 0.06), line(-0.25, -0.06, 0.25, -0.06), line(0, -0.06, 0, -0.5)] },
  { name: 'VC_PARAFUDR', label: N_('Parafudr (SPD)'), cat: 'tek_hat', ents: [rect(-0.12, -0.3, 0.12, 0.3), line(0, 0.5, 0, 0.3), line(0, -0.3, 0, -0.5), poly([[0, 0.2], [-0.06, 0], [0.06, 0], [0, -0.2]], false)] },
];

export function ensureSymbolBlock(doc, name) {
  if (doc.blocks.has(name)) return doc.blocks.get(name);
  const s = SYMBOLS.find((x) => x.name === name);
  if (!s) return null;
  const blk = { name, basePoint: { x: 0, y: 0, z: 0 }, entities: structuredClone(s.ents) };
  doc.blocks.set(name, blk);
  return blk;
}

/** Sembol önizlemesi için küçük SVG */
export function symbolSvg(sym, tess, size = 44) {
  const prims = [];
  for (const e of sym.ents) tess(e, { m: [1, 0, 0, 1, 0, 0], layer: null, color: null, blocks: new Map(), depth: 1 }, prims);
  const parts = [];
  for (const p of prims) {
    if (p.t === 'pl') { const d = []; for (let i = 0; i < p.pts.length; i += 2) d.push(`${i ? 'L' : 'M'}${p.pts[i].toFixed(3)} ${(-p.pts[i + 1]).toFixed(3)}`); parts.push(`<path d="${d.join('')}${p.closed ? 'Z' : ''}" fill="none" stroke="currentColor" stroke-width="0.045"/>`); }
    else if (p.t === 'fill') { for (const r of p.rings) { const d = []; for (let i = 0; i < r.length; i += 2) d.push(`${i ? 'L' : 'M'}${r[i].toFixed(3)} ${(-r[i + 1]).toFixed(3)}`); parts.push(`<path d="${d.join('')}Z" fill="currentColor"/>`); } }
    else if (p.t === 'text') parts.push(`<text x="${p.x.toFixed(3)}" y="${(-p.y).toFixed(3)}" font-size="${p.h.toFixed(3)}" text-anchor="middle" dominant-baseline="middle" fill="currentColor" font-family="${CAD_SANS}">${p.str.replace(/[<>&]/g, '')}</text>`);
  }
  return `<svg viewBox="-0.65 -0.75 1.3 1.5" width="${size}" height="${size}">${parts.join('')}</svg>`;
}

/** Çizimdeki blok ekleme sayıları (metraj) */
export function countBlocks(doc, onlyIds = null) {
  const m = new Map();
  const ids = onlyIds || doc.order;
  for (const id of ids) {
    const it = doc.items.get(id);
    if (!it || it.e.type !== 'INSERT') continue;
    const n = effectiveBlockName(doc, it.e.name); // Ü2.10a
    if (n.startsWith('*')) continue;
    const cnt = Math.max(1, it.e.columnCount || 1) * Math.max(1, it.e.rowCount || 1);
    const r = m.get(n) || { name: n, count: 0, layers: new Set() };
    r.count += cnt; r.layers.add(it.e.layer);
    m.set(n, r);
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'tr'));
}

/** Görünürlük durumlu dinamik semboller (durum = mevcut sembol varyantları) */
export const DYNAMIC_SYMBOLS = [
  { name: 'VC_DIN_PRIZ', label: N_('Priz (dinamik)'), cat: 'priz', states: [['Topraklı', 'VC_PRIZ_TOPRAKLI'], ['Çift', 'VC_PRIZ_CIFT'], ['Etanj', 'VC_PRIZ_ETANJ'], ['Trifaze', 'VC_PRIZ_TRIFAZE']] },
  { name: 'VC_DIN_ANAHTAR', label: N_('Anahtar (dinamik)'), cat: 'anahtar', states: [['Adi', 'VC_ANAHTAR'], ['Komütatör', 'VC_ANAHTAR_KOMUTATOR'], ['Vavien', 'VC_ANAHTAR_VAVIEN'], ['Buton', 'VC_BUTON']] },
  { name: 'VC_DIN_ARMATUR', label: N_('Armatür (dinamik)'), cat: 'aydinlatma', states: [['LED panel', 'VC_ARMATUR_PANEL'], ['Lineer', 'VC_ARMATUR_LINEER'], ['Spot', 'VC_SPOT'], ['Aplik', 'VC_APLIK'], ['Acil', 'VC_ACIL_AYD']] },
  { name: 'VC_DIN_KORUMA', label: N_('Koruma elemanı (dinamik)'), cat: 'tek_hat', states: [['MCB', 'VC_MCB'], ['KAK', 'VC_KAK'], ['Sigorta', 'VC_SIGORTA'], ['Kontaktör', 'VC_KONTAKTOR']] },
];

/** Bloklardan görünürlük durumlu dinamik blok oluşturur: states = [[durumAdı, kaynakBlokAdı], ...] */
export function makeVisibilityBlock(doc, name, states) {
  const entities = [], vis = [];
  for (const [stName, src] of states) {
    if (!doc.blocks.has(src)) ensureSymbolBlock(doc, src);
    const b = doc.blocks.get(src);
    if (!b) continue;
    const bp = b.basePoint || { x: 0, y: 0 };
    const idx = [];
    for (const e of b.entities || []) {
      const c = structuredClone(e);
      if (bp.x || bp.y) doc.moveEntity(c, [1, 0, 0, 1, -bp.x || 0, -bp.y || 0]); // taban noktasını ortak orijine kaydır
      idx.push(entities.length); entities.push(c);
    }
    vis.push({ name: stName, idx });
  }
  const blk = { name, basePoint: { x: 0, y: 0, z: 0 }, entities, _vis: { states: vis } };
  doc.blocks.set(name, blk);
  return blk;
}

export function ensureDynamicSymbol(doc, name) {
  if (doc.blocks.has(name)) return doc.blocks.get(name);
  const d = DYNAMIC_SYMBOLS.find((x) => x.name === name);
  return d ? makeVisibilityBlock(doc, name, d.states) : null;
}

/** DXF dışa aktarım: dinamik blok eklemesi için duruma özel statik blok adı (gerekirse oluşturur) */
export function staticBlockFor(doc, e) {
  const b = doc.blocks.get(e.name);
  if (!b?._vis?.states?.length) return e.name;
  const st = b._vis.states.find((s) => s.name === e._state) || b._vis.states[0];
  const nm = staticStateName(doc, b, e.name, st.name);
  // hiçbir duruma ait olmayan öznitelik tanımı (ATTDEF) her durumda korunur; kaynak değişmiş olabileceğinden her seferinde yenilenir
  const keep = new Set(st.idx), any = new Set(b._vis.states.flatMap((s) => s.idx)); doc.blocks.set(nm, { ...stateBlockProps(b), name: nm, basePoint: b.basePoint, entities: b.entities.filter((x, i) => keep.has(i) || (x.type === 'ATTDEF' && !any.has(i))), _derived: true, _dynOf: { block: e.name, state: st.name, at: b._vis.states.indexOf(st) } });
  return nm;
}
/** Durum bloğuna ve geri kurulan dinamik bloğa taşınan tanım özellikleri */
export function stateBlockProps(b) { const o = {}; for (const k of ['units', 'explodable', 'scaleUniform', 'description', 'annotative']) if (b?.[k] !== undefined) o[k] = b[k]; return o; }
const stateNames = new WeakMap(); // dinamik blok → Map(durum → durum bloğunun adı)
/** Durum bloğunun adı: AD_DURUM. Ad başka bir bloğunsa (kullanıcının bloğu ya da adı aynı yazılan başka durum) sonuna _2, _3… eklenir; o blok ezilmez */
function staticStateName(doc, b, block, state) {
  const mine = (x) => !!x?._derived && (!x._dynOf || (x._dynOf.block === block && x._dynOf.state === state));
  const memo = stateNames.get(b) || stateNames.set(b, new Map()).get(b), last = memo.get(state);
  if (last && mine(doc.blocks.get(last))) return last;
  const base = `${block}_${state}`.replace(/[^A-Za-z0-9_\-$ÇĞİÖŞÜçğıöşü]/g, '_');
  let nm = base;
  if (!mine(doc.blocks.get(nm))) { // blok adları dosyada harf duyarsızdır
    const names = new Map([...doc.blocks.keys()].map((k) => [k.toUpperCase(), k])), free = (n) => { const k = names.get(n.toUpperCase()); return k === undefined || (k === n && mine(doc.blocks.get(k))); };
    for (let i = 2; !free(nm); i++) nm = `${base}_${i}`;
  }
  memo.set(state, nm);
  return nm;
}
/** Dinamik bloğun bütün durumları için ekleme listesi (yazıcılar: çizimde kullanılmayan durum da dosyaya girer). Yerleşik semboller programdan geri kurulur */
export const allStateRefs = (doc, name) => (DYNAMIC_SYMBOLS.some((s) => s.name === name) ? [] : (doc.blocks.get(name)?._vis?.states || []).map((s) => ({ type: 'INSERT', name, _state: s.name })));

// ---- d2y/devices ----
// IEC 60617 tarzı kumanda (çok hatlı) şema sembolleri — VoltCAD'in kendi çizimi (standart grafikleri kopyalanmadı).
// Dikey yerleşim: akım yolu yukarıdan aşağı, uçlar y = ±0,5. Alanlar:
//   fn   işlev türü (src/devices.js FN_KINDS) · cls  varsayılan IEC 81346-2 sınıfı (yalnız ana işlevler; kontaklar,
//        klemensler, kesinti noktası ve PE cihaz sayılmaz — DT'yi ana işlevden alırlar: src/devtag.js)
//   pins bağlantı noktaları {n: varsayılan uç adı, x, y: blok koordinatı, dir: 'up'|'down'|'left'|'right'} (IEC 60947-1
//        Ek L uç işaretleme alışkanlığı: bobin A1/A2, kapayan x3/x4, açan x1/x2, değişken x1/x2/x4, ana kontak 1/2)
const spin = (n, x, y, dir) => ({ n, x, y, dir });
const PBHEAD = (x, y) => [line(x, y - 0.12, x, y + 0.12), line(x, y - 0.12, x + 0.07, y - 0.12), line(x, y + 0.12, x + 0.07, y + 0.12)];
SYMBOL_LAYERS.sema = 'E-KUMANDA';
export const SCHEM_SYMBOLS = [
  { name: 'VC_BOBIN', label: N_('Bobin (kontaktör / röle)'), cat: 'sema', fn: 'coil', cls: 'KF',
    ents: [rect(-0.25, -0.14, 0.25, 0.14), line(0, 0.5, 0, 0.14), line(0, -0.14, 0, -0.5)],
    pins: [spin('A1', 0, 0.5, 'up'), spin('A2', 0, -0.5, 'down')] },
  { name: 'VC_KONTAK_NO', label: N_('Kapayan kontak (NO)'), cat: 'sema', fn: 'no',
    ents: [line(0, 0.5, 0, 0.2), line(0, -0.5, 0, -0.2), line(0, -0.2, -0.2, 0.24)],
    pins: [spin('3', 0, 0.5, 'up'), spin('4', 0, -0.5, 'down')] },
  { name: 'VC_KONTAK_NC', label: N_('Açan kontak (NC)'), cat: 'sema', fn: 'nc',
    ents: [line(0, 0.5, 0, 0.2), line(0, 0.2, 0.16, 0.2), line(0, -0.5, 0, -0.2), line(0, -0.2, 0.2, 0.26)],
    pins: [spin('1', 0, 0.5, 'up'), spin('2', 0, -0.5, 'down')] },
  { name: 'VC_KONTAK_CO', label: N_('Değişken kontak'), cat: 'sema', fn: 'co',
    ents: [line(0, -0.5, 0, -0.2), line(0, -0.2, 0.2, 0.26), line(0.16, 0.5, 0.16, 0.2), line(0.16, 0.2, 0.07, 0.2), line(-0.16, 0.5, -0.16, 0.2)],
    pins: [spin('1', 0, -0.5, 'down'), spin('2', 0.16, 0.5, 'up'), spin('4', -0.16, 0.5, 'up')] },
  { name: 'VC_KONTAK_GUC', label: N_('Ana (güç) kontağı'), cat: 'sema', fn: 'power',
    ents: [line(0, 0.5, 0, 0.2), line(0, -0.5, 0, -0.2), line(0, -0.2, -0.2, 0.24), arc(0, 0.2, 0.06, PI, 2 * PI)],
    pins: [spin('1', 0, 0.5, 'up'), spin('2', 0, -0.5, 'down')] },
  { name: 'VC_BUTON_NO', label: N_('Buton, kapayan'), cat: 'sema', fn: 'pbno', cls: 'SF',
    ents: [line(0, 0.5, 0, 0.2), line(0, -0.5, 0, -0.2), line(0, -0.2, -0.2, 0.24), line(-0.1, 0.02, -0.42, 0.02), ...PBHEAD(-0.42, 0.02)],
    pins: [spin('3', 0, 0.5, 'up'), spin('4', 0, -0.5, 'down')] },
  { name: 'VC_BUTON_NC', label: N_('Buton, açan'), cat: 'sema', fn: 'pbnc', cls: 'SF',
    ents: [line(0, 0.5, 0, 0.2), line(0, 0.2, -0.16, 0.2), line(0, -0.5, 0, -0.2), line(0, -0.2, -0.2, 0.26), line(-0.1, 0.03, -0.42, 0.03), ...PBHEAD(-0.42, 0.03)],
    pins: [spin('1', 0, 0.5, 'up'), spin('2', 0, -0.5, 'down')] },
  { name: 'VC_LAMBA', label: N_('Sinyal lambası'), cat: 'sema', fn: 'lamp', cls: 'PF',
    ents: [circle(0, 0, 0.2), line(-0.141, -0.141, 0.141, 0.141), line(-0.141, 0.141, 0.141, -0.141), line(0, 0.5, 0, 0.2), line(0, -0.2, 0, -0.5)],
    pins: [spin('X1', 0, 0.5, 'up'), spin('X2', 0, -0.5, 'down')] },
  { name: 'VC_MOTOR_SEMA', label: N_('Motor 3~ (şema)'), cat: 'sema', fn: 'motor', cls: 'MA',
    ents: [circle(0, 0, 0.3), line(-0.2, 0.5, -0.2, 0.224), line(0, 0.5, 0, 0.3), line(0.2, 0.5, 0.2, 0.224), text('M', 0, 0.04, 0.24), text('3~', 0, -0.17, 0.12)],
    pins: [spin('U1', -0.2, 0.5, 'up'), spin('V1', 0, 0.5, 'up'), spin('W1', 0.2, 0.5, 'up')] },
  { name: 'VC_KLEMENS', label: N_('Klemens'), cat: 'sema', fn: 'terminal',
    ents: [line(0, 0.5, 0, 0.07), circle(0, 0, 0.07), line(0, -0.07, 0, -0.5)],
    pins: [spin('1', 0, 0.5, 'up'), spin('2', 0, -0.5, 'down')] },
  { name: 'VC_KESINTI', label: N_('Kesinti noktası'), cat: 'sema', fn: 'interrupt',
    ents: [line(0, 0.5, 0, 0), line(-0.12, 0.16, 0, 0), line(0.12, 0.16, 0, 0)],
    pins: [spin('1', 0, 0.5, 'up')] },
  { name: 'VC_PE', label: N_('Koruma iletkeni (PE)'), cat: 'sema', fn: 'pe',
    ents: [line(0, 0.5, 0, 0.06), line(-0.2, 0.06, 0.2, 0.06), line(-0.13, -0.04, 0.13, -0.04), line(-0.06, -0.14, 0.06, -0.14), circle(0, -0.03, 0.27)],
    pins: [spin('PE', 0, 0.5, 'up')] },
];
SYMBOLS.push(...SCHEM_SYMBOLS);

// ---- d2u/pvelec ----
// FV tek hat şeması sembolleri (GESSLD, src/pv/sld.js) — VoltCAD'in kendi çizimi (üretici / standart grafikleri kopyalanmadı).
// Dikey yerleşim: akım yolu yukarıdan aşağı, uçlar y = ±0,5 (tek_hat sembolleriyle aynı düzen).
SYMBOL_LAYERS.fv = 'E-FV';
export const PV_SYMBOLS = [
  { name: 'VC_FV_STRING', label: N_('FV modül dizisi (string)'), cat: 'fv',
    ents: [rect(-0.35, -0.28, 0.35, 0.28), line(-0.35, -0.28, 0.35, 0.28), line(0, 0.5, 0, 0.28), line(0, -0.28, 0, -0.5),
      line(-0.62, 0.62, -0.42, 0.42), line(-0.42, 0.42, -0.5, 0.43), line(-0.42, 0.42, -0.43, 0.5),
      line(-0.48, 0.7, -0.28, 0.5), line(-0.28, 0.5, -0.36, 0.51), line(-0.28, 0.5, -0.29, 0.58)] },
  { name: 'VC_FV_BIRLESTIRICI', label: N_('FV birleştirici (combiner) kutu'), cat: 'fv',
    ents: [rect(-0.4, -0.3, 0.4, 0.3), line(-0.24, 0.5, -0.24, 0.1), line(0, 0.5, 0, 0.1), line(0.24, 0.5, 0.24, 0.1),
      line(-0.24, 0.1, 0.24, 0.1), line(0, 0.1, 0, -0.5)] },
  { name: 'VC_FV_EVIRICI', label: N_('FV eviricisi (DC/AC)'), cat: 'fv',
    ents: [rect(-0.35, -0.35, 0.35, 0.35), line(-0.35, -0.35, 0.35, 0.35), line(0, 0.5, 0, 0.35), line(0, -0.35, 0, -0.5),
      line(-0.27, 0.22, -0.09, 0.22), line(-0.27, 0.15, -0.09, 0.15), arc(0.12, -0.18, 0.05, 0, PI), arc(0.22, -0.18, 0.05, PI, 2 * PI)] },
  { name: 'VC_FV_DC_AYIRICI', label: N_('DC yük ayırıcı'), cat: 'fv',
    ents: [line(0, 0.5, 0, 0.2), line(-0.07, 0.2, 0.07, 0.2), line(0, -0.2, -0.18, 0.2), line(0, -0.2, 0, -0.5),
      line(0.14, 0.04, 0.32, 0.04), line(0.14, -0.03, 0.2, -0.03), line(0.23, -0.03, 0.29, -0.03)] },
  { name: 'VC_SAYAC_CIFT', label: N_('Çift yönlü sayaç'), cat: 'fv',
    ents: [rect(-0.3, -0.3, 0.3, 0.3), text('kWh', 0, 0.08, 0.14), line(-0.2, -0.15, 0.2, -0.15), line(-0.2, -0.15, -0.12, -0.1), line(-0.2, -0.15, -0.12, -0.2),
      line(0.2, -0.15, 0.12, -0.1), line(0.2, -0.15, 0.12, -0.2), line(0, 0.5, 0, 0.3), line(0, -0.3, 0, -0.5)] },
  { name: 'VC_SEBEKE', label: N_('Şebeke bağlantı noktası'), cat: 'fv',
    ents: [line(0, 0.5, 0, 0.2), circle(0, -0.08, 0.28), arc(-0.07, -0.08, 0.07, 0, PI), arc(0.07, -0.08, 0.07, PI, 2 * PI), line(-0.2, -0.4, 0.2, -0.4)] },
];
SYMBOLS.push(...PV_SYMBOLS);

// ---- d3b/schemgen ----
// SEMAURET (src/schemgen.js) için eksik IEC 60617 tarzı kumanda şeması sembolleri — VoltCAD'in kendi çizimi (standart
// grafikleri kopyalanmadı). Akım yolu yukarıdan aşağı, uçlar y = ±0,5 (SCHEM_SYMBOLS düzeniyle aynı).
//   VC_KESICI_KUTUP        devre kesici / motor koruma şalteri kutbu (ana kontak + kesici işareti ×), tür power
//   VC_KONTAK_NO_GEC       çekmede gecikmeli kapayan kontak (zaman rölesi; "paraşüt" gecikme işareti), tür no
//   VC_KONTAK_NC_GEC       çekmede gecikmeli açan kontak, tür nc
//   VC_FREKANS_DONUSTURUCU frekans dönüştürücü (kare + köşegen dönüştürücü gösterimi; girişte L1 L2 L3, çıkışta U V W), tür drive
//   VC_KORUMA_TETIK        koruma açtırma elemanı (termik ve manyetik açtırıcı; ucu yoktur — kesici kutuplarının ana işlevi), tür trip
export const SCHEM_SYMBOLS_D3B = [
  { name: 'VC_KESICI_KUTUP', label: N_('Devre kesici kutbu (güç)'), cat: 'sema', fn: 'power',
    ents: [line(0, 0.5, 0, 0.2), line(0, -0.5, 0, -0.2), line(0, -0.2, -0.2, 0.24), line(-0.07, 0.13, 0.07, 0.27), line(-0.07, 0.27, 0.07, 0.13)],
    pins: [spin('1', 0, 0.5, 'up'), spin('2', 0, -0.5, 'down')] },
  { name: 'VC_KONTAK_NO_GEC', label: N_('Gecikmeli kapayan kontak (zaman rölesi)'), cat: 'sema', fn: 'no',
    ents: [line(0, 0.5, 0, 0.2), line(0, -0.5, 0, -0.2), line(0, -0.2, -0.2, 0.24), line(-0.1, 0.02, -0.3, 0.02), arc(-0.37, 0.02, 0.07, PI / 2, 3 * PI / 2)],
    pins: [spin('3', 0, 0.5, 'up'), spin('4', 0, -0.5, 'down')] },
  { name: 'VC_KONTAK_NC_GEC', label: N_('Gecikmeli açan kontak (zaman rölesi)'), cat: 'sema', fn: 'nc',
    ents: [line(0, 0.5, 0, 0.2), line(0, 0.2, 0.16, 0.2), line(0, -0.5, 0, -0.2), line(0, -0.2, 0.2, 0.26), line(0.1, 0.03, 0.3, 0.03), arc(0.37, 0.03, 0.07, -PI / 2, PI / 2)],
    pins: [spin('1', 0, 0.5, 'up'), spin('2', 0, -0.5, 'down')] },
  { name: 'VC_FREKANS_DONUSTURUCU', label: N_('Frekans çevirici (sürücü)'), cat: 'sema', fn: 'drive', cls: 'TA',
    ents: [rect(-0.5, -0.3, 0.5, 0.3), line(-0.5, -0.3, 0.5, 0.3),
      line(-0.4, 0.5, -0.4, 0.3), line(0, 0.5, 0, 0.3), line(0.4, 0.5, 0.4, 0.3), line(-0.4, -0.5, -0.4, -0.3), line(0, -0.5, 0, -0.3), line(0.4, -0.5, 0.4, -0.3),
      text('3~', -0.25, 0.14, 0.12), text('f~', 0.25, -0.15, 0.12)],
    pins: [spin('L1', -0.4, 0.5, 'up'), spin('L2', 0, 0.5, 'up'), spin('L3', 0.4, 0.5, 'up'), spin('U', -0.4, -0.5, 'down'), spin('V', 0, -0.5, 'down'), spin('W', 0.4, -0.5, 'down')] },
];
SCHEM_SYMBOLS.push(...SCHEM_SYMBOLS_D3B);
/** Ucu olmayan şema sembolleri (ana işlev olarak cihazı temsil eder; schemnet düğümü üretmez) */
export const SCHEM_AUX_SYMBOLS = [
  { name: 'VC_KORUMA_TETIK', label: N_('Koruma açtırma elemanı (termik / manyetik)'), cat: 'sema', fn: 'trip', cls: 'FC',
    ents: [rect(-0.25, -0.3, 0.25, 0.3), text('I>', 0, 0.13, 0.15), poly([[-0.15, -0.21], [-0.15, -0.09], [-0.05, -0.09], [-0.05, -0.21], [0.05, -0.21], [0.05, -0.09], [0.15, -0.09], [0.15, -0.21]], false)],
    pins: [] },
  { name: 'VC_KAK_TETIK', label: N_('Kaçak akım açtırma elemanı (IΔ)'), cat: 'sema', fn: 'trip', cls: 'FB',
    ents: [rect(-0.25, -0.3, 0.25, 0.3), text('IΔ', 0, 0.08, 0.2), line(-0.15, -0.15, 0.15, -0.15)],
    pins: [] },
];
SYMBOLS.push(...SCHEM_SYMBOLS_D3B, ...SCHEM_AUX_SYMBOLS);
/** Adı değişen semboller (eski → yeni ad): eski fiyat listesi ve sözleşme metni eski adı taşır */
export const RENAMED_LABELS = new Map([['Frekans dönüştürücü (sürücü)', 'Frekans çevirici (sürücü)']]);
/** Bu sembollerin metraj anahtarındaki değişmez adı (blok adı → ilk ad): fiyat eşlemesi ve sözleşme kalemi sembolün kimliğine bağlı kalır; yeni adı taşıyan bir kullanıcı bloğuyla karışmaz */
export const LABEL_KEYS = new Map([['VC_FREKANS_DONUSTURUCU', 'Frekans dönüştürücü (sürücü)']]);
