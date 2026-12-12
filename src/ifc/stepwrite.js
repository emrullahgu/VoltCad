// IFC4 dışa aktarma (Dalga 3D, ifcout): STEP fiziksel dosya (ISO 10303-21) yazıcı. Saf mantık (DOM yok).
// Belge: docs/features/ifcout.md §2
//
// Değer kodlaması (ISO 10303-21 §12.1 / §12.2 sözdizimi; kod yeniden yazıldı, okuyucu src/ifc/step.js ile aynı kurallar):
//   dizgi 'a''b' (tek tırnak ikilenir, ters bölü ikilenir, ASCII dışı → \X2\hhhh\X0\ ya da \X4\hhhhhhhh\X0\)
//   gerçek sayı daima nokta içerir: 1. · 0.25 · 1.5E-07 ; tam sayı noktasız
//   numaralandırma .ENUM. · başvuru #n · eksik $ · türetilmiş * · liste (a,b) · türlenmiş değer IFCLABEL('x')
// Satır sırası ekleme sırasıdır; aynı girdiler aynı metni verir (belirlenimci).

/** STEP dizgi değişmezi (tırnaklı) */
export function stepStr(s) {
  if (s == null) return '$';
  let out = '';
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    if (ch === "'") out += "''";
    else if (ch === '\\') out += '\\\\';
    else if (c >= 32 && c < 127) out += ch;
    else if (c < 32) out += ' ';
    else if (c <= 0xffff) out += `\\X2\\${c.toString(16).toUpperCase().padStart(4, '0')}\\X0\\`;
    else out += `\\X4\\${c.toString(16).toUpperCase().padStart(8, '0')}\\X0\\`;
  }
  return `'${out}'`;
}

/** STEP gerçek sayı (her zaman nokta içerir; −0 → 0; kayan nokta gürültüsü 15 anlamlı haneye yuvarlanır) */
export function stepReal(v) {
  let x = +v;
  if (!Number.isFinite(x)) x = 0;
  if (Math.abs(x) < 1e-12) x = 0;
  x = +x.toPrecision(15);
  let s = String(x);
  if (/e/i.test(s)) {
    const [m, e] = s.split(/e/i);
    const mm = m.includes('.') ? m : `${m}.`;
    const ev = parseInt(e, 10);
    return `${mm}E${ev < 0 ? '-' : ''}${String(Math.abs(ev)).padStart(2, '0')}`;
  }
  return s.includes('.') ? s : `${s}.`;
}
/** STEP tam sayı */
export const stepInt = (v) => String(Math.round(+v || 0));
/** Numaralandırma (.ENUM.); boşsa $ */
export const stepEnum = (e) => (e ? `.${String(e).toUpperCase()}.` : '$');
/** Mantıksal: true → .T., false → .F., diğer → .U. */
export const stepBool = (b) => (b === true ? '.T.' : b === false ? '.F.' : '.U.');
/** Başvuru */
export const ref = (id) => (id ? `#${id}` : '$');
/** Liste */
export const list = (a) => `(${(a || []).join(',')})`;

/**
 * Türlenmiş ölçü / etiket değeri (IfcValue seçimi): ölçü türünün temel türüne göre kodlanır.
 * @param {string} type ör. 'IFCLABEL', 'IFCPOWERMEASURE', 'IFCINTEGER', 'IFCBOOLEAN'
 */
export function typed(type, v) {
  const T = String(type).toUpperCase();
  if (v == null || v === '') return '$';
  if (T === 'IFCBOOLEAN') return `${T}(${v ? '.T.' : '.F.'})`;
  if (T === 'IFCLOGICAL') return `${T}(${stepBool(v)})`;
  if (T === 'IFCINTEGER' || (T === 'IFCCOUNTMEASURE' && Number.isInteger(+v))) return `${T}(${stepInt(v)})`;
  if (STRING_TYPES.has(T)) return `${T}(${stepStr(v)})`;
  return `${T}(${stepReal(v)})`;
}
const STRING_TYPES = new Set(['IFCLABEL', 'IFCTEXT', 'IFCIDENTIFIER', 'IFCDESCRIPTIVEMEASURE', 'IFCURIREFERENCE', 'IFCDATETIME', 'IFCDATE', 'IFCTIME', 'IFCDURATION']);

/** ISO 8601 zaman damgası (saniye; UTC, "2026-12-12T10:00:00") */
export function isoTime(sec) {
  const d = new Date((+sec || 0) * 1000);
  return d.toISOString().replace(/\.\d{3}Z$/, '');
}

export class StepWriter {
  constructor() { this.lines = []; this.n = 0; this.cache = new Map(); this.types = new Map(); }
  /** Örnek ekler; args: dizgiye çevrilmiş bağımsız değişkenler dizisi. Dönüş: kimlik (#n) */
  add(type, args) {
    const id = ++this.n;
    const T = String(type).toUpperCase();
    this.lines.push(`#${id}=${T}(${args.join(',')});`);
    this.types.set(T, (this.types.get(T) || 0) + 1);
    return id;
  }
  /** Aynı anahtarla bir kez eklenen örnek (noktalar, yönler, ortak kayıtlar) */
  once(key, type, args) {
    let id = this.cache.get(key);
    if (!id) { id = this.add(type, args); this.cache.set(key, id); }
    return id;
  }
  /** Tür başına örnek sayıları (büyük harfli IFC türü → sayı) */
  counts() { return Object.fromEntries([...this.types].sort((a, b) => (a[0] < b[0] ? -1 : 1))); }
  /**
   * Tam dosya metni.
   * @param {{schema?: string, name?: string, time?: number, author?: string, org?: string, app?: string, view?: string}} h
   */
  text({ schema = 'IFC4', name = 'voltcad.ifc', time = 0, author = '', org = '', app = 'VoltCAD', view = 'ReferenceView_V1.2' } = {}) {
    return ['ISO-10303-21;', 'HEADER;',
      `FILE_DESCRIPTION((${stepStr(`ViewDefinition [${view}]`)}),'2;1');`,
      `FILE_NAME(${stepStr(name)},${stepStr(isoTime(time))},(${stepStr(author)}),(${stepStr(org)}),${stepStr(app)},${stepStr(app)},'');`,
      `FILE_SCHEMA((${stepStr(schema)}));`, 'ENDSEC;', 'DATA;', ...this.lines, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n');
  }
}
