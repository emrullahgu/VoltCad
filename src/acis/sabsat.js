// SAB (ikili ACIS) → SAT metni, sürüm 4.00 (Ü2.10b) — saf mantık, DOM yok.
//
// Neden: AC1018 (DXF 2004) ve R2000 DWG'de ikili SAB yeri yoktur (ACDSDATA / AcDb:AcDsPrototype_1b R2013 ile geldi), 3DSOLID / REGION /
// BODY verisi metin SAT olarak yazılır. AutoCAD'in kendisi bu sürümlere SAT 400 yazar: samples/example_2000.dwg ile example_2018.dwg
// aynı iki REGION'ı SAT 400 ve SAB 22300 olarak taşır; dönüşüm bu çiftle sınanır (tests/u2-10b-uyum.test.js).
// Yalnız anlamı bilinen kayıtlar çevrilir: gövde, topak, kabuk, yüz, halka, yarı kenar, kenar, köşe, nokta, dönüşüm; düzlem, koni/silindir,
// küre, tor; doğru, elips. Spline yüzey/eğri, tolerant kenar, tel gövde vb. varsa dönüşüm YAPILMAZ (null): varlık kayıp raporuna girer.
// Öznitelikler (…-attrib) ve parametre eğrileri (pcurve, analitik yüzeyde isteğe bağlı) taşınmaz; öznitelik sayısı `dropped`dadır.
import { parseSab } from './sat.js';

const isPtr = (t) => t !== null && typeof t === 'object' && !Array.isArray(t) && 'p' in t;
const isBool = (t) => t !== null && typeof t === 'object' && !Array.isArray(t) && 'b' in t;
const IGNORED = new Set(['asmheader', 'eye_refinement', 'vertex_template']);
const MAX_RECORDS = 2e6;

class Unsupported extends Error {}
const no = (why) => { throw new Unsupported(why); };
const num = (v) => { if (!Number.isFinite(v)) no('sayı'); return v === 0 ? '0' : String(v); };
const vec = (v) => (Array.isArray(v) && v.length === 3 ? v.map(num).join(' ') : no('vektör'));

class Fields {
  constructor(rec, version) { this.d = rec.data; this.i = version >= 700 && isPtr(rec.data[0]) ? 1 : 0; } // 1: "pattern" işaretçisi
  ptr() { const t = this.d[this.i++]; return isPtr(t) ? t.p : no('işaretçi'); }
  num() { const t = this.d[this.i++]; return typeof t === 'number' ? t : no('sayı'); }
  vec() { return vec(this.d[this.i++]); }
  /** SAB mantık değeri; bazı yazıcılar sözcük kullanır */
  bool(yes, not) { const t = this.d[this.i++]; if (isBool(t)) return t.b; if (t === yes) return true; if (t === not) return false; return no('mantık'); }
  range(n) { const o = []; for (let k = 0; k < n; k++) o.push(this.bool('F', 'I') ? `F ${num(this.num())}` : 'I'); return o.join(' '); }
}

function transformText(rec) {
  const n = [];
  for (const t of rec.data) {
    if (typeof t === 'number') n.push(t);
    else if (Array.isArray(t)) n.push(...t);
    else if (typeof t === 'string' && /\d/.test(t)) for (const x of t.trim().split(/\s+/)) { const v = parseFloat(x); if (Number.isFinite(v)) n.push(v); }
  }
  if (n.length < 12 || !n.every(Number.isFinite)) no('dönüşüm');
  const s = n.length > 12 && n[12] > 0 ? n[12] : 1, a = n.slice(0, 3), b = n.slice(3, 6), c = n.slice(6, 9);
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const det = dot(a, [b[1] * c[2] - b[2] * c[1], b[2] * c[0] - b[0] * c[2], b[0] * c[1] - b[1] * c[0]]);
  const rot = n.slice(0, 9).some((v, k) => Math.abs(v - (k % 4 ? 0 : 1)) > 1e-9);
  const shear = [a, b, c].some((p) => Math.abs(dot(p, p) - 1) > 1e-6) || [[a, b], [a, c], [b, c]].some(([p, q]) => Math.abs(dot(p, q)) > 1e-6);
  return `${n.slice(0, 12).map(num).join(' ')} ${num(s)} ${rot ? 'rotate' : 'no_rotate'} ${det < 0 ? 'reflect' : 'no_reflect'} ${shear ? 'shear' : 'no_shear'}`;
}

/** SAB baytları → {out: {text, dropped} | null, why: neden | null}; bozuk / desteklenmeyen veride out null */
export function convertSab(bytes) {
  let A;
  try { A = parseSab(bytes); } catch (err) { return { out: null, why: err?.message || 'SAB' }; }
  const { records: rs, version } = A;
  if (!rs.length || rs.length > MAX_RECORDS) return { out: null, why: 'boş' };
  try {
    const map = new Map(), keep = [];
    let dropped = 0;
    rs.forEach((r, i) => {
      if (IGNORED.has(r.name)) return;
      if (/attrib$/.test(r.name)) { dropped++; return; }
      map.set(i, keep.length); keep.push(r);
    });
    const P = (p, kind, need = false) => {
      if (p < 0) return need ? no(`${kind} yok`) : '$-1';
      const r = rs[p];
      if (!r || !map.has(p) || !(kind instanceof RegExp ? kind.test(r.name) : r.name === kind)) no(`${kind}: ${r?.name}`);
      return `$${map.get(p)}`;
    };
    const conv = {
      body(r) { const l = P(r.ptr(), 'lump', true); if (r.ptr() >= 0) no('tel gövde'); return `${l} $-1 ${P(r.ptr(), 'transform')}`; },
      lump: (r) => `${P(r.ptr(), 'lump')} ${P(r.ptr(), 'shell', true)} ${P(r.ptr(), 'body', true)}`,
      shell(r) {
        const n = P(r.ptr(), 'shell'); if (r.ptr() >= 0) no('alt kabuk');
        const f = P(r.ptr(), 'face', true); if (r.ptr() >= 0) no('tel');
        return `${n} $-1 ${f} $-1 ${P(r.ptr(), 'lump', true)}`;
      },
      face(r) {
        const n = P(r.ptr(), 'face'), l = P(r.ptr(), 'loop'), s = P(r.ptr(), 'shell', true); if (r.ptr() >= 0) no('alt kabuk');
        const g = P(r.ptr(), /-surface$/, true), rev = r.bool('reversed', 'forward'), dbl = r.bool('double', 'single');
        return `${n} ${l} ${s} $-1 ${g} ${rev ? 'reversed' : 'forward'} ${dbl ? `double ${r.bool('in', 'out') ? 'in' : 'out'}` : 'single'}`;
      },
      loop: (r) => `${P(r.ptr(), 'loop')} ${P(r.ptr(), 'coedge', true)} ${P(r.ptr(), 'face', true)}`,
      coedge(r) {
        const a = [P(r.ptr(), 'coedge', true), P(r.ptr(), 'coedge', true), P(r.ptr(), 'coedge'), P(r.ptr(), 'edge', true)], rev = r.bool('reversed', 'forward');
        return `${a.join(' ')} ${rev ? 'reversed' : 'forward'} ${P(r.ptr(), 'loop', true)} $-1`;
      },
      edge(r) { // kenar parametreleri ACIS 5.00 ile geldi: 4.00'da yazılmaz
        const par = version >= 500, v0 = P(r.ptr(), 'vertex', true); if (par) r.num();
        const v1 = P(r.ptr(), 'vertex', true); if (par) r.num();
        return `${v0} ${v1} ${P(r.ptr(), 'coedge', true)} ${P(r.ptr(), /-curve$/)} ${r.bool('reversed', 'forward') ? 'reversed' : 'forward'}`;
      },
      vertex(r) { const e = P(r.ptr(), 'edge', true); if (typeof r.d[r.i] === 'number') r.i++; return `${e} ${P(r.ptr(), 'point', true)}`; },
      point: (r) => r.vec(),
      'straight-curve': (r) => `${r.vec()} ${r.vec()} ${r.range(2)}`,
      'ellipse-curve': (r) => `${r.vec()} ${r.vec()} ${r.vec()} ${num(r.num())} ${r.range(2)}`,
      'plane-surface': (r) => `${r.vec()} ${r.vec()} ${r.vec()} ${r.bool('reverse_v', 'forward_v') ? 'reverse_v' : 'forward_v'} ${r.range(4)}`,
      'cone-surface'(r) { // elips, aralık, sinüs, kosinüs, u ölçeği (ACIS 4.00 ile geldi), yön
        const s = `${r.vec()} ${r.vec()} ${r.vec()} ${num(r.num())} ${r.range(2)} ${num(r.num())} ${num(r.num())} ${num(r.num())}`;
        return `${s} ${r.bool('reversed', 'forward') ? 'reversed' : 'forward'} ${r.range(4)}`;
      },
      'sphere-surface': (r) => `${r.vec()} ${num(r.num())} ${r.vec()} ${r.vec()} ${r.bool('reverse_v', 'forward_v') ? 'reverse_v' : 'forward_v'} ${r.range(4)}`,
      'torus-surface': (r) => `${r.vec()} ${r.vec()} ${num(r.num())} ${num(r.num())} ${r.vec()} ${r.bool('reverse_v', 'forward_v') ? 'reverse_v' : 'forward_v'} ${r.range(4)}`,
    };
    const bodies = keep.filter((r) => r.name === 'body').length;
    if (!bodies || keep[0].name !== 'body') no('gövde');
    const lines = [`400 ${keep.length} ${bodies} 0 `, '7 VoltCAD 8 ACIS 4.0 24 Thu Jan 01 00:00:00 1970 ',
      `${num(A.units > 0 ? A.units : 1)} 9.999999999999999547e-07 1.000000000000000036e-10 `];
    for (const r of keep) {
      const fn = Object.prototype.hasOwnProperty.call(conv, r.name) ? conv[r.name] : null;
      if (!fn && r.name !== 'transform') no(r.name);
      lines.push(`${r.name} $-1 ${fn ? fn(new Fields(r, version)) : transformText(r)} #`);
    }
    return { out: { text: lines.join('\n') + '\n', dropped }, why: null };
  } catch (err) {
    if (err instanceof Unsupported) return { out: null, why: err.message };
    throw err;
  }
}

const cache = new Map(); // onaltılık dizgi → SAT (aynı çizim art arda kaydedilir); sınırlı
/** _pass.sab (onaltılık) → SAT 400 metni | null */
export function satFromSabHex(hex) {
  if (typeof hex !== 'string' || hex.length < 32) return null;
  if (cache.has(hex)) return cache.get(hex);
  const u = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < u.length; i++) u[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  let r = null;
  try { r = convertSab(u).out?.text || null; } catch { r = null; }
  if (cache.size > 200) cache.clear();
  cache.set(hex, r);
  return r;
}
