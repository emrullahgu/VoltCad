// Şema ↔ pano yerleşimi köprüsü: panoya ait şema cihazları (DT, tür, klemensler) ve tutarlılık bulguları — saf mantık, DOM yok.
// Kullanan: src/cabinet.js devicesFromPanel (schem), src/ext/cabinet.js (PANOYERLESIM, kural paketi). Belge: docs/features/cabinet.md
//
// Bir şema cihazı panoya şu sırayla bağlanır:
//   1) SEMAURET işareti (_sg = sayfa:devre; devre anahtarı "PANO/no")   2) konum "+PANO"   3) SEMAURET sayfasının panosu
//   4) projede tek pano varsa ve cihazın konumu yazılmamışsa o pano.
// Cihazın yeri: motor → saha (panoda aranmaz); buton ve lamba → kapı; ötekiler → montaj plakası. Kontaktör, röle ve sürücü
// gövde ölçüleri katalog kaydı yoksa TİPİK kabuldür (üretici verisi değildir; malzeme adında "tipik ölçü" yazar).
import { projectModel } from '../devices.js';
import { getTag } from '../devtag.js';
import { isCardPin } from '../plc/marks.js';
import { normalizeState, parseMarker, circuitValues, circuitsFromPanels, matchRule, drawnValues, pageHash, DEFAULT_RULES } from '../schemgen.js';
import { t, tOut, N_ } from '../i18n.js';
import { electricalP } from '../panel.js';

const up = (s) => String(s ?? '').toLocaleUpperCase('tr').replace(/İ/g, 'I').replace(/[^\p{L}\p{N}]/gu, ''); // her yazı sistemi (Kiril, Yunan, Arap … pano adları ayrı kalır)
/** Tipik gövdeler [en çok akım A, G, Y, D] mm */
const CONTACTOR = [[25, 45, 85, 90], [40, 55, 90, 100], [65, 60, 125, 115], [110, 90, 155, 130], [185, 120, 170, 160], [Infinity, 145, 200, 190]];
/** Tipik sürücü gövdeleri [en çok kW, G, Y, D] mm */
const DRIVE = [[2.2, 75, 175, 150], [7.5, 110, 240, 170], [22, 160, 330, 200], [45, 240, 520, 260], [Infinity, 320, 700, 330]];
const pick = (tab, v) => { const r = tab.find((x) => (+v || 0) <= x[0]); return { W: r[1], H: r[2], D: r[3] }; };

/**
 * Pano devreleri: SEMAURET devre anahtarı ("PANO/no", yinelenende "#n") → {id, label, c, raw}. id: devicesFromPanel'in devre
 * kimliği (no; no'su boşsa "?"; yinelenende "#n"), c: normalizeCircuit çıktısı, raw: cetvel satırı.
 */
export function panelCircuits(pn, overrides = undefined) {
  const out = new Map();
  const rows = (pn?.circuits || []).filter((c) => c && !c.virtual);
  const seenK = new Map(), seenI = new Map();
  circuitsFromPanels([pn], { overrides }).forEach((c, i) => {
    const raw = rows[i];
    const nk = (seenK.get(c.key) || 0) + 1; seenK.set(c.key, nk);
    const no = String(raw?.no ?? '').trim() || '?';
    const ni = (seenI.get(no) || 0) + 1; seenI.set(no, ni);
    out.set(nk > 1 ? `${c.key}#${nk}` : c.key, { id: ni > 1 ? `${no}#${ni}` : no, label: (c.no || c.name || no) + (ni > 1 && c.no ? `#${ni}` : ''), c, raw });
  });
  return out;
}
/** Anahtarın panosu: "/" içeren pano adlarında ("A" ile "A/B") en uzun eşleşen ad; cetvelden silinmiş devrede de çalışır */
function panelOfKey(key, names) {
  let best = null;
  for (const n of names) if (key.startsWith(`${n}/`) && (best == null || n.length > best.length)) best = n;
  return best;
}

/**
 * Panonun şema cihazları.
 * @param {object} md  model belgesi (CadDocument)
 * @param {object} pn  pano (src/panel.js)
 * @param {object[]} list  projedeki bütün panolar
 * @param {object} shared  aynı değerlendirmede bütün panoların ortak kullandığı önbellek (cihaz modeli, sayfa yazıları)
 * @returns {null | {protect: Map<string, string>, rcd: Map<string, string>, terms: Map<string, {tag, kind, uid}[]>, devices: object[],
 *   door: {tag, name, uid}[], field: {tag, name, uid}[], plc: {key, tag, name}[], copies: {no, tags}[], tags: Set<string>, circuits: Set<string>}}
 *   anahtar = cetveldeki devre no (yinelenen no "#2" ekiyle — devicesFromPanel ile aynı); şemada bu panoya ait cihaz yoksa null
 */
export function schemForPanel(md, pn, list = [], shared = {}) {
  if (!md || !pn) return null;
  const st = normalizeState(md.vcSchemgen);
  const group = new Map();
  for (const L of md.layouts || []) { const r = L._vcSchem && st.pages.find((p) => p.pid === L._vcSchem); if (r?.group) group.set(L.name, r.group); }
  const names = new Set((list || []).map((p) => p?.name));
  names.add(pn.name);
  const prefix = `${pn.name}/`;
  let M;
  try { M = shared.model ||= projectModel(md, md.vcRefdes || null); } catch { return null; }
  const out = { protect: new Map(), rcd: new Map(), terms: new Map(), devices: [], door: [], field: [], plc: [], copies: [], tags: new Set(), circuits: new Set() };
  const known = panelCircuits(pn);
  const perKey = new Map(), drawnN = new Map(st.pages.flatMap((p) => p.circuits.map((c) => [c.key, Object.keys(c.dts).length]))); // devre → çizili cihazlar / makrodaki cihaz sayısı
  const byNo = new Map([...known.values()].map((x) => [x.id, x.raw]));
  for (const d of M.devices) {
    let key = null;
    for (const f of d.functions) { const mk = parseMarker(f.e._sg); if (mk?.key) { key = mk.key; break; } }
    const head = d.main || d.functions[0];
    let mine;
    if (key != null) mine = panelOfKey(key, names) === pn.name;
    else {
      const loc = head.struct?.aspects?.['+'];
      if (loc?.length) mine = up(loc.join('.')) === up(pn.name) || up(loc[loc.length - 1]) === up(pn.name);
      else if (group.has(head.space)) mine = group.get(head.space) === pn.name;
      else mine = names.size <= 1;
    }
    if (!mine) continue;
    const no = key != null ? known.get(key)?.id ?? key.slice(prefix.length) : '';
    const c = byNo.get(no) || null;
    if (no) { out.circuits.add(no); if (key != null) perKey.set(key, [...(perKey.get(key) || []), { no, tag: d.dt, trip: head.block === 'VC_KORUMA_TETIK' }]); }
    const tag = d.dt, uid = head.uid || '', e = head.e;
    out.tags.add(tag);
    if (!d.main) { // klemens dizisi (yalnız kontak taşıyan DT ana işlevsizdir: CIHAZLAR ayrıca bildirir)
      const own = d.terminals.filter((f) => !isCardPin(f.e)); // PLC kartının ucu raya dizilen klemens değildir
      if (own.length < d.terminals.length) out.plc.push({ key: `s:${uid || tag}`, tag, name: tOut('PLC kartı') });
      const T = own.map((f) => ({ tag: `${d.dt}:${f.pins[0] || '?'}`, kind: String(getTag(f.e, 'KTUR') ?? '').trim().toUpperCase(), uid: f.uid || '', catalogId: f.e.catalogId || null }));
      if (T.length) { const k = byNo.has(no) ? no : ''; out.terms.set(k, [...(out.terms.get(k) || []), ...T]); }
      continue;
    }
    // RCBO'nun iki açtırma elemanı vardır: devrenin koruma cihazıdır
    const kind = d.main.kind, block = d.mains.some((f) => f.block === 'VC_KORUMA_TETIK') ? 'VC_KORUMA_TETIK' : d.main.block;
    if (kind === 'motor') { out.field.push({ tag, name: tOut('Motor'), uid }); continue; }
    if (kind === 'pbno' || kind === 'pbnc' || kind === 'lamp') { out.door.push({ tag, name: kind === 'lamp' ? tOut('Sinyal lambası') : tOut('Buton'), uid, catalogId: e.catalogId || null }); continue; }
    if (kind === 'trip' && c) {
      const map = block === 'VC_KAK_TETIK' ? out.rcd : out.protect;
      if (!map.has(no)) { map.set(no, tag); continue; }
    }
    const n = out.devices.filter((v) => v.tag === tag).length; // anahtar etikettir: şema yeniden üretilince (yeni UID) kilitli konum kaybolmaz
    const x = { key: `s:${tag}${n ? `#${n + 1}` : ''}`, tag, no, uid, catalogId: e.catalogId || null };
    if (kind === 'coil') {
      const pw = d.capacity?.power > 0 || d.contacts.some((f) => f.kind === 'power');
      if (pw) Object.assign(x, { name: tOut('Kontaktör {cap}', { cap: d.capText }).trim(), mount: 'rail', kind: 'CONTACTOR' }, pick(CONTACTOR, +c?.In || estimateI(c, pn)));
      else Object.assign(x, { name: tOut('Röle {cap}', { cap: d.capText }).trim(), mount: 'rail', kind: 'RELAY', W: 22.5, H: 90, D: 90 });
    } else if (kind === 'drive') Object.assign(x, { name: tOut('Frekans çevirici'), mount: 'plate', kind: 'DRIVE' }, pick(DRIVE, +c?.P));
    else Object.assign(x, { name: block === 'VC_KAK_TETIK' ? tOut('Kaçak akım koruma şalteri') : tOut('Devre kesici'), mount: 'rail', kind: 'MCB', modules: Math.max(1, d.capacity?.power || 1) });
    out.devices.push(x);
  }
  // devrenin çizimi kopyalanmış (ikinci pompa): işaret kopyada da aynı devreyi gösterir ama cetvelde satırı yoktur
  for (const [k, list] of perKey) { const trips = list.filter((x) => x.trip).map((x) => x.tag); if (drawnN.get(k) && list.length > drawnN.get(k) && trips.length > 1) out.copies.push({ no: list[0].no, tags: trips }); }
  return out.tags.size ? out : null;
}
const estimateI = (c, pn) => (c ? (electricalP(c).Pel * 1000) / ((c.phase === '3F' ? Math.sqrt(3) * (+pn.U || 400) : +pn.U1 || 230) * (+c.cos || 0.85)) : 0);

// ---------------------------------------------------------------- tutarlılık

const CLAUSE = N_('IEC 61082-1 / IEC 81346-1 (belgeler arasında aynı nesneye aynı tanım)');
/** Bulgu kodları (MESAJLAR; paket "cabschem") */
export const SCHEM_CODES = {
  'PANO.SEMAESKI': { severity: 'warning', title: t('Şema pano cetveliyle uyuşmuyor'), fix: t('SEMAURET ile şemayı yeniden üretin (kilitli sayfada elle düzeltin)'), fixCmd: 'SEMAURET' },
  'PANO.SEMAYOK': { severity: 'info', title: t('Cetveldeki devre şemada yok'), fix: t('SEMAURET ile eksik devreleri üretin'), fixCmd: 'SEMAURET' },
  'PANO.CIHAZYOK': { severity: 'warning', title: t('Şema cihazı pano yerleşiminde yok'), fix: t('PANOYERLESIM: "Şemadaki cihazları yerleştir" seçeneğini açın ya da daha büyük muhafaza seçin; PLC kartını aynı etiketle ek cihaz olarak ekleyin'), fixCmd: 'PANOYERLESIM' },
  'PANO.KAPIYOK': { severity: 'info', title: t('Buton / lamba kapı yerleşiminde yok'), fix: t('PANOYERLESIM: "Kapı cihazlarını ekle"'), fixCmd: 'PANOYERLESIM' },
  'PANO.FAZLA': { severity: 'info', title: t('Pano yerleşimindeki cihaz şemada yok'), fix: t('Şemada DT\'yi ekleyin ya da ek cihazı / kapı cihazını kaldırın'), fixCmd: 'PANOYERLESIM' },
};
export const schemClause = () => t(CLAUSE);
const short = (l, n = 12) => (l.length > n ? `${l.slice(0, n).join(', ')} … (+${l.length - n})` : l.join(', '));

/** Sayfalardaki devreler: anahtar → {text, v: üretim anındaki değerler | null, edited(): sayfa elle değişmiş mi} */
function drawnCircuits(md) {
  const out = new Map();
  const recs = new Map(normalizeState(md.vcSchemgen).pages.map((p) => [p.pid, p]));
  for (const L of md.layouts || []) {
    const pd = typeof md.paperDoc === 'function' ? md.paperDoc(L) : L._doc;
    let hash = null;
    for (const id of pd?.order || []) {
      const e = pd.items.get(id)?.e;
      const mk = e?._sg && parseMarker(e._sg);
      if (!mk?.key) continue;
      let d = out.get(mk.key);
      if (!d) {
        const rec = recs.get(mk.pid);
        out.set(mk.key, d = { text: '', v: rec?.circuits.find((c) => c.key === mk.key)?.v || null, edited: () => !!rec && rec.hash !== (hash ??= pageHash(pd)) });
      }
      if (e.type === 'TEXT' || e.type === 'MTEXT') d.text += `\n${e.text}`;
    }
  }
  return out;
}
/** Değer metinde tek başına geçiyor mu ("5,5 kW", "15,5 kW" içinde sayılmaz) */
const hasToken = (text, v) => {
  for (let i = text.indexOf(v); i >= 0; i = text.indexOf(v, i + 1)) {
    if (!/[\p{L}\p{N}]$|\d[.,]$/u.test(text.slice(Math.max(0, i - 2), i)) && !/^(?:[\p{L}\p{N}]|[.,]\d)/u.test(text.slice(i + v.length, i + v.length + 2))) return true;
  }
  return false;
};
/** Ondalık ayırıcısı çıktı diline bağlıdır: "5,5 kW" ile "5.5 kW" aynı değerdir */
const decDot = (v) => (typeof v === 'string' ? v.replace(/(\d),(?=\d)/g, '$1.') : v);
/**
 * Çizimde eski kalan değerler. Üretim kaydı varsa (.vcad) ona bakılır: yalnız makronun gerçekten çizdiği değerler
 * karşılaştırılır. Elle değiştirilmiş sayfada yeni değer yazılmışsa güncel sayılır (faz düzeni denetlenemez). Kayıt yoksa
 * (DXF / DWG'den açılmış, eski dosya) yalnız çizimde aynı biçimde geçen başlık ve güç denetlenir.
 */
const squeeze = (s) => String(s).replace(/\s+/g, '');
/** Başlık sayfada duruyor mu: tek satırda ya da sütuna sığdırmak için bölünmüş ardışık satırlarda */
function hasTitle(text, title) {
  const L = text.split('\n').map(squeeze), want = squeeze(title);
  return L.some((_, i) => { let s = ''; for (let k = i; k < L.length && s.length < want.length; k++) s += L[k]; return s === want; });
}
function staleValues(c, d) {
  const txt = { ...circuitValues(c), PANO: c.panel }, now = drawnValues(c);
  if (d.v) {
    const diff = Object.keys(d.v).filter((k) => decDot(d.v[k]) !== decDot(now[k]));
    if (!diff.length) return [];
    const edited = d.edited();
    return diff.filter((k) => !edited || (k !== 'KUTUP' && !(txt[k] && ((k === 'BASLIK' && hasTitle(d.text, txt[k])) || hasToken(decDot(d.text.replace(/\n/g, ' ')), decDot(txt[k])))))).map((k) => (k === 'KUTUP' ? [c.phase || '3F', c.rcbo ? 'RCBO' : c.rcd ? t('KAK') : ''].filter(Boolean).join(' ') : txt[k]) || '—');
  }
  const bad = [];
  if (txt.BASLIK && d.text.includes(`${c.panel} / `) && !hasTitle(d.text, txt.BASLIK)) bad.push(txt.BASLIK);
  if (txt.P && /\d\s*kW/.test(d.text) && !hasToken(decDot(d.text), decDot(txt.P))) bad.push(txt.P);
  return bad;
}

/**
 * Şema ↔ cetvel ↔ yerleşim karşılaştırması.
 * @param {{md, pn, schem, A?, shared?}} o  A: analyzeCabinet sonucu (yoksa yalnız şema ↔ cetvel); shared: schemForPanel ile aynı önbellek
 * @returns {{code, severity, message, tags: string[]}[]}
 */
export function schemConsistency({ md, pn, schem, A = null, shared = {} }) {
  const out = [];
  if (!schem) return out;
  const F = (code, message, tags) => out.push({ code, severity: SCHEM_CODES[code].severity, message, tags });
  // şema ↔ pano cetveli (yalnız SEMAURET devreleri: elle çizilmiş şemada devre bağı yoktur)
  if (schem.circuits.size) {
    const set = normalizeState(md.vcSchemgen).settings;
    const cur = panelCircuits(pn, set.overrides);
    // bilerek üretilmeyen devre: "üretme" kuralı ya da kapalı besleme devreleri
    const skipped = (c) => { const s = c.start || (c.macro ? '' : matchRule(c, set.rules || DEFAULT_RULES)?.start); return s === 'skip' || (s === 'feeder' && !set.feeders && !c.start); };
    const ids = new Set([...cur.values()].map((x) => x.id));
    const gone = [...schem.circuits].filter((no) => !ids.has(no));
    if (gone.length) F('PANO.SEMAESKI', t('{panel}: şemadaki devre cetvelde yok: {list}', { panel: pn.name, list: short(gone) }), gone);
    for (const x of schem.copies || []) F('PANO.SEMAESKI', t('{panel}: devre {no} şemada {n} kez çizili ({list}); cetvelde tek satır — kopyalanan devreyi cetvele ekleyin', { panel: pn.name, no: x.no, n: x.tags.length, list: short(x.tags) }), x.tags);
    const miss = [...cur.values()].filter((x) => !schem.circuits.has(x.id) && !skipped(x.c)).map((x) => x.label);
    if (miss.length) F('PANO.SEMAYOK', t('{panel}: cetveldeki devre şemada yok: {list}', { panel: pn.name, list: short(miss) }), miss);
    const drawn = (shared.drawn ||= drawnCircuits(md));
    const old = [];
    for (const [key, { c, label }] of cur) {
      const d = drawn.get(key);
      const bad = d ? staleValues(c, d) : [];
      if (bad.length) old.push(`${label} (${bad.join('; ')})`);
    }
    if (old.length) F('PANO.SEMAESKI', t('{panel}: devre cetvelde değişti, şema eski değerde: {list}', { panel: pn.name, list: short(old, 6) }), old);
  }
  if (!A) return out;
  const placed = new Set((A.pack?.placed || []).map((p) => p.tag));
  const want = [...schem.protect.values(), ...schem.rcd.values(), ...schem.devices.map((d) => d.tag),
    ...(A.cab?.settings?.terminals === false ? [] : [...schem.terms.values()].flat().map((x) => x.tag))]; // "Çıkış klemenslerini ekle" kapalıysa klemens aranmaz
  const own = new Set((A.cab?.extra || []).map((x) => String(x.tag || '').trim())); // PLC kartları yerleşime ek cihaz olarak girilir
  for (const x of schem.plc || []) if (!own.has(x.tag)) want.push(x.tag);
  const lost = [...new Set(want.filter((x) => !placed.has(x)))];
  if (lost.length) F('PANO.CIHAZYOK', t('{panel}: şemadaki cihaz yerleşimde yok: {list}', { panel: pn.name, list: short(lost) }), lost);
  const door = new Set((A.cab?.door || []).map((d) => String(d.tag || '').trim()));
  const nodoor = schem.door.filter((d) => !door.has(d.tag) && !placed.has(d.tag)).map((d) => d.tag);
  if (nodoor.length) F('PANO.KAPIYOK', t('{panel}: kapıya yerleştirilmemiş: {list}', { panel: pn.name, list: short(nodoor) }), nodoor);
  const extra = [...(A.cab?.extra || []), ...(A.cab?.door || [])].map((x) => String(x.tag || '').trim()).filter((x) => x && !schem.tags.has(x));
  if (extra.length) F('PANO.FAZLA', t('{panel}: şemada olmayan cihaz: {list}', { panel: pn.name, list: short([...new Set(extra)]) }), extra);
  return out;
}

/** Kapıda olmayan buton / lambalar için sıralı konumlar (ön görünüş koordinatı, mm): soldan sağa, üst üçte birden aşağı */
export function doorPlacements(schem, enc, door = []) {
  const have = new Set(door.map((d) => String(d.tag || '').trim()));
  const step = 60, S = 30, D = 50, x0 = 60, y0 = Math.round(enc.H * 0.75);
  const busy = door.map((d) => [+d.x || 0, +d.y || 0, +d.W || S, +d.H || S]);
  const hit = (x, y) => busy.some(([a, b, w, h]) => x < a + w + 15 && a < x + S + 15 && y < b + h + 15 && b < y + S + 15);
  const out = [];
  let x = x0, y = y0;
  for (const d of schem?.door || []) {
    if (have.has(d.tag)) continue;
    while (y > 40) { if (x + S > enc.W - 40) { x = x0; y -= step; continue; } if (!hit(x, y)) break; x += step; }
    if (y <= 40) break;
    out.push({ tag: d.tag, name: d.name, x, y, W: S, H: S, D, ...(d.catalogId ? { catalogId: d.catalogId } : {}) });
    x += step;
  }
  return out;
}
