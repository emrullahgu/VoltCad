// Fotometri: EULUMDAT (.ldt) ve ANSI/IES LM-63 (.ies) ışık dağılım dosyaları, I(C, γ) çift doğrusal enterpolasyon,
// yatay çalışma düzleminde noktasal aydınlık düzeyi (YALNIZ doğrudan bileşen), ızgara istatistikleri ve
// eş aydınlık eğrileri (marching squares). DOM kullanmaz.
//
// Noktasal bağıntı (nokta kaynak; ters kare kanunu + Lambert kosinüs kanunu):
//   E = I(C, γ) · cos ε / d²,  d = h / cos γ,  yatay düzlemde ε = γ   →   E = I(C, γ) · cos³γ / h²
//   E_toplam = MF · Σ_i I_i(C_i, γ_i) · cos³γ_i / h²      (h: armatür ışık merkezi ile çalışma düzlemi arası düşey mesafe)
// Yansımalar (dolaylı bileşen) dahil DEĞİLDİR; engel/gölge yoksa sonuç gerçek aydınlık düzeyinin altında kalır.
//
// C açısı: armatürün C0 yönünden (planda) ölçülür; armatür eklemesinin dönüş açısı C0 yönüdür ve C, çizimde
// saat yönünün tersine artar (aynalanmış eklemede saat yönünde). γ: düşey aşağı yönden (nadir) ölçülür.

const D2R = Math.PI / 180, R2D = 180 / Math.PI;

/** Simetri türleri: none (yok), rot (düşey eksene göre dönel), c0 (C0–C180 düzlemi), c90 (C90–C270 düzlemi), quad (her iki düzlem) */
export const SYMMETRY_LABELS = {
  none: 'Simetri yok', rot: 'Düşey eksene göre dönel simetri', c0: 'C0–C180 düzlemine göre simetri', c90: 'C90–C270 düzlemine göre simetri', quad: 'C0–C180 ve C90–C270 düzlemlerine göre simetri',
};
const LDT_SYM = ['none', 'rot', 'c0', 'c90', 'quad'];

const mod360 = (a) => ((a % 360) + 360) % 360;

/** C açısını simetri türünün temel (ölçülmüş) bölgesine katlar. c90 bölgesi [-90, 90] olarak ifade edilir. */
export function foldC(sym, C) {
  let c = mod360(C);
  switch (sym) {
    case 'rot': return 0;
    case 'c0': return c > 180 ? 360 - c : c;
    case 'quad': if (c > 180) c = 360 - c; return c > 90 ? 180 - c : c;
    case 'c90': if (c > 180) c -= 360; if (c > 90) return 180 - c; if (c < -90) return -180 - c; return c;
    default: return c;
  }
}
const DOMAIN = { none: [0, 360], c0: [0, 180], quad: [0, 90], c90: [-90, 90] };

function toNum(s, what) {
  const v = parseFloat(String(s).trim().replace(',', '.'));
  if (!Number.isFinite(v)) throw new Error(`${what} okunamadı ("${String(s).trim().slice(0, 30)}")`);
  return v;
}
const toInt = (s, what) => Math.round(toNum(s, what));

/**
 * Ölçülmüş düzlemleri katlanmış bölgeye yerleştirir, sıralar, yinelenenleri atar; kapsama eksikse uyarı ekler.
 * @param {number[]} cAngles düzlem açıları (derece) @param {number[][]} cd her düzlem için γ sırasıyla cd
 */
function buildPlanes(sym, cAngles, cd, warnings) {
  const planes = [];
  for (let i = 0; i < cAngles.length; i++) {
    const a = foldC(sym, cAngles[i]);
    if (planes.some((p) => Math.abs(p.a - a) < 1e-6)) continue;
    planes.push({ a, v: cd[i] });
  }
  planes.sort((p, q) => p.a - q.a);
  const dom = DOMAIN[sym];
  if (dom && sym !== 'none' && planes.length > 1 && (planes[0].a > dom[0] + 1e-6 || planes[planes.length - 1].a < dom[1] - 1e-6))
    warnings.push(`C düzlemleri simetri bölgesini tam kapsamıyor (${planes[0].a}…${planes[planes.length - 1].a}°); kapsam dışı C açılarında en yakın düzlem kullanılır`);
  return planes;
}

function checkAscending(arr, what) {
  for (let i = 1; i < arr.length; i++) if (!(arr[i] > arr[i - 1])) throw new Error(`${what} artan sırada değil (${arr[i - 1]} → ${arr[i]})`);
}

/**
 * EULUMDAT (.ldt) ayrıştırıcı. Satır düzeni (1 tabanlı): 1 firma, 2 Ityp, 3 Isym, 4 Mc, 5 Dc, 6 Ng, 7 Dg, 8–12 metin,
 * 13–21 boyutlar (mm), 22 DFF %, 23 LORL %, 24 ışık şiddeti çevirme katsayısı, 25 eğim, 26 lamba seti sayısı n,
 * 26a–26f her set için (lamba adedi, tipi, toplam akı lm, renk, renksel geriverim, güç W), 27 doğrudan oranlar (10),
 * 28 C açıları (Mc), 29 γ açıları (Ng), 30 ışık şiddetleri cd/klm: (Mc2 − Mc1 + 1)·Ng değer, C düzlemi sırasıyla.
 * Isym: 0 → Mc1=1, Mc2=Mc; 1 → 1, 1; 2 → 1, Mc/2+1; 3 → 3·Mc/4+1, Mc1+Mc/2; 4 → 1, Mc/4+1.
 * Mutlak şiddet: I [cd] = değer [cd/klm] · Φ_lamba(1. set) / 1000 · çevirme katsayısı.
 */
export function parseLdt(text, name = '') {
  const lines = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const L = (i) => (lines[i] ?? '').trim(); // i: 0 tabanlı
  if (lines.length < 32) throw new Error('EULUMDAT: dosya çok kısa');
  const warnings = [];
  const Ityp = toInt(L(1), 'EULUMDAT Ityp (satır 2)');
  const Isym = toInt(L(2), 'EULUMDAT Isym (satır 3)');
  const Mc = toInt(L(3), 'EULUMDAT Mc (satır 4)');
  const Dc = toNum(L(4), 'EULUMDAT Dc (satır 5)');
  const Ng = toInt(L(5), 'EULUMDAT Ng (satır 6)');
  const Dg = toNum(L(6), 'EULUMDAT Dg (satır 7)');
  if (!(Isym >= 0 && Isym <= 4)) throw new Error(`EULUMDAT: simetri göstergesi Isym 0–4 olmalı (dosyada ${Isym})`);
  if (!(Mc >= 1) || !(Ng >= 2)) throw new Error(`EULUMDAT: geçersiz düzlem/açı sayısı (Mc=${Mc}, Ng=${Ng})`);
  const LORL = toNum(L(22), 'EULUMDAT LORL (satır 23)');
  const DFF = toNum(L(21), 'EULUMDAT DFF (satır 22)');
  const CFLI = toNum(L(23), 'EULUMDAT çevirme katsayısı (satır 24)');
  const nSets = toInt(L(25), 'EULUMDAT lamba seti sayısı (satır 26)');
  if (!(nSets >= 1)) throw new Error('EULUMDAT: lamba seti yok (satır 26 ≥ 1 olmalı)');
  const sets = [];
  for (let k = 0; k < nSets; k++) {
    const b = 26 + 6 * k;
    sets.push({ count: toInt(L(b), `EULUMDAT ${k + 1}. set lamba adedi`), type: L(b + 1), flux: toNum(L(b + 2), `EULUMDAT ${k + 1}. set lamba akısı`), color: L(b + 3), cri: L(b + 4), watt: toNum(L(b + 5) || '0', `EULUMDAT ${k + 1}. set gücü`) });
  }
  if (nSets > 1) warnings.push(`${nSets} lamba seti var; 1. set (${sets[0].flux} lm) kullanıldı — gerekirse lamba akısını elle girin`);
  const tok = lines.slice(26 + 6 * nSets).join(' ').split(/\s+/).filter(Boolean);
  let mc1, mc2;
  if (Isym === 0) [mc1, mc2] = [1, Mc];
  else if (Isym === 1) [mc1, mc2] = [1, 1];
  else if (Isym === 2) [mc1, mc2] = [1, Mc / 2 + 1];
  else if (Isym === 3) { mc1 = (3 * Mc) / 4 + 1; mc2 = mc1 + Mc / 2; } else [mc1, mc2] = [1, Mc / 4 + 1];
  if (!Number.isInteger(mc1) || !Number.isInteger(mc2)) throw new Error(`EULUMDAT: Isym=${Isym} için Mc=${Mc} uygun değil (Mc ${Isym === 2 ? 2 : 4}'e bölünebilmeli)`);
  const nPlanes = mc2 - mc1 + 1;
  const need = 10 + Mc + Ng + nPlanes * Ng;
  if (tok.length < need) throw new Error(`EULUMDAT: sayısal veri eksik (${need} değer gerekli, ${tok.length} bulundu)`);
  let p = 0;
  const DR = []; for (let i = 0; i < 10; i++) DR.push(toNum(tok[p++], 'EULUMDAT doğrudan oran'));
  const cAll = []; for (let i = 0; i < Mc; i++) cAll.push(toNum(tok[p++], 'EULUMDAT C açısı'));
  const gAngles = []; for (let i = 0; i < Ng; i++) gAngles.push(toNum(tok[p++], 'EULUMDAT γ açısı'));
  checkAscending(gAngles, 'EULUMDAT γ açıları');
  if (Mc > 1) checkAscending(cAll, 'EULUMDAT C açıları');
  const Φ = sets[0].flux;
  if (!(Φ > 0)) throw new Error('EULUMDAT: 1. set lamba akısı pozitif olmalı');
  const k = (Φ / 1000) * (CFLI > 0 ? CFLI : 1);
  if (!(CFLI > 0)) warnings.push('Çevirme katsayısı (satır 24) geçersiz; 1 alındı');
  const cAngles = [], cd = [], rel = [];
  for (let j = mc1; j <= mc2; j++) {
    cAngles.push(cAll[(j - 1) % Mc]);
    const row = [];
    for (let i = 0; i < Ng; i++) row.push(toNum(tok[p++], 'EULUMDAT ışık şiddeti'));
    rel.push(row); cd.push(row.map((v) => v * k));
  }
  if (tok.length > need) warnings.push(`Dosya sonunda ${tok.length - need} fazla değer yok sayıldı`);
  const sym = LDT_SYM[Isym];
  return finish({
    format: 'EULUMDAT', fileName: name, sym, gAngles, planes: buildPlanes(sym, cAngles, cd, warnings),
    phiLamp: Φ, absolute: false, warnings,
    info: {
      company: L(0), lumName: L(8), lumNo: L(9), date: L(11), Ityp, Isym, Mc, Dc, Ng, Dg, DFF, LORL, CFLI, sets, DR,
      dims: { length: toNum(L(12) || '0', 'boy'), width: toNum(L(13) || '0', 'en'), height: toNum(L(14) || '0', 'yükseklik') },
      watt: sets[0].watt, cdPerKlm: rel,
    },
  });
}

/**
 * ANSI/IES LM-63 (.ies) ayrıştırıcı — yalnız TILT=NONE ve tip C fotometri.
 * TILT satırından sonra: lamba adedi, lamba başına lm (−1: mutlak fotometri), çarpan, düşey açı sayısı, yatay açı sayısı,
 * fotometri tipi (1=C, 2=B, 3=A), birim (1=ft, 2=m), en, boy, yükseklik; balast faktörü, 2. alan, giriş gücü W;
 * düşey açılar; yatay açılar; her yatay açı için düşey açı sırasıyla cd değerleri.
 * 2. alan sürüme göre farklıdır: LM-63-1986/1991/1995 "balast-lamba fotometrik faktörü" (çarpan olarak uygulanır),
 * LM-63-2002 "gelecek kullanım" (1 olmalı; uygulanmaz), LM-63-2019 "dosya üretim türü" (kod; uygulanmaz).
 * Mutlak şiddet: I [cd] = değer · çarpan · balast faktörü (· balast-lamba faktörü, yalnız 2002 öncesi).
 * Yatay açı aralığından simetri: son=0 dönel; 0…90 çeyrek; 0…180 C0–C180; 90…270 C90–C270; 0…360 simetri yok.
 */
export function parseIes(text, name = '') {
  const lines = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const warnings = [];
  let i = 0, version = 'LM-63-1986';
  const first = (lines[0] || '').trim();
  if (/^IES(NA)?\s*[:\d]/i.test(first)) { version = first; i = 1; }
  const kw = {};
  let last = null;
  for (; i < lines.length; i++) {
    const s = lines[i].trim();
    if (/^TILT\s*=/i.test(s)) break;
    const m = /^\[([^\]]+)\]\s*(.*)$/.exec(s);
    if (m) {
      const key = m[1].trim().toUpperCase();
      if (key === 'MORE' && last) kw[last] += ' ' + m[2];
      else { kw[key] = kw[key] ? `${kw[key]} ${m[2]}` : m[2]; last = key; }
    }
  }
  if (i >= lines.length) throw new Error('IES: TILT= satırı bulunamadı (LM-63 dosyası değil)');
  const tilt = lines[i].trim().replace(/^TILT\s*=\s*/i, '').trim();
  if (tilt.toUpperCase() !== 'NONE') throw new Error(`IES: yalnız TILT=NONE desteklenir (dosyada TILT=${tilt}); lamba eğim çarpanları uygulanamaz`);
  const tok = lines.slice(i + 1).join(' ').split(/[\s,]+/).filter(Boolean);
  if (tok.length < 13) throw new Error('IES: fotometrik veri satırları eksik');
  let p = 0;
  const nx = (what) => toNum(tok[p++], `IES ${what}`);
  const nLamps = nx('lamba adedi'), lmPerLamp = nx('lamba akısı'), mult = nx('çarpan');
  const nV = Math.round(nx('düşey açı sayısı')), nH = Math.round(nx('yatay açı sayısı'));
  const ptype = Math.round(nx('fotometri tipi')), utype = Math.round(nx('birim tipi'));
  const width = nx('en'), length = nx('boy'), height = nx('yükseklik');
  const BF = nx('balast faktörü'), second = nx('balast-lamba faktörü / dosya üretim türü'), watts = nx('giriş gücü');
  // sürüm yılı: başlıksız 1986, IESNA91 → 1991, IESNA:LM-63-1995/2002, IES:LM-63-2019
  const year = +(/LM-63-(\d{4})/i.exec(version)?.[1] || (/^IESNA\s*91/i.test(version) ? 1991 : 1986));
  const BLPF = year < 2002 ? second : 1;
  if (year >= 2002 && year < 2019 && Math.abs(second - 1) > 1e-9) warnings.push(`LM-63-2002 "gelecek kullanım" alanı ${second} (1 olmalı); çarpan olarak uygulanmadı`);
  if (ptype !== 1) throw new Error(`IES: yalnız tip C fotometri desteklenir (dosyada tip ${ptype === 2 ? 'B' : ptype === 3 ? 'A' : ptype})`);
  if (!(nV >= 2) || !(nH >= 1)) throw new Error(`IES: geçersiz açı sayısı (düşey ${nV}, yatay ${nH})`);
  const need = p + nV + nH + nV * nH;
  if (tok.length < need) throw new Error(`IES: sayısal veri eksik (${need - 13} değer gerekli, ${tok.length - 13} bulundu)`);
  const gAngles = []; for (let k = 0; k < nV; k++) gAngles.push(nx('düşey açı'));
  const hAngles = []; for (let k = 0; k < nH; k++) hAngles.push(nx('yatay açı'));
  checkAscending(gAngles, 'IES düşey açılar');
  if (nH > 1) checkAscending(hAngles, 'IES yatay açılar');
  const f = mult * (BF > 0 ? BF : 1) * (BLPF > 0 ? BLPF : 1);
  if (!(BF > 0)) warnings.push('Balast faktörü geçersiz; 1 alındı');
  if (!(BLPF > 0)) warnings.push('Balast-lamba fotometrik faktörü geçersiz; 1 alındı');
  const cd = [];
  for (let h = 0; h < nH; h++) { const row = []; for (let k = 0; k < nV; k++) row.push(nx('ışık şiddeti') * f); cd.push(row); }
  if (tok.length > need) warnings.push(`Dosya sonunda ${tok.length - need} fazla değer yok sayıldı`);
  const h0 = hAngles[0], hL = hAngles[nH - 1];
  let sym;
  if (nH === 1) sym = 'rot';
  else if (h0 === 0 && hL === 90) sym = 'quad';
  else if (h0 === 0 && hL === 180) sym = 'c0';
  else if (h0 === 90 && hL === 270) sym = 'c90';
  else if (h0 === 0 && hL > 180 && hL <= 360) sym = 'none';
  else throw new Error(`IES: desteklenmeyen yatay açı aralığı (${h0}…${hL}°)`);
  if (sym === 'none' && hL < 360) warnings.push(`Yatay açılar ${hL}°'de bitiyor; ${hL}°–360° arası 0° düzlemiyle doğrusal kapatıldı`);
  const absolute = lmPerLamp < 0;
  return finish({
    format: 'IES', fileName: name, sym, gAngles, planes: buildPlanes(sym, hAngles, cd, warnings),
    phiLamp: absolute ? null : nLamps * lmPerLamp, absolute, warnings,
    info: { version, keywords: kw, lumName: kw.LUMINAIRE || kw.LUMCAT || '', lumNo: kw.LUMCAT || '', company: kw.MANUFAC || '', nLamps, lmPerLamp, mult, BF, BLPF, year, fileGenType: year >= 2019 ? second : null, watt: watts, ptype, utype, dims: { width, length, height }, hAngles },
  });
}

function finish(ph) {
  ph.pa = ph.planes.map((q) => q.a);
  let Imax = 0;
  for (const pl of ph.planes) for (const v of pl.v) if (v > Imax) Imax = v;
  ph.Imax = Imax;
  return ph;
}

/** Biçimi içerikten (yoksa uzantıdan) belirler */
export function parsePhotometry(text, name = '') {
  const s = String(text).replace(/^\uFEFF/, '');
  if (/^\s*IES(NA)?\s*[:\d]/i.test(s) || /^\s*TILT\s*=/im.test(s) || /\.ies$/i.test(name)) return parseIes(s, name);
  return parseLdt(s, name);
}

/** Artan dizide x için alt indeks ve kesir: x ∈ [a[i], a[i+1]] */
function bracket(a, x) {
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
 * Işık şiddeti I(C, γ) [cd] — C ve γ'da çift doğrusal enterpolasyon, simetri açılımıyla.
 * Değerler dosyadaki lamba akısına göredir (farklı akı için Φ_kullanıcı/Φ_dosya ile ölçekleyin).
 */
export function intensity(ph, C, gamma) {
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
      // son düzlem ile (ilk düzlem + 360°) arası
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

/**
 * Armatür akısı [lm]: Φ = ∫∫ I(C, γ) · sin γ dγ dC (bölgesel katı açılarla sayısal integral; dağılım ve simetri denetimi için)
 */
export function luminousFlux(ph, { dC = 2, dG = 0.5 } = {}) {
  let sum = 0;
  const nC = Math.round(360 / dC), nG = Math.round(180 / dG);
  const dCr = (360 / nC) * D2R;
  for (let j = 0; j < nG; j++) {
    const g0 = (j * 180) / nG, g1 = ((j + 1) * 180) / nG, gm = (g0 + g1) / 2;
    const zone = Math.cos(g0 * D2R) - Math.cos(g1 * D2R); // ∫ sinγ dγ
    let s = 0;
    for (let i = 0; i < nC; i++) s += intensity(ph, (i + 0.5) * (360 / nC), gm);
    sum += s * zone * dCr;
  }
  return sum;
}

/**
 * Çizimdeki armatür eklemelerinden (INSERT) konum ve C0 yönü. Dizili eklemede (MINSERT) her eleman ayrı armatürdür.
 * İç içe bloklar: classify(e) 'container' döndüren eklemenin blok içeriği (ör. ilişkili dizi VC_ARRAY_n) tam afin
 * dönüşümle (ekleme noktası, dönüş, ölçek/ayna, MINSERT kayması, blok baz noktası, OCS Z = −1) açılır; 'leaf' armatürdür,
 * başka değer atlanır. Armatür konumu eklemenin ekleme noktasıdır; C0 yönü blok yerel +X ekseninin dünyadaki yönüdür.
 * @param {object[]} ents INSERT nesneleri  @param {number} c0Offset C0 yönüne eklenecek açı (derece, armatür ekseninde)
 * @param {{blocks?: Map, classify?: (e:object) => ('leaf'|'container'|null), maxDepth?: number}} [o]
 * @returns {{x:number, y:number, a0:number, s:number, name:string}[]} a0: C0 yönünün çizimdeki açısı (rad), s: +1 (C saat yönü tersine) / −1 (aynalı)
 */
export function luminairesFromInserts(ents, c0Offset = 0, { blocks = null, classify = () => 'leaf', maxDepth = 8 } = {}) {
  const out = [];
  // afin matris [a, b, c, d, e, f]: x' = a·x + c·y + e, y' = b·x + d·y + f
  const mul = (P, Q) => [P[0] * Q[0] + P[2] * Q[1], P[1] * Q[0] + P[3] * Q[1], P[0] * Q[2] + P[2] * Q[3], P[1] * Q[2] + P[3] * Q[3], P[0] * Q[4] + P[2] * Q[5] + P[4], P[1] * Q[4] + P[3] * Q[5] + P[5]];
  const walk = (list, P, depth) => {
    for (const e of list) {
      if (e?.type !== 'INSERT' || !e.insertionPoint) continue;
      const kind = classify(e);
      if (kind !== 'leaf' && kind !== 'container') continue;
      const blk = kind === 'container' ? blocks?.get?.(e.name) : null;
      if (kind === 'container' && (!blk || depth >= maxDepth)) continue;
      const rot = e.rotation || 0, sx = e.xScale ?? 1, sy = e.yScale ?? 1;
      const cr = Math.cos(rot), sr = Math.sin(rot);
      const f = e.extrusionDirection?.z < -0.5 ? -1 : 1; // OCS Z = −1: dünya x = −OCS x
      const bp = blk?.basePoint || { x: 0, y: 0 };
      const ip = e.insertionPoint;
      const nc = Math.max(1, e.columnCount || 1), nr = Math.max(1, e.rowCount || 1);
      for (let c = 0; c < nc; c++) for (let r = 0; r < nr; r++) {
        // OCS: p = ip + R(rot)·((c·sütun, r·satır) + S·(b − bp))
        const ox = c * (e.columnSpacing || 0), oy = r * (e.rowSpacing || 0);
        const m0 = cr * sx, m1 = sr * sx, m2 = -sr * sy, m3 = cr * sy;
        const tx = ip.x + ox * cr - oy * sr - (m0 * (bp.x || 0) + m2 * (bp.y || 0)), ty = ip.y + ox * sr + oy * cr - (m1 * (bp.x || 0) + m3 * (bp.y || 0));
        const M = mul(P, [f * m0, m1, f * m2, m3, f * tx, ty]);
        if (kind === 'container') { walk(blk.entities || [], M, depth + 1); continue; }
        const s = M[0] * M[3] - M[1] * M[2] < 0 ? -1 : 1;
        out.push({ x: M[4], y: M[5], a0: Math.atan2(M[1], M[0]) + s * c0Offset * D2R, s, name: e.name || '' });
      }
    }
  };
  walk(ents, [1, 0, 0, 1, 0, 0], 0);
  return out;
}

/** Armatüre göre C açısı (derece) — dx, dy çizim düzleminde armatürden noktaya vektör */
export function cAngleOf(lum, dx, dy) { return mod360(lum.s * (Math.atan2(dy, dx) - lum.a0) * R2D); }

/**
 * Tek noktada yatay aydınlık düzeyi — doğrudan bileşen.
 * @param {number} x @param {number} y nokta (çizim birimi)
 * @param {object[]} lums luminairesFromInserts çıktısı (çizim birimi)
 * @param {object} ph fotometri  @param {object} o {h [m], MF, fluxScale (Φ_kullanıcı/Φ_dosya), toM (çizim birimi → m), detail}
 */
export function pointIlluminance(x, y, lums, ph, { h, MF = 1, fluxScale = 1, toM = 1, detail = false }) {
  if (!(h > 0)) throw new Error('Armatür ile çalışma düzlemi arası yükseklik h > 0 olmalı');
  let E = 0;
  const parts = detail ? [] : null;
  const h2 = h * h;
  for (const L of lums) {
    const dx = x - L.x, dy = y - L.y;
    const d = Math.hypot(dx, dy) * toM;
    const gamma = Math.atan2(d, h) * R2D;
    const C = d > 1e-12 ? cAngleOf(L, dx, dy) : 0;
    const I = intensity(ph, C, gamma) * fluxScale;
    const cg = h / Math.sqrt(h2 + d * d);
    const e = (I * cg * cg * cg) / h2;
    E += e;
    if (parts) parts.push({ d, gamma, C, I, E: e * MF });
  }
  return detail ? { E: E * MF, parts } : E * MF;
}

/** Çokgen alanı (düz dizi [x0,y0,x1,y1,...]) */
export function ringArea(r) {
  let a = 0;
  for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; a += r[i] * r[j + 1] - r[j] * r[i + 1]; }
  return Math.abs(a) / 2;
}
export function insideRing(x, y, r) {
  let c = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function ringBox(r) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
  return [x0, y0, x1, y1];
}

/**
 * Hücre merkezli düzgün ızgara: her yönde n = ⌈boyut / aralık⌉ hücre, gerçek aralık = boyut / n, nokta = hücre merkezi.
 * Çokgen dışındaki düğümler maskelenir. @param {number} spacing çizim birimi
 */
export function gridField(ring, spacing, { maxNodes = 400000 } = {}) {
  const [x0, y0, x1, y1] = ringBox(ring);
  const W = x1 - x0, H = y1 - y0;
  if (!(W > 0 && H > 0)) throw new Error('Hesap alanı geçersiz (sıfır alan)');
  if (!(spacing > 0)) throw new Error('Izgara aralığı > 0 olmalı');
  const nx = Math.max(1, Math.ceil(W / spacing - 1e-9)), ny = Math.max(1, Math.ceil(H / spacing - 1e-9));
  if (nx * ny > maxNodes) throw new Error(`Izgara çok sık: ${nx}×${ny} nokta (en çok ${maxNodes}); aralığı büyütün`);
  const sx = W / nx, sy = H / ny;
  const mask = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) mask[j * nx + i] = insideRing(x0 + sx * (i + 0.5), y0 + sy * (j + 0.5), ring) ? 1 : 0;
  return { nx, ny, sx, sy, ox: x0 + sx / 2, oy: y0 + sy / 2, mask, values: new Float64Array(nx * ny).fill(NaN) };
}

/** Alan değerlerini hesaplar (yalnız maske içi düğümler) */
export function evalField(field, lums, ph, opts) {
  const { nx, ny, sx, sy, ox, oy, mask, values } = field;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    if (mask[k]) values[k] = pointIlluminance(ox + sx * i, oy + sy * j, lums, ph, opts);
  }
  return field;
}

/**
 * Izgara hesabı: Emin, Eort (aritmetik ortalama), Emax, U0 = Emin / Eort.
 * @param {object} o {ring, lums, ph, h, MF, fluxScale, toM, spacing (çizim birimi)}
 */
export function computeGrid(o) {
  if (!o.lums?.length) throw new Error('Armatür yok');
  const field = evalField(gridField(o.ring, o.spacing, o), o.lums, o.ph, o);
  const pts = [];
  let mn = Infinity, mx = -Infinity, sum = 0;
  for (let j = 0; j < field.ny; j++) for (let i = 0; i < field.nx; i++) {
    const k = j * field.nx + i;
    if (!field.mask[k]) continue;
    const E = field.values[k];
    pts.push({ x: field.ox + field.sx * i, y: field.oy + field.sy * j, E });
    if (E < mn) mn = E; if (E > mx) mx = E; sum += E;
  }
  if (!pts.length) throw new Error('Alan içinde ızgara noktası yok (aralığı küçültün)');
  const Eavg = sum / pts.length;
  return { field, points: pts, n: pts.length, Emin: mn, Emax: mx, Eavg, U0: Eavg > 0 ? mn / Eavg : 0, areaM2: ringArea(o.ring) * (o.toM || 1) ** 2 };
}

/** "Yuvarlak" eş aydınlık düzeyleri (1–2–5 × 10ⁿ adım), Emin < düzey < Emax */
export function niceLevels(min, max, count = 5) {
  if (!(max > min)) return [];
  const raw = (max - min) / count;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw * 0.999) || 10 * p;
  const out = [];
  for (let v = Math.ceil((min + 1e-9) / step) * step; v < max - 1e-9; v += step) out.push(+v.toPrecision(12));
  return out;
}

/** Kullanıcı girdisi: "100; 200 300" → [100, 200, 300] */
export function parseLevels(s) {
  return String(s || '').split(/[;\s]+/).map((t) => t.replace(/,$/, '').replace(',', '.')).filter(Boolean).map(Number).filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
}

/**
 * Eş aydınlık eğrileri — marching squares (eyer hücrelerinde merkez ortalamasıyla ayrım). Maskeli (alan dışı) köşesi olan
 * hücreler atlanır. Parçalar ortak kenar anahtarlarıyla birleştirilir.
 * @returns {{level:number, lines:{pts:number[][], closed:boolean}[]}[]}
 */
export function isolines(field, levels) {
  const { nx, ny, sx, sy, ox, oy, values: V } = field;
  const out = [];
  for (const L of levels) {
    const segs = [];
    const pt = (key, i0, j0, i1, j1) => {
      const a = V[j0 * nx + i0], b = V[j1 * nx + i1], t = (L - a) / (b - a);
      return { key, x: ox + sx * (i0 + (i1 - i0) * t), y: oy + sy * (j0 + (j1 - j0) * t) };
    };
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const v00 = V[j * nx + i], v10 = V[j * nx + i + 1], v11 = V[(j + 1) * nx + i + 1], v01 = V[(j + 1) * nx + i];
      if (Number.isNaN(v00) || Number.isNaN(v10) || Number.isNaN(v11) || Number.isNaN(v01)) continue;
      const c = (v00 >= L ? 1 : 0) | (v10 >= L ? 2 : 0) | (v11 >= L ? 4 : 0) | (v01 >= L ? 8 : 0);
      if (c === 0 || c === 15) continue;
      const B = () => pt(`h${i},${j}`, i, j, i + 1, j), T = () => pt(`h${i},${j + 1}`, i, j + 1, i + 1, j + 1);
      const Lf = () => pt(`v${i},${j}`, i, j, i, j + 1), R = () => pt(`v${i + 1},${j}`, i + 1, j, i + 1, j + 1);
      const center = (v00 + v10 + v11 + v01) / 4 >= L;
      switch (c) {
        case 1: case 14: segs.push([B(), Lf()]); break;
        case 2: case 13: segs.push([B(), R()]); break;
        case 3: case 12: segs.push([Lf(), R()]); break;
        case 4: case 11: segs.push([R(), T()]); break;
        case 6: case 9: segs.push([B(), T()]); break;
        case 7: case 8: segs.push([Lf(), T()]); break;
        case 5: if (center) segs.push([B(), R()], [Lf(), T()]); else segs.push([B(), Lf()], [R(), T()]); break;
        case 10: if (center) segs.push([B(), Lf()], [R(), T()]); else segs.push([B(), R()], [Lf(), T()]); break;
        default: break;
      }
    }
    out.push({ level: L, lines: chain(segs) });
  }
  return out;
}

function chain(segs) {
  const byKey = new Map();
  segs.forEach((s, idx) => { for (const p of s) { const l = byKey.get(p.key); if (l) l.push(idx); else byKey.set(p.key, [idx]); } });
  const used = new Uint8Array(segs.length);
  const other = (idx, key) => { const s = segs[idx]; return s[0].key === key ? s[1] : s[0]; };
  const next = (key, from) => (byKey.get(key) || []).find((k) => k !== from && !used[k]);
  const lines = [];
  for (let s0 = 0; s0 < segs.length; s0++) {
    if (used[s0]) continue;
    used[s0] = 1;
    const fwd = [segs[s0][0], segs[s0][1]];
    // ileri
    let cur = s0, key = segs[s0][1].key, n;
    while ((n = next(key, cur)) !== undefined) { used[n] = 1; const q = other(n, key); fwd.push(q); cur = n; key = q.key; }
    const closed = fwd.length > 2 && fwd[fwd.length - 1].key === fwd[0].key;
    if (!closed) {
      // geri
      cur = s0; key = segs[s0][0].key;
      while ((n = next(key, cur)) !== undefined) { used[n] = 1; const q = other(n, key); fwd.unshift(q); cur = n; key = q.key; }
    } else fwd.pop();
    lines.push({ pts: fwd.map((p) => [p.x, p.y]), closed });
  }
  return lines;
}

/** Çizim üzerindeki aydınlık düzeyi yazısı: ≥ 10 lx tam sayı, altı bir ondalık (virgüllü) */
export function fmtLux(v) { return v >= 9.95 ? String(Math.round(v)) : v.toFixed(1).replace('.', ','); }

/**
 * Çizime yazılacak nesneler: ızgara değerleri (TEXT, ortalı), eş aydınlık eğrileri (LWPOLYLINE) ve etiketleri, özet (MTEXT).
 * @param {object} res computeGrid çıktısı  @param {object} o {layer, textHeight, values, contours:[{level,lines}], summary:string[]}
 */
export function photometryEntities(res, { layer = 'E-AYD-HESAP', textHeight = 100, values = true, contours = [], summary = null, summaryAt = null } = {}) {
  const ents = [];
  const T = (s, x, y, hgt) => ({ type: 'TEXT', layer, colorIndex: 256, text: s, startPoint: { x, y, z: 0 }, endPoint: { x, y, z: 0 }, textHeight: hgt, rotation: 0, xScale: 1, halign: 1, valign: 2, styleName: 'Standard' });
  if (values) for (const p of res.points) ents.push(T(fmtLux(p.E), p.x, p.y, textHeight));
  for (const c of contours) {
    for (const ln of c.lines) {
      if (ln.pts.length < 2) continue;
      ents.push({ type: 'LWPOLYLINE', layer, colorIndex: 256, flag: ln.closed ? 1 : 0, constantWidth: 0, vertices: ln.pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
      const m = ln.pts[Math.floor(ln.pts.length / 2)];
      ents.push(T(`${fmtLux(c.level)} lx`, m[0], m[1], textHeight * 0.8));
    }
  }
  if (summary?.length && summaryAt) {
    ents.push({ type: 'MTEXT', layer, colorIndex: 256, insertionPoint: { x: summaryAt[0], y: summaryAt[1], z: 0 }, textHeight, rectWidth: 0, attachmentPoint: 7, rotation: 0, lineSpacing: 1, styleName: 'Standard', text: summary.join('\\P') });
  }
  return ents;
}
