// Kablo tanımları, damarlar ve bağlantıların damarlara atanması — saf mantık, DOM yok.
// Arayüz: src/ext/schemnet.js (KABLO) · Ağ: src/schemnet.js · Belge: docs/features/schemnet.md
//
// Model (SIMARIS/EPLAN araştırması §3.1 E8, §4.4 Cable):
//   Kablo tanımı = şemadaki bir INSERT (VC_KABLO sembolü ya da KABLOTIP öznitelikli herhangi bir blok); öznitelikleri DWG/DXF
//   ile taşınır: DT (-W1), KABLOTIP ("H05VV-F 5G1,5"), KATALOG (katalog kimliği, src/catalog.js), UZUNLUK (m), KAYNAK /
//   HEDEF (elle; boşsa bağlı uçlardan türetilir), EKRAN (1: ekranlı), DAMARLAR (elle damar listesi: "1,2,3,GNYE" ya da
//   "BN,BK,GY,BU,GNYE"). Kablo kimliği INSERT'in kalıcı UID'sidir (src/uid.js); tel → damar ataması telin _wire.cable
//   (kablo UID'si) ve _wire.core (damar kimliği) alanlarıdır.
//   Damar renkleri: HD 308 S2 renk dizileri (veri olarak; "G" = yeşil-sarılı, "x" = yeşil-sarısız; 5'ten çok damarda
//   numaralı siyah damarlar). Tip metni ayrıştırılamazsa ve katalog kaydı yoksa damar listesi boştur (bulgu verilir).
import { insXY } from './ocs.js';
import { schemSpaces, makeLocator, locAddress, wireFlipped, normColor, potKey, COLORS } from './schemnet.js';
import { getTag, DT_TAG, productLevels, ownStructure } from './devtag.js';
import { sheetStructure } from './projstruct.js';
import { inherit, formatRefdes, natural } from './refdes.js';
import { t, tOut, tnOut, parseNum } from './i18n.js';
import { leadNum } from './leadnum.js';
import { parseCableText } from './cabletext.js';
import { unitFactor, unitKey } from './prices.js';

export const CABLE_BLOCK = 'VC_KABLO';
export const CABLE_LAYER = 'E-KUMANDA';
export const TYPE_TAG = 'KABLOTIP';
export const CAT_TAG = 'KATALOG';
export const LEN_TAG = 'UZUNLUK';
export const FROM_TAG = 'KAYNAK';
export const TO_TAG = 'HEDEF';
export const SHIELD_TAG = 'EKRAN';
export const CORES_TAG = 'DAMARLAR';
/** Damar rolü adları; t parametresi çeviricidir (ROLES: arayüz, rolesOut: damar planı raporu — belgenin çıktı dili) */
const rolesIn = (t) => ({ L: t('Faz'), N: t('Nötr'), PE: t('Koruma (PE)'), SH: t('Ekran'), '': t('Sinyal / kumanda') });
export const ROLES = rolesIn(t);
export const rolesOut = () => rolesIn(tOut);

/** HD 308 S2 renk dizileri (damar sayısı → renkler) */
export const SEQ_PE = { 1: ['GNYE'], 3: ['GNYE', 'BU', 'BN'], 4: ['GNYE', 'BN', 'BK', 'GY'], 5: ['GNYE', 'BU', 'BN', 'BK', 'GY'] };
export const SEQ_NOPE = { 1: ['BK'], 2: ['BU', 'BN'], 3: ['BN', 'BK', 'GY'], 4: ['BU', 'BN', 'BK', 'GY'], 5: ['BU', 'BN', 'BK', 'GY', 'BK'] };

const num = (s) => { const v = leadNum(s, { start: true }); return Number.isFinite(v) ? v : null; };
/**
 * Kablo uzunluğu metni → metre. Metnin tümü okunur ("1.234,5", "1,234.5", "12,5 m", "1,2 km"); boş → null; geçersiz, eksi ya da
 * iki anlamlı (tek ayırıcı + üç hane: "1,234" 1234 de 1,234 de olabilir) → NaN. Sonuç arayüz diline bağlı değildir.
 */
export function parseLength(v) {
  if (typeof v === 'number') return v >= 0 && Number.isFinite(v) ? v : NaN;
  const s = String(v ?? '').trim();
  if (!s) return null;
  const m = /^([^a-zçğıöşü]*(?:\de[+-]?\d+)?)\s*([a-zçğıöşü.]*)$/i.exec(s), raw = m?.[1].trim(), num1 = raw?.replace(/\s/g, '');
  if (!m || /^\+?[1-9]\d{0,2}[.,]\d{3}$/.test(num1)) return NaN;
  if (/[\s'_]/.test(raw) && !/^\+?\d{1,3}(?:[\s'_]\d{3})+(?:[.,]\d*)?$/.test(raw)) return NaN; // boşluk yalnız binlik ayırıcıdır: "12 5" 125 değildir
  const u = !m[2] ? { factor: 1, ok: true } : ['cm', 'mm'].includes(unitKey(m[2])) ? { ok: false } : unitFactor(m[2], 'm'); // "10 mm" boy değil kesit / çap olabilir
  const n = parseNum(num1, { lang: 'tr' });
  return u.ok && n >= 0 && Number.isFinite(n) ? +(n * u.factor).toFixed(6) : NaN;
}
/** Metre → UZUNLUK özniteliği metni; "1.234" iki anlamlı okunacağından "1.2340" yazılır */
export const lengthText = (n) => { const s = String(n); return /^[1-9]\d{0,2}\.\d{3}$/.test(s) ? `${s}0` : s; };
/** Elle girilen uzunluk: null (boş) ya da metre; okunamıyorsa kabul edilen yazımı söyleyen hata */
export function lengthInput(v) {
  const n = parseLength(v);
  if (Number.isNaN(n)) throw new Error(t('Kablo uzunluğu okunamadı ya da iki anlamlı: "{text}". Metre olarak, binlik ayırıcı kullanmadan yazın (ör. 1234,5 ya da 12,5).', { text: String(v).trim() }));
  return n;
}
const yes = (s) => /^(1|E|EVET|Y|YES|TRUE|VAR)$/i.test(String(s ?? '').trim());

/**
 * Kablo tipi metni → {n, cs, pe, shield, pairs, parts?} ya da null. "NYY-J 5x2,5" (5 damar, J = yeşil-sarılı), "H05VV-F 3G1,5",
 * "LiYCY 7x0,75" (ekranlı), "2x2x0,5" (çift bükümlü: 4 damar), "NYY-J 3x2,5 + 2x1,5" (bileşik: 5 damar, kesit ana grubun;
 * parts = [{n, cs}] grupları).
 */
export function parseCableType(s) {
  const t = String(s ?? '').replace(/[×хХ]/g, 'x');
  if (!t.trim()) return null;
  let m = /(\d+)\s*[xX*]\s*2\s*[xX*]\s*(\d+(?:[.,]\d+)?)/.exec(t);
  let n, cs, pe, pairs = 0, parts = null;
  const p = parseCableText(t);
  if (m) { pairs = +m[1]; n = pairs * 2; cs = num(m[2]); pe = false; }
  else if (p) {
    const g = [...(p.single ? [{ n: p.cores, S: p.S }] : p.parts.filter((x) => !x.conc)), ...p.sep]; // eş merkezli iletken ("3x95/50") damar sayılmaz
    n = g.reduce((a, x) => a + x.n, 0); cs = p.S; pe = /g/i.test(t.slice(...p.at)) || /-J[ZB]?\b/i.test(t);
    if (g.length > 1) parts = g.map((x) => ({ n: x.n, cs: x.S }));
  } else {
    // her grupta son eşleşme (tip kodundaki "N2X2Y" gibi parçalar atlanır); bileşik tip ("NYY-J 3x2,5 + 2x1,5", "4x35+1x16"):
    // '+' ile ayrılan grupların damarları toplanır, kesit ilk (ana) grubun
    const groups = t.split('+').map((x) => [...x.matchAll(/(\d+)\s*([GgXx*])\s*(\d+(?:[.,]\d+)?)/g)].pop()).filter(Boolean);
    if (!groups.length) return null;
    m = groups[0];
    n = groups.reduce((a, g) => a + +g[1], 0); cs = num(m[3]); pe = groups.some((g) => /g/i.test(g[2]));
    if (groups.length > 1) parts = groups.map((g) => ({ n: +g[1], cs: num(g[3]) }));
    // "-J" / "-JZ" eki: yeşil-sarı damarlı (VDE tip kodu alışkanlığı); "-O": yeşil-sarısız
    if (!pe && /-J[ZB]?\b/i.test(t)) pe = true;
  }
  if (!(n >= 1 && n <= 200)) return null;
  // ekran: tip kodunda "CY" / "CH" (örgülü ekran), "(St)", "-C", ya da açıkça EKRAN / SHIELD / SCREEN
  const shield = /(C[YH]\b|CY|EKRAN|SHIELD|SCREEN|\(ST\)|\bST\b|-C\b)/i.test(t);
  return parts ? { n, cs, pe, shield, pairs, parts } : { n, cs, pe, shield, pairs };
}

/** Varsayılan damarlar: [{id, color, cs, role, no}] */
export function defaultCores({ n, cs = null, pe = false, shield = false }) {
  const out = [];
  const seq = pe ? SEQ_PE[n] : SEQ_NOPE[n];
  if (seq) {
    const seen = new Map();
    seq.forEach((c, i) => {
      const k = (seen.get(c) || 0) + 1; seen.set(c, k);
      out.push({ id: k > 1 ? `${c}${k}` : c, color: c, cs, role: c === 'GNYE' ? 'PE' : c === 'BU' ? 'N' : 'L', no: i + 1 });
    });
  } else {
    const m = pe ? n - 1 : n;
    for (let i = 1; i <= m; i++) out.push({ id: String(i), color: 'BK', cs, role: '', no: i });
    if (pe) out.push({ id: 'GNYE', color: 'GNYE', cs, role: 'PE', no: n });
  }
  if (shield) out.push({ id: 'SH', color: '', cs: null, role: 'SH', no: out.length + 1 });
  return out;
}
/** Elle damar listesi ("1,2,3,GNYE" / "BN BK GY BU GNYE") → damarlar */
export function parseCoreList(s, cs = null) {
  const items = String(s ?? '').split(/[\s,;/]+/).map((x) => x.trim()).filter(Boolean).slice(0, 200);
  const seen = new Map();
  return items.map((it, i) => {
    const c = normColor(it);
    const isColor = !!COLORS[c];
    const base = isColor ? c : it.toUpperCase() === 'SH' ? 'SH' : it;
    const k = (seen.get(base) || 0) + 1; seen.set(base, k);
    const role = base === 'SH' ? 'SH' : c === 'GNYE' ? 'PE' : c === 'BU' ? 'N' : isColor ? 'L' : '';
    return { id: k > 1 ? `${base}${k}` : base, color: isColor ? c : base === 'SH' ? '' : 'BK', cs, role, no: i + 1 };
  });
}
/** Damar listesinin kısa metni: "5G1,5" */
export function coresText(spec) {
  if (!spec) return '';
  const cs = spec.cs != null ? String(+spec.cs).replace('.', ',') : '?';
  if (spec.parts?.length > 1) return spec.parts.map((p) => `${p.n}x${p.cs != null ? String(+p.cs).replace('.', ',') : '?'}`).join('+');
  return spec.pairs ? `${spec.pairs}x2x${cs}` : `${spec.n}${spec.pe ? 'G' : 'x'}${cs}`;
}

// ---------------------------------------------------------------- toplama

/** Kablo tanımı mı (VC_KABLO ya da KABLOTIP öznitelikli INSERT) */
export const isCableDef = (e) => e?.type === 'INSERT' && (e.name === CABLE_BLOCK || getTag(e, TYPE_TAG) != null);

/**
 * Projedeki kablo tanımları.
 * @param {object} doc model belgesi
 * @param {{lookup?: (id) => katalog kaydı | null}} opt  lookup: KATALOG özniteliği için katalog (src/ext/catalog.js lookup)
 * @returns {object[]} {uid, key, dt, full, e, doc, id, sheet, type, partId, length, from, to, shield, spec, cores, page, cell, address}
 */
export function collectCables(doc, opt = {}) {
  const data = doc?.vcRefdes || null;
  const locate = makeLocator(doc, data);
  const out = [];
  for (const sp of schemSpaces(doc)) {
    for (const id of sp.doc.order || []) {
      const e = sp.doc.items.get(id)?.e;
      if (!isCableDef(e)) continue;
      const loc = locate(sp, ...insXY(e));
      const dt = (getTag(e, DT_TAG) || '').trim();
      const prod = productLevels(dt);
      const struct = inherit(loc.page ? sheetStructure(loc.page.meta) : null, ownStructure(e));
      const full = prod ? formatRefdes({ aspects: { ...struct.aspects, '-': prod } }, { order: data?.order }) : '';
      let type = (getTag(e, TYPE_TAG) || '').trim();
      const partId = (getTag(e, CAT_TAG) || '').trim();
      let spec = parseCableType(type);
      let rec = null;
      if (partId && opt.lookup) { try { rec = opt.lookup(partId); } catch { rec = null; } }
      if (rec?.kind === 'CABLE') {
        const el = rec.electrical || {};
        if (!spec && el.S_mm2 > 0) {
          const n = el.cores?.[0] || null;
          if (n) spec = { n, cs: el.S_mm2, pe: n >= 3, shield: false, pairs: 0 };
        }
        if (!type) type = [rec.series || rec.partNo || rec.description || partId, spec ? coresText(spec) : ''].filter(Boolean).join(' ');
      }
      const shield = yes(getTag(e, SHIELD_TAG)) || !!spec?.shield;
      const manual = (getTag(e, CORES_TAG) || '').trim();
      const cores = manual ? parseCoreList(manual, spec?.cs ?? null) : spec ? defaultCores({ ...spec, shield }) : [];
      if (manual && shield && !cores.some((c) => c.role === 'SH')) cores.push({ id: 'SH', color: '', cs: null, role: 'SH', no: cores.length + 1 });
      const len = parseLength(getTag(e, LEN_TAG));
      out.push({
        uid: e.uid || null, key: full || dt || `#${e.uid || `${sp.sheet}#${id}`}`, dt, full, e, doc: sp.doc, id, sheet: sp.sheet, type, partId, rec,
        length: Number.isNaN(len) ? null : len, badLength: Number.isNaN(len) ? String(getTag(e, LEN_TAG)).trim() : '', from: (getTag(e, FROM_TAG) || '').trim(), to: (getTag(e, TO_TAG) || '').trim(), shield, spec, cores,
        page: loc.page, cell: loc.cell, pt: loc.pt, loc,
      });
    }
  }
  return out.sort((a, b) => natural(a.key, b.key));
}

/** Kablo dizini: uid / tam tanım / DT → kablo */
export function cableIndex(cables) {
  const byUid = new Map(), byKey = new Map();
  for (const c of cables) {
    if (c.uid) byUid.set(c.uid, c);
    for (const k of [c.full, c.dt, c.key]) if (k && !byKey.has(potKey(k))) byKey.set(potKey(k), c);
  }
  return { byUid, byKey, resolve: (r) => (r ? byUid.get(r) || byKey.get(potKey(r)) || null : null) };
}

/**
 * Tellerin damar kullanımı.
 * @returns {Map<cable, {cable, cores: Map<coreId, wire[]>, unknown: wire[], wires: wire[]}>} + .orphans (kablosu bulunamayan teller)
 */
export function cableUsage(sn, cables) {
  const idx = cableIndex(cables);
  const out = new Map(cables.map((c) => [c, { cable: c, cores: new Map(), unknown: [], wires: [] }]));
  out.orphans = [];
  for (const w of sn.wires) {
    const r = w.data?.cable;
    if (!r) continue;
    const c = idx.resolve(r);
    if (!c) { out.orphans.push(w); continue; }
    const u = out.get(c);
    u.wires.push(w);
    const core = String(w.data.core ?? '').trim();
    const co = c.cores.find((x) => x.id === core) || c.cores.find((x) => potKey(x.id) === potKey(core));
    if (!co) { u.unknown.push(w); continue; }
    if (!u.cores.has(co.id)) u.cores.set(co.id, []);
    u.cores.get(co.id).push(w);
  }
  return out;
}

/** L1/L2/L3 → sıra (diğer fazlar adlarına göre) */
const phaseRank = (name) => { const m = /^L?([123])$/i.exec(String(name ?? '').trim()); return m ? +m[1] : 9; };

/**
 * Otomatik damar ataması: her sinyal bir damar. PE → yeşil-sarı, N → mavi, L1/L2/L3 → sıradaki faz damarları (BN, BK, GY),
 * öteki potansiyeller → sıradaki boş damar (yeşil-sarı ve mavi kullanılmaz; ekran hiç kullanılmaz).
 * @param {object} cable  collectCables kaydı
 * @param {object[]} wires sn.wires öğeleri
 * @param {{keep?: Map<coreId, signal>}} o keep: bu kabloda zaten dolu damarlar (yalnız aynı sinyal yeniden kullanır)
 * @returns {{assign: Map<wire, coreId>, overflow: object[] (damar bulunamayan sinyaller)}}
 */
export function autoAssign(cable, wires, o = {}) {
  const assign = new Map(), overflow = [];
  const used = new Set(o.keep ? [...o.keep.keys()] : []);
  const free = (pred) => cable.cores.find((c) => !used.has(c.id) && c.role !== 'SH' && pred(c));
  const bySig = new Map();
  for (const w of wires) { const s = w.signal || w; if (!bySig.has(s)) bySig.set(s, []); bySig.get(s).push(w); }
  const groups = [...bySig].map(([s, ws]) => ({ s, ws, type: ws[0].potential?.type || '', name: ws[0].signal?.name || ws[0].potential?.name || '' }));
  const rank = (g) => (g.type === 'PE' ? 0 : g.type === 'N' ? 1 : g.type === 'L' ? 2 : 3);
  groups.sort((a, b) => rank(a) - rank(b) || phaseRank(a.name) - phaseRank(b.name) || natural(a.name, b.name) || (a.s.index ?? 0) - (b.s.index ?? 0));
  for (const g of groups) {
    const had = o.keep && [...o.keep].find(([, s]) => s === g.s)?.[0];
    let c = null;
    if (had != null) c = { id: had }; // sinyalin bu kabloda damarı var
    else if (g.type === 'PE' || g.type === 'PEN') c = free((x) => x.role === 'PE');
    else if (g.type === 'N') c = free((x) => x.role === 'N') || free((x) => x.role === 'L' || x.role === '');
    else c = free((x) => x.role === 'L' || x.role === '');
    if (!c) { overflow.push(g); continue; }
    used.add(c.id);
    for (const w of g.ws) assign.set(w, c.id);
  }
  return { assign, overflow };
}

/** Tel → (kablo, damar) yazımı: Map<doc, change[]>. core null → atama kaldırılır */
export function wireCableChanges(assign, cableRef) {
  const per = new Map();
  for (const [w, core] of assign) {
    const it = w.doc.items.get(w.id);
    if (!it) continue;
    const before = structuredClone(it.e), after = structuredClone(it.e);
    const d = { ...(after._wire && typeof after._wire === 'object' ? after._wire : {}) };
    if (core == null || cableRef == null) { delete d.cable; delete d.core; } else { d.cable = cableRef; d.core = String(core); }
    if (Object.keys(d).length) after._wire = d; else delete after._wire;
    if (JSON.stringify(before._wire ?? null) === JSON.stringify(after._wire ?? null)) continue;
    if (!per.has(w.doc)) per.set(w.doc, []);
    per.get(w.doc).push({ id: w.id, before, after });
  }
  return per;
}

/** Kablonun bağlı uçları: teller yukarıdan aşağı (eşitse soldan sağa) yönlendirilir; baş uçlar "kaynak", son uçlar "hedef" */
export function cableEnds(sn, usage) {
  const A = new Set(), B = new Set();
  for (const w of usage.wires) {
    const [a, b] = wireFlipped(w) ? [w.ends[1], w.ends[0]] : [w.ends[0], w.ends[1]];
    for (const n of a) A.add(n.ref.split(':')[0]);
    for (const n of b) B.add(n.ref.split(':')[0]);
  }
  return { from: [...A].sort(natural).join(', '), to: [...B].filter((x) => !A.has(x)).sort(natural).join(', ') || [...B].sort(natural).join(', ') };
}

// ---------------------------------------------------------------- rapor satırları

/** Kablo listesi satırları (rapor kaynağı "cables") */
export function cableRows(sn, cables, usage = cableUsage(sn, cables), pattern = '/{S}.{C}') {
  return cables.map((c) => {
    const u = usage.get(c);
    const ends = cableEnds(sn, u);
    const n = c.cores.filter((x) => x.role !== 'SH').length;
    const used = u.cores.size;
    return {
      dt: c.full || c.dt || tOut('(DT yok)'), type: c.type, from: c.from || ends.from, to: c.to || ends.to, length: c.length,
      cores: `${c.spec ? coresText(c.spec) : n ? tnOut('{n} damar', n) : '?'}${n ? ` (${used}/${n})` : ''}`, coreCount: n, used, free: Math.max(0, n - used),
      shield: c.shield ? tOut('Evet') : '', partId: c.partId, page: c.page?.no ?? '', sheet: c.sheet, address: locAddress(c.loc, pattern), uid: c.uid || '',
    };
  });
}
/** Kablo damar planı satırları (rapor kaynağı "cablecores") */
export function coreRows(sn, cables, usage = cableUsage(sn, cables)) {
  const out = [];
  const RL = rolesOut();
  const refs = (ws, end) => [...new Set(ws.flatMap((x) => x.ends[wireFlipped(x) ? 1 - end : end].map((n) => n.ref)))].join(', ');
  for (const c of cables) {
    const u = usage.get(c);
    for (const co of c.cores) {
      const ws = u.cores.get(co.id) || [];
      const w = ws[0];
      out.push({
        cable: c.full || c.dt || tOut('(DT yok)'), type: c.type, core: co.id, no: co.no, color: co.color, colorName: COLORS[co.color] || '', role: co.role,
        roleLabel: RL[co.role] ?? '', potential: w?.potential?.name || w?.signal?.name || '', wire: [...new Set(ws.map((x) => x.data?.no).filter(Boolean))].join(', '),
        from: refs(ws, 0), to: refs(ws, 1),
        used: ws.length ? tOut('Evet') : '',
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------- denetim

const CLAUSE = t('IEC 81346-2 (W kablo); damar renkleri HD 308 S2, IEC 60445 Madde 6.2, IEC 60204-1 Madde 13.2.2');
export const CODES = {
  NOTYPE: { code: 'KBL.TIPYOK', severity: 'warning', title: t('Kablonun damarları belirlenemedi (tip / katalog yok)'), fix: t('KABLOTIP özniteliğine "5G1,5" gibi tip yazın ya da DAMARLAR listesini girin'), fixCmd: 'KABLO' },
  LENGTH: { code: 'KBL.UZUNLUK', severity: 'warning', title: t('Kablo uzunluğu okunamadı (listeye ve toplama katılmadı)'), fix: t('UZUNLUK özniteliğine metre değerini binlik ayırıcı kullanmadan yazın (ör. 1234,5)') },
  NOCABLE: { code: 'KBL.KABLOYOK', severity: 'error', title: t('Tel, tanımı olmayan bir kabloya atanmış'), fix: t('Kablo tanımını geri getirin ya da atamayı kaldırın'), fixCmd: 'KABLO' },
  NOCORE: { code: 'KBL.DAMARYOK', severity: 'error', title: t('Tel, kabloda olmayan bir damara atanmış'), fix: t('KABLO ile damarı yeniden atayın'), fixCmd: 'KABLO' },
  DOUBLE: { code: 'KBL.DAMARCIFT', severity: 'error', title: t('Bir damar birden çok bağlantıda (farklı sinyaller)'), fix: t('Damarları yeniden atayın (otomatik atama)'), fixCmd: 'KABLO' },
  PECORE: { code: 'KBL.PERENK', severity: 'error', title: t('Yeşil-sarı damar kuralı: PE yalnız yeşil-sarı damarda, yeşil-sarı damar yalnız PE'), fix: t('Damar atamasını düzeltin'), fixCmd: 'KABLO' },
  FULL: { code: 'KBL.DAMARYETMEZ', severity: 'error', title: t('Kablodaki damar sayısı bağlantılara yetmiyor'), fix: t('Daha çok damarlı kablo seçin ya da bağlantıları bölün'), fixCmd: 'KABLO' },
  EMPTY: { code: 'KBL.BOS', severity: 'info', title: t('Kabloya hiç bağlantı atanmamış'), fix: t('KABLO ile telleri seçip kabloya atayın'), fixCmd: 'KABLO' },
  DUP: { code: 'KBL.DTCIFT', severity: 'error', title: t('Aynı kablo tanımı (DT) birden çok kez'), fix: t('Kablolardan birinin DT\'sini değiştirin') },
};
const cref = (c) => ({ sheet: c.sheet, id: c.id, uid: c.uid || null });
const wref = (w) => ({ sheet: w.sheet, id: w.id, uid: w.uid || null });

/** Kablo bulguları (ham) */
export function cableFindings(sn, cables, usage = cableUsage(sn, cables)) {
  const out = [];
  const F = (C, ents, message, key = '') => out.push({ code: C.code, severity: C.severity, message, fix: C.fix, fixCmd: C.fixCmd || null, clause: C.clause || CLAUSE, refs: { ents, uids: ents.map((r) => r.uid).filter(Boolean) }, ...(key ? { key } : {}) });
  const seen = new Map();
  for (const c of cables) {
    const k = potKey(c.full || c.dt);
    if (k) { if (seen.has(k)) F(CODES.DUP, [cref(seen.get(k)), cref(c)], t('{cable}: iki kablo tanımı', { cable: c.full || c.dt }), k); else seen.set(k, c); }
    const u = usage.get(c);
    if (!c.cores.length) F(CODES.NOTYPE, [cref(c)], t('{cable}: damarlar belirlenemedi (tip "{type}")', { cable: c.key, type: c.type || '' }));
    if (c.badLength) F(CODES.LENGTH, [cref(c)], t('{cable}: uzunluk "{text}" okunamadı ya da iki anlamlı', { cable: c.key, text: c.badLength }));
    if (!u.wires.length) { F(CODES.EMPTY, [cref(c)], t('{cable}: atanmış bağlantı yok', { cable: c.key })); continue; }
    for (const w of u.unknown) F(CODES.NOCORE, [wref(w), cref(c)], t('{cable}: "{core}" damarı yok (tel {wire})', { cable: c.key, core: w.data.core ?? '', wire: w.data.no || '' }), w.key);
    for (const [id, ws] of u.cores) {
      const sigs = new Set(ws.map((w) => w.signal));
      if (sigs.size > 1) F(CODES.DOUBLE, ws.map(wref), t('{cable}: {core} damarı {n} ayrı bağlantıda', { cable: c.key, core: id, n: sigs.size }), id);
      const co = c.cores.find((x) => x.id === id);
      for (const s of sigs) {
        const pt = s.potential?.type || '';
        const name = s.name || s.potential?.name || t('(adsız)');
        if ((co.color === 'GNYE' || co.role === 'PE') && pt !== 'PE' && pt !== 'PEN') F(CODES.PECORE, ws.filter((w) => w.signal === s).map(wref), t('{cable}: yeşil-sarı {core} damarı {name} potansiyelinde', { cable: c.key, core: id, name }), `${id}|g`);
        else if (pt === 'PE' && co.color !== 'GNYE') F(CODES.PECORE, ws.filter((w) => w.signal === s).map(wref), t('{cable}: PE, {core} ({color}) damarında — yeşil-sarı olmalı', { cable: c.key, core: id, color: co.color || t('renksiz') }), `${id}|p`);
      }
    }
    const nSig = new Set(u.wires.map((w) => w.signal)).size;
    const nCore = c.cores.filter((x) => x.role !== 'SH').length;
    if (nCore && nSig > nCore) F(CODES.FULL, [cref(c)], t('{cable}: {nSig} bağlantı, {nCore} damar', { cable: c.key, nSig, nCore }));
  }
  for (const w of usage.orphans) F(CODES.NOCABLE, [wref(w)], t('Tel {wire} ({sheet}): "{cable}" kablosu bulunamadı', { wire: w.data?.no || '', sheet: w.sheet, cable: w.data.cable }), w.key);
  return out;
}

// ---------------------------------------------------------------- kablo tanımı nesnesi

/** Kablo tanımı bloğu (yoksa oluşturur): eğik çizgi (telleri keser) + küçük daire */
export function ensureCableBlock(doc) {
  if (!doc?.blocks) return null;
  if (doc.blocks.has(CABLE_BLOCK)) return doc.blocks.get(CABLE_BLOCK);
  const P = { layer: '0', colorIndex: 0 };
  const blk = {
    name: CABLE_BLOCK, basePoint: { x: 0, y: 0, z: 0 },
    entities: [
      { type: 'LINE', ...P, startPoint: { x: -0.5, y: -0.15, z: 0 }, endPoint: { x: 0.5, y: 0.15, z: 0 } },
      { type: 'CIRCLE', ...P, center: { x: -0.5, y: -0.15, z: 0 }, radius: 0.05, extrusionDirection: { x: 0, y: 0, z: 1 } },
    ],
  };
  doc.blocks.set(CABLE_BLOCK, blk);
  return blk;
}
/**
 * Kablo tanımı nesnesi (INSERT; öznitelikler). setAttr: src/devices.js.
 * @param {{dt, type?, partId?, length?, from?, to?, shield?, cores?}} spec
 */
export function cableDefEntity(x, y, spec, size, setAttr, layer = CABLE_LAYER) {
  const e = { type: 'INSERT', layer, colorIndex: 256, name: CABLE_BLOCK, insertionPoint: { x, y, z: 0 }, xScale: size, yScale: size, rotation: 0, attribs: [] };
  setAttr(e, DT_TAG, spec.dt, { local: [0.55, 0.2], halign: 0, valign: 2, height: 0.18 });
  if (spec.type) setAttr(e, TYPE_TAG, spec.type, { local: [0.55, -0.05], halign: 0, valign: 2, height: 0.14 });
  if (spec.partId) setAttr(e, CAT_TAG, spec.partId, { hidden: true });
  if (spec.length != null && spec.length !== '') setAttr(e, LEN_TAG, typeof spec.length === 'number' ? lengthText(spec.length) : String(spec.length), { hidden: true });
  if (spec.from) setAttr(e, FROM_TAG, spec.from, { hidden: true });
  if (spec.to) setAttr(e, TO_TAG, spec.to, { hidden: true });
  if (spec.shield) setAttr(e, SHIELD_TAG, '1', { hidden: true });
  if (spec.cores) setAttr(e, CORES_TAG, spec.cores, { hidden: true });
  return e;
}
