// Kablo adı metni ("NYY 3x95+50", "N2XH 5G16", "2x(4x120)", "NAYY 4x150") ↔ hesapta kullanılan alanlar (S, Spe, n, mat).
// Saf mantık, DOM yok. Pano cetvelinde kablo adı serbest metindir; hesap S / Spe / n / mat alanlarından yapılır. İkisi
// ayrışırsa tek hat, metraj ve rapor hesaplanandan başka bir kablo gösterir — bu dosya uyuşmazlığı bulur ve giderir.
// Belge: docs/features/pano-tutarlilik.md

const num = (s) => parseFloat(String(s).replace(',', '.'));
const nstr = (v) => String(+v).replace('.', ',');
const N = '\\d+(?:[.,]\\d+)?';
// damar grubu: tip kodundaki "N2X2Y" gibi parçalar atlanır (önünde boşluk / parantez / satır başı aranır)
const GROUP = new RegExp(`(^|[\\s(])(\\d+)\\s*([xXgG×*])\\s*(${N})(?!\\s*[xX×*]\\s*\\d)((?:\\s*[+/]\\s*(?:\\d+\\s*[xXgG×*]\\s*)?${N})*)(?![\\d.,]*\\s*[kK]?[vV]\\b)`);
const PAIR = new RegExp(`(^|[\\s(])\\d+\\s*[xX×*]\\s*2\\s*[xX×*]\\s*${N}`);
// " ({n} paralel)" ekinin arayüz dillerindeki karşılıkları; "(2 damar)" gibi başka parantezler paralel sayısı değildir
const PARALLEL = /[(（]\s*(\d+)\s*[^\d()（）]*(?:paral|równole|паралл|並列|并联|並聯|병렬|التوازي)[^()（）]*[)）]\s*$/iu;

/** Kablo adından iletken malzemesi: 'Al' | 'Cu' | null (bilinmiyor) */
export function materialOf(cable) {
  const s = String(cable ?? '').trim();
  if (/^(NA(?!H)[2YXK]|NFA|YAV|YAX|A2X|AL[ -])/i.test(s) || /\bAL\b|al[uü]min/i.test(s)) return 'Al';
  if (/^(NYM|NYY|NYC|N2X|NHXMH|H0[1357]|YVV|YMVK|YXV|NYA|NYAF)/i.test(s) || /\bCU\b|bak[ıi]r/i.test(s)) return 'Cu';
  return null;
}

/**
 * @returns {{cores, S, extras: number[], Spe: number|null, n: number, single: boolean, mat: 'Al'|'Cu'|null, at: [number, number]}|null}
 *   cores: ana grubun damar sayısı; Spe: azaltılmış son damar ("+50", "/16"); n: paralel kablo sayısı ("2x(…)", "(2 paralel)")
 *   single: tek damarlı kablo ya da takım ("4x(1x240)"); at: damar grubunun metindeki yeri. Çift bükümlü / kesitsiz metinde null.
 */
export function parseCableText(cable) {
  const s = String(cable ?? '');
  if (!s.trim() || PAIR.test(s)) return null;
  const m = GROUP.exec(s);
  if (!m) return null;
  const cores = +m[2], S = num(m[4]);
  if (!(cores >= 1 && cores <= 61) || !(S > 0)) return null;
  const extras = [...(m[5] || '').matchAll(new RegExp(`[+/]\\s*(?:\\d+\\s*[xXgG×*]\\s*)?(${N})`, 'g'))].map((x) => num(x[1]));
  const i0 = m.index + m[1].length, i1 = m.index + m[0].length;
  const outer = /(\d+)\s*[xX×*]\s*\(\s*$/.exec(s.slice(0, i0));
  const par = PARALLEL.exec(s.slice(i1)), lead = /^\s*(\d+)\s*[xX×*]\s*(?=\p{L})/u.exec(s.slice(0, i0));
  const single = cores === 1; // tek damarlı takım: "4x(1x240)", "NYAF 1x240"
  const outer2 = single && outer ? /(\d+)\s*[xX×*]\s*\(\s*$/.exec(s.slice(0, i0 - outer[0].length)) : null;
  const n = outer && !single ? +outer[1] : outer2 ? +outer2[1] : par ? +par[1] : lead ? +lead[1] : 1;
  return { cores: single && outer ? +outer[1] : cores, S, extras, Spe: extras.length ? extras[extras.length - 1] : null, n, single, mat: materialOf(s), at: [i0, i1] };
}

/** Azaltılmış koruma iletkeni için en küçük kesit (IEC 60364-5-54 Tablo 54.2): S ≤ 16 → S, ≤ 35 → 16, üstü S/2 (üst standart kesit) */
const STD = [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240, 300, 400, 500, 630];
export const reducedPe = (S) => (S <= 16 ? S : S <= 35 ? 16 : STD.find((x) => x >= S / 2 - 1e-9) ?? S);

/**
 * Kablo adındaki kesiti S yapar; damar sayısı ve tip kodu korunur, azaltılmış damar (varsa) Spe'ye / Tablo 54.2'ye göre yenilenir.
 * three verilirse damar sayısı devre fazına uymuyorsa düzeltilir (3 faz → en az 4, tek faz → en çok 3 damar).
 * @returns {string|null} metinde damar grubu yoksa null
 */
export function withSection(cable, { S, Spe = null, three = null }) {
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
  const sep = /[gG]/.test(s.slice(...p.at)) ? 'G' : 'x';
  return s.slice(0, p.at[0]) + `${cores}${sep}${nstr(S)}${ext}` + s.slice(p.at[1]);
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
  const done = [];
  const set = (k, v) => { if ((c[k] ?? null) !== v) { c[k] = v; done.push(k); } };
  const mat = materialOf(c.cable);
  if (mat && mat !== (c.mat || 'Cu')) set('mat', mat);
  const p = parseCableText(c.cable);
  if (!p || !STD.includes(p.S)) return done;
  set('S', p.S);
  if (p.Spe != null) set('Spe', p.Spe); else if (+c.Spe > 0) { delete c.Spe; done.push('Spe'); }
  if (p.n > 1) set('n', p.n); else if (+c.n > 1 && parseCableText(old)?.n > 1) { delete c.n; done.push('n'); } // eski ad da taşımıyorsa elle girilmiş n korunur
  return done;
}
