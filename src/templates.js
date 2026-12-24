// Çizim şablonları — saf mantık (DOM yok). Arayüz ve komutlar: src/ext/templates.js · docs/features/sablonlar.md
import { t } from './i18n.js';
import { decodeVcad, isZip } from './vcadfile.js';

export const TEMPLATE_EXTS = Object.freeze(['dwt', 'dxf', 'vcad', 'dwg']);
export const LIST_KEY = 'voltcad.templates';
/** Şablonsuz başlangıçlar: kimlik → çizim birimi (INSUNITS) ve ilk görünüm */
export const BLANKS = Object.freeze({ mm: { units: 4, view: [0, 0, 420, 297] }, inch: { units: 1, view: [0, 0, 12, 9] } });

const bytesOf = (d) => (typeof d === 'string' ? new TextEncoder().encode(d) : d instanceof Uint8Array ? d : new Uint8Array(d));
/** Tür uzantıdan değil içerikten: .dwt bir DWG dosyasıdır; yanlış adlandırılmış dosya da doğru okunur */
export function templateKind(data) {
  const u = bytesOf(data);
  if (/^AC\d{4}/.test(String.fromCharCode(...u.subarray(0, 6)))) return 'dwg';
  if (isZip(u.buffer.slice(u.byteOffset, u.byteOffset + 4))) return 'vcad';
  let i = u[0] === 0xef && u[1] === 0xbb ? 3 : 0;
  while (i < u.length && u[i] <= 32) i++;
  return u[i] === 0x7b ? 'vcad' : 'dxf';
}
/**
 * Şablon baytları → newDrawing'in başlangıç içeriği {db} | {native}. parse(ad, tampon): DWG/DXF ayrıştırma işçisi ({db} döner).
 * Kaynak dosya değişmez, çizim ona bağlanmaz: yol, DWG'yi yerinde kaydetme verisi ve belge kimliği taşınmaz (src/main.js newDrawing).
 */
export async function readTemplate(data, parse) {
  const u = bytesOf(data), kind = templateKind(u);
  if (!u.length) throw new Error(t('Şablon dosyası boş.'));
  const buf = u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength); // işçiye aktarılan kopya: listedeki veri boşalmasın
  if (kind === 'vcad') {
    const p = decodeVcad(isZip(buf) ? buf : new TextDecoder().decode(u));
    if (p.obj?.format !== 'voltcad') throw new Error(t('VoltCAD proje dosyası değil'));
    if (p.obj.docExt) delete p.obj.docExt.cloud; // bulut bağı taşınırsa yeni çizim, şablonun buluttaki kaydının üzerine yazılırdı
    return { native: p.obj, warnings: p.warnings || [] };
  }
  return { db: (await parse('sablon.' + kind, buf)).db, warnings: [] };
}
export const blankTemplate = (id) => { const b = BLANKS[id] || BLANKS.mm; return { db: { layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [], header: { INSUNITS: b.units } }, view: b.view }; };

// ---------------------------------------------------------------- liste: {items: [{id, name, path}], def: 'mm' | 'inch' | id}
const pathKey = (p) => String(p || '').replace(/\\/g, '/').toLowerCase();
export function parseList(json) {
  let o = null;
  try { o = JSON.parse(json || 'null'); } catch { /* bozuk kayıt: boş liste */ }
  const items = (Array.isArray(o?.items) ? o.items : []).filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string').map((x) => ({ id: x.id, name: x.name, path: typeof x.path === 'string' ? x.path : null }));
  return { items, def: BLANKS[o?.def] || items.some((x) => x.id === o?.def) ? o.def : 'mm' };
}
/** Listeye ekle (aynı dosya yenilenir, en üste gelir) → kimlik */
export function addTemplate(list, { name, path = null }) {
  const old = list.items.find((x) => (path ? pathKey(x.path) === pathKey(path) : !x.path && x.name === name));
  const id = old?.id || 't' + (Math.max(0, ...list.items.map((x) => parseInt(x.id.slice(1), 10) || 0)) + 1);
  list.items = [{ id, name, path }, ...list.items.filter((x) => x !== old)];
  return id;
}
export function removeTemplate(list, id) { list.items = list.items.filter((x) => x.id !== id); if (list.def === id) list.def = 'mm'; }
