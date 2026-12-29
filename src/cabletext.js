// Kablo adı metni ("NYY 3x95+50", "N2XH 5G16", "2x(4x120)", "NAYY 4x150") ↔ hesapta kullanılan alanlar (S, Spe, n, mat).
// Saf mantık, DOM yok. Pano cetvelinde kablo adı serbest metindir; hesap S / Spe / n / mat alanlarından yapılır. İkisi
// ayrışırsa tek hat, metraj ve rapor hesaplanandan başka bir kablo gösterir — bu dosya uyuşmazlığı bulur ve giderir.
// Belge: docs/features/pano-tutarlilik.md

const num = (s) => parseFloat(String(s).replace(',', '.'));
const nstr = (v) => String(+v).replace('.', ',');
const N = '\\d+(?:[.,]\\d+)?(?!\\d|[.,]\\d)';
const X = '\\s*[xX×*хХ]\\s*';
// kesitten sonra gelebilen birim ve iletken biçimi: "3x95 mm²+50", "NYCWY 3x95 SM/50"
const UNIT = '(?:\\s*[qQ]?[mM][mM](?:²|2|\\^2)?)?(?:\\s*[rRsS][eEmM][vVcC]?(?![\\p{L}\\d]))?';
const CORE = '(?:\\s*-?\\s*(?:[cCсС]|[cC]ores?|damarl[ıi]|damar))?'; // "4C x 95", "3 core x 2,5"
const ALONE = '(?!\\s*[xX×*хХ](?:[\\s\\d([]|N|H0))'; // "+ 2x NYY 4x10": 2 damar kesiti değil; "+50 XLPE" olur
const TAIL = `((?:${UNIT}\\s*(?:\\+|/(?!\\s*[\\d.,]+\\s*m(?!m)))\\s*(?:\\d+\\s*[xXgG×*хХ]\\s*)?${N}${ALONE})*)(?![\\d.,]*\\s*[kK]?[vV]\\b)`; // ek damarlar; "0,6/1 kV" ve "/25m" (uzunluk) değil
// "2XY", "2XSY", "2XS(F)2Y" tip kodudur; "NFA2X" gibi kodun sonundaki 2X de paralel çarpanı değildir
// damar grubu: tip kodundaki "N2X2Y" gibi parçalar atlanır (önünde boşluk / parantez / satır başı aranır; parantezsiz
// "4x1x240", "2x5x120" yazımında öndeki sayı takım / paralel çarpanıdır)
const GROUP = new RegExp(`(^|[\\s([]|(?<=(?:^|[\\s([xX×*хХ])\\d+\\s?[xX×*хХ]\\s?)(?=[1345]\\s*[xX×*хХ]))(\\d+)${CORE}\\s*([xXgG×*хХ])\\s*(${N})(?!${X}(?:\\d|[([]\\s*\\d))${TAIL}`, 'u');
// bitişik ya da çizgiyle yazılmış ad: "NYY4x16", "N2XH5G16", "NYY-4x16"; "N2X2Y" gibi tip kodu parçaları (arkasında harf) eşleşmez
const GLUED = new RegExp(`(?<=\\p{L}|[\\p{L}\\d][-_:/])(?<!\\d\\s*[xXхХ])()(\\d+)([xXgG×*хХ])(${N})(?!${X}\\d|(?!mm)\\p{L})${TAIL}`, 'u');
// ana gruptan ayrı çekilen tek damarlar: "3x(1x240)+1x120", "3x(1x240)+1x(1x120)", "NYY 4x16 + H07V-K 1x16", "3x(1x95) + PE 50"
const SEP = new RegExp(`${UNIT}([\\s)\\]]*)${UNIT}\\s*[+&]\\s*(?:(PE|PEN|N|T|E|toprak|nötr)[\\s:=]*|((?:\\p{L}[\\p{L}\\d./()-]*\\s+){1,3}))?(?:(\\d+)${X})?(?:([([])\\s*(?:\\p{L}[\\p{L}\\d./-]*\\s+)?(?:(\\d+)${X}(?=1${X}\\d))?)?(1${X})?(${N})${ALONE}(?![([]|\\p{L}(?<!m))`, 'uy');
// adın geri kalanında anlaşılmayan ikinci kablo, ek damar ya da adet varsa ad okunmamış sayılır (tahmin edilmez)
const REST = new RegExp(`^${UNIT}[\\s)\\]]*${UNIT}\\s*(?:[+&](?:[^\\d]|(?<=\\p{L})\\d)*(?<!\\p{L})\\d|(?:[,;/]|ve\\s|and\\s|und\\s)\\s*(?:\\p{L}[\\p{L}\\d./-]*\\s+)*\\d+\\s*[xXgG×*хХ]\\s*\\d|[)\\]]${X}\\d|-\\s*\\d+(?![\\d.,]*\\s*(?:/\\s*[\\d.,]+\\s*)?[kK]?[vV]))`, 'u');
const NOT_CABLE = /AWG|kcmil|\bMCM\b|\/\s*125(?!\d)|(?<!\p{L})(?:bara|busbar|lama|şerit)(?!\p{L})/iu; // Amerikan ölçüsü, fiber (50/125 µm), lama
const PAIR = new RegExp(`(?:^|[\\s(])((\\d+)\\s*[xX×*хХ]\\s*2\\s*[xX×*хХ]\\s*(${N}))`);
// " ({n} paralel)" ekinin arayüz dillerindeki karşılıkları; "(2 damar)" gibi başka parantezler paralel sayısı değildir
const PARALLEL = /[(（]\s*(\d+)\s*[^\d()（）]*(?:paral|równole|паралл|並列|并联|並聯|병렬|التوازي)[^()（）]*[)）]\s*$/iu;

// Al: NAYY / NAY2Y / NA2XY…, YAVV, AYKY (CZ), YAKY / YAKXS (PL), AXMK, AR2V (FR), ARG7 (IT), АВВГ (RU)
const AL_CODE = /^(NA2[XY]|NAY(?=[2YCBFRKd-]|$)|NAX|NAKB|NFA|YAV|YAX|YAK[YX]|AYKY|AXMK|AXPK|AR2V|ARG\d|A2X|АВВГ|АВБ)/i;
const CU_CODE = /^(NYM|NYY|NYC|N2X|NHXMH|H0[1357]|YVV|YMVK|YXV|NYA|NYAF)/i;

/** Addaki sözcükler, önlerindeki paralel çarpanı ve ayrı yazılan ikinci kablo ("… + H07V-K 1x16") olmadan: "2x(N2XH 4x95)" → ['N2XH', '4x95'] */
export const codeWords = (s) => String(s).split(/[+&]\s*(?=(?:\d+\s*[xX×*хХ]\s*\(?\s*)?\p{L})/u)[0].split(/[\s()（）[\]]+/).map((w) => w.replace(/^\d+[xX×*хХ]/, '')).filter(Boolean);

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
 * @returns {{cores, S, extras: number[], Spe: number|null, n: number, single: boolean, parts: {n, S, conc?}[], sep: {n, S, at}[], mat: 'Al'|'Cu'|null, at: [number, number], end: number}|null}
 *   cores: ana grubun damar sayısı; Spe: azaltılmış son damar ("+50", "/16"); n: paralel kablo sayısı ("2x(…)", "(2 paralel)")
 *   parts: kablonun damar grupları (ana grup, ekler); conc: eş merkezli iletken ("/50"); sep: yanında ayrı çekilen tek damarlar
 *   ("3x(1x240)+1x120" → 120; at: kesit yazısının yeri); extras: ekler ve ayrı damarlar birlikte
 *   single: tek damarlı kablo ya da takım ("4x(1x240)"); at: damar grubunun metindeki yeri; end: ayrı damarlar dahil sonu.
 *   Çift bükümlü / kesitsiz / anlaşılmayan metinde null: tahmin yapılmaz.
 */
export function parseCableText(cable) {
  const s = String(cable ?? '');
  if (!s.trim() || PAIR.test(s) || NOT_CABLE.test(s)) return null;
  const m = GROUP.exec(s) || GLUED.exec(s);
  if (!m) return null;
  const cores = +m[2], S = num(m[4]);
  if (!(cores >= 1 && cores <= 61) || !(S > 0) || (cores >= 12 && S >= 10) || (cores >= 30 && S > 2.5)) return null; // "40x10", "30x5": lama
  const i0 = m.index + m[1].length, i1 = m.index + m[0].length, single = cores === 1; // tek damarlı takım: "4x(1x240)", "NYAF 1x240"
  const parts = [{ n: cores, S }], sep = [], t0 = i1 - (m[5] || '').length;
  let end = i1, at1 = i1;
  for (const x of (m[5] || '').matchAll(new RegExp(`([+/])\\s*(?:(\\d+)\\s*[xXgG×*хХ]\\s*)?(${N})`, 'g'))) {
    const q = { n: +(x[2] || 1), S: num(x[3]) }, z = t0 + x.index + x[0].length;
    if (x[1] === '/') parts.push({ ...q, conc: true });
    else if (single) { sep.push({ ...q, at: [z - x[3].length, z] }); at1 = Math.min(at1, t0 + x.index); } // "3x1x240+1x120"
    else parts.push(q);
  }
  const head = s.slice(0, i0), open = (head.match(/[([]/g) || []).length - (head.match(/[)\]]/g) || []).length;
  const outer = /(?:(?:(?<![\p{L}\d])|(?<=\d\s*[xX×*хХ]))(\d+)\s*[xX×*хХ]\s*[([]?|(?<=\p{L})(\d+)[xX×*хХ][([]|(?<![\p{L}\d.,/-])(\d{1,2})[([])\s*$/u.exec(head);
  if (outer) outer[1] ??= outer[2] ?? outer[3];
  const lead = /^\s*(?!2X[SFRBCLHW()]*2?Y(?!\p{L}))(\d+)\s*[xX×*хХ]\s*[([]?\s*(?=\p{L})/u.exec(head);
  const outer2 = single && outer ? /(?<![\p{L}\d])(\d+)\s*[xX×*хХ]\s*[([]?\s*$/u.exec(s.slice(0, i0 - outer[0].length)) : null;
  const set = single && !outer && lead; // "3xNYA 1x240": üç tek damar bir takımdır, paralel değil
  const par = PARALLEL.exec(s.slice(i1));
  let n = outer && !single ? +outer[1] : outer2 ? +outer2[1] : par ? +par[1] : lead && !set ? +lead[1] : 1, inside = open;
  for (let x; (SEP.lastIndex = end, x = SEP.exec(s)); ) {
    inside -= (x[1].match(/[)\]]/g) || []).length;
    if (n > 1 && !par && inside < 1) return null; // "2x(4x120)+1x120": bir koruma iletkeni iki kabloya ait
    const many = +(x[4] || x[6] || 1), one = !!x[7];
    if (!one && (many > 1 ? !single || x[3] : (x[3] || !(x[2] || single)) && !x[4])) return null; // "+ NYM 3x2,5": başka bir kablo
    const z = SEP.lastIndex;
    sep.push({ n: many, S: num(x[8]), at: [z - x[8].length, z] });
    end = z;
    if (x[5]) { const k = new RegExp(`${UNIT}\\s*[)\\]]`, 'uy'); k.lastIndex = end; if (!k.test(s)) return null; end = k.lastIndex; }
  }
  const rest = s.slice(end), times = !sep.length && open === 1 && !/\d/.test(head) && /^\s*[)\]]\s*[xX×*хХ]\s*(\d{1,2})\s*$/.exec(rest); // "NYY (4x120)x2"
  if (times) n = +times[1]; else if (REST.test(rest)) return null;
  const inner = parts.slice(1), add = sep.length && single ? sep : [...inner, ...sep];
  // "3x95+2x50": nötr ve koruma iletkeni ayrı ayrı küçüktür (16 mm² ve altında ikinci grup kumanda damarı olabilir)
  const extras = add.length === 1 && add[0].n === 2 && S > 16 && (single ? +(outer || lead)?.[1] : cores) === 3 ? [add[0].S, add[0].S] : add.map((x) => x.S);
  return { cores: single && outer ? +outer[1] : set ? +lead[1] : cores, S, extras, Spe: extras.length ? extras[extras.length - 1] : null, n, single, parts, sep, mat: materialOf(s), at: [i0, at1], end };
}
/** Çift bükümlü kablo ("4x2x0,8") → {pairs, n: damar sayısı, S, at} | null */
export function parsePairs(cable) {
  const m = NOT_CABLE.test(String(cable ?? '')) ? null : PAIR.exec(String(cable ?? '')), i = m ? m.index + m[0].length : 0;
  return m && +m[2] > 0 && num(m[3]) > 0 ? { pairs: +m[2], n: 2 * m[2], S: num(m[3]), at: [i - m[1].length, i] } : null;
}
/** Kablodaki toplam damar (azaltılmış ve eş merkezli iletken içinde; tek damar takımında tek damarların sayısı) | null */
export function coreCount(cable) {
  const p = parseCableText(cable);
  return p ? [...(p.single ? [{ n: p.cores }] : p.parts), ...p.sep].reduce((s, x) => s + x.n, 0) : parsePairs(cable)?.n ?? null;
}

/** Addan paralel sayısını atar: "2x(5x120)", "2x NYY 5x120", "NYY 2x5x120", "NYY 5x120 (2 paralel)" → tek kablo; tek damar takımı ("4x(1x240)", "3x NYA 1x240") kalır */
export function stripParallel(cable) {
  let s = String(cable ?? '').replace(PARALLEL, '').trimEnd();
  if (!(parseCableText(s)?.single && !/\d\s*[xX×*хХ]\s*\(?\s*1\s*[xX×*хХ]/.test(s))) s = s.replace(/^\s*(?!2X[SFRBCLHW()]*2?Y(?!\p{L}))\d+\s*[xX×*хХ]\s*(?=\p{L})/u, '');
  return s.replace(/(^|\s)\d+\s*[xX×*хХ]\s*(?=(?:[345]|\d+\s*[xX×*хХ]\s*[([]?\s*1)\s*[xX×*хХ]\s*\d)/, '$1')
    .replace(/(?:\d+\s*[xX×*хХ]\s*|(?<![\p{L}\d.,/-])\d{1,2})(?:\((?!\s*1\s*[xX×*хХ])((?:[^()]|\([^()]*\))*)\)|\[(?!\s*1\s*[xX×*хХ])([^[\]]*)\])/u, (m, a, b) => a ?? b)
    .replace(/[([]([^()[\]]*)[)\]]\s*[xX×*хХ]\s*\d{1,2}\s*$/, '$1'); // "(4x120)x2"
}

/** Nötr kesiti: SN alanı; yoksa kablo adında ayrıca yazılan nötr ("3x25+16+25"); o da yoksa faz kesiti */
export function neutralS(c) {
  const S = +c?.S > 0 ? +c.S : null, p = +c?.SN > 0 || c?.busway ? null : parseCableText(c?.cable);
  return +c?.SN > 0 ? +c.SN : S && p && p.extras.length === 2 && p.S === S ? Math.min(p.extras[0], S) : S;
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
  const ad = String(cable);
  // ayrı çekilen tek damarlar ("+1x120") kendi yerinde yenilenir: sonuncu koruma iletkeni, ikiden ilki nötr
  let s = ad;
  for (let i = p.sep.length - 1; i >= 0; i--) {
    const x = p.sep[i], pe = i === p.sep.length - 1, v = Math.min(S, pe && Spe > 0 ? Spe : !pe && SN > 0 ? SN : x.S >= p.S ? S : reducedPe(S));
    s = s.slice(0, x.at[0]) + nstr(v) + s.slice(x.at[1]);
  }
  if (p.single) return s.slice(0, p.at[0]) + `1x${nstr(S)}` + s.slice(p.at[1]);
  if (p.sep.length) { // koruma iletkeni ayrı: damar sayısı kalır, kablonun kendi eki nötrdür
    const in2 = p.parts.slice(1).map((x) => `${x.conc ? '/' : '+'}${x.n > 1 ? `${x.n}x` : ''}${nstr(Math.min(S, SN > 0 ? SN : x.S >= p.S ? S : reducedPe(S)))}`).join('');
    return s.slice(0, p.at[0]) + `${three === true && p.cores + p.parts.length - 1 < 3 ? 4 : three === false && p.cores > 2 ? 2 : p.cores}${/[gG]/.test(ad.slice(...p.at)) ? 'G' : 'x'}${nstr(S)}${three === false ? '' : in2}` + s.slice(p.at[1]);
  }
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
export function sameCable(a, b) {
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

/** Hattın kısa adı (eksiz): bara kanalında tip adı, atamadan önceki kablo adı değil */
export const lineLabel = (c) => (c?.busway ? String(c.busway.name || c.busway.type || '—') : c?.cable || '');
/** Çizim ve raporda gösterilen ad: bara kanalında tip adı (eski kablo adı değil); kabloda hesaptaki paralel sayısı adda yazmıyorsa eklenir (tr: çıktı çevirmeni) */
export function cableShown(c, tr) {
  if (c?.busway) return String(c.busway.name || c.busway.type || tr('bara kanalı'));
  const n = Math.max(1, Math.round(+c?.n || 1)), s = c?.cable;
  if (!s || n < 2 || parseCableText(s)?.n > 1 || PARALLEL.test(s)) return s;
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
/** Yazılan addan kesit alınamadı mı (sayı içeren ama anlaşılmayan ad ya da standart dışı kesit): hesap eski S ile sürer, kullanıcıya söylenir */
export const cableUnread = (c) => { const p = parseCableText(c?.cable); return !c?.busway && /\d/.test(c?.cable ?? '') && !(p && STD.includes(p.S)); };
function readCableText(c, old) {
  const done = [];
  const set = (k, v) => { if ((c[k] ?? null) !== v) { c[k] = v; done.push(k); } };
  const mat = materialOf(c.cable);
  if (mat && mat !== (c.mat || 'Cu')) set('mat', mat);
  const p = parseCableText(c.cable);
  if (!p || !STD.includes(p.S)) return done;
  set('S', p.S);
  if (p.Spe != null) set('Spe', p.Spe); else if (+c.Spe > 0) { delete c.Spe; done.push('Spe'); }
  if (p.extras.length === 2 && p.extras[0] < p.S) set('SN', p.extras[0]); else if (+c.SN > 0) { delete c.SN; done.push('SN'); }
  if (p.n > 1) set('n', p.n); else if (+c.n > 1 && parseCableText(old)?.n > 1) { delete c.n; done.push('n'); } // eski ad da taşımıyorsa elle girilmiş n korunur
  return done;
}
