// Arazi dosyası okuma: nokta dosyası (NCN / XYZ / CSV / TXT) ve LandXML yüzeyi. Saf, DOM'suz. Belge: docs/features/pvterrain.md
//
// Eksen adı kuralı (her dönüş alanında, `map` dahil): x = SAĞA (doğu), y = YUKARI (kuzey). Haritacı dilinde bunun tersi
// yazılır (Y sağa, X yukarı); pencere yalnız "Sağa (Y)" ve "Yukarı (X)" yazar.
// Dönen koordinatlar METREDİR (dosya birimi `k` ile çarpılır). Kotu olmayan nokta z = null'dur, 0 değildir.
// Okunamayan hiçbir satır sessizce atlanmaz: satır numarası ve nedeniyle `bad` listesindedir.
import { t } from '../i18n.js';
import { parseXml } from '../catalog-import.js';
import { grouped, groupedWhy, groupedValue, commaWins, decimalJudge } from './numgroup.js';

/** Dosya baytları → metin: UTF-16 (BOM'lu), UTF-8 (kesin), olmazsa windows-1254 (main.js decodeText kuralı) */
export function decodeTerrainText(buffer) {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder('utf-16le').decode(u8);
  if (u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder('utf-16be').decode(u8);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { return new TextDecoder('windows-1254').decode(u8); }
}

// ---------------------------------------------------------------- nokta dosyası

const linesOf = (text) => String(text ?? '').replace(/^\uFEFF/, '').replace(/\x1A/g, '').split(/\r\n|\r|\n/); // \x1A: DOS dosya sonu
/** Sayı kuralı importPoints ile aynıdır: ondalık ',' ya da '.', binlik ayraç yok. Sayı değilse null */
const num = (s) => { const q = s.replace(',', '.'); return /^[-+]?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(q) && Number.isFinite(+q) ? +q : null; };
const near = (s) => num(s) ?? groupedValue(s); // sütun bulmada binlik ayraçlı sayı da sayıdır; satırı okurken reddedilir
const numCount = (r) => r.reduce((n, c) => n + (near(c) != null), 0);
const isInt = (s) => /^\d+$/.test(s);

function cellsOf(line, sep) {
  const s = line.trim();
  if (sep === ' ') return s ? s.split(/\s+/) : [];
  if (!s.includes('"')) return line.split(sep).map((c) => c.trim());
  const out = []; let i = 0; // tırnaklı alan: yalnız hücrenin başındaki tırnak sayılır
  for (;;) {
    while (line[i] === ' ') i++;
    let c = '';
    if (line[i] === '"') {
      for (i++; i < line.length; i++) { if (line[i] !== '"') c += line[i]; else if (line[i + 1] === '"') { c += '"'; i++; } else { i++; break; } }
    }
    let e = line.indexOf(sep, i); if (e < 0) e = line.length;
    out.push((c + line.slice(i, e)).trim());
    if (e >= line.length) return out;
    i = e + 1;
  }
}

/** Ayraç: ';' ya da sekme > boşluk > virgül. Hem boşluk hem virgül varsa satırı daha çok sayıya bölen seçilir ("1,482000.1,4420000.2,951.2,yol kenarı" virgüldür) */
function sepOf(lines) {
  let n = 0, semi = 0, tab = 0, comma = 0, space = 0;
  for (const l of lines) {
    if (!/\d/.test(l)) continue;
    const s = l.trim(); n++;
    if (s.includes(';')) semi++; else if (s.includes('\t')) tab++;
    else if (/\s/.test(s) && !commaWins(cellsOf(s, ' '), cellsOf(s, ','), numCount)) space++; else comma++;
  }
  if (semi + tab > n / 2) return semi >= tab ? ';' : '\t';
  return space >= comma && space > 0 ? ' ' : ',';
}

const EAST = [100000, 900000], NORTH = [3900000, 4700000];
/** TM sağa değerinin dilim öneki: 482000 → 0, 39482000 → 39; TM değilse −1 */
function eastZone(v) {
  const z = v >= 1e7 && v < 1e8 ? Math.floor(v / 1e6) : v < 1e6 ? 0 : -1, r = z > 0 ? v - z * 1e6 : v;
  return z >= 0 && r >= EAST[0] && r <= EAST[1] ? z : -1;
}
const isNorth = (v) => v >= NORTH[0] && v <= NORTH[1];

const foldTr = (s) => s.replace(/[İI]/g, 'i').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i').replace(/[^a-z]+/g, ' ').trim();
const TITLES = [
  ['x', /^(y )?(saga?|dogu|east|easting|e)( y)?( m)?$/], ['y', /^(x )?(yukari|kuzey|north|northing|n)( x)?( m)?$/],
  ['z', /^(z|kot|kotu|h|yukseklik|rakim|elev|elevation|height)( z)?( m)?$/],
  ['no', /^(no|nokta|nokta (no|adi)|ad|adi|id|point|pt|name|number)$/], ['desc', /^(aciklama|kod|kodu|code|desc|description|tur|turu|not|cins|cinsi)$/],
];

/** Aynı iki sütunda kimi satır sağa–yukarı, kimi yukarı–sağa ise çoğunluğun sırası [x, y]; değilse null */
function mixedOrder(data, coord) {
  coord = coord.filter((s) => s.east && s.north);
  for (let i = 0; i < coord.length; i++) for (let j = i + 1; j < coord.length; j++) {
    const a = coord[i].c, b = coord[j].c;
    let en = 0, ne = 0;
    for (const r of data) { const p = near(r[a] ?? ''), q = near(r[b] ?? ''); if (p == null || q == null) continue; if (eastZone(p) >= 0 && isNorth(q)) en++; else if (isNorth(p) && eastZone(q) >= 0) ne++; }
    if (en && ne && en + ne >= 0.95 * data.length) return en >= ne ? [a, b] : [b, a];
  }
  return null;
}

/**
 * Dosyanın ayracını ve sütun sırasını tahmin eder. Tahmindir: sıra dosyada yazılı değildir, kullanıcı onaylar.
 * @returns {{sep: string, cols: number, header: boolean, sample: string[][], map: {no?: number, y?: number, x?: number, z?: number, desc?: number}, sure: boolean, why: string}}
 *   map: sütun numaraları (0'dan); x = sağa, y = yukarı. why: "Tahmin: {neden}." içine giren metin (noktasız)
 */
export function sniffPoints(text) {
  const all = linesOf(text).filter((l) => l.trim()), lines = all.slice(0, 5000), sep = sepOf(lines);
  const rows = lines.map((l) => cellsOf(l, sep)), isData = (r) => numCount(r) >= 2;
  const first = rows.findIndex(isData), data = rows.filter(isData), sample = rows.slice(0, 8);
  const cols = Math.min(30, [...sample, ...data].reduce((m, r) => Math.max(m, r.length), 0));
  const out = (map, sure, why) => {
    sure = sure && !rows.some((r) => grouped(r[map.x]) || grouped(r[map.y])); // sütun belli, ama satırları alınmayacak
    return { sep, cols, header: first > 0, sample, map, sure, why: !(map.x != null && sure) && rows.some((r) => r.some(grouped)) ? groupedWhy() : why };
  };
  if (first < 0) return out({}, false, t('dosyada koordinat satırı bulunamadı'));
  const R = data.length;
  const st = Array.from({ length: cols }, (_, c) => {
    const s = { c, full: 0, num: 0, int: 0, east: 0, north: 0, uniq: false }, seen = new Set();
    for (const r of data) {
      const q = r[c]; if (!q) continue;
      s.full++; const v = near(q); if (v == null) continue;
      s.num++; if (isInt(q)) s.int++; if (eastZone(v) >= 0) s.east++; if (isNorth(v)) s.north++; seen.add(v);
    }
    s.uniq = seen.size === s.num;
    return s;
  });
  const coord = st.filter((s) => s.num >= 0.8 * R);
  const pick = (k) => { // aynı aralığa giren birden çok sütun: tam sayılı ilk sütun nokta numarasıdır
    let q = coord.filter((s) => s[k] >= 0.95 * s.num);
    if (q.length > 1) q = q.filter((s) => s.int < s.num || s.c > 0);
    if (q.length > 1 && q.some((s) => s.int < s.num)) q = q.filter((s) => s.int < s.num);
    return q;
  };
  const E = pick('east'), N = pick('north'), map = {};
  let sure = false, why, mixed;
  const head = first > 0 ? rows[first - 1] : null, title = {};
  if (head && head.length === data[0].length) head.forEach((h, c) => { const f = foldTr(h), hit = TITLES.find(([, rx]) => rx.test(f)); if (hit && title[hit[0]] == null) title[hit[0]] = c; });
  if (E.length === 1 && N.length === 1) {
    map.x = E[0].c; map.y = N[0].c; sure = true;
    why = t('{a}. sütun TM sağa değeri (100.000–900.000), {b}. sütun TM yukarı değeri (3.900.000–4.700.000) aralığında', { a: map.x + 1, b: map.y + 1 });
    if (sep === ',' && Math.abs(map.x - map.y) === 2 && !data.some((r) => r.some((c) => c.includes('.')))) return out({}, false, t('virgül hem ayraç hem ondalık işareti: dosyayı noktalı virgül ayraçla ya da ondalık noktayla yeniden kaydedin')); // 482000,123,4420000,456
    if ((title.x != null && title.x !== map.x) || (title.y != null && title.y !== map.y)) { sure = false; why = t('{why}; sütun başlıkları bununla çelişiyor', { why }); }
  } else if ((mixed = mixedOrder(data, coord))) {
    [map.x, map.y] = mixed;
    why = t('dosyada iki ayrı sütun sırası var: bazı satırlarda sağa, bazılarında yukarı değeri önce yazılmış');
  } else {
    const s0 = coord[0]?.c === 0 ? coord[0] : null;
    const idFirst = title.no === 0 || (s0 && coord.length >= 3 && s0.int === s0.num && s0.uniq);
    const q = coord.filter((s) => !(idFirst && s.c === 0));
    if (title.x != null && title.y != null) { map.x = title.x; map.y = title.y; why = t('sütun başlıklarından; koordinatlar TM aralığında değil'); }
    else if (q.length >= 2) { map.x = q[0].c; map.y = q[1].c; why = t('koordinatlar TM aralığında değil, sıra dosyadaki gibi alındı'); }
    else return out({}, false, t('sağa ve yukarı sütunları ayırt edilemedi'));
    if (sep === ',' && !data.some((r) => r.some((c) => c.includes('.')))) why = t('{why}; virgül ondalık işaretiyse sütunlar yanlış bölünmüştür', { why });
  }
  const free = (c) => c != null && c !== map.x && c !== map.y, lo = Math.min(map.x, map.y), hi = Math.max(map.x, map.y);
  if (free(title.no)) map.no = title.no; else if (free(0) && lo > 0) map.no = 0;
  const zs = st.filter((s) => free(s.c) && s.c !== map.no && s.num > 0 && s.num >= 0.5 * s.full);
  if (free(title.z)) map.z = title.z;
  else {
    const q = zs.filter((s) => s.c !== title.desc), after = q.filter((s) => s.c > hi), near = after.length ? after : q;
    const most = near.filter((s) => s.full >= 0.5 * R), pool = most.length ? most : near.slice(0, 1); // "köşe 2" gibi açıklamadaki sayı kot adayı değildir
    const z = pool.find((s) => s.int < s.num) || pool[0]; // tam sayılı sütun kod olabilir
    if (z) map.z = z.c;
    if (pool.length > 1) { sure = false; why = t('{why}; kot olabilecek {n} sütun var, {c}. sütun seçildi', { why, n: pool.length, c: z.c + 1 }); }
  }
  if (free(title.desc)) map.desc = title.desc;
  else { const d = st.find((s) => free(s.c) && s.c !== map.no && s.c !== map.z && s.c > hi && s.full > 0); if (d) map.desc = d.c; }
  return out(map, sure, why);
}

/**
 * Nokta satırlarını okur.
 * @param {{no?, x, y, z?, desc?}} map sütun numaraları (0'dan); x = sağa, y = yukarı
 * @param {{sep: string, header?: boolean, k?: number}} o header: baştaki başlık satırları sayılıp geçilir; k: metre / dosya birimi
 * @returns {{pts: {no: string, x: number, y: number, z: number|null, desc: string}[], lines: number, bad: {line: number, text: string, why: string}[], noZ: number, head: number, errors: string[], note?: string}}
 *   lines: boş olmayan satır sayısı = pts + bad + head; noZ: kotu olmayan nokta (pts içindedir, z null)
 */
export function readPoints(text, map, { sep, header = false, k = 1 } = {}) {
  const res = { pts: [], lines: 0, bad: [], noZ: 0, head: 0, errors: [] }, L = linesOf(text), M = map || {};
  if (!(k > 0) || !Number.isFinite(k)) { res.errors.push(t('Dosyadaki birim geçersiz')); return res; }
  const used = ['no', 'x', 'y', 'z', 'desc'].map((f) => M[f]).filter((c) => c != null);
  if (M.x == null || M.y == null) { res.errors.push(t('Sağa (Y) ve Yukarı (X) sütunlarını seçin')); return res; }
  if (new Set(used).size !== used.length) { res.errors.push(t('Bir sütun iki ayrı değer için seçilmiş')); return res; }
  const S = sep || sepOf(L.slice(0, 5000)), last = Math.max(...used), at = [];
  const bad = (i, why) => res.bad.push({ line: i + 1, text: L[i].trim().slice(0, 200), why });
  const cells = L.map((l) => (l.trim() ? cellsOf(l, S) : null)), koor = (c) => [c[M.x], c[M.y], M.z == null ? '' : c[M.z]];
  const J = S === ',' ? null : decimalJudge(cells.filter((c) => c && numCount(c) >= 2).map(koor), 9000 / k); // virgül ayraçlı dosyada nokta ondalıktır
  if (J?.note) res.note = J.note;
  for (let i = 0; i < L.length; i++) {
    const c = cells[i]; if (!c) continue;
    res.lines++;
    const x = num(c[M.x] ?? ''), y = num(c[M.y] ?? '');
    if (x == null || y == null) {
      if (header && !at.length && !res.bad.length && numCount(c) < 2 && !c.some(grouped)) { res.head++; continue; }
      bad(i, [c[M.x], c[M.y]].some(grouped) ? groupedWhy() : t('sağa ya da yukarı değeri okunamadı')); continue;
    }
    const why = J?.why(koor(c)); if (why) { bad(i, why); continue; }
    const zs = M.z == null ? '' : c[M.z] ?? '';
    let z = num(zs), desc = M.desc == null ? '' : S === ' ' && M.desc === last ? c.slice(M.desc).join(' ') : c[M.desc] ?? '';
    if (z == null && /\d/.test(zs) && /^[-+.,\d]/.test(zs)) { bad(i, grouped(zs) ? groupedWhy() : t('kot değeri okunamadı')); continue; }
    if (z == null && S === ' ' && M.desc === M.z + 1) desc = c.slice(M.z).join(' '); // kotsuz satır: açıklama bir sütun öne kaymış
    if (z != null && !(z * k > -1000 && z * k < 9000)) { bad(i, t('kot olanaksız (−1000 … 9000 m dışında)')); continue; }
    if (z == null) z = null; else z *= k;
    at.push(i); res.pts.push({ no: M.no == null ? '' : c[M.no] ?? '', x: x * k, y: y * k, z, desc });
  }
  // Sağa ile yukarı yer değiştirmiş satır; satırların çoğu bir TM diliminde iken ondan 100 km'den uzak satır ("P 1 482000 …": ad
  // boşluklu, ya da başka dilim) okunmuş sayılmaz. Uzaklık koşulu, aralığın sınırındaki sahayı (yukarı ≈ 4.700.000) bölmez
  const zone = (p) => (isNorth(p.y) ? eastZone(p.x) : -1), turned = (p) => isNorth(p.x) && eastZone(p.y) >= 0, cnt = new Map();
  let nTurned = 0;
  for (const p of res.pts) { const z = zone(p); if (z >= 0) cnt.set(z, (cnt.get(z) || 0) + 1); else if (turned(p)) nTurned++; }
  const top = [...cnt].sort((a, b) => b[1] - a[1])[0];
  if (top && top[1] < res.pts.length) {
    const core = res.pts.filter((p) => zone(p) === top[0]), mid = (f) => Float64Array.from(core, (p) => p[f]).sort()[core.length >> 1];
    const mx = mid('x'), my = mid('y'), most = top[1] > (res.pts.length - nTurned) / 2;
    const why = (p) => {
      if (turned(p)) return t('sağa ile yukarı değeri bu satırda yer değiştirmiş');
      const z = zone(p);
      return z !== top[0] && (most || z >= 0) && (Math.abs(p.x - mx) > 1e5 || Math.abs(p.y - my) > 1e5) ? t('koordinat öteki satırların bölgesinde değil: sütun kaymış olabilir') : null;
    };
    res.pts = res.pts.filter((p, j) => { const w = why(p); if (w) bad(at[j], w); return !w; });
    res.bad.sort((a, b) => a.line - b.line);
  }
  for (const p of res.pts) if (p.z == null) res.noZ++;
  return res;
}

// ---------------------------------------------------------------- LandXML

const UNIT_K = { meter: 1, metre: 1, millimeter: 0.001, centimeter: 0.01, kilometer: 1000, foot: 0.3048, ussurveyfoot: 1200 / 3937, inch: 0.0254, mile: 1609.344 };
const ELEV_K = { meter: 1, kilometer: 1000, feet: 0.3048, foot: 0.3048, miles: 1609.344 };
const kids = (n, name) => (n?.children || []).filter((c) => c.name === name);
const kid = (n, name) => (n?.children || []).find((c) => c.name === name) || null;
function findAll(n, name) {
  const out = [], st = [n];
  while (st.length) { const c = st.pop(); if (c.name === name) out.push(c); for (let i = c.children.length - 1; i >= 0; i--) st.push(c.children[i]); }
  return out;
}
const nums = (s) => { const q = String(s ?? '').trim(); return q ? q.split(/\s+/).map((v) => (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(v) ? +v : NaN)) : []; };
/** Yorum ve CDATA bölümleri çıkarılmış metin (etiket sayımı için) */
function bare(s) {
  let out = '', p = 0;
  for (;;) {
    const a = s.indexOf('<!', p); if (a < 0) return out + s.slice(p);
    const [end, n] = s.startsWith('<!--', a) ? ['-->', 3] : s.startsWith('<![CDATA[', a) ? [']]>', 3] : ['>', 1], b = s.indexOf(end, a + 2);
    out += s.slice(p, a); if (b < 0) return out;
    p = b + n;
  }
}

/**
 * LandXML 1.x yüzeyleri (TIN) ve noktaları. Dosyada "kuzey doğu kot" yazar; dönüşte x = doğu, y = kuzey.
 * @param {{k?: number}} o k: kullanıcının seçtiği birim (metre / dosya birimi); dosyada birim yazılıysa kullanılmaz
 * @returns {{ok: boolean, errors: string[], unit: string|null, k: number|null, surfaces: {name, pts: Float64Array, tri: Int32Array, hidden: number, k: number|null}[],
 *   points: {no: string, x: number, y: number, z: number|null, desc: string}[], notes: string[]}}
 *   Koordinatlar metredir. Birim bilinmiyorsa k null'dur ve koordinatlar dosyadaki sayılardır: birim seçilince {k} ile yeniden okunur.
 */
export function readLandXml(text, { k: userK = null } = {}) {
  const res = { ok: false, errors: [], unit: null, k: null, surfaces: [], points: [], notes: [] };
  const fail = (m) => { res.errors.push(m); res.surfaces = []; res.points = []; return res; };
  const src = String(text ?? ''), dt = src.indexOf('<!DOCTYPE');
  if (dt >= 0 && src.indexOf('<!DOCTYPE', dt + 9) >= 0) return fail(t('Bu XML bir LandXML dosyası değil')); // yinelenen DOCTYPE geçersizdir ve parseXml'i karesel yavaşlatır
  const root = parseXml(src).children[0];
  if (root?.name !== 'LandXML') return fail(t('Bu XML bir LandXML dosyası değil'));
  // parseXml hoşgörülüdür (bozuk etiketi atlar); burada eksik okunan dosya reddedilir
  const plain = bare(src);
  if (!/<\/(?:[\w.-]+:)?LandXML\s*>/.test(plain)) return fail(t('LandXML dosyası yarım: kapanış etiketi yok'));
  const broken = (tag, n, got) => t('LandXML dosyası bozuk: {n} {tag} etiketinden {got} tanesi okunabildi', { n, tag, got }), have = {};
  for (const tag of ['Surface', 'Definition', 'Pnts', 'Faces', 'PntList3D', 'P', 'F', 'CgPoint']) {
    const n = (plain.match(new RegExp(`<(?:[\\w.-]+:)?${tag}(?=[\\s/>])`, 'g')) || []).length, got = have[tag] = findAll(root, tag).length;
    if (n !== got) return fail(broken(tag, n, got));
  }
  const un = kid(root, 'Units'), U = kid(un, 'Metric') || kid(un, 'Imperial'), lu = U?.attrs.linearUnit || '';
  const fk = UNIT_K[lu.toLowerCase()];
  if (fk) { res.unit = lu; res.k = fk; } else {
    if (userK > 0 && Number.isFinite(userK)) res.k = userK;
    res.notes.push(lu ? t('Dosyadaki uzunluk birimi tanınmadı: {unit}', { unit: lu }) : t('Dosyada uzunluk birimi yazılı değil'));
  }
  const ek = ELEV_K[(U?.attrs.elevationUnit || '').toLowerCase()];
  if (fk && ek && Math.abs(ek / fk - 1) > 1e-3) res.notes.push(t('Kot birimi ({a}) uzunluk biriminden ({b}) farklı yazılmış: kotlar {b} okundu, denetleyin', { a: U.attrs.elevationUnit, b: lu }));
  const k = res.k ?? 1;
  let swapped = 0, total = 0, usedP = 0, usedF = 0;
  const seen = (e, n) => { total++; if (isNorth(e * k) && eastZone(n * k) >= 0) swapped++; };

  for (const S of findAll(root, 'Surface')) {
    const name = S.attrs.name || t('Yüzey {n}', { n: res.surfaces.length + 1 }), D = kid(S, 'Definition');
    const ids = new Map(), P = [], tri = [];
    let hidden = 0, thin = 0;
    for (const p of kids(D, 'Pnts').flatMap((q) => kids(q, 'P'))) {
      const id = (p.attrs.id ?? '').trim(), v = nums(p.text);
      usedP++;
      if (!id) return fail(t('"{name}" yüzeyinde kimliği olmayan nokta var', { name }));
      if (v.length !== 3 || !v.every(Number.isFinite)) return fail(t('"{name}" yüzeyinde {id} numaralı noktanın koordinatı okunamadı', { name, id }));
      const j = ids.get(id), q = [v[1] * k, v[0] * k, v[2] * k];
      if (j != null) { if (P[3 * j] === q[0] && P[3 * j + 1] === q[1] && P[3 * j + 2] === q[2]) continue; return fail(t('"{name}" yüzeyinde {id} nokta numarası iki kez, farklı koordinatla yazılmış', { name, id })); }
      ids.set(id, P.length / 3); P.push(...q); seen(v[1], v[0]);
    }
    const F = kids(D, 'Faces').flatMap((q) => kids(q, 'F'));
    for (const f of F) {
      const c = f.text.trim().split(/\s+/);
      usedF++;
      if (c.length !== 3) return fail(t('"{name}" yüzeyinde üç köşeli olmayan yüz var: {face}', { name, face: f.text.trim().slice(0, 60) }));
      const q = c.map((id) => ids.get(id)), miss = c.find((id) => !ids.has(id));
      if (miss != null) return fail(t('"{name}" yüzeyindeki bir yüz, dosyada olmayan {id} numaralı noktayı kullanıyor', { name, id: miss || '?' }));
      if (/^(1|true)$/i.test((f.attrs.i || '').trim())) { hidden++; continue; }
      if (q[0] === q[1] || q[1] === q[2] || q[0] === q[2]) { thin++; continue; }
      tri.push(...q);
    }
    if (thin) res.notes.push(t('"{name}": iki köşesi aynı nokta olan {n} yüz alınmadı', { name, n: thin }));
    if (tri.length) { res.surfaces.push({ name, pts: Float64Array.from(P), tri: Int32Array.from(tri), hidden, k: res.k }); continue; }
    if (hidden) { res.notes.push(t('"{name}": yüzlerin hepsi gizli ({n}), yüzey alınmadı', { name, n: hidden })); continue; }
    // üçgensiz yüzey: noktaları nokta olarak alınır
    const before = res.points.length;
    for (const [id, j] of ids) res.points.push({ no: id, x: P[3 * j], y: P[3 * j + 1], z: P[3 * j + 2], desc: '' });
    if (!ids.size) for (const l of findAll(S, 'DataPoints').flatMap((d) => kids(d, 'PntList3D'))) {
      const v = nums(l.text);
      if (v.length % 3 || !v.every(Number.isFinite)) return fail(t('"{name}" yüzeyinin nokta listesi okunamadı', { name }));
      for (let i = 0; i < v.length; i += 3) { res.points.push({ no: '', x: v[i + 1] * k, y: v[i] * k, z: v[i + 2] * k, desc: '' }); seen(v[i + 1], v[i]); }
    }
    res.notes.push(t('"{name}": üçgen yok, {n} noktası nokta olarak alındı', { name, n: res.points.length - before }));
  }
  // kapanmamış etiket ya da ikinci Definition: yerinde olmayan nokta / yüz sessizce kaybolmaz
  if (usedP !== have.P) return fail(broken('P', have.P, usedP));
  if (usedF !== have.F) return fail(broken('F', have.F, usedF));
  const nB = findAll(root, 'Breakline').length, nC = findAll(root, 'Contour').length;
  if (nB + nC) res.notes.push(t('Kaynak verideki {b} kırık hat ve {c} eşyükselti eğrisi okunmadı', { b: nB, c: nC }));
  let ref = 0, noZ = 0;
  for (const p of findAll(root, 'CgPoint')) {
    const v = nums(p.text), no = p.attrs.name || p.attrs.oID || '';
    if (!v.length && p.attrs.pntRef) { ref++; continue; }
    if (v.length < 2 || v.length > 3 || !v.every(Number.isFinite)) return fail(t('{id} numaralı noktanın koordinatı okunamadı', { id: no || '?' }));
    if (v.length === 2) noZ++;
    res.points.push({ no, x: v[1] * k, y: v[0] * k, z: v.length === 3 ? v[2] * k : null, desc: p.attrs.desc || p.attrs.code || '' }); seen(v[1], v[0]);
  }
  if (ref) res.notes.push(t('{n} nokta başka noktaya başvuruyor, okunmadı', { n: ref }));
  if (noZ) res.notes.push(t('{n} noktanın kotu yok', { n: noZ }));
  if (total && swapped > total / 2) res.notes.push(t('Koordinat sırası ters olabilir: LandXML kuzey–doğu–kot yazar, bu dosyada doğu değeri önce görünüyor'));
  if (!res.surfaces.length && !res.points.length) return fail(t('LandXML dosyasında yüzey ya da nokta yok'));
  res.ok = true;
  return res;
}

// ---------------------------------------------------------------- çizim nesneleri

const okK = (k) => { if (!(k > 0) || !Number.isFinite(k)) throw new RangeError('k > 0 (metre / birim)'); return k; };

/**
 * Noktalar → POINT (+ TEXT nokta numarası ve açıklaması). Kotu olmayan nokta çizilmez.
 * @param {{k: number, layer: string, labels?: boolean, h?: number}} o k: metre / çizim birimi; h: yazı boyu, çizim birimi (varsayılan 1 m)
 */
export function pointEntities(pts, { k, layer = 'ARAZI-NOKTA', labels = false, h = null }) {
  okK(k);
  const H = h > 0 ? h : 1 / k, P = [], T = [];
  for (const p of pts) {
    if (p.z == null || !Number.isFinite(p.z)) continue;
    const x = p.x / k, y = p.y / k, s = labels ? [p.no, p.desc].filter(Boolean).join(' ') : '';
    P.push({ type: 'POINT', layer, colorIndex: 256, position: { x, y, z: p.z / k } });
    if (s) T.push({ type: 'TEXT', layer: `${layer}-NO`, colorIndex: 256, text: s, startPoint: { x: x + H * 0.5, y: y + H * 0.3 }, endPoint: { x: 0, y: 0 }, textHeight: H, rotation: 0, xScale: 1 });
  }
  return [...P, ...T];
}

/** LandXML yüzeyi → 3DFACE (corner4 = corner3). k: metre / çizim birimi. Dosya birimi bilinmeyen yüzey çizilmez (hata) */
export function faceEntities(surface, { k, layer = 'ARAZI-YUZEY' }) {
  okK(k);
  if (surface.k === null) throw new RangeError(t('Dosyada uzunluk birimi yazılı değil'));
  const { pts, tri } = surface, c = (i) => ({ x: pts[3 * i] / k, y: pts[3 * i + 1] / k, z: pts[3 * i + 2] / k }), out = [];
  for (let i = 0; i < tri.length; i += 3) out.push({ type: '3DFACE', layer, colorIndex: 256, corner1: c(tri[i]), corner2: c(tri[i + 1]), corner3: c(tri[i + 2]), corner4: c(tri[i + 2]) });
  return out;
}
