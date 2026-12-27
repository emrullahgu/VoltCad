// Tel (iletken) numaralama: şemalar, tel etiketi yerleşimi, yeniden numaralama, tel listesi — saf mantık, DOM yok.
// Arayüz: src/ext/schemnet.js (TELNUM) · Ağ: src/schemnet.js · Belge: docs/features/schemnet.md
//
// Numara birimi SİNYALDİR (bir sinyalin tüm telleri aynı numarayı taşır; araştırma belgesi §3.1 E6). Şemalar:
//   sequential  sıralı: {N} (tüm projede sayfa → sütun → yukarıdan aşağı sırayla)
//   page        sayfa / sütun: {S}.{C}.{N} — N her sayfa + sütunda yeniden başlar
//   potential   potansiyele göre: adlı potansiyelin tüm sinyalleri potansiyel adını alır ({POT}; "{POT}.{n}" ile alt sayaç);
//               adsız sinyaller "unnamed" biçimiyle sıralı numaralanır
// Biçim belirteçleri: {N} sayaç, {n} potansiyel içi alt sayaç, {POT} potansiyel adı, {S} sayfa no, {C} sütun, {R} satır harfi.
// "keep": numarası olan sinyaller korunur (elle numara dahil), yeni sinyaller boş numaraları alır. Fikir: QElectroTech
// autoNum (biçim belirteçli sayaçlar; GPL-2.0-or-later) — kod kopyalanmadı.
// Numara telin kendisinde (e._wire.no) tutulur; tel etiketi VC-TELNO katmanında TEXT nesnesidir (_wno = tel anahtarı).
import { wireMid, wireEnds, wireFlipped, locAddress, potKey, BRIDGE_TAG } from './schemnet.js';
import { getTag } from './devtag.js';
import { natural } from './refdes.js';
import { symbolSize } from './devices.js';
import { t, tn } from './i18n.js';

export const WNO_LAYER = 'VC-TELNO';
export const SCHEMES = {
  sequential: { label: t('Sıralı (1, 2, 3 …)'), format: '{N}' },
  page: { label: t('Sayfa / sütun ({S}.{C}.{N})'), format: '{S}.{C}.{N}' },
  potential: { label: t('Potansiyele göre (L1, N, 24V …)'), format: '{POT}', unnamed: '{N}' },
};
export const DEFAULTS = Object.freeze({ scheme: 'sequential', format: '', unnamed: '', start: 1, keep: false, place: 'wire', height: 0, only: 'all' });

/** Seçenek doğrulama */
export function normalizeOptions(o = {}) {
  const d = { ...DEFAULTS };
  if (!o || typeof o !== 'object') return d;
  if (SCHEMES[o.scheme]) d.scheme = o.scheme;
  for (const k of ['format', 'unnamed']) if (typeof o[k] === 'string') d[k] = o[k].slice(0, 60);
  if (Number.isFinite(+o.start)) d.start = Math.max(0, Math.round(+o.start));
  if (typeof o.keep === 'boolean') d.keep = o.keep;
  if (['wire', 'signal', 'none'].includes(o.place)) d.place = o.place;
  if (Number.isFinite(+o.height) && +o.height > 0) d.height = +o.height;
  return d;
}
/** Biçimi uygular */
export function formatNo(fmt, tok) {
  return String(fmt).replace(/\{(POT|N|n|S|C|R)\}/g, (m, k) => (tok[k] == null ? '' : String(tok[k]))).trim();
}
/** Sinyalin mevcut numarası (tellerinde en sık geçen) ya da '' */
export function signalNo(s) {
  const cnt = new Map();
  for (const w of s.wires) { const n = String(w.data?.no ?? '').trim(); if (n) cnt.set(n, (cnt.get(n) || 0) + 1); }
  let best = '', bc = 0;
  for (const [n, c] of cnt) if (c > bc || (c === bc && natural(n, best) < 0)) { best = n; bc = c; }
  return best;
}

/**
 * Aynı numarayı taşıması yanlış olmayan sinyaller: numarası aynı olan klemensin iki yanı ve köprülü klemensler tek iletkendir. Kontak
 * ya da butonun iki yanı aynı potansiyelde sayılsa da ayrı tellerdir. @returns {(s: signal) => signal} grubun temsilcisi
 */
function conductorOf(sn) {
  const up = new Map(), find = (s) => { while (up.has(s)) s = up.get(s); return s; };
  const join = (a, b) => { const x = a && find(a), y = b && find(b); if (x && y && x !== y && signalNo(a) === signalNo(b)) up.set(y, x); };
  const bridge = new Map();
  for (const f of sn.fns || []) {
    if (!f.def?.terminal) continue;
    const sg = sn.pinsOf(f).map((p) => sn.signalOf(p)), b = String(getTag(f.e, BRIDGE_TAG) ?? '').trim();
    for (const s of sg) join(sg[0], s);
    if (!b) continue;
    const k = `${f.full || f.dt || ''}|${potKey(b)}`;
    if (bridge.has(k)) join(bridge.get(k), sg[0]); else bridge.set(k, sg[0]);
  }
  return find;
}
/** Biçimde sayaç var mı: varsa numara iletkene özgüdür */
const hasN = (f) => /\{[Nn]\}/.test(f);

/**
 * Numara planı.
 * @param {object} sn buildSchemNet çıktısı
 * @param {object} opt normalizeOptions alanları; only: 'all' | Set<signal> (yalnız bu sinyaller yeniden numaralanır)
 * @returns {{numbers: Map<signal, string>, wires: Map<wire, string>, kept: number, warnings: string[]}}
 */
export function planWireNumbers(sn, opt = {}) {
  const o = normalizeOptions(opt);
  const only = opt.only instanceof Set ? opt.only : null;
  const fmt = o.format || SCHEMES[o.scheme].format;
  const unnamedFmt = o.unnamed || SCHEMES[o.scheme].unnamed || '{N}';
  const sigs = sn.signals.filter((s) => s.wires.length);
  const numbers = new Map();
  const used = new Set();
  let kept = 0, renewed = 0;
  const owner = new Map(), cond = conductorOf(sn); // korunan numara → iletken
  const isNamed = (s) => o.scheme === 'potential' && !!(s.potential?.named && s.potential.name && !s.potential.conflict);
  const counted = (s) => o.keep && hasN(o.scheme === 'potential' && !isNamed(s) ? unnamedFmt : fmt); // sinyalin biçimi sayaçlı mı
  if (o.keep) { // numaranın sahibi en eski tel (kopyalar sonra eklenmiştir)
    const first = (s) => Math.min(...s.wires.map((w) => w.id));
    for (const s of [...sigs].sort((a, b) => first(a) - first(b))) { const cur = signalNo(s); if (cur && !owner.has(cur)) owner.set(cur, cond(s)); }
  }
  // korunanlar (keep ya da kapsam dışı sinyaller)
  for (const s of sigs) {
    let cur = signalNo(s);
    // kopyalanmış devre: aynı numara başka bir iletkende zaten tutulduysa korunmaz, yeni numara alır
    if (cur && counted(s) && (!only || only.has(s)) && owner.get(cur) !== cond(s)) { cur = ''; renewed++; }
    if (cur && (o.keep || (only && !only.has(s)))) { numbers.set(s, cur); used.add(cur); kept++; }
    else if (only && !only.has(s)) numbers.set(s, '');
  }
  const counters = new Map();
  const warnings = [];
  const next = (scope, build) => {
    let n = counters.get(scope) ?? o.start;
    let txt = build(n);
    // sayaçsız biçim ({N} yok; ör. yazılırken "{S}.{C}."): numara sayaçla değişmez — çakışma kabul edilir, döngü yok
    if (txt === build(n + 1)) {
      if (used.has(txt) && !warnings.length) warnings.push(t('Biçimde {N} sayacı yok: aynı numara birden çok sinyale verilecek'));
      counters.set(scope, n + 1);
      used.add(txt);
      return txt;
    }
    n++;
    while (used.has(txt) && n < o.start + 1e6) { txt = build(n); n++; }
    counters.set(scope, n);
    used.add(txt);
    return txt;
  };
  const sub = new Map(); // potansiyel adı → alt sayaç (aynı ad ayrı sayfalarda ayrı potansiyel nesnesidir)
  for (const s of sigs) {
    if (numbers.has(s)) continue;
    const loc = s.loc || {};
    const tok = { S: loc.page?.no ?? '', C: loc.cell?.col ?? '', R: loc.cell?.rowLabel ?? '' };
    let no;
    if (isNamed(s)) {
      const p = s.potential;
      const pk = potKey(p.name);
      let k = sub.get(pk) || 0;
      do { k++; no = formatNo(fmt, { ...tok, POT: p.name, n: k, N: k }); } while (hasN(fmt) && used.has(no)); // korunan "L1.1" ikinci kez verilmez
      sub.set(pk, k);
      used.add(no);
    } else if (o.scheme === 'potential') {
      no = next('*', (n) => formatNo(unnamedFmt, { ...tok, POT: '', n: 1, N: n }));
    } else if (o.scheme === 'page') {
      no = next(`${tok.S}|${tok.C}`, (n) => formatNo(fmt, { ...tok, POT: s.potential?.name || '', n: 1, N: n }));
    } else {
      no = next('*', (n) => formatNo(fmt, { ...tok, POT: s.potential?.name || '', n: 1, N: n }));
    }
    numbers.set(s, no);
  }
  const wires = new Map();
  for (const s of sigs) { const no = numbers.get(s); for (const w of s.wires) wires.set(w, only && !only.has(s) ? String(w.data?.no ?? '') : no); }
  return { numbers, wires, kept, renewed, options: o, warnings, only };
}

/** Tel etiketi (TEXT) — en uzun parçanın ortasında; dikey parçada 90° döndürülmüş, telin solunda */
export function labelEntity(w, no, h) {
  const m = wireMid(w.pts);
  const vertical = Math.abs(m.dy) > Math.abs(m.dx);
  const off = 0.35 * h;
  const x = vertical ? m.x - off : m.x, y = vertical ? m.y : m.y + off;
  return {
    type: 'TEXT', layer: WNO_LAYER, colorIndex: 256, text: String(no), startPoint: { x, y, z: 0 }, endPoint: { x, y, z: 0 },
    textHeight: h, rotation: vertical ? Math.PI / 2 : 0, xScale: 1, halign: 1, valign: 1, _wno: w.key,
  };
}
const sameLabel = (a, b) => a.text === b.text && Math.abs(a.startPoint.x - b.startPoint.x) < 1e-9 && Math.abs(a.startPoint.y - b.startPoint.y) < 1e-9
  && Math.abs((a.rotation || 0) - (b.rotation || 0)) < 1e-9 && Math.abs(a.textHeight - b.textHeight) < 1e-9 && a.layer === b.layer;

/** Alanın varsayılan etiket yüksekliği: şema sembol boyunun 0,18'i (sembol yoksa 2,5) */
export function defaultHeight(sn, sp) {
  const s = sn.fns.filter((f) => f.doc === sp.doc).map((f) => symbolSize(f.e)).sort((a, b) => a - b);
  return s.length ? 0.18 * s[s.length >> 1] : 2.5;
}

/**
 * Plan → belge değişiklikleri (tel verisi + etiketler). plan.only varsa öteki sinyallerin etiketlerine dokunulmaz.
 * @param {object} sn
 * @param {object} plan planWireNumbers çıktısı
 * @param {{newId: () => number, place?, height?}} o
 * @returns {{per: Map<doc, change[]>, stats: {wires, labelsAdded, labelsRemoved, labelsChanged}}}
 */
export function wireNumberChanges(sn, plan, o = {}) {
  const opt = { ...plan.options, ...o };
  const per = new Map();
  const push = (d, c) => { if (!per.has(d)) per.set(d, []); per.get(d).push(c); };
  const stats = { wires: 0, labelsAdded: 0, labelsRemoved: 0, labelsChanged: 0 };
  // tel verisi
  for (const [w, no] of plan.wires) {
    const cur = String(w.data?.no ?? '');
    if (cur === no) continue;
    const it = w.doc.items.get(w.id);
    if (!it) continue;
    const before = structuredClone(it.e), after = structuredClone(it.e);
    const d = { ...(after._wire && typeof after._wire === 'object' ? after._wire : {}) };
    if (no) d.no = no; else delete d.no;
    if (Object.keys(d).length) after._wire = d; else delete after._wire;
    push(w.doc, { id: w.id, before, after });
    stats.wires++;
  }
  // etiketler
  const want = new Map(); // tel anahtarı → {w, e}
  const heights = new Map();
  for (const s of sn.signals) {
    if (!s.wires.length || (plan.only && !plan.only.has(s))) continue;
    const list = opt.place === 'none' ? [] : opt.place === 'signal' ? [[...s.wires].sort((a, b) => (b.mid?.len ?? 0) - (a.mid?.len ?? 0))[0]] : s.wires;
    for (const w of list) {
      const no = plan.wires.has(w) ? plan.wires.get(w) : String(w.data?.no ?? '');
      if (!no) continue;
      if (!heights.has(w.sp)) heights.set(w.sp, opt.height > 0 ? opt.height : defaultHeight(sn, w.sp));
      want.set(w.key, { w, e: labelEntity(w, no, heights.get(w.sp)) });
    }
  }
  for (const sp of sn.spaces) {
    for (const id of sp.doc.order || []) {
      const e = sp.doc.items.get(id)?.e;
      if (e?._wno == null) continue;
      const k = String(e._wno);
      if (plan.only && !plan.only.has(sn.byWire.get(k)?.signal)) continue;
      const wnt = want.get(k);
      if (wnt && wnt.w.doc === sp.doc && !wnt.done) {
        wnt.done = true;
        if (sameLabel(e, wnt.e)) continue;
        push(sp.doc, { id, before: structuredClone(e), after: { ...structuredClone(e), ...wnt.e } });
        stats.labelsChanged++;
      } else { push(sp.doc, { id, before: structuredClone(e), after: null }); stats.labelsRemoved++; }
    }
  }
  const newId = o.newId || (() => { throw new Error('wireNumberChanges: newId gerekli'); });
  for (const x of want.values()) {
    if (x.done) continue;
    push(x.w.doc, { id: newId(), before: null, after: x.e });
    stats.labelsAdded++;
  }
  return { per, stats };
}

// ---------------------------------------------------------------- tel listesi

/**
 * Tel listesi satırları (rapor kaynağı "wires").
 * @param {object} sn
 * @param {{cableOf?: (wire) => {cable, core}|null}} o
 */
export function wireRows(sn, o = {}) {
  const rows = [];
  for (const w of [...sn.wires].sort((a, b) => (a.signal.index - b.signal.index) || natural(a.key, b.key))) {
    const ends = wireEnds(sn, w), [from, to] = wireFlipped(w) ? ends.reverse() : ends;
    const c = o.cableOf?.(w) || null;
    rows.push({
      no: String(w.data?.no ?? ''), from, to, potential: w.potential?.name || '', potType: w.potential?.type || '', signal: w.signal?.key || '',
      color: w.data?.color || '', cs: w.data?.cs ?? '', cable: c?.cable || '', core: c?.core || '', page: w.loc?.page?.no ?? '',
      address: locAddress(w.loc, sn.pattern), sheet: w.sheet, uid: w.uid || '',
    });
  }
  return rows;
}

// ---------------------------------------------------------------- denetim

export const CODES = {
  DUP: { code: 'TEL.NOCIFT', severity: 'warning', title: t('Aynı tel numarası farklı potansiyellerde'), fix: t('TELNUM ile yeniden numaralayın'), fixCmd: 'TELNUM' },
  MISSING: { code: 'TEL.NOYOK', severity: 'info', title: t('Numarasız teller (numaralama kullanılan projede)'), fix: t('TELNUM ile eksik numaraları atayın (mevcutları koru)'), fixCmd: 'TELNUM' },
  MIXED: { code: 'TEL.SINYALNO', severity: 'warning', title: t('Bir sinyalin tellerinde farklı numaralar'), fix: t('TELNUM ile yeniden numaralayın'), fixCmd: 'TELNUM' },
};
const CLAUSE = t('IEC 62491 (kablo ve iletken etiketleme); IEC 61082-1');
const wref = (w) => ({ sheet: w.sheet, id: w.id, uid: w.uid || null });

/** Tel numarası bulguları (ham) */
export function wireFindings(sn) {
  const out = [];
  const F = (C, ws, message, key = '') => { const ents = ws.map(wref); out.push({ code: C.code, severity: C.severity, message, fix: C.fix, fixCmd: C.fixCmd, clause: CLAUSE, refs: { ents, uids: ents.map((r) => r.uid).filter(Boolean) }, ...(key ? { key } : {}) }); };
  const wn = sn.settings?.wn ? normalizeOptions(sn.settings.wn) : null; // TELNUM ayarı: sayaçlı biçimde her iletkenin numarası ayrıdır
  const unique = !!wn && wn.scheme !== 'potential' && hasN(wn.format || SCHEMES[wn.scheme].format), cond = conductorOf(sn);
  const byNo = new Map();
  let numbered = 0;
  const missing = [];
  for (const w of sn.wires) {
    const no = String(w.data?.no ?? '').trim();
    if (!no) { missing.push(w); continue; }
    numbered++;
    if (!byNo.has(no)) byNo.set(no, []);
    byNo.get(no).push(w);
  }
  for (const [no, ws] of byNo) {
    const pots = new Set(ws.map((w) => w.potential)), conds = unique ? new Set(ws.map((w) => cond(w.signal))) : pots;
    if (pots.size === 1 && conds.size > 1) F(CODES.DUP, ws, t('"{no}" numarası {pot} potansiyelinde birbirine bağlı olmayan {n} ayrı telde', { no, n: conds.size, pot: ws[0].potential?.name || t('adsız') }), potKey(no));
    if (pots.size > 1) F(CODES.DUP, ws, t('"{no}" numarası {n} ayrı potansiyelde ({list})', { no, n: pots.size, list: [...pots].map((p) => p?.name || t('adsız')).join(', ') }), potKey(no));
  }
  for (const s of sn.signals) {
    const nos = new Set(s.wires.map((w) => String(w.data?.no ?? '').trim()).filter(Boolean));
    if (nos.size > 1) F(CODES.MIXED, s.wires, t('Sinyal {signal}: telleri {list} numaralarını taşıyor', { signal: s.name || s.key, list: [...nos].join(', ') }), [...nos].sort().join('|'));
  }
  if (numbered && missing.length) F(CODES.MISSING, missing.slice(0, 200), tn('{n} tel numarasız ({numbered} tel numaralı)', missing.length, { numbered }));
  return out;
}
