// Programın çizdiği tek hat şemasının sembolleri (src/panel.js panelEntities): şemanın gösterimidir, malzeme değildir.
// Cihazlar pano cetvelinden sayıldığı için METRAJ ve MALIYET bu sembolleri saymaz. Saf mantık, DOM yok.
//
// İşaret: INSERT'in _sema alanı (.vcad'de nesneyle, DXF'te VOLTCAD XDATA'sında; kayıt src/ext/dxfcompat.js). Kopyalar da taşır.
// İşaretli sembol, bir ucu kendi katmanındaki bir çizgiye bağlı kaldıkça şema sayılır: şemadan tek başına plana kopyalanan
// sembol gerçek malzemedir ve sayılır.
// İşaretsiz eski çizim: üreticinin yerleşim izi aranır (E-TEK-HAT katmanı, iki ucu bağlı MCB / KAK, yazı yüksekliği ile
// sembol boyu arasındaki sabit oran). Emin olunamayan sembol sayılır ve 'unsure' döner; metraj notu bunu bildirir.

export const DIAG_LAYER = 'E-TEK-HAT', SCHED_LAYER = 'E-CETVEL';
const OLD_NAMES = new Set(['VC_MCB', 'VC_KAK']);
/** yazı yüksekliği / sembol boyu oranları (sz = 5h; yazılar 0,75h 0,85h 0,9h ve h) */
const RATIOS = [0.15, 0.17, 0.18, 0.2];

/** Üretilen şemanın eklemelerini işaretler (yerinde) */
export function markDiagram(ents) { for (const e of ents) if (e.type === 'INSERT') e._sema = '1'; return ents; }

const dist = (p, x, y) => (p ? Math.hypot((+p.x || 0) - x, (+p.y || 0) - y) : Infinity);

/**
 * Sınıflandırıcı: (e, kap) → 'diagram' (sayılmaz) | 'unsure' (sayılır, notla bildirilir) | '' (sıradan sembol).
 * kap: sembolün içinde durduğu blok tanımının nesneleri; verilmezse model alanı.
 */
export function diagramClassifier(doc) {
  const cache = new Map();
  const layerOf = (ents, layer) => {
    const k = ents || doc;
    if (!cache.has(k)) cache.set(k, new Map());
    const m = cache.get(k);
    if (!m.has(layer)) {
      const ends = [], texts = [];
      const list = ents || (doc.order || []).map((id) => doc.items.get(id)?.e);
      for (const x of list) {
        if (!x || (x.layer || '0') !== layer) continue;
        if (x.type === 'LINE') ends.push(x.startPoint, x.endPoint);
        else if (x.type === 'LWPOLYLINE' || x.type === 'POLYLINE2D') ends.push(...(x.vertices || []));
        else if (x.type === 'TEXT') texts.push(x);
      }
      m.set(layer, { ends, texts });
    }
    return m.get(layer);
  };
  return (e, ents = null) => {
    if (e?.type !== 'INSERT') return '';
    const layer = e.layer || '0';
    if (!e._sema && !(OLD_NAMES.has(e.name) && layer === DIAG_LAYER && doc.layers?.has?.(SCHED_LAYER))) return '';
    const s = Math.abs(e.yScale ?? 1), r = e.rotation || 0, x = +e.insertionPoint?.x || 0, y = +e.insertionPoint?.y || 0;
    if (!(s > 0)) return '';
    const L = layerOf(ents, layer), dx = -Math.sin(r) * s / 2, dy = Math.cos(r) * s / 2; // uçlar: blokta (0, ±0,5)
    const at = (k) => L.ends.some((p) => dist(p, x + k * dx, y + k * dy) <= s * 0.02);
    const a = at(1), b = at(-1);
    if (e._sema) return a || b ? 'diagram' : '';
    if (!a && !b) return '';
    const sig = a && b && L.texts.some((q) => RATIOS.some((k) => Math.abs((+q.textHeight || 0) / s - k) < 0.002)
      && Math.min(dist(q.startPoint, x, y), dist(q.endPoint, x, y)) <= s * 1.3);
    return sig ? 'diagram' : 'unsure';
  };
}
