// Bozuk / yarım DWG onarımı (r6 bozuk-dosya). Saf modül (DOM yok), ayrıştırma işçisinde LibreDWG'den ÖNCE çalışır.
//
// Neden: LibreDWG kayıt CRC'sine bakmadan her nesneyi okur. Tek bir bozuk sayfada binlerce çöp nesne çıkıyor, çöp "öğe sayısı"
// alanları dosya sonunun ötesinde milyarlarca tur döndürüyor: açılış 11–18 sn, bazen hiç bitmiyordu. Ayrıca çöp geometri çizime
// sessizce giriyordu. Burada kap (sayfa sağlamaları, nesne haritası, kayıt CRC'leri) denetlenir; bozuk kayıtlar nesne haritasından
// çıkarılır ve LibreDWG'ye yalnız sağlam kayıtları gösteren bir KOPYA verilir. Özgün baytlara dokunulmaz.
//   - Harita kayıpsa / kesikse (yarım kopyalanmış dosya) nesne bölümü taranır: CRC'si tutan kayıtlar yeniden haritalanır.
//   - R2004+ dosyada sayfa haritası dosya sonundadır; dosya kesikse sayfalar başlıklarından tanınır.
//   - R2000'de varlıklar zincirle bağlıdır: çıkarılan varlığın iki yanındaki parçalar yeniden bağlanır (yoksa ardındakiler kaybolurdu).
// Sağlam dosyada yalnız sağlama toplamları okunur ve özgün baytlar aynen döner. R2007 (AC1021) kabı çözülemez → 'unsupported'.
// Sınamalar: tests/dwg-repair.test.js · Belge: docs/features/bozuk-dosya.md
import { BitReader, BitWriter, crc16, readModularShort, readModularChar } from './bits.js';
import { T } from './r2000spec.js';
import { parseR2004, writeR2004, decompress2004, pageChecksum, R2004_VERSIONS, readEncryptedHeader } from './inplace/r2004file.js';
import { parseR2000, writeR2000, parseRecord, encodeObjectMap, dwgVersionOf } from './inplace/r2000file.js';
import { parseRecord2010 } from './inplace/r2010obj.js';
import { InplaceR2000 } from './inplace/edit.js';

const DATA_PAGE = 0x4163043B;
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const SENTINEL_HEADER = [0xCF, 0x7B, 0x1F, 0x23], SENTINEL_CLASSES = [0x8D, 0xA1, 0xC4, 0xB8];
const startsWith = (d, sig) => sig.every((x, i) => d[i] === x);

/** Kayıt okuyucu: {size, len, type, handle, crcOk} | null (alanlar anlamsız). strict: harita yokken yanlış eşleşmeye karşı sıkı denetim */
function recordAt(b, at, r2010, strict) {
  const ms = readModularShort(b, at);
  if (!(ms.value >= 4) || at + ms.value + 4 > b.length) return null;
  if (strict) { // CRC'ye girmeden ele: tür, kendi tutamacı (kod 0, 1–4 bayt), bit boyu
    try {
      const r = new BitReader(b, (r2010 ? readModularChar(b, ms.next, false).next : ms.next) * 8);
      let type;
      if (r2010) { const k = r.BB(); type = k === 0 ? r.RC() : k === 1 ? r.RC() + 0x1F0 : r.RS(); } else { type = r.BS(); const bits = r.RL(); if (bits > ms.value * 8 || bits < 8) return null; }
      if (type > 82 && type < 498 || type > 1500 || r.bits(4) !== 0) return null;
      const n = r.bits(4); if (n < 1 || n > 4) return null;
    } catch { return null; }
  }
  let p;
  try { p = r2010 ? parseRecord2010(b, at) : parseRecord(b, at); } catch { return null; }
  if (at + p.len > b.length || !(p.handle > 0 && p.handle < 2 ** 48) || p.type <= 0) return null;
  if (r2010 ? p.hsize > p.size * 8 : (p.bitsize > p.size * 8 || p.bitsize < 8)) return null;
  return p;
}

/** Nesne haritası, bozuk bölümler atlanarak: {map, bad: bozuk bölüm sayısı, ended: kapanış bölümü görüldü mü} */
function readMapTolerant(b, at) {
  const map = new Map(); let bad = 0, ended = false;
  while (at >= 0 && at + 4 <= b.length) {
    const size = (b[at] << 8) | b[at + 1], end = at + size;
    if (size < 2 || size > 2040 || end + 2 > b.length) { bad++; break; }
    const ok = ((b[end] << 8) | b[end + 1]) === crc16(b, 0xC0C1, at, end);
    if (!ok) bad++;
    if (size === 2) { ended = ok; break; }
    let p = at + 2, h = 0, loc = 0;
    while (ok && p < end) { const a = readModularChar(b, p, false), c = readModularChar(b, a.next, true); p = c.next; h += a.value; loc += c.value; map.set(h, loc); }
    at = end + 2;
  }
  return { map, bad, ended };
}

/** [from, to) aralığında haritada olmayan sağlam kayıtları ara (skip: sıralı [baş, son) sağlam aralıklar). CRC işi sınırlı. */
function scanRecords(b, from, to, r2010, skip, have) {
  const found = []; let k = 0, budget = 8 * (to - from) + 65536;
  for (let p = from; p + 6 < to && budget > 0;) {
    while (k < skip.length && skip[k][1] <= p) k++;
    if (k < skip.length && p >= skip[k][0]) { p = skip[k][1]; continue; }
    const r = recordAt(b, p, r2010, true);
    if (r) budget -= r.len;
    if (r && p + r.len <= to) { if (r.crcOk) { if (!have.has(r.handle)) { have.add(r.handle); found.push([r.handle, p]); } p += r.len; continue; } }
    p++;
  }
  return found;
}

/**
 * Haritadaki kayıtları denetle. Dönüş {good: [[h, at]…], bad: [h…], spans}.
 * Kaydın tutamacı haritadakiyle aynı ve CRC'si doğru olmalı; çakışan kayıtlarda toplam CRC işi dosya boyuyla sınırlıdır.
 */
function checkMap(b, map, r2010) {
  const good = [], bad = [], spans = []; let work = 0, noCrc = 0;
  for (const [h, at] of map) {
    let ok = false;
    if (at > 0 && at < b.length && work <= 3 * b.length + 65536) {
      const p = recordAt(b, at, r2010, false);
      if (p) { work += p.len; ok = p.handle === h && p.crcOk; if (p.handle === h && !p.crcOk) noCrc++; if (ok) spans.push([at, at + p.len]); }
    }
    if (ok) good.push([h, at]); else bad.push(h);
  }
  spans.sort((x, y) => x[0] - y[0]);
  return { good, bad, spans, noCrc };
}

/** Sağlam kayıtlar + kayıp harita bölümleri için tarama → {locs: [[h, at]…] artan, dropped: [h…], rescued} | null (denetlenemez) */
function buildLocs(b, m, r2010, from, to) {
  const c = checkMap(b, m.map, r2010);
  // CRC yazmayan bir üretici: kayıtların çoğu yerinde ve tutamacı doğru ama CRC'si tutmaz → dosyaya dokunulmaz (ortası sıfırlarla
  // dolu yarım indirmede ise kayıtların tutamacı da tutmaz)
  if (c.noCrc > c.good.length && !m.bad && m.ended) return null;
  let rescued = 0; const locs = c.good, dropped = [];
  if (m.bad || !m.ended) {
    const have = new Set(c.good.map((x) => x[0]));
    const extra = scanRecords(b, from, to, r2010, c.spans, have);
    rescued = extra.length; for (const x of extra) locs.push(x);
    for (const h of c.bad) if (!have.has(h)) dropped.push(h);
  } else for (const h of c.bad) dropped.push(h);
  locs.sort((x, y) => x[0] - y[0]);
  return { locs, dropped, rescued, mapLost: !!m.bad || !m.ended };
}

// ---------------------------------------------------------------- R2004+ (AC1018, AC1024, AC1027, AC1032)

/** Veri sayfası başlığı {type, sectionId, csize, psize, offset, headerSum, dataSum, raw} (r2004file.js ile aynı maske) */
function pageHeader(b, at) {
  const mask = (0x4164536B ^ at) >>> 0, h = new Uint8Array(32), dv = new DataView(h.buffer);
  for (let i = 0; i < 32; i += 4) dv.setUint32(i, (u32(b, at + i) ^ mask) >>> 0, true);
  return { type: u32(h, 0), sectionId: u32(h, 4), csize: u32(h, 8), psize: u32(h, 12), offset: u32(h, 16), headerSum: u32(h, 24), dataSum: u32(h, 28), raw: h };
}
/** AutoCAD'in değişmeyen bölüm kimlikleri (yalnız çizimi okumak için gerekenler; hepsi sıkıştırılmış yazılır) */
const SECTION_IDS = { 1: 'AcDb:Header', 3: 'AcDb:Classes', 4: 'AcDb:Handles', 7: 'AcDb:AcDbObjects' };
const PAGE = 0x7400; // açılmış sayfa boyu (psize alanına AutoCAD dosyadaki sayfa boyunu yazar)

/** Sayfa / bölüm haritası okunamayan dosya: sayfalar başlıklarından bulunur (32 bayt hizalı, tür imzası + başlık sağlaması) */
export function scanPages(b, version) {
  const by = new Map(); let bad = 0;
  for (let at = 0x100; at + 32 <= b.length; at += 32) {
    if (((u32(b, at) ^ 0x4164536B ^ at) >>> 0) !== DATA_PAGE) continue;
    const h = pageHeader(b, at);
    if (!(h.psize > 0 && h.psize <= 0x100000 && h.csize <= h.psize) || h.sectionId > 0xFFFF || h.offset % 32) continue;
    const zero = h.raw.slice(); zero.fill(0, 24, 28);
    if (pageChecksum(h.dataSum, zero) !== h.headerSum) continue; // başlık sağlaması veri sağlaması alanıyla başlar: kesik sayfada da denetlenir
    const end = Math.min(b.length, at + 32 + h.csize), whole = at + 32 + h.csize <= b.length && pageChecksum(0, b, at + 32, end) === h.dataSum;
    if (!whole) bad++;
    let data;
    try { data = decompress2004(b, PAGE, at + 32, end, { partial: true }); } catch { data = new Uint8Array(0); }
    let s = by.get(h.sectionId); if (!s) by.set(h.sectionId, s = { id: h.sectionId, pages: [], end: 0 });
    s.pages.push({ off: h.offset, data, sumOk: whole }); s.end = Math.max(s.end, h.offset + data.length);
    at += (32 + h.csize + 31 & ~31) - 32;
  }
  const sections = [];
  let total = 0;
  for (const s of by.values()) {
    if ((total += s.end) > 1024 * 1048576) throw new Error('size');
    const data = new Uint8Array(s.end);
    for (const p of s.pages) data.set(p.data, p.off);
    const name = u32(data, 0) === 0x0DCA ? 'AcDb:AcDbObjects' : startsWith(data, SENTINEL_HEADER) ? 'AcDb:Header' : startsWith(data, SENTINEL_CLASSES) ? 'AcDb:Classes' : SECTION_IDS[s.id];
    if (!name || sections.some((x) => x.name === name)) continue;
    sections.push({ id: s.id, name, size: s.end, maxSize: PAGE, unk: 1, compressed: 2, encrypted: 0, data, pages: s.pages });
  }
  sections.sort((x, y) => y.id - x.id);
  if (!sections.some((s) => s.name === 'AcDb:AcDbObjects')) return null;
  const head = new Uint8Array(20); head[4] = 2; head[9] = 0x74;
  let header; try { header = readEncryptedHeader(b); } catch { return null; }
  return { version, bytes: b, header, sectionMap: { head }, sections, pageSumBad: bad, scanned: true, section: (n) => sections.find((x) => x.name === n) };
}

const typeAt = (b, at, r2010) => (r2010 ? parseRecord2010(b, at) : parseRecord(b, at)).type;
function sectionOk(d, version, maint) {
  const from = version >= 'AC1032' || (version >= 'AC1024' && maint > 3) ? 24 : 20, end = from + u32(d, 16);
  return end + 2 <= d.length && (d[end] | (d[end + 1] << 8)) === crc16(d, 0xC0C1, 16, end);
}
/** Nöbetçiler arasında boş gövdeli bölüm (R2007+ düzeni: RL boy, [RL üst boy], RL bit boyu, veri, CRC) */
function blankSection(sentinel, version, maint, body) {
  const hi = version >= 'AC1032' || (version >= 'AC1024' && maint > 3), r2007 = version >= 'AC1024', from = hi ? 24 : 20;
  const out = new Uint8Array(from + (r2007 ? 4 : 0) + body.length + 18), dv = new DataView(out.buffer);
  out.set(sentinel, 0); dv.setUint32(16, body.length + (r2007 ? 4 : 0), true);
  if (r2007) dv.setUint32(from, body.length * 8, true);
  out.set(body, from + (r2007 ? 4 : 0));
  const end = out.length - 18; dv.setUint16(end, crc16(out, 0xC0C1, 16, end), true);
  sentinel.forEach((x, i) => { out[end + 2 + i] = ~x & 0xFF; });
  return out;
}
export const blankHeader = (v, m) => blankSection([0xCF, 0x7B, 0x1F, 0x23, 0xFD, 0xDE, 0x38, 0xA9, 0x5F, 0x7C, 0x68, 0xB8, 0x4E, 0x6D, 0x33, 0x5F], v, m, new Uint8Array(1400));
/** Sınıf yok: BS 499 (en büyük sınıf numarası), RC 0, RC 0, B 1 */
export function blankClasses(v, m) {
  const w = new BitWriter(16); w.BS(499); w.RC(0); w.RC(0); w.B(1); w.B(0); w.align();
  return blankSection([0x8D, 0xA1, 0xC4, 0xB8, 0xC4, 0xA9, 0xF8, 0xC5, 0xC0, 0xDC, 0xF4, 0x5F, 0xE7, 0xCF, 0xB6, 0x8A], v, m, w.toBytes());
}

/** Çizim içeriği taşıyan ama kayıt CRC'siyle denetlenmeyen bölümde (katı cisim verisi) bozuk sayfa var mı */
const sideLoss = (doc) => doc.sections.some((s) => /^AcDb:AcDs/.test(s.name) && s.pages.some((p) => p.sumOk === false));

/** Bütün sayfa sağlamaları tutuyor mu (açmadan, hızlı) — parseR2004'ün aynısı ama veri üretmez */
function repairR2004(b, version) {
  let doc = null;
  try { doc = parseR2004(b, { tolerant: true }); } catch { doc = null; }
  if (doc && !doc.pageSumBad && doc.pageMap.sumOk && doc.sectionMap.sumOk) return { status: 'clean' };
  if (doc && !(doc.section('AcDb:AcDbObjects')?.data.length)) doc = null;
  if (!doc) doc = scanPages(b, version);
  if (!doc) return { status: 'failed' };
  const obj = doc.section('AcDb:AcDbObjects'); let hs = doc.section('AcDb:Handles');
  const r2010 = version >= 'AC1024';
  const m = hs ? readMapTolerant(hs.data, 0) : { map: new Map(), bad: 1, ended: false };
  const L = buildLocs(obj.data, m, r2010, 4, obj.data.length);
  if (!L) return { status: 'unreliable' };
  if (!L.locs.length) return { status: 'failed' };
  const pagesBad = doc.pageSumBad;
  let classObjs = 0;
  // başlık / sınıf bölümü CRC'siyle denetlenir; bozuksa ham verisi LibreDWG'yi şaşırtmasın diye boş bölümle değiştirilir
  const lostSections = ['AcDb:Header', 'AcDb:Classes'].filter((n) => { const s = doc.section(n); return !s || !sectionOk(s.data, version, b[0x0B]); });
  if (!L.dropped.length && !L.rescued && !L.mapLost && !doc.scanned && !lostSections.length) return { status: 'harmless', pagesBad, part: sideLoss(doc) };
  if (!hs) { hs = { id: 4, name: 'AcDb:Handles', size: 0, maxSize: 0x7400, unk: 1, compressed: 2, encrypted: 0, data: new Uint8Array(0), pages: [] }; doc.sections.push(hs); }
  const put = { 'AcDb:Handles': encodeObjectMap(L.locs) };
  // Kesik dosyada başlık ve sınıflar yoktur; LibreDWG bu iki bölüm olmadan hiçbir nesneyi okumaz → boş bölüm konur
  // (çizim ayarları varsayılana döner, özel sınıflı nesneler okunamaz: çağıran bildirir)
  for (const [n, id, build] of [['AcDb:Header', 1, blankHeader], ['AcDb:Classes', 3, blankClasses]]) {
    if (!lostSections.includes(n)) continue;
    doc.sections = doc.sections.filter((x) => x.name !== n);
    doc.sections.push({ id, name: n, size: 0, maxSize: 0x7400, unk: 1, compressed: 2, encrypted: 0, data: build(version, b[0x0B]), pages: [] });
  }
  if (lostSections.includes('AcDb:Classes')) for (const [, at] of L.locs) if (typeAt(obj.data, at, r2010) >= 500) classObjs++;
  const part = sideLoss(doc);
  const out = writeR2004(doc, put, { level: 0 });
  return { status: 'repaired', bytes: out.bytes, pagesBad, lostSections, classObjs, ...L, locs: undefined, kept: L.locs.length, truncated: !!doc.scanned, headerLost: lostSections.includes('AcDb:Header'), part };
}

// ---------------------------------------------------------------- R13–R2000

/** Çıkarılan varlıkların iki yanını yeniden bağla. Dönüş: bağlanamayan (sahibi de bozuk) varlık sayısı */
function relinkR2000(s, removed) {
  const heads = new Map(), tails = new Map(), prevOf = new Map(), nextOf = new Map(), ents = [];
  for (const h of s.doc.objects.keys()) {
    let i; try { i = s.open(h); } catch { continue; }
    if (i.kind !== 'entity' || !i.o) continue;
    const { o } = i;
    let own = 0; try { own = o.entmode === 2 ? s.modelSpace() : o.entmode === 1 ? s.paperSpace() : o.owner | 0; } catch { own = 0; }
    ents.push(h); prevOf.set(h, o.nolinks ? h - 1 : o.prev); nextOf.set(h, o.nolinks ? h + 1 : o.next);
    const put = (m) => { if (!m.has(own)) m.set(own, []); m.get(own).push(h); };
    if (i.type === T.BLOCK || i.type === T.ENDBLK || i.type === T.SEQEND) continue; // zincirde değil
    if (removed.has(prevOf.get(h)) && !(prevOf.get(h) === h - 1 && o.nolinks && isLink(s, own, h, 'first'))) put(heads);
    if (removed.has(nextOf.get(h)) && !(nextOf.get(h) === h + 1 && o.nolinks && isLink(s, own, h, 'last'))) put(tails);
  }
  let orphans = 0;
  const owners = new Set([...heads.keys(), ...tails.keys()]);
  for (const h of s.doc.objects.keys()) { const x = ownerEnds(s, h); if (x && (removed.has(x.first) || removed.has(x.last))) owners.add(h); }
  for (const own of owners) {
    const ends = ownerEnds(s, own);
    if (!ends) { orphans += (heads.get(own)?.length || 0) + (tails.get(own)?.length || 0); continue; }
    const starts = [...(heads.get(own) || [])]; if (ends.first && !removed.has(ends.first)) starts.push(ends.first);
    const segs = [...new Set(starts)].sort((x, y) => x - y).map((from) => {
      let h = from; const seen = new Set();
      while (!seen.has(h)) { seen.add(h); if (h === ends.last) break; const n = nextOf.get(h); if (!n || removed.has(n) || !nextOf.has(n)) break; h = n; }
      return [from, h];
    });
    try {
      s.atomic(() => {
        for (let k = 0; k < segs.length; k++) {
          const next = segs[k + 1]?.[0] || 0, prev = segs[k - 1]?.[1] || 0;
          if (nextOf.get(segs[k][1]) !== next) s.setRefs(segs[k][1], { next });
          if (prevOf.get(segs[k][0]) !== prev) s.setRefs(segs[k][0], { prev });
        }
        s.setRefs(own, { [ends.keys[0]]: segs[0]?.[0] || 0, [ends.keys[1]]: segs.at(-1)?.[1] || 0 });
      });
    } catch { orphans += segs.length; }
  }
  return orphans;
}
const END_KEYS = [['firstEnt', 'lastEnt'], ['firstVertex', 'lastVertex'], ['firstAttrib', 'lastAttrib']];
function ownerEnds(s, h) {
  if (!h || !s.rec(h)) return null;
  let i; try { i = s.open(h); } catch { return null; }
  if (!i.o) return null;
  const keys = END_KEYS.find(([k]) => k in i.o);
  return keys ? { keys, first: i.o[keys[0]] | 0, last: i.o[keys[1]] | 0 } : null;
}
function isLink(s, own, h, which) { const x = ownerEnds(s, own); return !!x && x[which] === h; }

const HDR_SENTINEL = [0xCF, 0x7B, 0x1F, 0x23, 0xFD, 0xDE, 0x38, 0xA9, 0x5F, 0x7C, 0x68, 0xB8, 0x4E, 0x6D, 0x33, 0x5F];
const CLS_SENTINEL = [0x8D, 0xA1, 0xC4, 0xB8, 0xC4, 0xA9, 0xF8, 0xC5, 0xC0, 0xDC, 0xF4, 0x5F, 0xE7, 0xCF, 0xB6, 0x8A];
/** R13–R2000 başlık / sınıf bölümü: 'ok' | 'soft' (nöbetçileri yerinde, içeriği bozuk) | '' */
function section2000(b, at, sig) {
  if (!(at >= 0x20 && at + 38 <= b.length) || !sig.every((x, i) => b[at + i] === x)) return '';
  const end = at + 20 + u32(b, at + 16);
  if (end + 18 > b.length) return '';
  if ((b[end] | (b[end + 1] << 8)) === crc16(b, 0xC0C1, at + 16, end)) return 'ok';
  return sig.every((x, i) => b[end + 2 + i] === (~x & 0xFF)) ? 'soft' : '';
}
/** Bölümü nöbetçisinden ara: {at, size, state} | null */
function findSection2000(b, at, sig) {
  const got = (p) => { const state = section2000(b, p, sig); return state && { at: p, size: 38 + u32(b, p + 16), state }; };
  let soft = got(at); if (soft?.state === 'ok') return soft;
  for (let p = b.indexOf(sig[0], 0x20), k = 0; p >= 0 && k < 1e6; p = b.indexOf(sig[0], p + 1), k++) { if (b[p + 1] !== sig[1] || b[p + 2] !== sig[2]) continue; const x = got(p); if (x?.state === 'ok') return x; soft ||= x; }
  return soft;
}
/**
 * Dosya başındaki konumlayıcılar, başlık ya da sınıf bölümü bozuk / kaymışsa (araya giren ya da silinen baytlar): bölümler nöbetçilerinden
 * bulunur, bulunamayan yerine boş bölüm konur, dosya başı yeniden dizilir. Nesne haritası konumları da kaydığından nesneler taranır.
 */
function rebuildFront2000(b, hdr, cls) {
  const h = findSection2000(b, hdr?.at ?? 0, HDR_SENTINEL), c = findSection2000(b, cls?.at ?? 0, CLS_SENTINEL);
  const hb = h ? b.subarray(h.at, h.at + h.size) : blankSection(HDR_SENTINEL, 'AC1015', 0, new Uint8Array(1400));
  const cb = c ? b.subarray(c.at, c.at + c.size) : blankSection(CLS_SENTINEL, 'AC1015', 0, new Uint8Array(0));
  const front = 0x19 + 5 * 9 + 18, from = c ? c.at + c.size : h ? h.at + h.size : 0x19;
  const out = new Uint8Array(front + hb.length + cb.length + b.length - from), dv = new DataView(out.buffer);
  out.set(b.subarray(0, 0x15)); dv.setUint32(0x15, 5, true); dv.setUint32(0x0D, 0, true); // önizleme adresi yok
  const loc = (i, nr, at, size) => { out[0x19 + i * 9] = nr; dv.setUint32(0x1A + i * 9, at, true); dv.setUint32(0x1E + i * 9, size, true); };
  loc(0, 0, front, hb.length); loc(1, 1, front + hb.length, cb.length); loc(2, 2, out.length, 0); loc(3, 3, 0, 0); loc(4, 4, 0, 0);
  out.set([0x95, 0xA0, 0x4E, 0x28, 0x99, 0x82, 0x1A, 0xE5, 0x5E, 0x41, 0xE0, 0x5F, 0x9D, 0x3A, 0x4D, 0x00], front - 16);
  out.set(hb, front); out.set(cb, front + hb.length); out.set(b.subarray(from), front + hb.length + cb.length);
  return { b: out, hdr: { at: front, size: hb.length }, cls: { at: front + hb.length, size: cb.length }, om: { at: out.length, size: 0 }, headerLost: !h, classesLost: !c };
}

function repairR2000(b) {
  const n = u32(b, 0x15); let om = null, cls = null, hdr = null, front = null, soft = false;
  if (n >= 3 && n <= 16) for (let i = 0; i < n; i++) { const o = 0x19 + i * 9, l = { at: u32(b, o + 1), size: u32(b, o + 5) }; if (b[o] === 2) om = l; else if (b[o] === 1) cls = l; else if (b[o] === 0) hdr = l; }
  const hs = hdr ? section2000(b, hdr.at, HDR_SENTINEL) : '', cs = cls ? section2000(b, cls.at, CLS_SENTINEL) : '';
  if (!om || !hs || !cs) { front = rebuildFront2000(b, hdr, cls); ({ b, hdr, cls, om } = front); } else soft = hs !== 'ok' || cs !== 'ok';
  const m = om.at < b.length ? readMapTolerant(b, om.at) : { map: new Map(), bad: 1, ended: false };
  const L = buildLocs(b, m, false, cls.at + cls.size, m.map.size ? Math.min(b.length, om.at) : b.length);
  if (!L) return { status: 'unreliable' };
  if (!L.dropped.length && !L.mapLost) return { status: soft ? 'harmless' : 'clean', part: soft };
  if (!L.locs.length) return { status: 'failed' };
  const doc = parseR2000(b, { map: new Map(L.locs) });
  const removed = new Set(L.dropped);
  let replace = new Map(), orphans = 0, classObjs = 0;
  if (front?.classesLost) for (const o of doc.objects.values()) if (o.type >= 500) classObjs++;
  if (L.mapLost) { // çıkarılanların tam listesi bilinmiyor: sağlam varlıkların gösterdiği, haritada olmayan her komşu kayıptır
    const probe = new InplaceR2000(b, doc);
    for (const h of doc.objects.keys()) {
      const note = (x) => { if (x > 0 && !doc.objects.has(x)) removed.add(x); };
      try { const i = probe.open(h); if (i.kind === 'entity' && i.o && !i.o.nolinks) { note(i.o.prev); note(i.o.next); } } catch { /* tür çözülemedi */ }
      const e = ownerEnds(probe, h); if (e) { note(e.first); note(e.last); }
    }
    for (const h of [...doc.objects.keys()]) { if (!doc.objects.has(h + 1)) removed.add(h + 1); if (h > 1 && !doc.objects.has(h - 1)) removed.add(h - 1); }
  }
  if (doc.handseed) { const s = new InplaceR2000(b, doc); orphans = relinkR2000(s, removed); replace = s.replace; }
  doc.locators = doc.locators.map((l) => (l.nr !== 2 && l.at + l.size > b.length ? { ...l, at: 0, size: 0 } : l)); // kesik dosyada olmayan bölüm
  const out = writeR2000(doc, { replace });
  return { status: 'repaired', bytes: out.bytes, pagesBad: 0, lostSections: [], ...L, locs: undefined, kept: L.locs.length, orphans, classObjs, truncated: !front && om.at >= b.length, headerLost: !!front?.headerLost, part: soft };
}

/**
 * R13 / R14: kayıt düzeni R2000'den farklıdır, onarılmaz; nesne haritası ve kayıt CRC'leri aynı olduğundan hasar SAYILIP bildirilir.
 * Kayıt: MS boy, gövde, RS CRC.
 */
function checkR13(b) {
  const n = u32(b, 0x15); let om = 0;
  if (n >= 3 && n <= 16) for (let i = 0; i < n; i++) if (b[0x19 + i * 9] === 2) om = u32(b, 0x1A + i * 9);
  if (!om || om >= b.length) return { status: 'unrepaired', truncated: om >= b.length, mapLost: true, dropped: 0, part: true };
  const m = readMapTolerant(b, om); let dropped = 0, work = 0;
  for (const at of m.map.values()) {
    const ms = at > 0 && at + 6 < b.length ? readModularShort(b, at) : null, end = ms ? ms.next + ms.value : 0;
    if (!ms || !(ms.value >= 4) || end + 2 > b.length || (work += end - at) > 3 * b.length + 65536 || (b[end] | (b[end + 1] << 8)) !== crc16(b, 0xC0C1, at, end)) dropped++;
  }
  const mapLost = !!m.bad || !m.ended;
  if (!dropped && !mapLost) return { status: 'clean' };
  if (dropped > m.map.size / 2 && !mapLost) return { status: 'unreliable' };
  return { status: 'unrepaired', dropped, mapLost, part: true };
}

/**
 * DWG'yi denetle, gerekiyorsa onar. Hiç hata atmaz.
 * @param {Uint8Array} bytes
 * @returns {{status: 'clean'|'harmless'|'repaired'|'unrepaired'|'unreliable'|'unsupported'|'encrypted'|'failed', bytes: Uint8Array, dropped?: number[], kept?: number,
 *   rescued?: number, mapLost?: boolean, truncated?: boolean, headerLost?: boolean, orphans?: number, pagesBad?: number}}
 *   'unrepaired': hasar sayıldı ama onarılmadı (R13 / R14); part: bir bölüm eksik olabilir (sayısı bilinmiyor)
 *   bytes: LibreDWG'ye verilecek içerik ('repaired' dışında özgün baytların kendisi)
 */
export function repairDwg(bytes) {
  const v = dwgVersionOf(bytes);
  const enc = v >= 'AC1018' && v < 'AC2' && bytes.length > 0x100 && bytes[0x18] & 1 && !bytes[0x19] && !bytes[0x1A] && !bytes[0x1B]; // güvenlik bayrağı: veri parolayla şifreli
  try {
    if (v === 'AC1015') return { bytes, ...repairR2000(bytes) };
    if (v === 'AC1012' || v === 'AC1014') return { bytes, ...checkR13(bytes) };
    if (R2004_VERSIONS.includes(v)) { const r = repairR2004(bytes, v); return enc && r.status === 'failed' ? { status: 'encrypted', bytes } : { bytes, ...r }; }
  } catch (err) { return { status: enc ? 'encrypted' : 'failed', bytes, error: String(err?.message || err) }; }
  return { status: enc ? 'encrypted' : 'unsupported', bytes };
}
