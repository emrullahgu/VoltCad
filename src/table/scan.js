// Tablo — DXF taraması (dosya okuma işçisinde çalışır: bağımlılıksız, DOM ve çeviri yok). Kullanan: src/dxfpass.js, src/table/dxf.js
export const up = (s) => String(s ?? '').trim().toUpperCase();
export const hx = (v) => up(v).replace(/^0+/, '');
/** \U+XXXX kaçışları → karakter */
export const dec = (s) => String(s ?? '').replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

/** Alan (FIELD) ifadesi → formül: "\AcExpr (Sum(A1:A3)) \f …" → "=Sum(A1:A3)" */
export function acExprFormula(code) {
  const m = /AcExpr\s*(?:\.16\.2)?\s*\(/.exec(String(code || ''));
  if (!m) return null;
  let d = 1, i = m.index + m[0].length; const s = i;
  for (; i < code.length && d; i++) { if (code[i] === '(') d++; else if (code[i] === ')') d--; }
  const f = d ? '' : code.slice(s, i - 1).trim();
  return f && !/%<|\\/.test(f) ? '=' + f : null;
}

/** Alan ifadesinin ondalık hanesi: \f "%lu2%pr2" → 2 (yoksa null) */
export const acExprPrec = (code) => { const m = /%pr([0-8])/.exec(String(code || '')); return m ? +m[1] : null; };

/** Alan ifadesinin öteki sayı biçimleri: %ps[ön ek,son ek], %ct8[çarpan], %th / %ds (binlik / ondalık ayırıcı kodu), %zs8 (sondaki sıfırlar yok) → {p, s, k, th, ds, z} (yoksa null) */
export function acExprFormat(code) {
  const F = String(code || ''), o = {}, ps = /%ps\[([^\],]*),?([^\]]*)\]/.exec(F), ct = /%ct8\[([^\]]+)\]/.exec(F), th = /%th(\d+)/.exec(F), ds = /%ds(\d+)/.exec(F), zs = /%zs(\d+)/.exec(F);
  if (ps?.[1]) o.p = dec(ps[1]);
  if (ps?.[2]) o.s = dec(ps[2]);
  if (ct && Number.isFinite(+ct[1]) && +ct[1] !== 1) o.k = +ct[1];
  if (th && +th[1] > 31) o.th = String.fromCharCode(+th[1]);
  if (ds && (+ds[1] === 44 || +ds[1] === 46)) o.ds = String.fromCharCode(+ds[1]);
  if (zs && +zs[1] & 8) o.z = 1;
  return Object.keys(o).length ? o : null;
}

/** scanDxfPass sonu: TABLESTYLE nesneleri ve tablo hücrelerindeki alan formülleri. objs: Map(tutamaç → kayıt), tbl: {tutamaç → gövde} */
export function tableObjects(objs, tbl) {
  const styles = [], fx = {}, pr = {}, nf = {};
  const names = new Map();
  for (const r of objs.values()) {
    if (up(r[0][1]) !== 'DICTIONARY') continue;
    let k = null;
    for (const [c, v] of r) { if (c === 3) k = String(v); else if ((c === 350 || c === 360) && k != null) { if (up(objs.get(hx(v))?.[0]?.[1]) === 'TABLESTYLE') names.set(hx(v), dec(k)); k = null; } }
  }
  for (const [h, n] of names) styles.push({ h, name: n, rec: objs.get(h) });
  const code = (h, d = 0) => {
    const r = objs.get(h);
    if (!r || d > 3 || up(r[0][1]) !== 'FIELD') return null;
    const s = r.filter((p) => p[0] === 2 || p[0] === 3).map((p) => p[1]).join('');
    const f = acExprFormula(s);
    if (f) return [f, acExprPrec(s), acExprFormat(s)];
    for (const [c, v] of r) if (c === 360) { const q = code(hx(v), d + 1); if (q) return q; }
    return null;
  };
  for (const rec of Object.values(tbl || {})) for (const [c, v] of rec) if (c === 344) { const h = hx(v), f = h && code(h); if (f) { fx[h] = f[0]; if (f[1] != null) pr[h] = f[1]; if (f[2]) nf[h] = f[2]; } }
  return { styles, fx, pr, ...(Object.keys(nf).length ? { nf } : {}) };
}
