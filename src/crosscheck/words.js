// Çapraz kontrol — sözlük: cetvel sütun başlıkları (Türkçe, İngilizce, çizimin çıktı dili), başlık yazılarından pano adı, özet satırları.
// Saf mantık, DOM yok. Belge: docs/arastirma/2026-12-28-capraz-kontrol.md
import { tOut, getOutLang } from '../i18n.js';
import { fold, NUM, parseNum, parsePower, parseCable, parseLength, parseBreaker, parseRcd, looksLikeBoard, CERTAIN, PROBABLE } from './values.js';

// ------------------------------------------------------------------ sütun başlıkları

const rx = (s) => new RegExp(`^(?:${s})$`);
/** [tür, kalıp, öncelik]; sıra önemlidir: ilk uyan kazanır */
const HEAD = [
  ['no', rx('(?:DEVRE|LINYE|HAT|SORTI|CIKIS|CIRCUIT|CCT|CKT|LINE|WAY|FEEDER)\\s*(?:NO|NR|NUMARASI|NUMBER|#)\\.?|CCT\\.?|CKT\\.?|DEVRE|LINYE|CIRCUIT|WAYS?'), 2],
  ['no', rx('NO\\.?|NR\\.?|#|S\\.?\\s*NO\\.?|SIRA(?:\\s*NO\\.?)?|ITEM|POS\\.?'), 1],
  ['x', rx('(?:TALEP|DEMAND|ESZAMANLI)\\s*(?:GUCU?|POWER|LOAD)?')],
  ['cos', rx('COS\\s*[^A-Z]*(?:FI|PHI)?|PF|POWER FACTOR|GUC KATSAYISI')],
  ['x', rx('%?\\s*E|%?\\s*DU|DU\\s*%?|GERILIM DUSUMU|G\\.?\\s*DUSUMU|VOLTAGE DROP|V\\.?D\\.?|IZ\'?|IK\\d?|ICN|ZS|ES\\s*ZAMANLILIK|KUTUP(?:\s*SAYISI)?|POLES?|AMPS?|DAMAR(?:\s*SAYISI)?|CORES?|NOTLAR|NOT|NOTES?|REMARKS?|VERIM|GERILIM|VOLTAGE|VOLT')],
  ['desc', rx('ACIKLAMA(?:LAR)?|(?:YUKUN\\s*)?(?:CINSI|TANIMI|ADI)|YUK(?:\\s*(?:CINSI|ADI|TANIMI))?|TANIM|DESCRIPTION|LOAD\\s*(?:NAME|DESCRIPTION|SERVED)|MAHAL(?:\\s*ADI)?|BESLEDIGI\\s*YER|KULLANIM\\s*YERI|(?:DEVRE|LINYE)\\s*ADI|DESIGNATION|SERVED|ALICI(?:LAR)?|TUKETICI|SERVICE')],
  ['nPriz', rx('PRIZ(?:LER)?(?:\\s*(?:ADEDI|SAYISI|ADET))?|(?:SOCKETS?|OUTLETS?|RECEPTACLES?)(?:\\s*(?:QTY|NO|COUNT))?')],
  ['nLight', rx('(?:ARMATUR|AYDINLATMA|LAMBA)(?:LER|LAR)?(?:\\s*(?:ADEDI|SAYISI|ADET))?|(?:LIGHTS?|LUMINAIRES?|LAMPS?|LIGHTING)(?:\\s*(?:QTY|COUNT))?')],
  ['phase', rx('FAZ(?:I|LAR)?|PHASES?|PH\\.?')],
  ['pR', rx('R(?:\\s*FAZI)?|L1')], ['pS', rx('S(?:\\s*FAZI)?|L2')], ['pT', rx('T(?:\\s*FAZI)?|L3')],
  ['P', rx('P|PN|PK|GUC(?:U)?|KURULU\\s*GUC(?:U)?|TOPLAM\\s*GUC|POWER|INSTALLED(?:\\s*(?:POWER|LOAD))?|CONNECTED\\s*LOAD|LOAD|KW|WATT|W')],
  ['I', rx('I|IB|AKIM(?:I)?|CURRENT|(?:YUK|DESIGN|LOAD)\\s*(?:AKIMI|CURRENT)')],
  ['rcd', rx('KAKR?|KACAK\\s*AKIM(?:\\s*(?:ROLESI|KORUMA))?|K\\.?A\\.?K\\.?(?:R\\.?)?|RCD|RCCB|RCBO|ELCB|I?DN|IΔN|RESIDUAL\\s*CURRENT')],
  ['In', rx('KORUMA(?:\\s*CIHAZI)?|(?:W?-?OTOMATIK?\\s*)?SIGORTA(?:SI)?|W?-?OTOMAT|(?:DEVRE\\s*)?KESICI|SALTER|BREAKER|CIRCUIT\\s*BREAKER|PROTECTION|PROTECTIVE\\s*DEVICE|MCB|C\\.?B\\.?|FUSE|IN|ANMA\\s*AKIMI|RATING|(?:SIGORTA|SALTER|BREAKER|MCB)\\s*(?:AKIMI|RATING|SIZE)|TRIP|DEVICE')],
  ['curve', rx('TIPI?|EGRI(?:SI)?|CURVE|KARAKTERISTIK|CHARACTERISTIC|ACMA\\s*EGRISI|(?:SIGORTA|BREAKER)\\s*(?:TIPI|TYPE|CURVE)|TYPE')],
  ['cable', rx('KABLO(?:\\s*(?:TIPI|CINSI|KESITI|TIPI\\s*VE\\s*KESITI|KESIT))?|ILETKEN(?:\\s*(?:KESITI|CINSI))?|CABLES?(?:\\s*(?:TYPE|SIZE|TYPE\\s*(?:AND|&)\\s*SIZE))?|WIRE(?:\\s*SIZE)?|CONDUCTORS?')],
  ['S', rx('KESITI?|SECTION|CROSS[- ]SECTION|CSA|SIZE|MM2')],
  ['L', rx('L|BOY(?:U)?|UZUNLUK|(?:HAT|KABLO)\\s*(?:BOYU|UZUNLUGU)|MESAFE|LENGTH|DISTANCE')],
];
const UNIT = /[([]?\s*(KW|KVA|VA|W|MM2|M|A|MA|%|ADET|QTY)\s*[)\]]?\s*$/;
let ownKey = '', ownHead = null;
/** Programın kendi cetvelinin başlıkları, çizimin çıktı dilinde */
function own() {
  if (ownKey === getOutLang() && ownHead) return ownHead;
  ownKey = getOutLang();
  ownHead = new Map([[tOut('No'), 'no'], [tOut('Açıklama'), 'desc'], [tOut('Faz'), 'phase'], [tOut('Koruma'), 'In'], [tOut('KAK'), 'rcd'], [tOut('Kablo'), 'cable'], ['cos φ', 'cos'], ["Iz' (A)", 'x']].map(([k, v]) => [fold(k), v]));
  return ownHead;
}
const headCache = new Map();
/** Başlık yazısı → {type, unit, pri} ya da null */
export function headerType(text) {
  if (!text || text.length > 60) return null;
  const F = fold(text).replace(/\s+/g, ' ').trim();
  if (!F || F.length > 34) return null;
  const k = `${getOutLang()}|${F}`;
  let r = headCache.get(k);
  if (r !== undefined) return r;
  r = null;
  const o = own().get(F);
  if (o) r = { type: o, unit: null, pri: 2 };
  else if (!/\d{2,}/.test(F)) {
    const u = UNIT.exec(F), bare = u && u.index > 0 ? F.slice(0, u.index).replace(/[\s([/,:-]+$/, '').trim() : null;
    const forms = [[F.replace(/[:.]+$/, ''), null]];
    if (bare && (/[\s([/,:-]$/.test(F.slice(0, u.index)) || /^[\s([]/.test(u[0]))) forms.push([bare, u[1]]);
    for (const [s, unit] of forms) {
      for (const [type, re, pri] of HEAD) if (re.test(s)) { r = { type, unit: unit || (/^(KW|W|WATT)$/.test(s) ? s : null), pri: pri || 1 }; break; }
      if (r) break;
    }
  }
  if (headCache.size > 60000) headCache.clear();
  headCache.set(k, r);
  return r;
}

// ------------------------------------------------------------------ başlıktan pano adı

const DIAG_SRC = 'TEK\\s*HAT(?:\\s*(?:SEMASI|PROJESI|DIYAGRAMI))?|SINGLE[\\s-]*LINE(?:\\s*(?:DIAGRAM|SCHEME))?|ONE[\\s-]*LINE\\s*DIAGRAM|SLD';
const SCHED_SRC = '(?:PANO(?:SU)?\\s*)?(?:(?:HESAP|YUKLEME|YUK|DEVRE|LINYE)\\s*)?(?:CETVELI|TABLOSU|LISTESI)|(?:(?:PANEL(?:BOARD)?|LOAD|CIRCUIT|DISTRIBUTION\\s*BOARD|DB)\\s*)?SCHEDULE';
const TITLE = { diagram: new RegExp(`(?<![A-Z])(?:${DIAG_SRC})(?![A-Z])`), schedule: new RegExp(`(?<![A-Z])(?:${SCHED_SRC})(?![A-Z])`) };
const TITLE_G = new RegExp(`(?<![A-Z])(?:${DIAG_SRC}|${SCHED_SRC})(?![A-Z])`, 'g');
const LABELLED = /(?:^|[^A-Z])(?:PANO|PANEL|BOARD|TABLO|DB)\s*(?:ADI|NAME|NO|KODU)?\s*[:=]\s*(.+)$/;
const ownTitle = (F, kind) => {
  const T = fold(kind === 'diagram' ? tOut('{name} TEK HAT ŞEMASI', { name: '\u0001' }) : tOut('{name} PANO HESAP CETVELİ', { name: '\u0001' })), [a, b] = T.split('\u0001');
  return F.startsWith(a) && F.endsWith(b) && F.length > a.length + b.length ? [a.length, F.length - b.length] : null;
};
/** Yazı bir cetvel / tek hat başlığı mı */
export const isTitle = (text, kind) => { const F = fold(text); return TITLE[kind].test(F) || !!ownTitle(F, kind); };
/** Başlık yazısındaki pano adı {name, conf} ya da null. "DP-1 PANO HESAP CETVELİ", "PANEL SCHEDULE - DP-1", "PANO ADI: DP-1", "DP-1 PANOSU" */
export function titleName(text, kind = 'schedule') {
  const s = String(text ?? ''), F = fold(s), o = ownTitle(F, kind);
  const clean = (q) => q.replace(/^[\s\-–:/("'.]+|[\s\-–:/("'.,)]+$/g, '').replace(/\s{2,}/g, ' ');
  if (o) { const n = clean(s.slice(o[0], o[1])); if (n) return { name: n, conf: CERTAIN }; }
  const l = LABELLED.exec(F);
  if (l) { const n = clean(s.slice(F.length - l[1].length).split(/\s{2,}|,|;/)[0]); if (n && n.length <= 40) return { name: n, conf: CERTAIN }; }
  if (TITLE[kind].test(F)) {
    let r = '', at = 0;
    for (const m of F.matchAll(TITLE_G)) { r += `${s.slice(at, m.index)} `; at = m.index + m[0].length; }
    let n = clean(r + s.slice(at));
    if (!looksLikeBoard(n)) n = clean(n.replace(/^(?:pano|panel|board)\s+(?=\S)/i, '').replace(/\s+(?:PANOSU|PANO|PANEL|BOARD)$/i, ''));
    return n && n.length <= 40 && /\p{L}/u.test(n) ? { name: n, conf: looksLikeBoard(n) ? CERTAIN : PROBABLE } : null;
  }
  const w = clean(s);
  if (looksLikeBoard(w)) return { name: w, conf: PROBABLE };
  const p = /^(.{1,30}?)\s+(?:PANOSU|PANO)$/.exec(F.trim());
  return p && looksLikeBoard(p[1]) ? { name: s.trim().slice(0, p[1].length), conf: CERTAIN } : null;
}

// ------------------------------------------------------------------ özet yazıları

const templates = new Map();
/** Programın kendi kalıbıyla yazılmış metin → parametreler */
function byTemplate(shown, s) {
  let q = templates.get(shown);
  if (!q) {
    const names = [];
    q = { names, re: new RegExp('^' + shown.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\w+)\}/g, (_, n) => { names.push(n); return '(.+?)'; }) + '$') };
    templates.set(shown, q);
  }
  const m = q.re.exec(s);
  return m ? Object.fromEntries(q.names.map((n, i) => [n, m[i + 1]])) : null;
}
const FIND = [
  ['sumP', new RegExp(`(?:KURULU\\s*GUC(?:U)?|TOPLAM\\s*(?:KURULU\\s*)?GUC(?:U)?|(?:TOTAL\\s*)?(?:INSTALLED|CONNECTED)\\s*(?:POWER|LOAD)|TOTAL\\s*(?:POWER|LOAD)|(?<![A-Z])PK)[^0-9A-Z]*?(${NUM}\\s*(?:KW|W))(?![A-Z])`)],
  ['demand', new RegExp(`(?:TALEP\\s*GUCU|DEMAND\\s*(?:POWER|LOAD)|(?<![A-Z])PT)[^0-9A-Z]*?(${NUM}\\s*(?:KW|W))(?![A-Z])`)],
  ['main', new RegExp(`(?:ANA\\s*(?:SALTER|KESICI|SIGORTA)|GIRIS\\s*SALTERI|MAIN\\s*(?:SWITCH|BREAKER|CB)|INCOMER)[^0-9]*?((?:[1-4]\\s*[XP]\\s*)?[BCDKZ]?${NUM}\\s*A)(?![A-Z])`)],
];
const FEED = /(?:BESLEME(?:\s*(?:HATTI|KABLOSU))?|KOLON\s*HATTI|FEEDER(?:\s*CABLE)?|SUPPLY\s*CABLE|FED\s*BY|INCOMING\s*CABLE)\s*[:=]\s*/;
const PARENT = /(?:UST\s*PANO|BESLENDIGI\s*PANO|BESLEYEN\s*PANO|UPSTREAM\s*(?:BOARD|PANEL)|(?:FED|SUPPLIED)\s*FROM)\s*[:=]?\s*([^\s,;()]+(?:\s\d+)?)/;
const WORTH = /[:=]|SALTER|SWITCH|BREAKER|INCOMER|GUC|POWER|LOAD|PANO|FED|SUPPL|KESICI/;
/** Cetvelin altındaki / şemanın yanındaki açıklama satırından pano değerleri: {sumP, demand, main, mainRcd, cable, L, parent} */
export function readSummary(text) {
  const s = String(text ?? ''), F = fold(s), out = {};
  if (s.length < 5) return out;
  const o = byTemplate(tOut('Kurulu güç: {pk} kW   {demand}   Talep gücü: {pt} kW   cos φ (ort.): {cos}'), s);
  const a = o ? null : byTemplate(tOut('Talep akımı: {it} A (dengeli)   En yüklü faz: {imax} A   Ana şalter: 3x{main} A'), s);
  const paren = /\s\([^()]*\)\s*$/.exec(s), up = paren && byTemplate(tOut(' (üst pano {name})'), paren[0].trimEnd());
  const core = (up ? s.slice(0, paren.index) : s), tail = tOut(', kaynaktan Σ%e={cum}', { cum: '\u0001' }).split('\u0001')[0], cutAt = core.indexOf(tail);
  const b = o || a ? null : byTemplate(tOut('Besleme: {cable}, L={l} m, %e={pct} (talep gücü ile)'), cutAt > 0 ? core.slice(0, cutAt) : core);
  if (o) { out.sumP = parsePower(`${o.pk} kW`); out.demand = parsePower(`${o.pt} kW`); }
  else if (a) out.main = parseBreaker(`3x${a.main} A`);
  else if (b) { out.cable = parseCable(b.cable, { column: true }); out.L = parseLength(`${b.l} m`); }
  else if (WORTH.test(F)) {
    const f = FEED.exec(F);
    if (f) {
      const q = s.slice(f.index + f[0].length), c = parseCable(q.split(/,\s|;|\s{2,}|\sL\s*=/)[0]);
      if (c?.v?.S) out.cable = c;
      const L = parseLength(q.replace(/^[^,;]*?(?=[,;]|\s{2}|\sL\s*=)/, ''));
      if (L) out.L = L;
    }
    for (const [k, re] of FIND) { const m = re.exec(F); if (m) out[k] = k === 'main' ? parseBreaker(m[1]) : parsePower(m[1]); }
    if (/ANA\s*SALTER|MAIN\s*(?:SWITCH|BREAKER)|INCOMER/.test(F)) { const r = parseRcd(s); if (r?.v?.idn > 0) out.mainRcd = r; }
    const p = PARENT.exec(F);
    if (p) { const at = p.index + p[0].length - p[1].length; out.parent = { v: s.slice(at, at + p[1].length), text: s, conf: CERTAIN }; }
  }
  if (up) out.parent = { v: up.name, text: s, conf: CERTAIN };
  for (const k of Object.keys(out)) { if (!out[k]) delete out[k]; else out[k].text = s.trim(); }
  return out;
}
export const isTotal = (s) => /(?:^|[^A-Z])(?:TOPLAM|GENEL\s*TOPLAM|TOTAL|SUM)(?![A-Z])/.test(fold(s));
export const isSpareDesc = (s) => /^(?:YEDEK|SPARE|BOS|RESERVE|REZERV)(?:\s+(?:DEVRE|CIRCUIT|WAY))?\s*\d*$/.test(fold(s).trim());
/** Veri hücresi (başlık satırında bulunmaz) */
export const isDataCell = (s) => parseNum(s) != null || /\d\s*(?:KW|W|A|M)$|\dX\d/.test(fold(s));
