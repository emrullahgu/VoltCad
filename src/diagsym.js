// Programın çizdiği tek hat şemasının sembolleri (src/panel.js panelEntities): şemanın gösterimidir, malzeme değildir.
// Cihazlar pano cetvelinden sayıldığı için METRAJ ve MALIYET bu sembolleri saymaz. Saf mantık, DOM yok.
//
// İşaret: INSERT'in _sema alanı (.vcad'de nesneyle, DXF'te VOLTCAD XDATA'sında; kayıt src/ext/dxfcompat.js). Kopyalar da taşır.
// İşaretli sembol, bir ucu kendi katmanındaki bir çizgiye bağlı kaldıkça şema sayılır: şemadan tek başına plana kopyalanan
// sembol gerçek malzemedir ve sayılır.
// İşaretsiz eski çizim: üreticinin yerleşim izi aranır (E-TEK-HAT katmanı, iki ucu bağlı MCB / KAK ve yanında üreticinin tam
// yerine, tam boyda yazılmış etiket). Emin olunamayan sembol sayılır ve 'unsure' döner; metraj notu bunu bildirir.
// Programın öbür şema ve pafta öğeleri de malzeme değildir: FV tek hattı, pano ön görünüşü ('drawn'), antet ('sheet') ve
// "Dağıtım panosu" satırında sayılan pano sembolü ('panel'): her pano adının ilk sembolü. Aynı adlı ikinci sembol (kopyalanmış kat,
// adı değiştirilmemiş pano) ayrıca sayılır: sessizce yutulursa eksik pano fark edilmez.
// Cetvelinde devre bulunmayan projede (ör. panosuz açılan DXF) cihazlar başka yerden sayılamaz: şema sembolleri de sayılır.

import { effectiveBlockName } from './dxf/effname.js';
import { getAttr, symbolInfo } from './electrical.js';
import { insertCount } from './count.js';
import { N_, t, tOut } from './i18n.js';

export const DIAG_LAYER = 'E-TEK-HAT';
const OLD_NAMES = new Set(['VC_MCB', 'VC_KAK']);
/** Etiketin sembol merkezine göre yeri ve yüksekliği, sembol boyu (5h) cinsinden: [|x|, |y|, yükseklik] (src/panel.js panelEntities; KAK yazısı eskiden 0,34'teydi, halkaya değdiği için 0,42) */
const LABELS = { VC_MCB: [[0.12, 0.66, 0.17], [0.3, 0, 0.2]], VC_KAK: [[0.34, 0, 0.15], [0.42, 0, 0.15], [0.3, 1.2, 0.2]] };

/** Şemadaki cihazlar cetvelden sayılabiliyor mu */
const hasSchedule = (list) => (list || []).some((p) => p?.circuits?.length);

/**
 * Sembol listesi (lejant) bloğu mu: adı ya da katmanı LEJANT / LEGEND, içinde semboller ve en az o kadar açıklama yazısı var.
 * Yazısız ya da devreye atanmış / tipi verilmiş sembol taşıyan blok gerçek armatür grubu olabilir: lejant sayılmaz.
 */
export function isLegend(e, blocks) {
  if (e?.type !== 'INSERT' || !e.name || !(/LEJANT|LEGEND/i.test(e.name) || /LEJANT|LEGEND/i.test(e.layer || '')) || symbolInfo(e.name)) return false;
  const list = blocks?.get(e.name)?.entities || [], syms = list.filter((x) => x?.type === 'INSERT' && symbolInfo(x.name));
  const real = (x) => !!(getAttr(x, 'DEVRE') || x._illum || x._acil);
  return syms.length > 0 && list.filter((x) => x?.type === 'TEXT' || x?.type === 'MTEXT').length >= syms.length && !real(e) && !syms.some(real);
}
/** Aydınlatma hesabı notu: sayılmayan lejant blokları adıyla; yoksa '' */
export function legendNote(doc, ids = null, T = t) {
  const m = new Map();
  for (const id of ids || doc.order || []) { const e = doc.items.get(id)?.e; if (isLegend(e, doc.blocks)) m.set(e.name, (m.get(e.name) || 0) + insertCount(e)); }
  return m.size ? legendText(m, T) : '';
}
export const legendText = (m, T = tOut) => T(N_('Sembol listesi (lejant) sayılmadı: {list}. İçindekiler gerçek armatür ya da malzemeyse bloğu parçalayın.'), { list: [...m].map(([k, n]) => `${n} × ${k}`).join(', ') });

/** Üretilen şemanın eklemelerini işaretler (yerinde) */
export function markDiagram(ents) { for (const e of ents) if (e.type === 'INSERT') e._sema = '1'; return ents; }

const dist = (p, x, y) => (p ? Math.hypot((+p.x || 0) - x, (+p.y || 0) - y) : Infinity);

/**
 * Sınıflandırıcı: (e, kap) → 'diagram' | 'drawn' (sayılmaz, notla bildirilir) | 'xref' (dış referans çizimi; sayılmaz, notla bildirilir) | 'sheet' | 'panel' (sayılmaz) | 'legend' (sembol listesi; sayılmaz, adıyla bildirilir) | 'unsure' (sayılır, notla bildirilir) | '' (sıradan sembol).
 * kap: sembolün içinde durduğu blok tanımının nesneleri; verilmezse model alanı.
 * list: pano listesi; cetvelde devre yoksa hiçbir sembol 'diagram' olmaz.
 */
export function diagramClassifier(doc, list) {
  const sched = hasSchedule(list), names = new Set((list || []).map((p) => p?.name)), first = new Map(); // pano adı → cetveldeki satırın karşılığı olan sembol
  const other = (e) => {
    if (doc.blocks?.get(e.name)?._xref?.status) return 'xref'; // mimarın planı gibi başka çizim: malzeme değildir
    const name = effectiveBlockName(doc, e.name);
    if (e.layer === 'FV-TEKHAT' || /^VC_PANO_/.test(name)) return 'drawn'; // pv/sld.js SLD_LAYERS.sym, cabinet.js BLOCK_PREFIX
    if (name === 'VC_ANTET') return 'sheet'; // titleblock.js
    if (isLegend(e, doc.blocks)) return 'legend';
    if (name !== 'VC_TALI_PANO' && name !== 'VC_ANA_PANO') return '';
    const pn = getAttr(e, 'PANO');
    if (!names.has(pn) || insertCount(e) !== 1) return '';
    if (!first.has(pn)) first.set(pn, e);
    return first.get(pn) === e ? 'panel' : '';
  };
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
  const diagram = (e, ents) => {
    const layer = e.layer || '0';
    if (!e._sema && !(OLD_NAMES.has(e.name) && layer === DIAG_LAYER)) return '';
    const s = Math.abs(e.yScale ?? 1), r = e.rotation || 0, x = +e.insertionPoint?.x || 0, y = +e.insertionPoint?.y || 0;
    if (!(s > 0)) return '';
    const L = layerOf(ents, layer), dx = -Math.sin(r) * s / 2, dy = Math.cos(r) * s / 2; // uçlar: blokta (0, ±0,5)
    const at = (k) => L.ends.some((p) => dist(p, x + k * dx, y + k * dy) <= s * 0.02);
    const a = at(1), b = at(-1);
    if (e._sema) return !a && !b ? '' : sched ? 'diagram' : 'unsure';
    if (!a && !b) return '';
    const near = (p, u, v) => { // etiketin sembol eksenindeki yeri (aynalanmış şemada işaret değişir, yazı okunur kalsın diye satır boyu kadar kayar)
      const X = ((+p?.x || 0) - x) / s, Y = ((+p?.y || 0) - y) / s, c = Math.cos(r), k = Math.sin(r), tol = (e.xScale ?? 1) * (e.yScale ?? 1) < 0 ? 0.2 : 0.02;
      return Math.abs(Math.abs(X * c + Y * k) - u) < tol && Math.abs(Math.abs(Y * c - X * k) - v) < tol;
    };
    const sig = sched && a && b && L.texts.some((q) => LABELS[e.name].some(([u, v, h]) => Math.abs((+q.textHeight || 0) / s - h) < 0.002
      && (near(q.startPoint, u, v) || near(q.endPoint, u, v))));
    return sig ? 'diagram' : 'unsure';
  };
  return (e, ents = null) => (e?.type !== 'INSERT' ? '' : diagram(e, ents) || other(e));
}
