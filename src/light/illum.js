import { N_, t } from '../i18n.js';
/** Parametreli hata: ileti kimliği (msgId) ve params taşınır — radyozite işçisinden gelen hata ana iş parçacığında yeniden çevrilir */
const tErr = (msg, params) => Object.assign(new Error(t(msg, params)), { msgId: msg, params });
// 3B armatür çekirdeği (doğrudan bileşen): armatür başına tam 3B konum ve duruş (x, y, z, C0 dönüşü, eğim, yanal eğim),
// çoklu armatür tipi, I(C, γ) çift doğrusal enterpolasyon (simetri açılımıyla), herhangi bir yüzey normalinde
// aydınlık düzeyi ve EN 12464-1 / EN 13201 ölçü türleri: Eh, Ev (herhangi yön), Ez (silindirik), Esz (yarı silindirik),
// Ehs (yarı küresel), E_göz. DOM kullanmaz; src/photometry.js eski API'si bu modülün özel durumudur.
//
// Nokta kaynak bağıntısı (ters kare kanunu + Lambert kosinüs kanunu):
//   v = p − L (armatürden noktaya), d = |v|, ŵ = −v/d (noktadan armatüre birim vektör)
//   E_n = k · I(C, γ) · max(0, ŵ·n̂) / d²            (n̂: yüzeyin baktığı yön)
//   k = MF · Φ_kullanıcı/Φ_dosya · lamba seti ölçeği · TILT çarpanı · armatür akı çarpanı
// Yatay çalışma düzleminde, eğimsiz armatürde ŵ·n̂ = cos γ ve d = h / cos γ ⇒ E = I · cos³γ / h² (eski formül).
//
// Yerel çerçeve (fotometrik): +X = C0 yönü, +Y = C90 yönü, +Z = yukarı; γ = 0 nadir (−Z). Dünya ← yerel:
//   R = Rz(rotZ) · Ry(−tilt) · Rx(roll)
//   tilt > 0: ışık ekseni (nadir) C0 yönüne doğru kalkar; roll > 0: ışık ekseni C90 yönüne doğru kalkar.
//   s = −1 (aynalı ekleme): dünya ← yerel = Rz·Ry(−tilt)·Rx(−roll)·S, S = diag(1, −1, 1); C saat yönünde artar ve
//   yanal eğim yine armatürün kendi C90 yönüne doğrudur.
// Ölçü türleri (I: armatürden noktaya doğru ışık şiddeti, ε: ışık geliş doğrultusunun düşeyle açısı):
//   Ez  = I · sin ε / (π d²)                         (çok küçük düşey silindirin yan yüzeyinde ortalama)
//   Esz = I · sin ε · (1 + cos α) / (π d²)           (yarı silindir, α: gelişin yatay izdüşümü ile yüz yönü arası)
//   Ehs = I · (1 + cos ε) / (4 d²)                   (yatay düzlem üzerindeki yarım küre yüzeyinde ortalama)
//   E_göz = I · cos θ / d²                           (θ: bakış yönü ile armatür doğrultusu arası; görüş konisi dışı 0)
// Bağıntılar ilk ilkelerden türetilmiştir (bkz. docs/features/illum.md); EN 12464-1:2021 §5 ve EN 13201-3 ölçü türlerine
// karşılık gelir. Standart metni ve tabloları kopyalanmamıştır.

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const mod360 = (a) => { const r = ((a % 360) + 360) % 360; return r === 360 ? 0 : r; };

// ------------------------------------------------------------------ I(C, γ) enterpolasyonu

/** C açısını simetri türünün temel (ölçülmüş) bölgesine katlar. c90 bölgesi [-90, 90] olarak ifade edilir. */
export function foldC(sym, C) {
  let c = ((C % 360) + 360) % 360;
  switch (sym) {
    case 'rot': return 0;
    case 'c0': return c > 180 ? 360 - c : c;
    case 'quad': if (c > 180) c = 360 - c; return c > 90 ? 180 - c : c;
    case 'c90': if (c > 180) c -= 360; if (c > 90) return 180 - c; if (c < -90) return -180 - c; return c;
    default: return c;
  }
}
/** Simetri türüne göre ölçülmesi gereken C bölgesi (derece) */
export const C_DOMAIN = { none: [0, 360], c0: [0, 180], quad: [0, 90], c90: [-90, 90], rot: [0, 0] };

/** Artan dizide x için alt indeks ve kesir: x ∈ [a[i], a[i+1]] */
export function bracket(a, x) {
  let lo = 0, hi = a.length - 1;
  if (x <= a[0]) return [0, 0];
  if (x >= a[hi]) return [hi, 0];
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m; else hi = m; }
  return [lo, (x - a[lo]) / (a[lo + 1] - a[lo])];
}

/** Bir düzlemde γ'ya göre doğrusal enterpolasyon; ölçülen γ aralığı dışında 0 (o yönde ışık yok) */
function alongGamma(g, v, gamma) {
  const n = g.length;
  if (gamma < g[0] - 1e-9 || gamma > g[n - 1] + 1e-9) return 0;
  const [i, t] = bracket(g, gamma);
  return t === 0 ? v[i] : v[i] + (v[i + 1] - v[i]) * t;
}

/**
 * Işık şiddeti I(C, γ) [cd] — C ve γ'da çift doğrusal enterpolasyon, simetri açılımıyla (tip C fotometri).
 * Simetri yoksa son ölçülmüş düzlem ile (ilk düzlem + 360°) arası doğrusal kapatılır.
 * @param {{sym:string, planes:{a:number, v:number[]}[], pa:number[], gAngles:number[]}} ph
 */
export function intensityC(ph, C, gamma) {
  const P = ph.planes, g = ph.gAngles;
  if (P.length === 1 || ph.sym === 'rot') return alongGamma(g, P[0].v, gamma);
  let c = foldC(ph.sym, C);
  let a, b, t;
  if (ph.sym === 'none') {
    const n = P.length;
    if (c >= P[0].a && c <= P[n - 1].a) {
      const [i, tt] = bracket(ph.pa, c);
      a = P[i]; b = P[Math.min(i + 1, n - 1)]; t = tt;
    } else {
      if (c < P[0].a) c += 360;
      a = P[n - 1]; b = P[0];
      const span = P[0].a + 360 - P[n - 1].a;
      t = span > 0 ? (c - P[n - 1].a) / span : 0;
    }
  } else {
    const [i, tt] = bracket(ph.pa, c);
    a = P[i]; b = P[Math.min(i + 1, P.length - 1)]; t = tt;
  }
  const Ia = alongGamma(g, a.v, gamma);
  if (t === 0 || a === b) return Ia;
  return Ia + (alongGamma(g, b.v, gamma) - Ia) * t;
}

// ------------------------------------------------------------------ lamba setleri ve TILT

/** EULUMDAT lamba setleri: [{i, count, type, flux, watt, color, cri}] (IES: tek set) */
export function lampSets(ph) {
  const sets = ph?.info?.sets;
  if (Array.isArray(sets) && sets.length) return sets.map((s, i) => ({ i, ...s }));
  if (ph?.format === 'IES') return [{ i: 0, count: ph.info?.nLamps ?? 1, type: '', flux: ph.phiLamp ?? null, watt: ph.info?.watt ?? 0 }];
  return [{ i: 0, count: 1, type: '', flux: ph?.phiLamp ?? null, watt: ph?.info?.watt ?? 0 }];
}

/**
 * Seçilen lamba setinin ışık şiddeti ölçeği. Ayrıştırıcı şiddetleri 1. setin akısına göre verir (cd/klm · Φ₁/1000);
 * set k seçilirse ölçek Φ_k / Φ₁, 'sum' (tüm setler birlikte yanıyor) seçilirse ΣΦ / Φ₁. Mutlak fotometride 1.
 * @param {number|'sum'} sel
 */
export function lampSetScale(ph, sel = 0) {
  const sets = ph?.info?.sets;
  if (ph?.absolute || !Array.isArray(sets) || sets.length < 2 || !(sets[0].flux > 0)) return 1;
  if (sel === 'sum') return sets.reduce((s, x) => s + (x.flux > 0 ? x.flux : 0), 0) / sets[0].flux;
  const k = Math.max(0, Math.min(sets.length - 1, Math.round(+sel || 0)));
  return sets[k].flux > 0 ? sets[k].flux / sets[0].flux : 1;
}
/** Seçilen lamba setinin toplam akısı [lm] ve gücü [W] (bilgi/rapor için) */
export function lampSetFlux(ph, sel = 0) {
  if (ph?.absolute) return { flux: null, watt: ph?.info?.watt || 0 };
  const sets = lampSets(ph);
  if (sel === 'sum') return { flux: sets.reduce((s, x) => s + (x.flux || 0), 0), watt: sets.reduce((s, x) => s + (x.watt || 0), 0) };
  const k = Math.max(0, Math.min(sets.length - 1, Math.round(+sel || 0)));
  return { flux: sets[k].flux, watt: sets[k].watt || 0 };
}
/** Fotometri uyarıları; "1. set kullanıldı" uyarısı seçilen setin numarası ve akısıyla yazılır */
export function lampSetWarnings(ph, sel = 0) {
  const list = ph?.warnings || [], n = ph?.info?.sets?.length || 0;
  const k = Math.max(0, Math.min(n - 1, Math.round(+sel || 0))), flux = lampSetFlux(ph, sel).flux;
  if (!ph?.setWarning || !(flux > 0) || (sel !== 'sum' && k === 0)) return list;
  const text = sel === 'sum' ? t('{n} lamba seti var; tüm setler ({flux} lm) kullanıldı', { n, flux }) : t('{n} lamba seti var; {k}. set ({flux} lm) kullanıldı', { n, k: k + 1, flux });
  return list.map((w) => (w === ph.setWarning ? text : w));
}

/**
 * IES LM-63 TILT çarpanı. Tablo açıları ARMATÜRÜN eğim açısıdır: ışık ekseninin (yerel −Z, nadir) düşeyle (aşağı yön)
 * yaptığı açı, eğim ve yanal eğimin bileşkesi. Lamba–armatür geometrisi (1: düşey lamba armatürle eğilir; 2: yatay lamba
 * armatür eğildiğinde yatay kalır; 3: yatay lamba armatürle eğilir) yalnızca tablonun hangi lamba duruşu için ölçüldüğünü
 * anlatır; çarpan her üç geometride de armatür eğim açısıyla okunur (LM-63 TILT bölümü — bkz. illum.md).
 * Çarpan tablo açıları arasında doğrusal enterpolasyonla bulunur; tablo dışında uçtaki değer kullanılır.
 * @param {{geometry:number, angles:number[], mult:number[]}|null} tilt  @param {number[]} R duruş matrisi (9)
 */
export function tiltFactor(tilt, R) {
  if (!tilt?.angles?.length || !tilt.mult?.length) return 1;
  // yerel +Z ekseninin dünya z bileşeni = cos(armatür eğim açısı)
  const c = Math.max(-1, Math.min(1, R[8]));
  return tiltMultiplierAt(tilt, Math.acos(c) * R2D);
}
/** TILT tablosunda açı için çarpan (doğrusal enterpolasyon, uçlarda sabit) */
export function tiltMultiplierAt(tilt, ang) {
  const A = tilt.angles, M = tilt.mult;
  if (ang <= A[0]) return M[0];
  if (ang >= A[A.length - 1]) return M[M.length - 1];
  const [i, t] = bracket(A, ang);
  return M[i] + (M[i + 1] - M[i]) * t;
}

// ------------------------------------------------------------------ duruş

/** Dünya ← yerel dönüş matrisi R = Rz(rotZ)·Ry(−tilt)·Rx(roll), satır öncelikli 9 eleman (açılar radyan) */
export function poseMatrix(rotZ = 0, tilt = 0, roll = 0) {
  const cz = Math.cos(rotZ), sz = Math.sin(rotZ);
  const cy = Math.cos(-tilt), sy = Math.sin(-tilt);
  const cx = Math.cos(roll), sx = Math.sin(roll);
  // Rz·Ry
  const a = [cz * cy, -sz, cz * sy, sz * cy, cz, sz * sy, -sy, 0, cy];
  // (Rz·Ry)·Rx ; Rx = [1,0,0, 0,cx,-sx, 0,sx,cx]
  return [
    a[0], a[1] * cx + a[2] * sx, -a[1] * sx + a[2] * cx,
    a[3], a[4] * cx + a[5] * sx, -a[4] * sx + a[5] * cx,
    a[6], a[7] * cx + a[8] * sx, -a[7] * sx + a[8] * cx,
  ];
}

/**
 * Hedef noktaya yönlendirme (projektör): ışık ekseni (nadir) pos → target doğrultusuna döner.
 * @returns {{rotZ:number, tilt:number, roll:number}} radyan
 */
export function aimPose(pos, target) {
  const ax = target.x - pos.x, ay = target.y - pos.y, az = (target.z ?? 0) - (pos.z ?? 0);
  const hz = Math.hypot(ax, ay);
  if (hz < 1e-12) return { rotZ: 0, tilt: az > 0 ? Math.PI : 0, roll: 0 };
  return { rotZ: Math.atan2(ay, ax), tilt: Math.atan2(hz, -az), roll: 0 };
}

/** Dünya vektörünü armatür yerel çerçevesine çevirir: (C [°, 0…360), γ [°], yerel vektör) */
export function localAngles(prep, vx, vy, vz) {
  const R = prep.R;
  const lx = R[0] * vx + R[3] * vy + R[6] * vz;
  let ly = R[1] * vx + R[4] * vy + R[7] * vz;
  const lz = R[2] * vx + R[5] * vy + R[8] * vz;
  if (prep.s < 0) ly = -ly;
  const hz = Math.hypot(lx, ly);
  return { C: hz > 1e-12 ? mod360(Math.atan2(ly, lx) * R2D) : 0, gamma: Math.atan2(hz, -lz) * R2D };
}

// ------------------------------------------------------------------ tip ve armatür örneği

/**
 * Armatür tipi (fotometri + ölçekler). ph: tip C fotometri (tip B dosyalar yüklemede çevrilir — src/light/phfile.js).
 * @typedef {{id:string, name?:string, ph:object, fluxScale?:number, lampSet?:number|'sum', emitL?:number, emitW?:number, c0?:number, Hm?:number}} LuminaireType
 * Armatür örneği (metre, radyan).
 * @typedef {{x:number, y:number, z:number, rotZ?:number, tilt?:number, roll?:number, s?:number, typeId?:string, type?:LuminaireType, fluxScale?:number}} LuminaireInstance
 */

/**
 * Örneği hesaba hazırlar: duruş matrisi, toplam çarpan k (MF dahil), alan kaynak boyutları.
 * @param {LuminaireInstance} inst @param {LuminaireType} type @param {{MF?:number}} [o]
 */
export function prepareInstance(inst, type, { MF = 1 } = {}) {
  if (!type?.ph) throw tErr(N_('Armatür tipi{v} için fotometri yok'), { v: inst?.typeId ? ` "${inst.typeId}"` : '' });
  const rotZ = (inst.rotZ || 0) + (type.c0 || 0) * D2R * (inst.s < 0 ? -1 : 1);
  // aynalı eklemede çerçeve Rz·S (S = diag(1, −1, 1)); S·Rx(roll) = Rx(−roll)·S olduğundan yanal eğim işaret değiştirir
  const R = poseMatrix(rotZ, inst.tilt || 0, (inst.s < 0 ? -1 : 1) * (inst.roll || 0));
  const k = MF * (type.fluxScale ?? 1) * lampSetScale(type.ph, type.lampSet ?? 0) * (inst.fluxScale ?? 1) * tiltFactor(type.ph.tilt, R);
  const emitL = type.emitL > 0 ? type.emitL : 0, emitW = type.emitW > 0 ? type.emitW : 0;
  return { x: inst.x, y: inst.y, z: inst.z, R, s: inst.s < 0 ? -1 : 1, ph: type.ph, k, emitL, emitW, emitMax: Math.max(emitL, emitW), inst, type };
}

/**
 * Sahne: örnekler + tipler → hazırlanmış armatür dizisi.
 * @param {LuminaireInstance[]} instances @param {Map<string, LuminaireType>|LuminaireType[]|object} types
 */
export function prepareScene(instances, types, { MF = 1 } = {}) {
  const get = types instanceof Map ? (id) => types.get(id) : Array.isArray(types) ? (id) => types.find((t) => t.id === id) : (id) => types?.[id];
  return instances.map((inst) => prepareInstance(inst, inst.type || get(inst.typeId), { MF }));
}

// ------------------------------------------------------------------ ölçü türleri

/**
 * Ölçü tanımı. kind:
 *   'Eh' yatay (yukarı bakan), 'Eh_down' aşağı bakan (tavan), 'En' normal n=[x,y,z], 'Ev' düşey (az: yüzün baktığı yön [°] planda),
 *   'Ez' silindirik, 'Esz' yarı silindirik (az: yüz yönü [°]), 'Ehs' yarı küresel, 'Eeye' göz (dir=[x,y,z] bakış, half: görüş yarı açısı [°]).
 */
export function measureSpec(kind = 'Eh', o = {}) {
  const az = (+o.az || 0) * D2R;
  switch (kind) {
    case 'Eh': return { kind: 'n', n: [0, 0, 1], label: 'Eh' };
    case 'Eh_down': return { kind: 'n', n: [0, 0, -1], label: 'Eh↓' };
    case 'Ev': return { kind: 'n', n: [Math.cos(az), Math.sin(az), 0], label: 'Ev' };
    case 'En': { const n = unit(o.n || o.normal || [0, 0, 1]); return { kind: 'n', n, label: 'En' }; }
    case 'Ez': return { kind: 'z', label: 'Ez' };
    case 'Esz': return { kind: 'sz', f: [Math.cos(az), Math.sin(az)], label: 'Esz' };
    case 'Ehs': return { kind: 'hs', label: 'Ehs' };
    case 'Eeye': {
      const n = unit(o.dir || [Math.cos(az), Math.sin(az), 0]);
      const half = Number.isFinite(+o.half) && +o.half > 0 ? Math.min(180, +o.half) : 90;
      return { kind: 'eye', n, cosHalf: Math.cos(half * D2R), label: t('E_göz') };
    }
    default: throw tErr(N_('Bilinmeyen ölçü türü: {kind}'), { kind });
  }
}
function unit(v) {
  const l = Math.hypot(v[0] || 0, v[1] || 0, v[2] || 0);
  if (!(l > 0)) throw new Error(t('Yüzey normali sıfır olamaz'));
  return [(v[0] || 0) / l, (v[1] || 0) / l, (v[2] || 0) / l];
}
export const MEASURE_LABELS = {
  Eh: t('Eh — yatay'), Ev: t('Ev — düşey (yön)'), Ez: t('Ez — silindirik'), Esz: t('Esz — yarı silindirik (yön)'), Ehs: t('Ehs — yarı küresel'), Eh_down: t('Eh↓ — aşağı bakan (tavan)'),
};

/** Birim doğrultu ŵ (noktadan armatüre) ve şiddet için ölçü çarpanı (I ve 1/d² hariç) */
function measureFactor(m, wx, wy, wz) {
  switch (m.kind) {
    case 'n': { const c = wx * m.n[0] + wy * m.n[1] + wz * m.n[2]; return c > 0 ? c : 0; }
    case 'z': return Math.hypot(wx, wy) / Math.PI;
    case 'sz': {
      const se = Math.hypot(wx, wy);
      if (se < 1e-12) return 0;
      const ca = (wx * m.f[0] + wy * m.f[1]) / se;
      return (se * (1 + ca)) / Math.PI;
    }
    case 'hs': return Math.max(0, 1 + wz) / 4;
    case 'eye': { const c = wx * m.n[0] + wy * m.n[1] + wz * m.n[2]; return c > 0 && c >= m.cosHalf - 1e-12 ? c : 0; }
    default: return 0;
  }
}

/**
 * Tek armatürün p noktasındaki katkısı. Alan kaynakta d < 5·max(emitL, emitW) ise kaynak n×m alt kaynağa bölünür
 * (her biri I/(n·m), kendi doğrultusundan); aksi hâlde nokta kaynak.
 * @returns {{E:number, I:number, C:number, gamma:number, d:number, sub:number}} I: merkez doğrultusundaki şiddet (k dahil);
 *   sub: alt kaynak sayısı (1: nokta kaynak bağıntısı, > 1: alan kaynak alt bölümlemesi)
 */
export function contribution(prep, px, py, pz, m, visible = null) {
  const vx = px - prep.x, vy = py - prep.y, vz = pz - prep.z;
  const d2 = vx * vx + vy * vy + vz * vz;
  const d = Math.sqrt(d2);
  if (!(d > 1e-9)) return { E: 0, I: 0, C: 0, gamma: 0, d, sub: 1 };
  const { C, gamma } = localAngles(prep, vx, vy, vz);
  const I = intensityC(prep.ph, C, gamma) * prep.k;
  if (visible && !visible(prep, px, py, pz)) return { E: 0, I, C, gamma, d, sub: 1 };
  if (prep.emitMax > 0 && d < 5 * prep.emitMax) {
    const nL = prep.emitL > 0 ? Math.min(12, Math.max(1, Math.ceil((5 * prep.emitL) / d))) : 1;
    const nW = prep.emitW > 0 ? Math.min(12, Math.max(1, Math.ceil((5 * prep.emitW) / d))) : 1;
    if (nL * nW > 1) {
      const R = prep.R;
      let E = 0;
      for (let i = 0; i < nL; i++) for (let j = 0; j < nW; j++) {
        const ox = prep.emitL * ((i + 0.5) / nL - 0.5), oy = prep.emitW * ((j + 0.5) / nW - 0.5) * prep.s;
        const sx = prep.x + R[0] * ox + R[1] * oy, sy = prep.y + R[3] * ox + R[4] * oy, sz = prep.z + R[6] * ox + R[7] * oy;
        const ux = px - sx, uy = py - sy, uz = pz - sz;
        const e2 = ux * ux + uy * uy + uz * uz, e = Math.sqrt(e2);
        if (!(e > 1e-9)) continue;
        const a = localAngles(prep, ux, uy, uz);
        const Ii = intensityC(prep.ph, a.C, a.gamma) * prep.k;
        E += (Ii * measureFactor(m, -ux / e, -uy / e, -uz / e)) / e2;
      }
      return { E: E / (nL * nW), I, C, gamma, d, sub: nL * nW };
    }
  }
  return { E: (I * measureFactor(m, -vx / d, -vy / d, -vz / d)) / d2, I, C, gamma, d, sub: 1 };
}

/**
 * Noktada toplam aydınlık düzeyi [lx].
 * @param {object[]} scene prepareScene çıktısı @param {{x,y,z}|number[]} p metre
 * @param {object|string} measure measureSpec çıktısı ya da tür adı
 * @param {{visible?:(prep, x, y, z) => boolean, detail?:boolean}} [o]
 */
export function illuminanceAt(scene, p, measure = 'Eh', { visible = null, detail = false } = {}) {
  const m = typeof measure === 'string' ? measureSpec(measure) : measure;
  const px = Array.isArray(p) ? p[0] : p.x, py = Array.isArray(p) ? p[1] : p.y, pz = Array.isArray(p) ? p[2] : p.z;
  let E = 0;
  const parts = detail ? [] : null;
  for (const L of scene) {
    const c = contribution(L, px, py, pz, m, visible);
    E += c.E;
    if (parts) parts.push(c);
  }
  return detail ? { E, parts } : E;
}

// Kısa yollar (doğrudan bileşen)
export const eAt = (scene, p, n, o) => illuminanceAt(scene, p, measureSpec('En', { n }), o);
export const eHoriz = (scene, p, o) => illuminanceAt(scene, p, measureSpec('Eh'), o);
export const eVert = (scene, p, azDeg, o) => illuminanceAt(scene, p, measureSpec('Ev', { az: azDeg }), o);
export const eCyl = (scene, p, o) => illuminanceAt(scene, p, measureSpec('Ez'), o);
export const eSemiCyl = (scene, p, azDeg, o) => illuminanceAt(scene, p, measureSpec('Esz', { az: azDeg }), o);
export const eHemi = (scene, p, o) => illuminanceAt(scene, p, measureSpec('Ehs'), o);
export const eEye = (scene, p, dir, half = 90, o) => illuminanceAt(scene, p, measureSpec('Eeye', { dir, half }), o);

/** Noktada tüm ölçü türleri (az: Ev / Esz yüz yönü [°]) */
export function allMeasures(scene, p, az = 0, o = {}) {
  const out = {};
  for (const k of ['Eh', 'Ev', 'Ez', 'Esz', 'Ehs']) out[k] = illuminanceAt(scene, p, measureSpec(k, { az }), o);
  return out;
}

// ------------------------------------------------------------------ ızgara

/**
 * photometry.js gridField yapısındaki alanı doldurur (çizim birimi → m: toM; noktalar z yüksekliğinde [m]).
 */
export function evalGrid(field, scene, { toM = 1, z = 0, measure = 'Eh', visible = null } = {}) {
  const m = typeof measure === 'string' ? measureSpec(measure) : measure;
  const { nx, ny, sx, sy, ox, oy, mask, values } = field;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    if (mask[k]) values[k] = illuminanceAt(scene, [(ox + sx * i) * toM, (oy + sy * j) * toM, z], m, { visible });
  }
  return field;
}

/** Izgara istatistikleri: Emin, Eort (aritmetik ortalama), Emax, U0 = Emin/Eort, g2 = Emin/Emax */
export function gridStats(field) {
  const pts = [];
  let mn = Infinity, mx = -Infinity, sum = 0;
  for (let j = 0; j < field.ny; j++) for (let i = 0; i < field.nx; i++) {
    const k = j * field.nx + i;
    if (!field.mask[k]) continue;
    const E = field.values[k];
    pts.push({ x: field.ox + field.sx * i, y: field.oy + field.sy * j, E });
    if (E < mn) mn = E; if (E > mx) mx = E; sum += E;
  }
  if (!pts.length) throw new Error(t('Alan içinde ızgara noktası yok (aralığı küçültün)'));
  const Eavg = sum / pts.length;
  return { points: pts, n: pts.length, Emin: mn, Emax: mx, Eavg, U0: Eavg > 0 ? mn / Eavg : 0, g2: mx > 0 ? mn / mx : 0 };
}

// ------------------------------------------------------------------ çizimden örnek çözümü

/** INSERT öznitelik adları (büyük/küçük harf duyarsız; ilk bulunan kullanılır) */
export const ATTR_TAGS = {
  type: ['ARMATUR_TIPI', 'ARMATÜR_TİPİ', 'ARM_TIP', 'ARMTIP', 'LUMTYPE', 'LUM_TYPE', 'TIP', 'TYPE'],
  z: ['MONTAJ_Z', 'MONTAJ', 'MOUNT_Z', 'HM', 'Z'],
  tilt: ['EGIM', 'EĞİM', 'TILT'],
  roll: ['YANAL_EGIM', 'ROLL'],
};
const up = (s) => String(s ?? '').trim().toLocaleUpperCase('tr-TR');
const upEn = (s) => String(s ?? '').trim().toUpperCase();
const attrText = (a) => (typeof a?.text === 'object' ? a.text?.text : a?.text) ?? '';
/** INSERT özniteliği (etiket listesinden ilk dolu olan) */
export function attrOf(e, tags) {
  const list = e?.attribs;
  if (!Array.isArray(list) || !list.length) return null;
  for (const t of tags) {
    const a = list.find((x) => upEn(x?.tag) === upEn(t) || up(x?.tag) === up(t));
    const v = a ? String(attrText(a)).trim() : '';
    if (v) return v;
  }
  return null;
}
/** "2,8", "2.8 m" → 2.8 (sayı yoksa NaN) */
export function numOf(s) {
  if (s == null || s === '') return NaN;
  if (typeof s === 'number') return s;
  const m = /[-+]?\d+(?:[.,]\d+)?/.exec(String(s));
  return m ? +m[0].replace(',', '.') : NaN;
}

/** Armatür başına geçersiz kılma ( e._illum ): {t: tip, z: m, tilt: °, roll: °, rot: ° C0 ek açısı, k: akı çarpanı} */
export function sanitizeOverride(o) {
  if (!o || typeof o !== 'object') return null;
  const r = {};
  if (typeof o.t === 'string' && o.t.trim()) r.t = o.t.trim().slice(0, 64);
  for (const k of ['z', 'tilt', 'roll', 'rot', 'k']) { const v = +o[k]; if (o[k] !== '' && o[k] != null && Number.isFinite(v)) r[k] = v; }
  if (r.k != null && !(r.k >= 0)) delete r.k;
  return Object.keys(r).length ? r : null;
}

/**
 * Çizimden okunan armatür konumlarını (photometry.js luminairesFromInserts çıktısı, çizim birimi) hesap örneklerine çevirir.
 * Öncelik sırası (her alan için ayrı): armatür geçersiz kılması (e._illum; yaprak, yoksa en yakın üst ekleme) →
 * INSERT özniteliği → blok adı eşlemesi (blockMap) → [z için] INSERT yükseltisi (useElev) → tipin varsayılanı → genel varsayılan.
 * @param {object[]} lums {x, y, a0, s, name, e?, path?, z?}
 * @param {{types: LuminaireType[], blockMap?: object, defaultType?: string, Hm: number, toM: number, useElev?: boolean}} ctx
 * @returns {{instances: LuminaireInstance[], issues: string[], byType: Map<string, number>, stale: number}}
 *   stale: atanmış tipi (e._illum.t) tanımsız olup yedek tiple hesaplanan armatür sayısı (issues'ta da bildirilir)
 */
export function resolveInstances(lums, ctx) {
  const types = ctx.types || [];
  const findType = (v) => {
    if (v == null || v === '') return null;
    const s = up(v);
    return types.find((t) => up(t.id) === s) || types.find((t) => t.name && up(t.name) === s) || null;
  };
  const issues = [];
  const byType = new Map();
  const out = [];
  const defT = findType(ctx.defaultType) || (types.length === 1 ? types[0] : null);
  for (const L of lums) {
    const chain = L.path || (L.e ? [L.e] : []);
    let ov = null;
    for (let i = chain.length - 1; i >= 0 && !ov; i--) ov = sanitizeOverride(chain[i]?._illum);
    const leaf = chain[chain.length - 1] || L.e || null;
    const bm = ctx.blockMap?.[L.name] || null;
    // tip
    let type = null, tSrc = '', stale = null;
    if (ov?.t) { type = findType(ov.t); tSrc = 'armatür'; if (!type) stale = ov.t; }
    if (!type) { const a = attrOf(leaf, ATTR_TAGS.type); if (a) { type = findType(a); tSrc = 'öznitelik'; } }
    if (!type && bm?.type) { type = findType(bm.type); tSrc = 'blok'; }
    if (!type && defT) { type = defT; tSrc = 'varsayılan'; }
    // armatüre atanmış (ARMATURTIPI) ama artık tanımlı olmayan tip: yedeğe düşülse de her zaman bildirilir
    if (stale != null) {
      issues.push(t('Armatür tipi "{stale}" tanımlı değil ({name}){v}', { stale, name: L.name, v: type ? t(' — {tSrc} tipi "{id}" ile hesaplandı', { tSrc, id: type.id }) : '' }));
    }
    if (!type) { if (stale == null) issues.push(t('"{name}" armatürünün tipi çözülemedi', { name: L.name })); continue; }
    // yükseklik
    let z = NaN, zSrc = '';
    if (Number.isFinite(ov?.z)) { z = ov.z; zSrc = 'armatür'; }
    if (!Number.isFinite(z)) { const a = numOf(attrOf(leaf, ATTR_TAGS.z)); if (Number.isFinite(a)) { z = a; zSrc = 'öznitelik'; } }
    if (!Number.isFinite(z) && Number.isFinite(numOf(bm?.z)) && bm.z !== '') { z = numOf(bm.z); zSrc = 'blok'; }
    if (!Number.isFinite(z) && ctx.useElev && Number.isFinite(L.z) && Math.abs(L.z) > 1e-9) { z = L.z * ctx.toM; zSrc = 'yükselti'; }
    if (!Number.isFinite(z) && Number.isFinite(numOf(type.Hm)) && type.Hm !== '') { z = numOf(type.Hm); zSrc = 'tip'; }
    if (!Number.isFinite(z)) { z = +ctx.Hm; zSrc = 'genel'; }
    if (!Number.isFinite(z)) { issues.push(t('"{name}" armatürünün montaj yüksekliği yok', { name: L.name })); continue; }
    const tiltDeg = Number.isFinite(ov?.tilt) ? ov.tilt : numOf(attrOf(leaf, ATTR_TAGS.tilt));
    const rollDeg = Number.isFinite(ov?.roll) ? ov.roll : numOf(attrOf(leaf, ATTR_TAGS.roll));
    const rot = Number.isFinite(ov?.rot) ? ov.rot : 0;
    out.push({
      x: L.x * ctx.toM, y: L.y * ctx.toM, z, rotZ: L.a0 + (L.s < 0 ? -1 : 1) * rot * D2R, s: L.s < 0 ? -1 : 1,
      tilt: Number.isFinite(tiltDeg) ? tiltDeg * D2R : 0, roll: Number.isFinite(rollDeg) ? rollDeg * D2R : 0,
      fluxScale: Number.isFinite(ov?.k) ? ov.k : 1, typeId: type.id, type, name: L.name, src: { type: tSrc, z: zSrc, ...(stale != null ? { staleType: stale } : {}) }, dx: L.x, dy: L.y,
    });
    byType.set(type.id, (byType.get(type.id) || 0) + 1);
  }
  return { instances: out, issues, byType, stale: out.filter((i) => i.src.staleType != null).length };
}
