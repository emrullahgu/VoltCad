// DXF R12 sembol tabloları (dosya uyumu): kullanılan çizgi tipleri, yazı stilleri ve $LTSCALE. Öncesinde R12 kaydı yalnız CONTINUOUS ve
// STANDARD yazıyordu: kesik / eksen çizgileri düz çizgi, bütün yazılar tek stil olarak açılıyordu. Saf modül (src/dxfwriter.js kullanır).
import { DEFAULT_STYLE_FONT } from '../textltype.js';
import { lwValue } from '../geometry.js';
import { layerAci, layerHex, entityTrCode } from './tableprops.js';
import { ACI } from '../colors.js';

const key = (s) => String(s ?? '').trim().toUpperCase();
const fmt = (v) => String(+Number(v).toPrecision(6));

/**
 * R12'de nesne çizgi tipi ölçeği (48) yoktur: ölçeği 1 olmayan nesne, deseni ölçeklenmiş bir çizgi tipi kopyası alır (DASHED_S0P5).
 * Şekil / yazı öğeli tiplerin yalnız çizgi ve boşlukları yazılır (R12 karmaşık çizgi tipini bilmez).
 */
export function r12Tables(doc) {
  const lts = new Map(), styles = new Map(), names = new Set(['CONTINUOUS', 'BYLAYER', 'BYBLOCK']);
  const defOf = (n) => doc.ltypes?.get(key(n)) || [...(doc.ltypes || [])].find(([k]) => key(k) === key(n))?.[1];
  const uniq = (n) => { let q = n, i = 1; while (names.has(q)) q = `${n}_${++i}`; names.add(q); return q; };
  /** Ad + ölçek → R12 çizgi tipi adı; '' = katmandan */
  const ltype = (name, scale = 1) => {
    const n = key(name);
    if (!n || n === 'BYLAYER') return '';
    if (n === 'BYBLOCK' || n === 'CONTINUOUS') return n;
    const d = defOf(n);
    if (!d?.pattern?.length) return 'CONTINUOUS';
    const s = scale > 0 && Math.abs(scale - 1) > 1e-9 ? scale : 1, k = n + '|' + fmt(s);
    let r = lts.get(k);
    if (!r) lts.set(k, (r = { name: uniq(s === 1 ? n : `${n}_S${fmt(s).replace(/\./g, 'P').replace(/[^0-9A-Z]/gi, '')}`), desc: d.desc ?? d.name ?? n, pat: d.pattern.slice(0, 12).map((v) => v * s) }));
    return r.name;
  };
  const styleOf = (n) => { const st = doc.textStyles?.get(key(n)); if (!st || st.shape || key(n) === 'STANDARD') return ''; styles.set(key(n), st); return st.name; };
  return {
    lts, styles, ltype, style: styleOf,
    /** Nesnenin 6 değeri; katman çizgi tipi ölçekli nesnede de ölçekli kopyayla verilir */
    entity(e) {
      const s = Number(e.lineTypeScale) || 1, n = key(e.lineType);
      if (n && n !== 'BYLAYER') return ltype(n, s);
      return s === 1 ? '' : ltype(doc.layers?.get(e.layer)?.lt, s);
    },
  };
}

/** Dosyanın başındaki açıklama satırı (999): R12 başlığında $INSUNITS yoktur, çizim birimi (INSUNITS kodu) burada taşınır */
export const R12_UNIT_NOTE = 'VOLTCAD INSUNITS=';
/** R12 metnindeki birim kodu; satır yoksa null */
export function r12Units(text) {
  const m = /^\s*999[ \t]*\r?\nVOLTCAD INSUNITS=(\d{1,2})[ \t]*\r?\n/.exec(String(text ?? '').slice(0, 200)), v = m ? +m[1] : 0;
  return v >= 1 && v <= 24 ? v : null;
}

/** Çizimde eklemesi olmayan, yine de yazılacak blok adları (src/dxf2004.js ile aynı süzgeç): yalnız PURGE siler */
export function unusedBlocks(doc, used, dynUsed) {
  const names = new Set([...used].map(key)), out = [];
  for (const [n, b] of doc.blocks) {
    if (/^\*|\|/.test(n) || !b || b._xdep || b._xref?.parents?.length || b._derived || b._countTable || names.has(key(n)) || dynUsed.has(n)) continue;
    names.add(key(n)); out.push(n);
  }
  return out;
}

/** R12'de görünürlük grubu (60) yoktur: gizli nesne (AutoCAD dinamik bloğunun öbür durumları da) dondurulmuş bir katmana yazılır, yoksa görünür olurdu */
export const R12_HIDDEN_LAYER = 'GIZLI-NESNELER';
export const isHidden = (e) => e?.isVisible === false && !e._src && e.type !== 'ATTDEF' && e.type !== 'VIEWPORT'; // ATTDEF'in kendi gizlilik bayrağı var

/** R12'nin taşıyamadığı çizim verisi: birim (kod), yazdırılmayan katmanlar, çizgi kalınlığı ve gerçek renk (katman / nesne sayısı), saydamlık, gruplar */
export function r12DocLoss(doc, ents = []) {
  const L = [...(doc?.layers?.values() || [])];
  return {
    units: doc?.units > 0 ? Math.round(doc.units) : 0,
    noplot: L.filter((x) => x.plot === false && key(x.name) !== 'DEFPOINTS').map((x) => x.name), // Defpoints hiçbir sürümde yazdırılmaz
    lwLayers: L.filter((x) => x.lw != null && x.lw >= 0).length,
    lwEnts: ents.filter((e) => lwValue(e.lineweight) != null && lwValue(e.lineweight) >= 0).length,
    rgbLayers: L.filter((x) => ACI[layerAci(x)].toLowerCase() !== layerHex(x).toLowerCase()).length,
    rgbEnts: ents.filter((e) => e.colorIndex > 256 && e.color >= 0).length,
    alpha: L.filter((x) => Number(x.transparency) > 0).length + ents.filter((e) => { const c = entityTrCode(e); return c != null && (c & 0xff) < 255 && (c & 0x02000000); }).length,
    xrefs: [...(doc?.blocks || [])].filter(([, b]) => b?._xref?.status && b.entities?.length && !b._xref.parents?.length).map(([n]) => n),
    groups: [...(doc?.groups?.values() || [])].filter((g) => g.ids.some((id) => doc.items.has(id))).map((g) => g.name),
  };
}

/** LTYPE ve STYLE tabloları → çiftler [[kod, değer]] (metin değerleri çağıran kaçırır) */
export function r12TableRecords(T, doc) {
  const L = [[0, 'TABLE'], [2, 'LTYPE'], [70, T.lts.size + 1], [0, 'LTYPE'], [2, 'CONTINUOUS'], [70, 0], [3, 'Solid line'], [72, 65], [73, 0], [40, 0]];
  for (const r of T.lts.values()) {
    L.push([0, 'LTYPE'], [2, r.name], [70, r.name.includes('|') ? 48 : 0], [3, r.desc], [72, 65], [73, r.pat.length], [40, r.pat.reduce((s, v) => s + Math.abs(v), 0)]);
    for (const v of r.pat) L.push([49, v]);
  }
  L.push([0, 'ENDTAB']);
  const std = doc.textStyles?.get('STANDARD');
  const S = [[0, 'TABLE'], [2, 'STYLE'], [70, T.styles.size + 1]];
  for (const [name, s] of [['STANDARD', std], ...[...T.styles.values()].map((x) => [x.name, x])])
    S.push([0, 'STYLE'], [2, name], [70, s?.vertical ? 4 : 0], [40, s?.fixedHeight || 0], [41, s?.widthFactor || 1], [50, (s?.obliqueAngle || 0) * 180 / Math.PI], [71, s?.generation || 0], [42, s?.lastHeight || 2.5], [3, s?.font || DEFAULT_STYLE_FONT], [4, s?.bigFont || '']);
  S.push([0, 'ENDTAB']);
  return { ltype: L, style: S };
}
