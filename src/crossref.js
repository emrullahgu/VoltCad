// Elektriksel çapraz referans (bobin ↔ kontak, kontak görüntüsü, kesinti noktaları) ve denetim bulguları — saf mantık, DOM yok.
// DWG dış referansı (src/xref.js, XREF) ile karıştırılmasın: bu modül şema sayfaları arasındaki başvurulardır.
// Arayüz: src/ext/devices.js (CAPRAZREF, CREFGIT …) · Model: src/devices.js · Belge: docs/features/devices.md
//
// Adres: sayfa ızgarasından (src/projstruct.js cellAddress) — varsayılan desen "/{S}.{C}" → "/3.4" (sayfa 3, sütun 4).
//   {Y} sayfa yapısı, {S} sayfa no, {C} sütun, {R} satır harfi. IEC 61082-1'deki ızgara (bölge) başvurusu fikri; biçim proje
//   kabulüdür. Aynı sayfadaki hedef için ayrı desen verilebilir (ör. ".{C}").
// Üretilen metin ve çizim:
//   - Kontak (ve bobinsiz cihazın yan işlevleri dışındaki yan işlevler): CREF özniteliği = ana işlevin (bobinin) adresi.
//   - Bobin: altında kontak görüntüsü (contact image) — her kontak için küçük sembol + uç adları + adres; KONTAKLAR
//     kapasitesindeki kullanılmamış kontaklar adressiz satır olarak. Görüntü kapalıysa bobinin CREF'i kontak adresleridir.
//     Görüntü nesneleri (LINE/ARC/TEXT) VC-CAPRAZREF katmanındadır ve _cref = "img:<bobin UID>" alanını taşır (DXF: XDATA).
//   - Kesinti noktaları: aynı adlılar eşleşir; zincir (her nokta bir sonrakini, sonuncusu bir öncekini gösterir) ya da yıldız
//     (merkez tüm ötekileri, ötekiler merkezi gösterir; merkez YILDIZ=1 özniteliği ya da sıradaki ilk nokta).
import { newItemId } from './itemid.js';
import { isFieldSymbol } from './plc/marks.js';
import { sameDevice } from './devtag.js';
import { cellAddress } from './projstruct.js';
import {
  projectModel, functionOrder, insertMatrix, applyM, pinWorld, symbolSize, setAttr, contactCounts, capacityExcess, pinClashes,
  FN_KINDS, fnShortOut, CONTACT_ORDER, CREF_TAG, STAR_TAG, ATTR_PLACE, pinsText,
} from './devices.js';
import { getTag } from './devtag.js';
import { natural } from './refdes.js';
import { t } from './i18n.js';

export const CREF_LAYER = 'VC-CAPRAZREF';
export const IMG_PREFIX = 'img:';
export const DEFAULTS = Object.freeze({
  pattern: '/{S}.{C}', samePattern: '', interrupt: 'chain', image: true, unused: true, auto: true, autoPins: true, maxList: 6,
});

/** Ayarlar (doc.vcCrossref) doğrulama; bilinmeyen alanlar atılır */
export function normalizeSettings(o) {
  const d = { ...DEFAULTS, fnMap: {} };
  if (!o || typeof o !== 'object') return d;
  const str = (v, max = 40) => String(v ?? '').slice(0, max);
  if (typeof o.pattern === 'string' && o.pattern.trim()) d.pattern = str(o.pattern);
  if (typeof o.samePattern === 'string') d.samePattern = str(o.samePattern);
  if (o.interrupt === 'star' || o.interrupt === 'chain') d.interrupt = o.interrupt;
  for (const k of ['image', 'unused', 'auto', 'autoPins']) if (typeof o[k] === 'boolean') d[k] = o[k];
  if (Number.isFinite(+o.maxList)) d.maxList = Math.min(50, Math.max(1, Math.round(+o.maxList)));
  if (o.fnMap && typeof o.fnMap === 'object') for (const [k, v] of Object.entries(o.fnMap)) if (typeof k === 'string' && (v === '' || FN_KINDS[v])) d.fnMap[k.slice(0, 255)] = v;
  return d;
}
/** Varsayılandan farklı mı (kaydetmeye değer) */
export function settingsDiffer(s) {
  const n = normalizeSettings(s);
  return Object.keys(DEFAULTS).some((k) => n[k] !== DEFAULTS[k]) || Object.keys(n.fnMap).length > 0;
}
export const settingsOf = (doc) => normalizeSettings(doc?.vcCrossref);

// ---------------------------------------------------------------- adres

/** İşlevin adresi; hedef ile kaynak aynı sayfadaysa (ve samePattern verilmişse) kısa desen. Sayfasızsa '' */
export function addressOf(target, from = null, opt = DEFAULTS) {
  if (!target?.page || !target.cell) return '';
  const same = from && from.page && from.page.name === target.page.name && opt.samePattern;
  return cellAddress(target.page.meta, target.cell, same ? opt.samePattern : opt.pattern || DEFAULTS.pattern);
}
const joinList = (arr, max) => (arr.length > max ? `${arr.slice(0, max).join(' ')} …(+${arr.length - max})` : arr.join(' '));

// ---------------------------------------------------------------- kesinti noktaları

/** Ad → sıralı kesinti noktaları (adsızlar ayrı) */
export function interruptGroups(points) {
  const m = new Map(), unnamed = [];
  for (const p of [...points].sort(functionOrder)) {
    const k = String(p.name || '').trim().toLocaleUpperCase('tr');
    if (!k) { unnamed.push(p); continue; }
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(p);
  }
  return { groups: m, unnamed };
}
/** Kesinti noktalarının beklenen CREF metinleri: Map<fn, text> */
export function interruptTexts(points, opt = DEFAULTS) {
  const out = new Map();
  const { groups, unnamed } = interruptGroups(points);
  for (const p of unnamed) out.set(p, '');
  for (const list of groups.values()) {
    if (list.length < 2) { out.set(list[0], ''); continue; }
    if (opt.interrupt === 'star') {
      const star = list.find((p) => /^(1|E|EVET|Y|YES|TRUE)$/i.test(String(getTag(p.e, STAR_TAG) ?? '').trim())) || list[0];
      const others = list.filter((p) => p !== star);
      out.set(star, joinList(others.map((p) => addressOf(p, star, opt)).filter(Boolean), opt.maxList ?? 6));
      for (const p of others) out.set(p, addressOf(star, p, opt));
    } else {
      list.forEach((p, i) => out.set(p, addressOf(list[i + 1] || list[i - 1], p, opt)));
    }
  }
  return out;
}

// ---------------------------------------------------------------- kontak görüntüsü

/** Görüntü satırları: kullanılan kontaklar (tür sırası, sonra sayfa sırası) + kapasitedeki boş yerler */
export function imageRows(dev, opt = DEFAULTS) {
  const rows = [];
  const contacts = [...dev.contacts].sort((a, b) => CONTACT_ORDER.indexOf(a.def.contact) - CONTACT_ORDER.indexOf(b.def.contact) || natural(a.bn || '', b.bn || '') || functionOrder(a, b));
  for (const f of contacts) rows.push({ kind: f.def.contact, pins: pinsText(f.pins), addr: addressOf(f, dev.main, opt), used: true, fn: f });
  if (opt.unused && dev.capacity) {
    const used = contactCounts(dev);
    for (const k of CONTACT_ORDER) for (let i = used[k]; i < dev.capacity[k]; i++) rows.push({ kind: k, pins: '', addr: '', used: false, fn: null });
    rows.sort((a, b) => CONTACT_ORDER.indexOf(a.kind) - CONTACT_ORDER.indexOf(b.kind) || (b.used - a.used));
  }
  return rows;
}

/** Eski görüntü genişlikleri (× sembol boyu): rc.6 ve öncesi 1.1 (uç adı ile adres birbirine giriyordu), sonrası 1.35 (uzun adres taşıyordu) */
const OLD_IMAGE_WIDTHS = [1.1, 1.35];
/** Açtırma elemanı kutusunun yarı yüksekliği (× sembol boyu; src/symbols.js VC_KORUMA_TETIK, VC_KAK_TETIK) */
const TRIP_HALF = 0.3;
/** Yazı genişliği / yüksekliği (Arial): her bilgisayarda aynı olmalı, yoksa görüntü her açılışta yeniden yazılır (geometry.js textWidth yazı tipine bağlıdır) */
const approxWidth = (s) => [...String(s)].reduce((w, c) => w + (/[\/.,:|' ]/.test(c) ? 0.39 : c === '-' ? 0.46 : /\d/.test(c) ? 0.78 : c < '\u2e80' ? 1 : 1.4), 0);
/** Küçük kontak simgesi (x, y merkez; h satır yüksekliği) */
function glyph(kind, x, y, h, P) {
  const L = (x1, y1, x2, y2) => ({ type: 'LINE', ...P, startPoint: { x: x + x1 * h, y: y + y1 * h, z: 0 }, endPoint: { x: x + x2 * h, y: y + y2 * h, z: 0 } });
  const top = [L(0, 0.4, 0, 0.15)], bot = [L(0, -0.4, 0, -0.15)];
  if (kind === 'nc') return [...top, L(0, 0.15, 0.13, 0.15), ...bot, L(0, -0.15, 0.17, 0.2)];
  if (kind === 'co') return [L(0.13, 0.4, 0.13, 0.15), L(0.13, 0.15, 0.05, 0.15), L(-0.13, 0.4, -0.13, 0.15), ...bot, L(0, -0.15, 0.17, 0.2)];
  const out = [...top, ...bot, L(0, -0.15, -0.17, 0.2)];
  if (kind === 'power') out.push({ type: 'ARC', ...P, center: { x, y: y + 0.15 * h, z: 0 }, radius: 0.05 * h, startAngle: Math.PI, endAngle: 2 * Math.PI, extrusionDirection: { x: 0, y: 0, z: 1 } });
  return out;
}

/**
 * Kontak görüntüsü nesneleri (bobinin alt ucunun, açtırma elemanında kutunun altında; dünya eksenine hizalı).
 * Satır: [simge] [uç adları] [adres]. Üstte ayırıcı çizgi, solda dikey eksen. Genişlik en uzun satıra göredir;
 * opt.oldWidth: eski düzen (sabit genişlik, açtırma elemanında kutunun ortasından başlar).
 */
export function imageEntities(dev, rows, opt = {}) {
  const main = dev.main;
  if (!main || !rows.length) return [];
  const owner = IMG_PREFIX + (main.uid || `id${main.id}`);
  const P = { layer: opt.layer || CREF_LAYER, colorIndex: 256, _cref: owner };
  const s = symbolSize(main.e);
  const [bx, by] = pinWorld(main.e, main.e && main.def.pins?.length ? main.def.pins.length - 1 : 0);
  const rh = 0.34 * s, th = 0.15 * s, old = opt.oldWidth, box = !main.def.pins?.length && !old; // açtırma elemanı kutusu
  const left = bx - (box ? 0.3 : 0.35) * s, gx = bx - (box ? 0.22 : 0.2) * s, tx = bx - (box ? 0.12 : 0.02) * s;
  const label = (r) => r.pins || (r.used ? '?' : fnShortOut(r.kind)), widest = (f) => th * Math.max(...rows.map((r) => approxWidth(f(r))));
  const w = old ? old * s : Math.max(box ? 0 : 1.35 * s, tx - left + widest(label) + 0.05 * s + widest((r) => r.addr || ''));
  const y0 = by - (box ? TRIP_HALF + 0.18 : 0.12) * s;
  const out = [
    { type: 'LINE', ...P, startPoint: { x: left, y: y0, z: 0 }, endPoint: { x: left + w, y: y0, z: 0 } },
    { type: 'LINE', ...P, startPoint: { x: left, y: y0, z: 0 }, endPoint: { x: left, y: y0 - rows.length * rh, z: 0 } },
  ];
  rows.forEach((r, i) => {
    const y = y0 - (i + 0.5) * rh;
    out.push(...glyph(r.kind, gx, y, rh, P));
    const T = (x, str, ha) => ({ type: 'TEXT', ...P, text: str, startPoint: { x, y, z: 0 }, endPoint: { x, y, z: 0 }, textHeight: th, rotation: 0, xScale: 1, halign: ha, valign: 2 });
    out.push(T(tx, label(r), 0));
    if (r.addr) out.push(T(left + w, r.addr, 2));
  });
  return out;
}
/**
 * Karşılaştırma için nesne imzası: yalnız görünen geometri ve yazı (kimlik, UID, tutamaç ve DXF okumasının eklediği
 * alanlar hariç; sayılar 9 anlamlı haneye, açılar [0, 2π) aralığına indirgenir) → DXF / .vcad gidiş-dönüşünde kararlı.
 */
const num = (v) => (Number.isFinite(v) ? +(+v).toPrecision(9) + 0 : null);
const ang = (a) => { const t = Math.PI * 2; const r = ((+a % t) + t) % t; return num(Math.abs(r - t) < 1e-9 ? 0 : r); };
const pt = (p) => (p ? [num(p.x), num(p.y)] : null);
// Her nesne bir kez metne çevrilir, metinler sıralanır (karşılaştırıcıda JSON.stringify çağrısı büyük projede tx kancasını yavaşlatıyordu)
const sig = (list) => list.map((e) => {
  const t = typeof e.text === 'object' && e.text ? e.text : e;
  return JSON.stringify([e.type, e.layer, pt(e.startPoint), e.type === 'TEXT' ? null : pt(e.endPoint), pt(e.center), num(e.radius), e.type === 'ARC' ? ang(e.startAngle) : null,
    e.type === 'ARC' ? ang(e.endAngle) : null, e.type === 'TEXT' ? String(t.text ?? '') : null, num(t.textHeight), t.halign || 0, t.valign || 0]);
}).sort().join('\n');

// ---------------------------------------------------------------- plan

const localId = newItemId;

/**
 * Proje genelinde çapraz referans planı (değişiklik uygulanmaz).
 * @param {object} doc  model belgesi (doc.vcRefdes yapı verisi, doc.vcCrossref ayarlar)
 * @param {{settings?, newId?: () => number, model?, onlyDoc?}} o  onlyDoc: yalnız bu alanın (model / pafta belgesi)
 *   değişiklikleri planlanır — işlem kancası için; model yine proje geneli kurulur, öteki alanların stale / stats'ı eksik kalır
 * @returns {{per: Map<doc, change[]>, model, stats: {attrs, images, removed}, stale: object[]}}
 *   stale: CREF metni güncel olmayan işlevler ({fn, want})
 */
export function planCrossref(doc, o = {}) {
  const opt = o.settings ? normalizeSettings(o.settings) : settingsOf(doc);
  const newId = o.newId || localId;
  const only = o.onlyDoc || null;
  const model = o.model || projectModel(doc, doc?.vcRefdes || null, { fnMap: opt.fnMap });
  const per = new Map();
  const push = (d, c) => { if (!per.has(d)) per.set(d, []); per.get(d).push(c); };
  const stats = { attrs: 0, images: 0, removed: 0 };
  const want = new Map(); // fn → CREF metni
  const imgOwners = new Map(); // owner key → {dev, doc, ents}
  for (const dev of model.devices) {
    const hasImg = dev.main && dev.contacts.length > 0;
    for (const f of dev.functions) {
      if (f === dev.main) continue;
      if (f.def.contact && !f.def.main) want.set(f, dev.main ? addressOf(dev.main, f, opt) : '');
      else if (f.def.main) want.set(f, ''); // ikincil ana işlev (ör. ikinci bobin): başvuru yok, bulgu verilir
    }
    if (dev.main) {
      if (hasImg && !opt.image) want.set(dev.main, joinList(dev.contacts.slice().sort(functionOrder).map((f) => addressOf(f, dev.main, opt)).filter(Boolean), opt.maxList));
      else want.set(dev.main, '');
      if (hasImg && opt.image && (!only || dev.main.doc === only)) {
        const rows = imageRows(dev, opt);
        const ents = imageEntities(dev, rows, opt);
        if (ents.length) imgOwners.set(ents[0]._cref, { dev, doc: dev.main.doc, ents, old: () => OLD_IMAGE_WIDTHS.map((oldWidth) => imageEntities(dev, rows, { ...opt, oldWidth })) });
      }
    }
  }
  // atanmamış yan işlevlerde eski başvuru kalmasın
  for (const f of model.unassigned) want.set(f, '');
  for (const [f, t] of interruptTexts(model.interrupts, opt)) want.set(f, t);
  // öznitelik değişiklikleri
  const stale = [];
  for (const [f, text] of want) {
    if ((f.cref || '') === (text || '') || (only && f.doc !== only)) continue;
    const it = f.doc.items.get(f.id);
    if (!it) continue;
    const before = structuredClone(it.e), after = structuredClone(it.e);
    setAttr(after, CREF_TAG, text, ATTR_PLACE[CREF_TAG]);
    push(f.doc, { id: f.id, before, after });
    stats.attrs++;
    stale.push({ fn: f, want: text });
  }
  // kontak görüntüleri: mevcut görüntü nesneleri (tüm alanlarda)
  const docs = only ? [only] : [doc, ...(doc?.layouts || []).map((L) => (typeof doc.paperDoc === 'function' ? doc.paperDoc(L) : L._doc)).filter(Boolean)];
  const existing = new Map(); // owner → [{doc, id, e}]
  for (const d of docs) for (const id of d.order || []) {
    const e = d.items.get(id)?.e;
    if (typeof e?._cref === 'string' && e._cref.startsWith(IMG_PREFIX)) { if (!existing.has(e._cref)) existing.set(e._cref, []); existing.get(e._cref).push({ doc: d, id, e }); }
  }
  for (const [owner, list] of existing) {
    const w = imgOwners.get(owner);
    // içeriği doğru, eski düzendeki görüntü yerinde kalır
    const cur = w && list.every((x) => x.doc === w.doc) ? sig(list.map((x) => x.e)) : null;
    if (cur != null && (cur === sig(w.ents) || w.old().some((x) => cur === sig(x)))) { imgOwners.delete(owner); continue; }
    for (const x of list) { push(x.doc, { id: x.id, before: structuredClone(x.e), after: null }); stats.removed++; }
  }
  for (const w of imgOwners.values()) {
    for (const e of w.ents) push(w.doc, { id: newId(), before: null, after: e });
    stats.images++;
    stale.push({ fn: w.dev.main, want: 'image' });
  }
  return { per, model, stats, stale, settings: opt };
}

/** Değişiklik sayısı */
export const changeCount = (per) => [...per.values()].reduce((s, ch) => s + ch.length, 0);

// ---------------------------------------------------------------- denetim (kural bulguları)

const ref = (f) => ({ sheet: f.sheet, id: f.id, uid: f.uid || null });
const where = (f) => `${f.sheet}${f.page ? ` s.${f.page.no}${f.cell ? ` ${f.cell.col}${f.cell.rowLabel}` : ''}` : ''}`;
const fnLabel = (f) => `${f.dt || t('(DT yok)')} ${FN_KINDS[f.kind]?.short || f.kind}${f.bn ? ' ' + f.bn : ''}`;

/** Kural kodları (src/rules.js bulgu şeması; paket CROSSREF_PACK) */
export const CODES = {
  NOMAIN: { code: 'CREF.BOBINYOK', severity: 'error', title: t('Kontağın ana işlevi (bobin / buton) yok'), fix: t('Aynı DT\'li bir bobin yerleştirin ya da kontağı KONTAKATA ile doğru cihaza bağlayın'), fixCmd: 'KONTAKATA' },
  MULTIMAIN: { code: 'CREF.COKBOBIN', severity: 'error', title: t('Cihazda birden çok ana işlev (bobin)'), fix: t('Fazla bobinin DT\'sini değiştirin (DTATA) ya da silin'), fixCmd: 'DTATA' },
  NODT: { code: 'CREF.DTYOK', severity: 'warning', title: t('Yan işlev bir cihaza bağlı değil (DT yok)'), fix: t('KONTAKATA ile cihaza bağlayın'), fixCmd: 'KONTAKATA' },
  PINCLASH: { code: 'CREF.UCCAKISMA', severity: 'error', title: t('Cihaz içinde aynı uç adı birden çok işlevde'), fix: t('BN özniteliğini düzeltin ya da UCNUM ile yeniden numaralayın'), fixCmd: 'UCNUM' },
  NOPINS: { code: 'CREF.UCYOK', severity: 'info', title: t('Uç adları (BN) boş'), fix: t('UCNUM ile eksik uç adlarını atayın'), fixCmd: 'UCNUM' },
  CAPACITY: { code: 'CREF.KAPASITE', severity: 'error', title: t('Kontak sayısı cihaz kapasitesini aşıyor'), fix: t('KONTAKLAR özniteliğini (ör. 3P+2NO+2NC) ya da kontakları düzeltin'), clause: t('KONTAKLAR özniteliği') },
  CAPBAD: { code: 'CREF.KAPASITEMETNI', severity: 'warning', title: t('KONTAKLAR özniteliği anlaşılamadı'), fix: t('Biçim: 3P+2NO+1NC (P/G ana, NO/NA kapayan, NC/NK açan, CO/DK değişken)') },
  INTSINGLE: { code: 'CREF.KESINTITEK', severity: 'warning', title: t('Kesinti noktasının eşi yok'), fix: t('Aynı adlı ikinci kesinti noktasını yerleştirin ya da adı düzeltin') },
  INTNONAME: { code: 'CREF.KESINTIADSIZ', severity: 'warning', title: t('Kesinti noktasının adı (KESINTI) boş'), fix: t('KESINTI özniteliğine potansiyel adını yazın (ör. 24V+, L1)') },
  NOPAGE: { code: 'CREF.SAYFADISI', severity: 'unchecked', title: t('İşlev hiçbir sayfa ızgarasında değil (adres hesaplanamaz)'), fix: t('Sembolü bir paftaya / görünüm penceresine taşıyın ya da SAYFA ile ızgara tanımlayın'), fixCmd: 'SAYFA' },
  STALE: { code: 'CREF.ESKI', severity: 'info', title: t('Çapraz başvuru metni / kontak görüntüsü güncel değil'), fix: t('CAPRAZREF ile güncelleyin'), fixCmd: 'CAPRAZREF' },
};
const CLAUSE = t('IEC 81346-1 (cihaz / işlev), IEC 61082-1 (çapraz başvuru); uç adları IEC 60947-1 Ek L alışkanlığı');

/**
 * Çapraz referans ve cihaz işlevi denetimi → ham bulgular (src/rules.js makeFinding biçimine uygun).
 * @returns {object[]} {code, severity, message, refs: {ents, uids}, fix, fixCmd, clause, key?}
 */
export function crossrefFindings(doc, o = {}) {
  const plan = o.plan || planCrossref(doc, o);
  const { model } = plan;
  const out = [];
  const F = (C, fns, message, key = '') => out.push({
    code: C.code, severity: C.severity, message, fix: C.fix, fixCmd: C.fixCmd || null, clause: C.clause || CLAUSE,
    refs: { ents: fns.map(ref), uids: fns.map((f) => f.uid).filter(Boolean) }, ...(key ? { key } : {}),
  });
  for (const dev of model.devices) {
    const needs = dev.functions.filter((f) => f.def.needsMain);
    if (needs.length && !dev.main) for (const f of needs) F(CODES.NOMAIN, [f], t('{fn} ({where}): {dev} cihazının bobini / ana işlevi yok', { fn: fnLabel(f), where: where(f), dev: dev.full }));
    // bir cihazda tek bobin / lamba / motor; buton öğeleri (açan + kapayan) birden çok olabilir; aileler karışmamalı
    // (uçları ayrık öğeler — ışıklı buton, iki bobinli röle, RCBO açtırıcıları — tek cihazdır: src/devtag.js sameDevice)
    const pb = (f) => f.kind === 'pbno' || f.kind === 'pbnc';
    if (dev.mains.some((a, i) => dev.mains.some((b, j) => j > i && !(pb(a) && pb(b)) && !sameDevice(a, b)))) {
      F(CODES.MULTIMAIN, dev.mains, t('{dev}: {n} ana işlev ({list})', { dev: dev.full, n: dev.mains.length, list: dev.mains.map((f) => `${FN_KINDS[f.kind].short} ${where(f)}`).join('; ') }));
    }
    for (const c of pinClashes(dev)) F(CODES.PINCLASH, c.fns, t('{dev}: "{pin}" ucu {n} işlevde ({list})', { dev: dev.full, pin: c.pin, n: c.fns.length, list: c.fns.map(where).join('; ') }), c.pin);
    const noPins = dev.functions.filter((f) => !f.pins.length && (f.def.contact || f.def.terminal));
    if (noPins.length) F(CODES.NOPINS, noPins, t('{dev}: {n} işlevin uç adı (BN) boş', { dev: dev.full, n: noPins.length }));
    if (dev.capText && !dev.capacity) F(CODES.CAPBAD, [dev.main || dev.functions[0]], t('{dev}: KONTAKLAR "{text}" anlaşılamadı', { dev: dev.full, text: dev.capText }));
    const ex = capacityExcess(dev);
    if (ex.length) F(CODES.CAPACITY, [dev.main, ...dev.contacts.filter((f) => ex.some((x) => x.kind === f.def.contact))].filter(Boolean), t('{dev}: {list} (kapasite {cap})', { dev: dev.full, list: ex.map((x) => `${FN_KINDS[x.kind].short} ${x.used}/${x.cap}`).join(', '), cap: dev.capText }));
  }
  for (const f of model.unassigned) if ((f.def.needsMain || f.def.terminal) && !isFieldSymbol(f.e)) F(CODES.NODT, [f], t('{fn} ({where}): DT yok — hiçbir cihaza bağlı değil', { fn: FN_KINDS[f.kind].label, where: where(f) }));
  const { groups, unnamed } = interruptGroups(model.interrupts);
  for (const f of unnamed) F(CODES.INTNONAME, [f], t('Kesinti noktası ({where}): KESINTI adı boş', { where: where(f) }));
  for (const [name, list] of groups) if (list.length < 2) F(CODES.INTSINGLE, list, t('Kesinti noktası "{name}" ({where}): eşi yok', { name, where: where(list[0]) }));
  // adres hesaplanamayan işlevler (yalnız çapraz başvurusu olanlar)
  const refd = new Set();
  for (const dev of model.devices) if (dev.main && dev.contacts.length) { refd.add(dev.main); for (const f of dev.contacts) refd.add(f); }
  for (const list of groups.values()) if (list.length > 1) for (const f of list) refd.add(f);
  for (const f of refd) if (!f.page || !f.cell) F(CODES.NOPAGE, [f], t('{fn} ({sheet}): sayfa ızgarasında değil — adresi "?"', { fn: fnLabel(f), sheet: f.sheet }));
  // güncel olmayan başvuru metinleri / görüntüler
  for (const s of plan.stale) F(CODES.STALE, [s.fn], s.want === 'image' ? t('{dt} kontak görüntüsü güncel değil ({where})', { dt: s.fn.dt || '', where: where(s.fn) }) : t('{fn} ({where}): başvuru "{from}" → "{to}"', { fn: fnLabel(s.fn), where: where(s.fn), from: s.fn.cref || '', to: s.want }));
  return out;
}

/**
 * Kural paketi (src/rules.js registerPack). Tek "project" kapsamlı değerlendirme önbelleğe alınır; her kural kendi
 * kodundaki bulguları döndürür. ctx.doc: model belgesi.
 */
const cache = new WeakMap();
const findingsFor = (ctx) => {
  if (!ctx?.doc) return [];
  if (!cache.has(ctx)) { let r = []; try { r = crossrefFindings(ctx.doc); } catch (err) { ctx.errors?.push?.({ pack: 'crossref', rule: null, message: String(err?.message || err) }); } cache.set(ctx, r); }
  return cache.get(ctx);
};
export const CROSSREF_PACK = {
  id: 'crossref', name: t('Cihaz işlevleri ve çapraz referans'), version: '1', source: 'schem',
  desc: t('Bobin ↔ kontak, kontak kapasitesi, uç adları, kesinti noktaları ve güncel olmayan çapraz başvurular (CAPRAZREF)'),
  rules: Object.values(CODES).map((C) => ({
    code: C.code, scope: 'project', severity: C.severity, title: C.title, clause: C.clause || CLAUSE, fix: C.fix, fixCmd: C.fixCmd || null,
    check: (t, ctx) => findingsFor(ctx).filter((f) => f.code === C.code),
  })),
};
