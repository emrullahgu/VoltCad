// acis3d sınama fikstürleri: küçük SAT/SAB yazıcısıyla KENDİ ürettiğimiz analitik katılar (küp, silindir, küre,
// delikli plaka, koni, tor). Kayıt düzeni ezdxf sınamalarındaki ACIS örnekleriyle aynı biçimdedir (ACIS 7.0 / ASM SAT);
// veri kopyalanmadı. Analitik alanlar AREA alanında.

const f = (x) => (Number.isInteger(x) ? String(x) : String(+x.toPrecision(17)));
const v3 = (p) => p.map(f).join(' ');

export class Builder {
  constructor() { this.points = []; this.pkey = new Map(); this.edges = []; this.ekey = new Map(); this.faces = []; this.transform = null; }
  vertex(p) {
    const k = p.map((x) => x.toFixed(9)).join(',');
    if (!this.pkey.has(k)) { this.pkey.set(k, this.points.length); this.points.push(p); }
    return this.pkey.get(k);
  }
  line(a, b) {
    const k = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (!this.ekey.has(k)) {
      const P = this.points[a], Q = this.points[b];
      this.ekey.set(k, this.edges.length);
      this.edges.push({ sv: a, ev: b, curve: { kind: 'straight', origin: P, dir: norm([Q[0] - P[0], Q[1] - P[1], Q[2] - P[2]]) } });
    }
    return this.ekey.get(k);
  }
  circle(v, center, normal, major) { this.edges.push({ sv: v, ev: v, curve: { kind: 'ellipse', center, normal, major, ratio: 1 } }); return this.edges.length - 1; }
  point(v) { this.edges.push({ sv: v, ev: v, curve: null }); return this.edges.length - 1; }
  /** çokgen halkası (dışarıdan bakışta CCW) → coedge listesi */
  poly(vs) { return vs.map((a, i) => { const b = vs[(i + 1) % vs.length]; const e = this.line(a, b); return { e, rev: this.edges[e].sv !== a }; }); }
  face(surface, loops, reversed = false) { this.faces.push({ surface, loops, reversed }); }

  sat(version = 700) {
    const recs = [];
    const add = (name) => { recs.push({ name, body: '' }); return recs.length - 1; };
    const body = add('body'), lump = add('lump'), shell = add('shell');
    const tf = this.transform ? add('transform') : -1;
    const faceI = this.faces.map(() => add('face'));
    const loopI = this.faces.map((F) => F.loops.map(() => add('loop')));
    const coI = this.faces.map((F) => F.loops.map((L) => L.map(() => add('coedge'))));
    const edgeI = this.edges.map(() => add('edge'));
    const vertI = this.points.map(() => add('vertex'));
    const ptI = this.points.map(() => add('point'));
    const curI = this.edges.map((E) => (E.curve ? add(E.curve.kind + '-curve') : -1));
    const surI = this.faces.map((F) => add(F.surface.kind + '-surface'));
    const P = (i) => `$${i}`;
    const pre = (name) => (version >= 700 ? (name === 'transform' ? '-1 ' : '-1 $-1 ') : '');
    const set = (i, s) => { recs[i].body = s; };
    set(body, `${P(lump)} $-1 ${P(tf)}`);
    set(lump, `$-1 ${P(shell)} ${P(body)}`);
    set(shell, `$-1 $-1 ${P(faceI[0])} $-1 ${P(lump)}`);
    if (tf >= 0) set(tf, `${this.transform.map(f).join(' ')} 1 no_rotate no_reflect no_shear`);
    // kenar başına ilk coedge ve ortak (partner) coedge
    const byEdge = new Map();
    this.faces.forEach((F, fi) => F.loops.forEach((L, li) => L.forEach((c, ci) => { if (!byEdge.has(c.e)) byEdge.set(c.e, []); byEdge.get(c.e).push(coI[fi][li][ci]); })));
    this.faces.forEach((F, fi) => {
      const nx = fi + 1 < this.faces.length ? faceI[fi + 1] : -1;
      set(faceI[fi], `${P(nx)} ${P(F.loops.length ? loopI[fi][0] : -1)} ${P(shell)} $-1 ${P(surI[fi])} ${F.reversed ? 'reversed' : 'forward'} single`);
      F.loops.forEach((L, li) => {
        set(loopI[fi][li], `${P(li + 1 < F.loops.length ? loopI[fi][li + 1] : -1)} ${P(coI[fi][li][0])} ${P(faceI[fi])}`);
        L.forEach((c, ci) => {
          const me = coI[fi][li][ci], n = L.length;
          const partner = (byEdge.get(c.e) || []).find((x) => x !== me) ?? -1;
          set(me, `${P(coI[fi][li][(ci + 1) % n])} ${P(coI[fi][li][(ci + n - 1) % n])} ${P(partner)} ${P(edgeI[c.e])} ${c.rev ? 'reversed' : 'forward'} ${P(loopI[fi][li])} $-1`);
        });
      });
      const S = F.surface;
      let s;
      if (S.kind === 'plane') s = `${v3(S.origin)} ${v3(S.normal)} ${v3(S.uDir)} forward_v I I I I`;
      else if (S.kind === 'cone') s = `${v3(S.center)} ${v3(S.normal)} ${v3(S.major)} ${f(S.ratio ?? 1)} I I ${f(S.sin)} ${f(S.cos)} ${f(Math.hypot(...S.major))} forward I I I I`;
      else if (S.kind === 'sphere') s = `${v3(S.center)} ${f(S.radius)} ${v3(S.uDir || [1, 0, 0])} ${v3(S.pole || [0, 0, 1])} forward_v I I I I`;
      else if (S.kind === 'torus') s = `${v3(S.center)} ${v3(S.normal)} ${f(S.major)} ${f(S.minor)} ${v3(S.uDir || [1, 0, 0])} forward_v I I I I`;
      else s = 'full nubs 3 3 open open none none 0 0 { } I I I I'; // spline (desteklenmez)
      set(surI[fi], s);
    });
    this.edges.forEach((E, ei) => {
      const co = byEdge.get(ei)?.[0] ?? -1;
      const par = version >= 500 ? [' 0', ' 1'] : ['', ''];
      set(edgeI[ei], `${P(vertI[E.sv])}${par[0]} ${P(vertI[E.ev])}${par[1]} ${P(co)} ${P(curI[ei])} forward${version >= 500 ? ' @7 unknown' : ''}`);
      if (E.curve?.kind === 'straight') set(curI[ei], `${v3(E.curve.origin)} ${v3(E.curve.dir)} I I`);
      else if (E.curve?.kind === 'intcurve') set(curI[ei], `forward { exactcur full nubs 3 ${E.curve.form || 'open'} ${E.curve.knots.length} ${E.curve.knots.map((q) => q.join(' ')).join(' ')} ${E.curve.pts.map(v3).join(' ')} 0 } I I`);
      else if (E.curve?.kind === 'ellipse') set(curI[ei], `${v3(E.curve.center)} ${v3(E.curve.normal)} ${v3(E.curve.major)} ${f(E.curve.ratio)} I I`);
    });
    this.points.forEach((p, i) => {
      const e = this.edges.findIndex((E) => E.sv === i || E.ev === i);
      set(vertI[i], `${P(edgeI[e])} ${P(ptI[i])}`);
      set(ptI[i], v3(p));
    });
    const head = version >= 700
      ? `${version} 0 1 0\n@33 Open Design Alliance ACIS Builder @12 ACIS 32.0 NT @24 Sat Jan  1 10:00:00 2022\n1 9.9999999999999995e-007 1e-010\n`
      : `${version} ${recs.length} 1 0\n16 Autodesk AutoCAD 20 ASM 223.0.1.1930 NT 0\n1 9.999999999999999547e-07 1.000000000000000036e-10\n`;
    this._recs = recs.map((r) => ({ name: r.name, text: `$-1 ${pre(r.name)}${r.body}` }));
    return head + recs.map((r) => `${r.name} $-1 ${pre(r.name)}${r.body} #`).join('\n') + '\nEnd-of-ACIS-data\n';
  }
}
function norm(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }

/** Eksen hizalı kutu (s1 × s2 × s3), köşe o */
function boxFaces(B, o, s) {
  const [x0, y0, z0] = o, x1 = x0 + s[0], y1 = y0 + s[1], z1 = z0 + s[2];
  const V = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]].map((p) => B.vertex(p));
  return { V, x0, y0, z0, x1, y1, z1 };
}

export function cube(size = 10) {
  const B = new Builder();
  const { V, x0, y0, z0, x1, y1, z1 } = boxFaces(B, [0, 0, 0], [size, size, size]);
  const pl = (origin, normal, uDir) => ({ kind: 'plane', origin, normal, uDir });
  B.face(pl([0, 0, z0], [0, 0, -1], [1, 0, 0]), [B.poly([V[0], V[3], V[2], V[1]])]);
  B.face(pl([0, 0, z1], [0, 0, 1], [1, 0, 0]), [B.poly([V[4], V[5], V[6], V[7]])]);
  B.face(pl([0, y0, 0], [0, -1, 0], [1, 0, 0]), [B.poly([V[0], V[1], V[5], V[4]])]);
  B.face(pl([x1, 0, 0], [1, 0, 0], [0, 1, 0]), [B.poly([V[1], V[2], V[6], V[5]])]);
  B.face(pl([0, y1, 0], [0, 1, 0], [-1, 0, 0]), [B.poly([V[2], V[3], V[7], V[6]])]);
  B.face(pl([x0, 0, 0], [-1, 0, 0], [0, -1, 0]), [B.poly([V[3], V[0], V[4], V[7]])]);
  return { B, AREA: 6 * size * size, VOLUME: size ** 3 };
}

export function cylinder(r = 5, h = 10) {
  const B = new Builder();
  const v0 = B.vertex([r, 0, 0]), v1 = B.vertex([r, 0, h]);
  const e0 = B.circle(v0, [0, 0, 0], [0, 0, 1], [r, 0, 0]), e1 = B.circle(v1, [0, 0, h], [0, 0, 1], [r, 0, 0]);
  B.face({ kind: 'plane', origin: [0, 0, 0], normal: [0, 0, -1], uDir: [1, 0, 0] }, [[{ e: e0, rev: true }]]);
  B.face({ kind: 'plane', origin: [0, 0, h], normal: [0, 0, 1], uDir: [1, 0, 0] }, [[{ e: e1, rev: false }]]);
  B.face({ kind: 'cone', center: [0, 0, 0], normal: [0, 0, 1], major: [r, 0, 0], sin: 0, cos: 1 }, [[{ e: e0, rev: false }], [{ e: e1, rev: true }]]);
  return { B, AREA: 2 * Math.PI * r * r + 2 * Math.PI * r * h, VOLUME: Math.PI * r * r * h };
}

export function sphere(r = 5) {
  const B = new Builder();
  B.face({ kind: 'sphere', center: [1, 2, 3], radius: r }, []);
  return { B, AREA: 4 * Math.PI * r * r, VOLUME: (4 / 3) * Math.PI * r ** 3 };
}

/** Yarım küre (ekvator dairesi + düz taban) */
export function hemisphere(r = 5) {
  const B = new Builder();
  const v0 = B.vertex([r, 0, 0]);
  const e0 = B.circle(v0, [0, 0, 0], [0, 0, 1], [r, 0, 0]);
  B.face({ kind: 'plane', origin: [0, 0, 0], normal: [0, 0, -1], uDir: [1, 0, 0] }, [[{ e: e0, rev: true }]]);
  B.face({ kind: 'sphere', center: [0, 0, 0], radius: r }, [[{ e: e0, rev: false }]]);
  return { B, AREA: 3 * Math.PI * r * r, VOLUME: (2 / 3) * Math.PI * r ** 3 };
}

/** Delikli plaka: a × b × t kutu, merkezde r yarıçaplı boydan boya delik (delik yüzü "reversed" silindir) */
export function plateWithHole(a = 100, b = 60, t = 10, r = 10) {
  const B = new Builder();
  const { V, z1 } = boxFaces(B, [0, 0, 0], [a, b, t]);
  const cx = a / 2, cy = b / 2;
  const hb = B.vertex([cx + r, cy, 0]), ht = B.vertex([cx + r, cy, t]);
  const eb = B.circle(hb, [cx, cy, 0], [0, 0, 1], [r, 0, 0]), et = B.circle(ht, [cx, cy, t], [0, 0, 1], [r, 0, 0]);
  const pl = (origin, normal, uDir) => ({ kind: 'plane', origin, normal, uDir });
  B.face(pl([0, 0, 0], [0, 0, -1], [1, 0, 0]), [B.poly([V[0], V[3], V[2], V[1]]), [{ e: eb, rev: false }]]);
  B.face(pl([0, 0, z1], [0, 0, 1], [1, 0, 0]), [B.poly([V[4], V[5], V[6], V[7]]), [{ e: et, rev: true }]]);
  B.face(pl([0, 0, 0], [0, -1, 0], [1, 0, 0]), [B.poly([V[0], V[1], V[5], V[4]])]);
  B.face(pl([a, 0, 0], [1, 0, 0], [0, 1, 0]), [B.poly([V[1], V[2], V[6], V[5]])]);
  B.face(pl([0, b, 0], [0, 1, 0], [-1, 0, 0]), [B.poly([V[2], V[3], V[7], V[6]])]);
  B.face(pl([0, 0, 0], [-1, 0, 0], [0, -1, 0]), [B.poly([V[3], V[0], V[4], V[7]])]);
  B.face({ kind: 'cone', center: [cx, cy, 0], normal: [0, 0, 1], major: [r, 0, 0], sin: 0, cos: 1 }, [[{ e: eb, rev: true }], [{ e: et, rev: false }]], true);
  const AREA = 2 * (a * b - Math.PI * r * r) + 2 * (a * t + b * t) + 2 * Math.PI * r * t;
  return { B, AREA, VOLUME: (a * b - Math.PI * r * r) * t };
}

/** Koni (taban yarıçapı r, yükseklik h; tepe noktası dejenere kenarlı ikinci halka) */
export function cone(r = 5, h = 10) {
  const B = new Builder();
  const v0 = B.vertex([r, 0, 0]), va = B.vertex([0, 0, h]);
  const e0 = B.circle(v0, [0, 0, 0], [0, 0, 1], [r, 0, 0]), ea = B.point(va);
  const L = Math.hypot(r, h), sin = -r / L, cos = h / L;
  B.face({ kind: 'plane', origin: [0, 0, 0], normal: [0, 0, -1], uDir: [1, 0, 0] }, [[{ e: e0, rev: true }]]);
  B.face({ kind: 'cone', center: [0, 0, 0], normal: [0, 0, 1], major: [r, 0, 0], sin, cos }, [[{ e: e0, rev: false }], [{ e: ea, rev: false }]]);
  return { B, AREA: Math.PI * r * r + Math.PI * r * L, VOLUME: (Math.PI * r * r * h) / 3 };
}

/** f(t), f'(t) (t: 0…1) → kübik Bézier parçalı bs3 (iç düğümler 3 katlı) */
export function hermiteCurve(fn, df, n = 48) {
  const pts = [], knots = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, p = fn(t), d = df(t).map((v) => v / n / 3);
    knots.push([t, 3]);
    if (i) pts.push(p.map((v, k) => v - d[k]));
    pts.push(p);
    if (i < n) pts.push(p.map((v, k) => v + d[k]));
  }
  return { kind: 'intcurve', knots, pts };
}
/** Dik silindir (r), tepesi yatay eksenli (x yönlü) R yarıçaplı silindirle kesilmiş: iki silindirin kesişim kenarı spline'dır */
export function fishmouth(r = 4, R = 9, H = 6) {
  const B = new Builder(), T = 2 * Math.PI;
  const top = (t) => { const a = T * t; return [r * Math.cos(a), r * Math.sin(a), H + Math.sqrt(R * R - (r * Math.sin(a)) ** 2)]; };
  const dt = (t) => { const a = T * t; return [-T * r * Math.sin(a), T * r * Math.cos(a), (-T * r * r * Math.sin(a) * Math.cos(a)) / Math.sqrt(R * R - (r * Math.sin(a)) ** 2)]; };
  const v0 = B.vertex([r, 0, 0]), v1 = B.vertex(top(0));
  const e0 = B.circle(v0, [0, 0, 0], [0, 0, 1], [r, 0, 0]);
  B.edges.push({ sv: v1, ev: v1, curve: { ...hermiteCurve(top, dt), form: 'closed' } });
  const e1 = B.edges.length - 1;
  B.face({ kind: 'plane', origin: [0, 0, 0], normal: [0, 0, -1], uDir: [1, 0, 0] }, [[{ e: e0, rev: true }]]);
  B.face({ kind: 'cone', center: [0, 0, 0], normal: [0, 0, 1], major: [r, 0, 0], sin: 0, cos: 1 }, [[{ e: e0, rev: false }], [{ e: e1, rev: true }]]);
  B.face({ kind: 'cone', center: [0, 0, H], normal: [1, 0, 0], major: [0, 0, R], sin: 0, cos: 1 }, [[{ e: e1, rev: false }]]);
  let V = Math.PI * r * r * H; const n = 20000; // ∫ √(R² − y²) · 2√(r² − y²) dy, y = r sin φ
  for (let i = 0; i < n; i++) { const p = -Math.PI / 2 + (Math.PI * (i + 0.5)) / n, y = r * Math.sin(p); V += ((Math.sqrt(R * R - y * y) * 2 * (r * Math.cos(p)) ** 2) * Math.PI) / n; }
  return { B, VOLUME: V };
}

export function torus(R = 20, r = 5) {
  const B = new Builder();
  B.face({ kind: 'torus', center: [0, 0, 0], normal: [0, 0, 1], major: R, minor: r }, []);
  return { B, AREA: 4 * Math.PI * Math.PI * R * r, VOLUME: 2 * Math.PI * Math.PI * R * r * r };
}

/** Bir düzlem + bir spline yüz: desteklenmeyen yüz sayımı için */
export function withSpline() {
  const { B } = cube(10);
  B.faces[1] = { ...B.faces[1], surface: { kind: 'spline' } };
  return { B };
}

// ---------------------------------------------------------------- SAB kodlayıcı (yalnız sınama)
// Geometri kayıtlarının sayı alanı düzeni (sat.js readSurface / readCurve okuma sırası): L konum (0x13), D yön (0x14),
// d double (0x06). Düzen bitince kalan sayılar double. Sayı olmayan belirteçler (I, forward_v …) düzende yer tutmaz.
const SAB_LAYOUT = {
  'plane-surface': 'LDD', 'cone-surface': 'LDDd', 'sphere-surface': 'LdDD', 'torus-surface': 'LDddD',
  'straight-curve': 'LD', 'ellipse-curve': 'LDDd', point: 'L',
};
/** SAT metnini (sürüm ≥ 700) ezdxf sab.py etiket düzeniyle ikili SAB'ye çevirir (geometri alanları kayıt düzenine göre tiplenir) */
export function satToSab(text, sig = 'ACIS BinaryFile') {
  const lines = text.split('\n');
  const version = parseInt(lines[0], 10);
  const out = [];
  const u8 = (x) => out.push(x & 0xff);
  const i32 = (x) => { const b = new ArrayBuffer(4); new DataView(b).setInt32(0, x, true); out.push(...new Uint8Array(b)); };
  const f64 = (x) => { const b = new ArrayBuffer(8); new DataView(b).setFloat64(0, x, true); out.push(...new Uint8Array(b)); };
  const str = (s, tag = 0x07) => { u8(tag); u8(s.length); for (const c of s) u8(c.charCodeAt(0)); };
  for (const c of sig) u8(c.charCodeAt(0));
  i32(version); i32(0); i32(1); i32(0);
  str('Sinama'); str('ACIS 32.0'); str('Sat Jan  1 10:00:00 2022');
  u8(0x06); f64(1); u8(0x06); f64(1e-6); u8(0x06); f64(1e-10);
  const NUM = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/;
  const recs = lines.slice(3).join(' ').split('#').map((s) => s.trim()).filter(Boolean);
  for (const r of recs) {
    if (r.startsWith('End-of')) break;
    const tk = r.split(/\s+/);
    const name = tk.shift();
    const parts = name.split('-');
    parts.forEach((p, i) => str(p, i === parts.length - 1 ? 0x0d : 0x0e));
    const layout = SAB_LAYOUT[name] || '';
    let i = 0, sawId = false, li = 0;
    const nums = [];
    const flushNums = () => { // yarım kalan vektör (bozuk kayıt) double olarak yazılır
      while (nums.length) { u8(0x06); f64(nums.shift()); }
    };
    const pushNum = (x) => {
      const kind = layout[li];
      if (kind === 'L' || kind === 'D') {
        nums.push(x);
        if (nums.length === 3) { u8(kind === 'L' ? 0x13 : 0x14); for (const q of nums.splice(0)) f64(q); li++; }
        return;
      }
      if (kind) li++;
      u8(0x06); f64(x);
    };
    if (name === 'transform') { // 12 sayı + ölçek → dizgi + double
      const t = tk.filter((x) => NUM.test(x));
      u8(0x0c); i32(-1); u8(0x04); i32(-1);
      const s = t.slice(1, 13).join(' ') + ' ';
      u8(0x12); i32(s.length); for (const c of s) u8(c.charCodeAt(0));
      u8(0x06); f64(+t[13] || 1);
      u8(0x11);
      continue;
    }
    for (; i < tk.length; i++) {
      const t = tk[i];
      if (t.startsWith('$')) { flushNums(); u8(0x0c); i32(parseInt(t.slice(1), 10)); continue; }
      if (NUM.test(t)) {
        if (!sawId && i === 1) { u8(0x04); i32(parseInt(t, 10)); sawId = true; continue; } // kimlik
        pushNum(+t);
        continue;
      }
      flushNums();
      if (t === 'I') { u8(0x0b); continue; }
      if (t === 'F') { u8(0x0a); continue; }
      if (t === 'forward' || t === 'forward_v' || t === 'single') { u8(0x0b); continue; }
      if (t === 'reversed' || t === 'reverse_v' || t === 'double') { u8(0x0a); continue; }
      if (t.startsWith('@')) { const s = tk[++i] || ''; str(s); continue; }
      str(t);
    }
    flushNums();
    u8(0x11);
  }
  str('End', 0x0e); str('of', 0x0e); str('ACIS', 0x0e); str('data', 0x0d);
  return Uint8Array.from(out);
}
