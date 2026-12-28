// Kablo adı metni ("NYY 3x95+50", "N2XH 5G16", "2x(4x120)", "NAYY 4x150") ↔ hesapta kullanılan alanlar (S, Spe, n, mat).
// Saf mantık, DOM yok. Pano cetvelinde kablo adı serbest metindir; hesap S / Spe / n / mat alanlarından yapılır. İkisi
// ayrışırsa tek hat, metraj ve rapor hesaplanandan başka bir kablo gösterir — bu dosya uyuşmazlığı bulur ve giderir.
// Belge: docs/features/pano-tutarlilik.md

const num = (s) => parseFloat(String(s).replace(',', '.'));
const nstr = (v) => String(+v).replace('.', ',');
const N = '\\d+(?:[.,]\\d+)?(?!\\d|[.,]\\d)';
const TAIL = `((?:\\s*(?:\\+|/(?!\\s*[\\d.,]+\\s*m(?!m)))\\s*(?:\\d+\\s*[xXgG×*]\\s*)?${N})*)(?![\\d.,]*\\s*[kK]?[vV]\\b)`; // ek damarlar; "0,6/1 kV" ve "/25m" (uzunluk) değil
// "2XY", "2XSY", "2XS(F)2Y" tip kodudur; "NFA2X" gibi kodun sonundaki 2X de paralel çarpanı değildir
// damar grubu: tip kodundaki "N2X2Y" gibi parçalar atlanır (önünde boşluk / parantez / satır başı aranır; parantezsiz
// "4x1x240", "2x5x120" yazımında öndeki sayı takım / paralel çarpanıdır)
const GROUP = new RegExp(`(^|[\\s(]|(?<=(?:^|[\\s(xX×*])\\d+\\s?[xX×*]\\s?)(?=[1345]\\s*[xX×*]))(\\d+)\\s*([xXgG×*])\\s*(${N})(?!\\s*[xX×*]\\s*(?:\\d|\\(\\s*\\d))${TAIL}`);
// bitişik ya da çizgiyle yazılmış ad: "NYY4x16", "N2XH5G16", "NYY-4x16"; "N2X2Y" gibi tip kodu parçaları (arkasında harf) eşleşmez
const GLUED = new RegExp(`(?<=\\p{L}|[\\p{L}\\d][-_:/])(?<!\\d\\s*[xX])()(\\d+)([xXgG×*])(${N})(?!\\s*[xX×*]\\s*\\d|(?!mm)\\p{L})${TAIL}`, 'u');
const PAIR = new RegExp(`(?:^|[\\s(])((\\d+)\\s*[xX×*]\\s*2\\s*[xX×*]\\s*(${N}))`);
// " ({n} paralel)" ekinin arayüz dillerindeki karşılıkları; "(2 damar)" gibi başka parantezler paralel sayısı değildir
const PARALLEL = /[(（]\s*(\d+)\s*[^\d()（）]*(?:paral|równole|паралл|並列|并联|並聯|병렬|التوازي)[^()（）]*[)）]\s*$/iu;

// Al: NAYY / NAY2Y / NA2XY…, YAVV, AYKY (CZ), YAKY / YAKXS (PL), AXMK, AR2V (FR), ARG7 (IT), АВВГ (RU)
const AL_CODE = /^(NA2[XY]|NAY(?=[2YCBFRKd-]|$)|NAX|NAKB|NFA|YAV|YAX|YAK[YX]|AYKY|AXMK|AXPK|AR2V|ARG\d|A2X|АВВГ|АВБ)/i;
const CU_CODE = /^(NYM|NYY|NYC|N2X|NHXMH|H0[1357]|YVV|YMVK|YXV|NYA|NYAF)/i;

/** Addaki sözcükler, önlerindeki paralel çarpanı olmadan: "2x(N2XH 4x95)" → ['N2XH', '4x95'] */
export const codeWords = (s) => s.split(/[\s()（）]+/).map((w) => w.replace(/^\d+[xX×*]/, '')).filter(Boolean);

/** Kablo adından iletken malzemesi: 'Al' | 'Cu' | null (bilinmiyor) */
export function materialOf(cable) {
  const s = String(cable ?? '').trim();
  // tip kodu başta olmayabilir: "2x NAYY 4x150", "2x(NAYY 4x150)", "3x240 NAYY", "U1000 AR2V 4x95"
  const code = codeWords(s);
  if (code.some((w) => AL_CODE.test(w)) || /^AL[ -]|\bAL\b|al[uü]min/i.test(s)) return 'Al';
  if (code.some((w) => CU_CODE.test(w)) || /\bCU\b|bak[ıi]r/i.test(s)) return 'Cu';
  return null;
}

/**
 * @returns {{cores, S, extras: number[], Spe: number|null, n: number, single: boolean, parts: {n, S, conc?}[], mat: 'Al'|'Cu'|null, at: [number, number]}|null}
 *   cores: ana grubun damar sayısı; Spe: azaltılmış son damar ("+50", "/16"); n: paralel kablo sayısı ("2x(…)", "(2 paralel)")
 *   parts: damar grupları (ana grup, ekler); conc: eş merkezli iletken ("/50")
 *   single: tek damarlı kablo ya da takım ("4x(1x240)"); at: damar grubunun metindeki yeri. Çift bükümlü / kesitsiz metinde null.
 */
export function parseCableText(cable) {
  const s = String(cable ?? '');
  if (!s.trim() || PAIR.test(s)) return null;
  const m = GROUP.exec(s) || GLUED.exec(s);
  if (!m) return null;
  const cores = +m[2], S = num(m[4]);
  if (!(cores >= 1 && cores <= 61) || !(S > 0)) return null;
  const parts = [{ n: cores, S }, ...[...(m[5] || '').matchAll(new RegExp(`([+/])\\s*(?:(\\d+)\\s*[xXgG×*]\\s*)?(${N})`, 'g'))].map((x) => ({ n: +(x[2] || 1), S: num(x[3]), ...(x[1] === '/' ? { conc: true } : {}) }))];
  const extras = parts.slice(1).map((x) => x.S);
  const i0 = m.index + m[1].length, i1 = m.index + m[0].length;
  const outer = /(?:(?:(?<![\p{L}\d])|(?<=\d\s*[xX×*]))(\d+)\s*[xX×*]\s*\(?|(?<=\p{L})(\d+)[xX×*]\()\s*$/u.exec(s.slice(0, i0));
  if (outer) outer[1] ??= outer[2];
  const par = PARALLEL.exec(s.slice(i1)), lead = /^\s*(?!2X[SFRBC()]*2?Y(?!\p{L}))(\d+)\s*[xX×*]\s*\(?\s*(?=\p{L})/u.exec(s.slice(0, i0));
  const single = cores === 1; // tek damarlı takım: "4x(1x240)", "NYAF 1x240"
  const outer2 = single && outer ? /(\d+)\s*[xX×*]\s*\(?\s*$/.exec(s.slice(0, i0 - outer[0].length)) : null;
  const set = single && !outer && lead; // "3xNYA 1x240": üç tek damar bir takımdır, paralel değil
  const n = outer && !single ? +outer[1] : outer2 ? +outer2[1] : par ? +par[1] : lead && !set ? +lead[1] : 1;
  return { cores: single && outer ? +outer[1] : set ? +lead[1] : cores, S, extras, Spe: extras.length ? extras[extras.length - 1] : null, n, single, parts, mat: materialOf(s), at: [i0, i1] };
}
/** Çift bükümlü kablo ("4x2x0,8") → {pairs, n: damar sayısı, S, at} | null */
export function parsePairs(cable) {
  const m = PAIR.exec(String(cable ?? '')), i = m ? m.index + m[0].length : 0;
  return m && +m[2] > 0 && num(m[3]) > 0 ? { pairs: +m[2], n: 2 * m[2], S: num(m[3]), at: [i - m[1].length, i] } : null;
}
/** Kablodaki toplam damar (azaltılmış ve eş merkezli iletken içinde; tek damar takımında tek damarların sayısı) | null */
export function coreCount(cable) {
  const p = parseCableText(cable);
  return p ? (p.single ? p.cores : p.parts.reduce((s, x) => s + x.n, 0)) : parsePairs(cable)?.n ?? null;
}

/** Addan paralel sayısını atar: "2x(5x120)", "2x NYY 5x120", "NYY 2x5x120", "NYY 5x120 (2 paralel)" → tek kablo; tek damar takımı ("4x(1x240)", "3x NYA 1x240") kalır */
export function stripParallel(cable) {
  let s = String(cable ?? '').replace(PARALLEL, '').trimEnd();
  if (!(parseCableText(s)?.single && !/\d\s*[xX×*]\s*\(?\s*1\s*[xX×*]/.test(s))) s = s.replace(/^\s*(?!2X[SFRBC()]*2?Y(?!\p{L}))\d+\s*[xX×*]\s*(?=\p{L})/u, '');
  return s.replace(/(^|\s)\d+\s*[xX×*]\s*(?=(?:[345]|\d+\s*[xX×*]\s*1)\s*[xX×*]\s*\d)/, '$1')
    .replace(/\d+\s*[xX×*]\s*\((?!\s*1\s*[xX×*])((?:[^()]|\([^()]*\))*)\)/, '$1');
}

/** Nötr kesiti: SN alanı; yoksa kablo adında ayrıca yazılan nötr ("3x25+16+25"); o da yoksa faz kesiti */
export function neutralS(c) {
  const S = +c?.S > 0 ? +c.S : null, p = +c?.SN > 0 || c?.busway ? null : parseCableText(c?.cable);
  return +c?.SN > 0 ? +c.SN : S && p && !p.single && p.extras.length === 2 && p.S === S ? Math.min(p.extras[0], S) : S;
}
/** Azaltılmış koruma iletkeni için en küçük kesit (IEC 60364-5-54 Tablo 54.2): S ≤ 16 → S, ≤ 35 → 16, üstü S/2 (üst standart kesit) */
const STD = [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240, 300, 400, 500, 630];
export const reducedPe = (S) => (S <= 16 ? S : S <= 35 ? 16 : STD.find((x) => x >= S / 2 - 1e-9) ?? S);

/**
 * Kablo adındaki kesiti S yapar; damar sayısı ve tip kodu korunur, azaltılmış damar (varsa) Spe'ye / Tablo 54.2'ye göre yenilenir.
 * three verilirse damar sayısı devre fazına uymuyorsa düzeltilir (3 faz → en az 4, tek faz → en çok 3 damar).
 * @returns {string|null} metinde damar grubu yoksa null
 */
export function withSection(cable, { S, Spe = null, SN = null, three = null }) {
  const p = parseCableText(cable);
  if (!p) return null;
  const s = String(cable);
  if (p.single) return s.slice(0, p.at[0]) + `1x${nstr(S)}` + s.slice(p.at[1]);
  let cores = p.cores;
  const total = cores + p.extras.length;
  let ext = p.extras.length ? `+${nstr(Spe > 0 && Spe < S ? Spe : reducedPe(S))}` : '';
  if (three === true && total < 4) { cores = 5; ext = ''; }
  if (three === false && total > 3) { cores = 3; ext = ''; }
  if (ext && num(ext.slice(1)) >= S) { cores = total; ext = ''; }
  else if (p.extras.length > 1) ext = `+${nstr(p.extras[0] >= p.S ? S : reducedPe(S))}` + ext;
  if (SN > 0 && total === 5 && (SN < S || p.extras.length > 1)) { const pe = Spe > 0 ? Math.min(Spe, S) : S; [cores, ext] = SN < S ? [3, `+${nstr(SN)}+${nstr(pe)}`] : pe < S ? [4, `+${nstr(pe)}`] : [5, '']; } // nötr kesiti biliniyor
  const sep = /[gG]/.test(s.slice(...p.at)) ? 'G' : 'x';
  if (/\d\s*\/\s*\d/.test(s.slice(...p.at))) ext = ext.replace(/\+(?=[^+]*$)/, '/'); // eş merkezli iletken: "4x95/50"
  return s.slice(0, p.at[0]) + `${cores}${sep}${nstr(S)}${ext}` + s.slice(p.at[1]);
}

const typeCode = (s, p) => (/\p{L}[\p{L}\p{N}]*/u.exec(p ? `${s.slice(0, p.at[0])} ${s.slice(p.at[1])}` : s)?.[0] || '').toUpperCase();
/** İki ad aynı kabloyu mu anlatıyor (tip kodu, damar, kesit); gerilim eki, boşluk ve paralel sayısı fark değildir */
function sameCable(a, b) {
  const x = stripParallel(a).trim(), y = stripParallel(b).trim(), p = parseCableText(x), q = parseCableText(y);
  if (typeCode(x, p) !== typeCode(y, q) || !p !== !q) return false;
  return !p || (p.S === q.S && p.cores === q.cores && String(p.extras) === String(q.extras));
}
/** Kablo başka bir kabloyla değişti: elle girilen Iz′ ve katalog kaydı eskisinindir (eski akımla "uygun" çıkar, kablo listesi ve yük akışı eski kabloyu alırdı) */
export function forgetCable(c) {
  const gone = ['Iz', 'cableCatalogId'].filter((k) => c[k] != null && c[k] !== '');
  for (const k of gone) delete c[k];
  return gone;
}

/**
 * Kesiti değiştirir; adda azaltılmış damar varsa ("3x95+50") koruma iletkeni yeni kesite göre Tablo 54.2'den alınır
 * (eski Spe kalırsa 3x120+50 gibi hem yetersiz hem üretilmeyen kablo yazılırdı). Ad ayrıca cableName ile yenilenir.
 */
export function setSection(c, S) {
  if (+c.S > 0 && +c.S !== +S) forgetCable(c);
  c.S = S;
  const p = parseCableText(c.cable);
  if (+c.SN > 0) { if (p?.extras.length > 1 && p.extras[0] < p.S && reducedPe(S) < S) c.SN = reducedPe(S); else delete c.SN; } // ad withSection ile aynı nötrü yazar
  if (!(+c.Spe > 0)) return;
  if (p?.extras.length) c.Spe = reducedPe(S);
  if (+c.Spe >= S) delete c.Spe;
}

/** Çizim ve raporda gösterilen ad: bara kanalında tip adı (eski kablo adı değil); kabloda hesaptaki paralel sayısı adda yazmıyorsa eklenir (tr: çıktı çevirmeni) */
export function cableShown(c, tr) {
  if (c?.busway?.name || c?.busway?.type) return String(c.busway.name || c.busway.type);
  const n = Math.max(1, Math.round(+c?.n || 1)), s = c?.cable;
  if (!s || n < 2 || c.busway || parseCableText(s)?.n > 1 || PARALLEL.test(s)) return s;
  return `${s}${tr(' ({n} paralel)', { n })}`;
}

/**
 * Kablo adı ile hesap alanları arasındaki uyuşmazlıklar.
 * @param {object} c {cable, S, Spe, n, mat, phase?}
 * @returns {{key: 'S'|'Spe'|'n'|'mat'|'cores', text, calc}[]}
 */
export function cableConflicts(c) {
  const out = [];
  const mat = materialOf(c.cable), cm = c.mat || 'Cu';
  if (mat && mat !== cm) out.push({ key: 'mat', text: mat, calc: cm });
  const p = parseCableText(c.cable);
  if (!p) return out;
  if (+c.S > 0 && Math.abs(p.S - +c.S) > 1e-6) out.push({ key: 'S', text: p.S, calc: +c.S });
  else if (p.Spe != null && p.Spe < (+c.Spe > 0 ? +c.Spe : +c.S || p.S) - 1e-6) out.push({ key: 'Spe', text: p.Spe, calc: +c.Spe > 0 ? +c.Spe : +c.S });
  else if (p.Spe == null && !p.single && +c.Spe > (+c.S || p.S) + 1e-6) out.push({ key: 'Spe', text: p.S, calc: +c.Spe }); // eski kablodan kalan büyük PE, Zs'yi küçük gösterir
  if (c.phase === '3F' && !p.single && !/[+&]\s*[^\d\s+/].*\d/.test(String(c.cable).slice(p.at[1])) && p.cores + p.extras.length < 4) out.push({ key: 'cores', text: p.cores + p.extras.length, calc: 4 });
  const n = Math.max(1, Math.round(+c.n || 1));
  if (p.n > 1 && p.n !== n) out.push({ key: 'n', text: p.n, calc: n });
  return out;
}

/**
 * Kullanıcı kablo adını değiştirdi: hesap alanlarını addan günceller (ad çözülemezse dokunmaz). Değişen alanları döndürür.
 * old: önceki ad; paralel sayısı yalnız eski adda yazıyorsa n de silinir (cetvelde n sütunu yok, gizli kalırdı).
 */
export function applyCableText(c, old = null) {
  const done = readCableText(c, old);
  // old yoksa yalnız değişen alanlara bakılır; önceki ad boşsa girilen Iz′ yazılan kablonundur
  if (old == null ? done.includes('S') || done.includes('mat') : String(old).trim() && !sameCable(old, c.cable)) done.push(...forgetCable(c));
  else if (done.includes('n') && +c.Iz > 0 && String(old ?? '').trim()) { delete c.Iz; done.push('Iz'); } // elle girilen Iz′ bütün paralel kabloların toplamıdır
  return done;
}
function readCableText(c, old) {
  const done = [];
  const set = (k, v) => { if ((c[k] ?? null) !== v) { c[k] = v; done.push(k); } };
  const mat = materialOf(c.cable);
  if (mat && mat !== (c.mat || 'Cu')) set('mat', mat);
  const p = parseCableText(c.cable);
  if (!p || !STD.includes(p.S)) return done;
  set('S', p.S);
  if (p.Spe != null) set('Spe', p.Spe); else if (+c.Spe > 0) { delete c.Spe; done.push('Spe'); }
  if (p.extras.length === 2 && !p.single && p.extras[0] < p.S) set('SN', p.extras[0]); else if (+c.SN > 0) { delete c.SN; done.push('SN'); }
  if (p.n > 1) set('n', p.n); else if (+c.n > 1 && parseCableText(old)?.n > 1) { delete c.n; done.push('n'); } // eski ad da taşımıyorsa elle girilmiş n korunur
  return done;
}
