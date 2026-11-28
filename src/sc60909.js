// Üç fazlı simetrik kısa devre akımı — IEC 60909-0 empedans yöntemi (uzak-jeneratör kısa devresi, AG tarafı)
//   Şebeke:  ZQ = c·Un² / S"kQ   (AG'ye indirgenmiş), XQ = 0,995·ZQ, RQ = 0,1·XQ  (RQ/XQ bilinmiyorsa)
//   Trafo:   ZT = ukr/100 · UrT²/SrT,  RT = PkrT · UrT² / SrT²,  XT = √(ZT² − RT²)
//            KT = 0,95 · cmax / (1 + 0,6·xT),  xT = XT / (UrT²/SrT)   (IEC 60909-0 denklem 12a)
//   Kablo:   R = L/(k·S·n) (20 °C, en büyük akım için), X = x′·L/1000/n
//   I"k3 = c·Un / (√3·|Zk|),  κ = 1,02 + 0,98·e^(−3R/X),  ip = κ·√2·I"k3
// cmax: AG sistemleri için IEC 60909-0 Tablo 1: +%6 toleranslı sistemlerde 1,05, +%10 toleranslı sistemlerde 1,10; cmin = 0,95.
//
// Faz-toprak (faz-PE) döngüsü — TN sisteminde otomatik kesme kontrolü için kaynak tarafı Ze:
//   Zloop,kaynak = (2·Z(1) + Z(0)) / 3,  Z(1) = ZQ + ZT,  Z(0) = Z(0)T
//   Dyn trafoda OG şebeke sıfır bileşen devresine geçmez; Z(0)T ≈ Z(1)T kabul edilir (IEC 60909-0'a göre Z(0)T/Z(1)T ≈ 0,8…1;
//   1 alınması en küçük arıza akımı için güvenli taraftır). Trafo KT düzeltmesi en küçük akım hesabında uygulanmaz.
//   I"k1min = cmin·U0 / |Zloop| (cmin = 0,95). Besleme kablosu döngüsü: 1,2·L/(k·S) + 1,2·L/(k·S_PE) + j·2·x′·L (iletken ~70 °C).

export const cplx = (R = 0, X = 0) => ({ R, X });
export const add = (a, b) => ({ R: a.R + b.R, X: a.X + b.X });
export const mag = (z) => Math.hypot(z.R, z.X);

export function networkZ({ SkQ, Un = 400, c = 1.1 }) {
  if (!(+SkQ > 0)) return cplx(0, 0); // sonsuz şebeke
  const Z = (c * Un * Un) / (+SkQ * 1e6);
  const X = 0.995 * Z;
  return { R: 0.1 * X, X, Z };
}

export function transformerZ({ Sr, uk, Pk, Ur = 400, cmax = 1.1 }) {
  const S = +Sr * 1e3;
  if (!(S > 0) || !(+uk > 0)) return null;
  const ZT = (+uk / 100) * (Ur * Ur) / S;
  const RT = +Pk > 0 ? (+Pk * 1e3 * Ur * Ur) / (S * S) : 0;
  const XT = Math.sqrt(Math.max(0, ZT * ZT - RT * RT));
  const xT = XT / ((Ur * Ur) / S);
  const KT = (0.95 * cmax) / (1 + 0.6 * xT);
  return { ZT, RT, XT, xT, KT, R: KT * RT, X: KT * XT, Ir: S / (Math.sqrt(3) * Ur) };
}

export function cableZ({ L, S, mat = 'Cu', x = 0.08, n = 1 }) {
  const k = mat === 'Al' ? 35 : 56;
  const np = Math.max(1, Math.round(+n || 1));
  return { R: (+L || 0) / (k * (+S || 1) * np), X: ((+x || 0) * (+L || 0)) / 1000 / np };
}

export function shortCircuit(Z, { Un = 400, c = 1.1 } = {}) {
  const Zm = mag(Z);
  if (!(Zm > 0)) return null;
  const Ik3 = (c * Un) / (Math.sqrt(3) * Zm);
  const rx = Z.X > 0 ? Z.R / Z.X : Infinity;
  const kappa = isFinite(rx) ? 1.02 + 0.98 * Math.exp(-3 * rx) : 1.02;
  return { Ik3, kappa, ip: kappa * Math.SQRT2 * Ik3, R: Z.R, X: Z.X, Z: Zm, rx };
}

export const CMIN = 0.95;

/** Kaynak (şebeke + Dyn trafo) faz-PE döngü empedansı, Z(0)T = Z(1)T kabulü */
export function sourceLoopZ(ZQ, T) {
  if (!T) return null;
  const Z1 = add(ZQ || cplx(), cplx(T.RT, T.XT));
  const Z0 = cplx(T.RT, T.XT);
  return { R: (2 * Z1.R + Z0.R) / 3, X: (2 * Z1.X + Z0.X) / 3 };
}

/** Kablonun faz-PE döngü empedansı (sıcak iletken, c = 1,2); n paralel kablo */
export function cableLoopZ({ L, S, Spe, mat = 'Cu', x = 0.08, n = 1, c = 1.2 }) {
  const k = mat === 'Al' ? 35 : 56, np = Math.max(1, Math.round(+n || 1)), Ll = +L || 0, Sf = (+S || 1) * np, Sp = (+Spe || +S || 1) * np;
  return { R: (c * Ll) / (k * Sf) + (c * Ll) / (k * Sp), X: (2 * (+x || 0) * Ll) / 1000 / np };
}

/**
 * Proje zinciri: kaynak (şebeke + trafo) → kök panoların beslemesi → tali panolar.
 * @param {object} src {SkQ, Sr, uk, Pk, Ur, c}
 * @param {object[]} list panolar
 * @returns {Map<string, {Z:{R,X}, sc:object, path:string[]}>|null}
 */
export function projectShortCircuit(src, list) {
  if (!src || !(+src.Sr > 0) || !(+src.uk > 0)) return null;
  const c = +src.c || 1.1, Un = +src.Ur || 400;
  const ZQ = networkZ({ SkQ: src.SkQ, Un, c });
  const T = transformerZ({ Sr: src.Sr, uk: src.uk, Pk: src.Pk, Ur: Un, cmax: c });
  const Z0 = add(ZQ, T);
  const byName = new Map(list.map((p) => [p.name, p]));
  const out = new Map();
  const zOf = (pn, depth = 0) => {
    if (out.has(pn.name)) return out.get(pn.name).Z;
    const par = pn.parent && byName.get(pn.parent);
    const base = par && depth < 50 ? zOf(par, depth + 1) : Z0;
    const f = pn.feeder || {};
    const Z = add(base, cableZ({ L: f.L, S: f.S, mat: f.mat, x: pn.x ?? 0.08, n: f.n }));
    out.set(pn.name, { Z, sc: shortCircuit(Z, { Un, c }) });
    return Z;
  };
  for (const p of list) zOf(p);
  const loop = sourceLoopZ(ZQ, T);
  const U0 = Un / Math.sqrt(3);
  out.source = { ZQ, T, Z0, bus: shortCircuit(Z0, { Un, c }), c, Un, loop, U0, Ik1minBus: loop ? (CMIN * U0) / mag(loop) : null };
  return out;
}
