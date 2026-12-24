// FV modülü (.PAN) ve evirici (.OND) metin dosyası okuyucu (Dalga 2e-6) — saf mantık, DOM yok.
// Biçim: yaygın simülasyon yazılımının kamuya açık belgelenmiş "anahtar=değer" metin yapısı; nesneler
//   PVObject_=pvModule … End of PVObject pvModule  (iç içe: PVObject_Commercial=pvCommercial … End of PVObject pvCommercial)
// Ayrıştırma savunmacıdır: bilinmeyen anahtarlar yok sayılır (ham değerler raw'da kalır), eksik "End of" satırları,
// büyük/küçük harf farkı, virgüllü ondalık, BOM ve Windows-1252/1254 kodlaması tolere edilir. Eski ikili (binary) sürüm
// dosyaları okunmaz (açık hata). Dosyadaki veri kullanıcının kendi verisidir; VoltCAD bu dosyalardan veritabanı dağıtmaz.
// Çıktı: src/catalog.js kayıt biçimi (kind PV_MODULE / PV_INVERTER, pv alanı: src/pv/schema.js).
// Belge: docs/features/pvstrings.md
import { t } from '../i18n.js';

/** Dosya içeriği → metin (UTF-8; geçersizse Windows-1252) */
export function decodePvText(data) {
  if (typeof data === 'string') return data.replace(/^﻿/, '');
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  let t;
  try { t = new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { try { t = new TextDecoder('windows-1252').decode(u8); } catch { t = String.fromCharCode(...u8.subarray(0, 1 << 20)); } }
  return t.replace(/^﻿/, '');
}

/** Metin ikili görünüyor mu (NUL ya da yüksek oranda denetim karakteri) */
export function looksBinary(text) {
  const s = String(text).slice(0, 4096);
  if (!s.length) return false;
  let bad = 0;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c === 0) return true; if (c < 9 || (c > 13 && c < 32)) bad++; }
  return bad / s.length > 0.05;
}

/**
 * Nesne ağacı: {type, name, props: {anahtar(küçük harf): değer}, keys: {küçük: özgün}, children: [düğüm]}.
 * Kök düğüm dosyanın ilk "PVObject_=…" nesnesidir; dosyada nesne yoksa düz anahtar listesi kök sayılır.
 */
export function parsePvObjects(text) {
  const root = { type: null, name: '', props: {}, keys: {}, children: [] };
  const stack = [root];
  // girinti yığını (stack ile paralel): {open: açılış satırının girintisi, body: ilk iç satırın girintisi}
  const ind = [{ open: -1, body: null }];
  const warnings = [];
  const lines = String(text).split(/\r\n|\r|\n/);
  let n = 0;
  // "End of PVObject X": X nesne türü (pvCommercial) ya da "pv" + nesne adı (pvProfilPIOV1) olabilir
  const endMatches = (node, tok) => {
    const t = tok.toLowerCase(), nm = String(node.name || '').toLowerCase();
    return String(node.type).toLowerCase() === t || (!!nm && (t === nm || t === `pv${nm}`));
  };
  const closeTo = (len) => { stack.length = len; ind.length = len; };
  for (let ln = 0; ln < lines.length; ln++) {
    const raw = lines[ln];
    const line = raw.trim();
    if (!line || line.startsWith(';') || line.startsWith('//')) continue;
    const indent = raw.length - raw.replace(/^[ \t]+/, '').length;
    const end = /^End\s+of\s+PVObject\s*(\S*)/i.exec(line);
    if (!end && stack.length > 1) {
      // girintiye göre kapanmamış alt nesne: alt nesnenin içi açılış satırından daha içeride yazılmışsa ve satır
      // açılış girintisine (ya da daha dışa) dönmüşse "End of" satırı eksiktir — nesne burada kapatılır
      let i = stack.length;
      while (i > 1 && ind[i - 1].body != null && ind[i - 1].body > ind[i - 1].open && indent <= ind[i - 1].open) i--;
      if (i < stack.length) {
        warnings.push(t('satır {v}: kapanmamış alt nesne ("End of PVObject" satırı eksik) — girintiye göre kapatıldı', { v: ln + 1 }));
        closeTo(i);
      }
    }
    if (end) {
      if (stack.length > 1 && end[1] && endMatches(root, end[1])) {
        warnings.push(t('kapanmamış alt nesne(ler): "End of PVObject" satırı eksik'));
        closeTo(1);
      } else if (stack.length > 1) {
        // eşleşen nesneyi yığında ara (eksik "End of" satırlarını tolere et)
        let i = stack.length - 1;
        if (end[1]) while (i > 1 && !endMatches(stack[i], end[1])) i--;
        if (end[1] && !endMatches(stack[i], end[1])) {
          warnings.push(t('satır {v}: eşleşmeyen "End of PVObject {v2}"', { v: ln + 1, v2: end[1] }));
          i = stack.length - 1; // eşleşme yok: yalnız en içteki nesne kapanır
        } else if (i < stack.length - 1) warnings.push(t('satır {v}: kapanmamış alt nesne ("End of PVObject" satırı eksik)', { v: ln + 1 }));
        closeTo(Math.max(1, i));
      }
      continue;
    }
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim(), val = line.slice(eq + 1).trim();
    const top = ind[ind.length - 1];
    if (top.body == null) top.body = indent;
    const obj = /^PVObject_(\w*)$/i.exec(key);
    if (obj) {
      const node = { type: val, name: obj[1] || '', props: {}, keys: {}, children: [] };
      const parent = stack[stack.length - 1];
      if (parent === root && root.type == null && !root.children.length && !Object.keys(root.props).length) {
        root.type = val; root.name = node.name; // ilk nesne kök olur
        top.open = indent; top.body = null;
      } else { parent.children.push(node); stack.push(node); ind.push({ open: indent, body: null }); }
      continue;
    }
    const cur = stack[stack.length - 1];
    const lk = key.toLowerCase();
    if (!(lk in cur.props)) { cur.props[lk] = val; cur.keys[lk] = key; }
    if (++n > 200000) { warnings.push(t('çok uzun dosya: ilk 200000 satır okundu')); break; }
  }
  if (stack.length > 1) warnings.push(t('kapanmamış nesne(ler): "End of PVObject" satırı eksik'));
  return { root, warnings };
}

/** Düğümün alt nesnesi (ad ya da tür; büyük/küçük harf duyarsız; derin arama) */
export function childOf(node, nameOrType) {
  const k = String(nameOrType).toLowerCase();
  const q = [...(node?.children || [])];
  while (q.length) {
    const c = q.shift();
    if (c.name.toLowerCase() === k || String(c.type).toLowerCase() === k) return c;
    q.push(...c.children);
  }
  return null;
}
/** PVsyst sayı biçimi: nokta ondalık; virgül tek başına ondalık olabilir */
export function pvNum(v) {
  if (v == null) return null;
  const s = String(v).trim();
  const m = /^[-+]?(\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][-+]?\d+)?/.exec(s);
  if (!m) return null;
  const n = +m[0].replace(',', '.');
  return Number.isFinite(n) ? n : null;
}
/** Virgüllü liste ("550.0,750.0,850.0,") → sayılar */
export const pvList = (v) => (v == null ? [] : String(v).split(/[,;]/).map((x) => pvNum(x)).filter((x) => x != null));
/** İlk dolu anahtar (eşanlamlı adlar sırayla) */
function pick(nodes, aliases) {
  for (const n of nodes) {
    if (!n) continue;
    for (const a of aliases) { const v = n.props[a.toLowerCase()]; if (v != null && v !== '') return v; }
  }
  return null;
}
const pickNum = (nodes, aliases) => pvNum(pick(nodes, aliases));
const r4 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 1e4) / 1e4);
const slugPart = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/ı/g, 'i').replace(/[^a-z0-9.+]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);

const TECH = { mtsimono: 'mono-Si', mtsipoly: 'poli-Si', mtsimc: 'poli-Si', mtcdte: 'CdTe', mtcis: 'CIS', mtasih: 'a-Si', mtasi: 'a-Si', mthit: 'HIT', mtsihit: 'HIT' };

function header(text, kind) {
  const errors = [];
  if (looksBinary(text)) {
    errors.push(t('{kind} dosyası ikili (eski sürüm) biçimde görünüyor — yalnız metin "anahtar=değer" biçimi okunur; dosyayı yazılımın yeni sürümünde metin olarak dışa aktarın', { kind }));
    return { errors };
  }
  const { root, warnings } = parsePvObjects(text);
  return { root, warnings, errors };
}
function commercial(root) {
  const c = childOf(root, 'Commercial') || childOf(root, 'pvCommercial');
  return {
    manufacturer: pick([c, root], ['Manufacturer']) || null,
    model: pick([c, root], ['Model']) || null,
    source: pick([c, root], ['DataSource']) || null,
    comment: pick([root, c], ['Comment']) || null,
    W: pickNum([c], ['Width']), H: pickNum([c], ['Height']), D: pickNum([c], ['Depth']), kg: pickNum([c], ['Weight']),
  };
}
function baseRecord(kind, com, fileName, prefix) {
  const desc = [com.manufacturer, com.model].filter(Boolean).join(' ') || (kind === 'PV_MODULE' ? t('FV modülü') : t('FV eviricisi'));
  const id = ['user', prefix, slugPart(com.manufacturer), slugPart(com.model) || slugPart(fileName) || 'kayit'].filter(Boolean).join('-').replace(/-{2,}/g, '-').slice(0, 120);
  const mech = {};
  // boyutlar dosyada metre; katalogda mm
  if (com.W > 0) mech.W = Math.round(com.W * (com.W < 10 ? 1000 : 1));
  if (com.H > 0) mech.H = Math.round(com.H * (com.H < 10 ? 1000 : 1));
  if (com.D > 0) mech.D = Math.round(com.D * (com.D < 10 ? 1000 : 1));
  if (com.kg > 0) mech.weight_kg = com.kg;
  return {
    id, kind, manufacturer: com.manufacturer, partNo: com.model, series: null, description: desc,
    tags: ['FV', kind === 'PV_MODULE' ? 'modül' : 'evirici', 'içe aktarıldı'],
    mech: Object.keys(mech).length ? mech : null,
    source: { type: 'import', ref: fileName || null, file: fileName || null, date: new Date().toISOString().slice(0, 10) },
  };
}

/**
 * .PAN (FV modülü) metnini katalog kaydına çevirir.
 * Sıcaklık katsayıları: muISC [mA/K] → αIsc = muISC/(10·Isc) [%/K]; muVocSpec [mV/K] → βVoc = muVocSpec/(10·Voc) [%/K];
 * muPmpReq [%/K] → γPmp. Gerilim sınırı: VMaxIEC (yoksa VMaxUL).
 * @param {string|ArrayBuffer|Uint8Array} data
 * @returns {{record: object|null, errors: string[], warnings: string[], raw: object|null}}
 */
export function readPan(data, { fileName = '' } = {}) {
  const text = decodePvText(data);
  const hd = header(text, 'PAN');
  if (hd.errors.length) return { record: null, errors: hd.errors, warnings: [], raw: null };
  const { root } = hd;
  const warnings = [...hd.warnings], errors = [];
  if (root.type && !/module/i.test(root.type)) warnings.push(t('kök nesne "{type}" (pvModule bekleniyordu)', { type: root.type }));
  const N = [root];
  const pv = {
    Pmax_W: pickNum(N, ['PNom', 'Pmax', 'PNomSTC']),
    Voc_V: pickNum(N, ['Voc']), Isc_A: pickNum(N, ['Isc']), Vmp_V: pickNum(N, ['Vmp', 'Vmpp']), Imp_A: pickNum(N, ['Imp', 'Impp']),
  };
  if (!(pv.Pmax_W > 0) && pv.Vmp_V > 0 && pv.Imp_A > 0) { pv.Pmax_W = r4(pv.Vmp_V * pv.Imp_A); warnings.push(t('PNom yok: Pmax = Vmp·Imp alındı')); }
  for (const [k, l] of [['Pmax_W', 'PNom'], ['Voc_V', 'Voc'], ['Isc_A', 'Isc'], ['Vmp_V', 'Vmp'], ['Imp_A', 'Imp']]) if (!(pv[k] > 0)) errors.push(t('zorunlu STC değeri eksik ya da geçersiz: {l}', { l }));
  const tolUp = pickNum(N, ['PNomTolUp', 'PNomTolPlus']), tolLow = pickNum(N, ['PNomTolLow', 'PNomTolMinus']);
  if (tolUp != null) pv.tolPlus_pct = Math.abs(tolUp);
  if (tolLow != null) pv.tolMinus_pct = Math.abs(tolLow);
  const muIsc = pickNum(N, ['muISC', 'muIsc']);
  if (muIsc != null && pv.Isc_A > 0) pv.alphaIsc_pct = r4(muIsc / (10 * pv.Isc_A));
  const muVoc = pickNum(N, ['muVocSpec', 'muVoc']);
  if (muVoc != null && pv.Voc_V > 0) pv.betaVoc_pct = r4(muVoc / (10 * pv.Voc_V));
  else warnings.push(t('muVocSpec (Voc sıcaklık katsayısı) yok — kayıtta elle girin'));
  const muP = pickNum(N, ['muPmpReq', 'muPmp', 'muPmpp']);
  if (muP != null) pv.gammaPmp_pct = muP;
  const noct = pickNum(N, ['NOCT', 'TNOCT', 'TempNOCT']);
  if (noct != null && noct >= 20 && noct <= 80) pv.NOCT_C = noct;
  const nmot = pickNum(N, ['NMOT', 'TNMOT']);
  if (nmot != null && nmot >= 20 && nmot <= 80) pv.NMOT_C = nmot;
  const tech = pick(N, ['Technol', 'Technology']);
  if (tech) pv.technology = TECH[String(tech).toLowerCase()] || String(tech).replace(/^mt/, '');
  const ncs = pickNum(N, ['NCelS']), ncp = pickNum(N, ['NCelP']), nd = pickNum(N, ['NDiode', 'NBypassDiodes']);
  if (ncs > 0) pv.cellsSeries = Math.round(ncs);
  if (ncp > 0) pv.cellsParallel = Math.round(ncp);
  if (nd != null && nd >= 0) pv.bypassDiodes = Math.round(nd);
  const viec = pickNum(N, ['VMaxIEC', 'VMax']), vul = pickNum(N, ['VMaxUL']);
  if (viec > 0) pv.VsysMax_V = viec; else if (vul > 0) { pv.VsysMax_V = vul; warnings.push(t('VMaxIEC yok: en yüksek sistem gerilimi VMaxUL alındı')); }
  if (vul > 0) pv.VsysMaxUL_V = vul;
  if (!(pv.VsysMax_V > 0)) warnings.push(t('en yüksek sistem gerilimi (VMaxIEC) yok — kayıtta elle girin'));
  const fuse = pickNum(N, ['IMaxFuse', 'MaxSeriesFuse', 'IFuseMax', 'FuseRating', 'ISeriesFuse', 'IMaxOCPR']);
  if (fuse > 0) pv.ImaxOCPR_A = fuse;
  else warnings.push(t('en büyük seri sigorta değeri (I_MOD_MAX_OCPR) dosyada yok — modül veri sayfasından elle girin'));
  const bif = pickNum(N, ['BifacialityFactor', 'Bifaciality']);
  if (bif != null && bif > 0 && bif <= 1) pv.bifaciality = bif;
  const com = commercial(root);
  const rec = baseRecord('PV_MODULE', com, fileName, 'pv');
  rec.pv = pv;
  if (pv.cellsSeries) rec.tags.push(t('{n} hücre', { n: pv.cellsSeries * (pv.cellsParallel || 1) }));
  return { record: errors.length ? null : rec, errors, warnings, raw: { root, comment: com.comment, dataSource: com.source } };
}

/** pvProfilPIO düğümü → [[Pdc W, η %]] (noktalar "Point_n=Pin,Pout" kW) */
export function profileCurve(node) {
  if (!node) return [];
  const pts = [];
  for (const [k, v] of Object.entries(node.props)) {
    if (!/^point_\d+$/.test(k)) continue;
    const [pin, pout] = pvList(v);
    if (pin > 0 && pout >= 0) pts.push([r4(pin * 1000), r4(Math.min(100, (pout / pin) * 100))]);
  }
  return pts.sort((a, b) => a[0] - b[0]);
}

/**
 * .OND (evirici) metnini katalog kaydına çevirir. Güçler dosyada kW, katalogda W.
 * MPPT başına akım dosyada yoksa toplam IMaxDC / NbMPPT alınır (uyarı ile).
 * @returns {{record: object|null, errors: string[], warnings: string[], raw: object|null}}
 */
export function readOnd(data, { fileName = '' } = {}) {
  const text = decodePvText(data);
  const hd = header(text, 'OND');
  if (hd.errors.length) return { record: null, errors: hd.errors, warnings: [], raw: null };
  const { root } = hd;
  const warnings = [...hd.warnings], errors = [];
  if (root.type && !/inverter/i.test(root.type)) warnings.push(t('kök nesne "{type}" (pvGInverter bekleniyordu)', { type: root.type }));
  const conv = childOf(root, 'Converter') || childOf(root, 'pvConverter');
  const N = [conv, root];
  const kw = (aliases) => { const v = pickNum(N, aliases); return v == null ? null : r4(v * 1000); };
  const pv = {
    Vdc_max_V: pickNum(N, ['VAbsMax', 'VMaxDC', 'VDCMax']),
    Vmppt_min_V: pickNum(N, ['VMppMin', 'VMPPMin', 'VMinMpp']),
    Vmppt_max_V: pickNum(N, ['VMPPMax', 'VMppMax', 'VMaxMpp']),
    nMppt: null,
    Pac_nom_W: kw(['PNomConv', 'PNomAC']),
  };
  const vstart = pickNum(N, ['VMinStart', 'VStart', 'VThreshStart', 'VMppStart']);
  if (vstart > 0) pv.Vstart_V = vstart;
  const vnomdc = pickNum(N, ['VNomDC', 'VNomMpp']);
  if (vnomdc > 0) pv.Vdc_nom_V = vnomdc;
  const nmppt = pickNum(N, ['NbMPPT', 'NMPPT', 'NbMppt']);
  pv.nMppt = nmppt >= 1 ? Math.round(nmppt) : 1;
  if (!(nmppt >= 1)) warnings.push(t('NbMPPT yok: 1 MPPT kabul edildi'));
  const nin = pickNum(N, ['NbInputs', 'NInputs']);
  if (nin >= 1) pv.inputsPerMppt = Math.max(1, Math.floor(nin / pv.nMppt));
  const imMppt = pickNum(N, ['IMaxMPPT', 'IMaxDCMPPT', 'IMaxPerMPPT', 'IMaxInput']);
  const imTot = pickNum(N, ['IMaxDC']);
  if (imMppt > 0) pv.Imax_mppt_A = imMppt;
  else if (imTot > 0) { pv.Imax_mppt_A = r4(imTot / pv.nMppt); if (pv.nMppt > 1) warnings.push(t('MPPT başına akım yok: IMaxDC {imTot} A / {nMppt} MPPT = {Imax_mppt_A} A eşit dağılım kabul edildi', { imTot, nMppt: pv.nMppt, Imax_mppt_A: pv.Imax_mppt_A })); }
  else warnings.push(t('en büyük DC giriş akımı (IMaxDC) yok — kayıtta elle girin'));
  const iscMppt = pickNum(N, ['IscMaxMPPT', 'ISCMaxMPPT', 'IscMaxPerMPPT', 'IscMaxInput']);
  const iscTot = pickNum(N, ['IscMaxDC', 'ISCMaxDC', 'IMaxSC']);
  if (iscMppt > 0) pv.Isc_max_mppt_A = iscMppt;
  else if (iscTot > 0) { pv.Isc_max_mppt_A = r4(iscTot / pv.nMppt); if (pv.nMppt > 1) warnings.push(t('MPPT başına kısa devre akımı yok: toplam değer eşit dağıtıldı')); }
  const pdcMax = kw(['PMaxDC']), pdcNom = kw(['PNomDC']);
  if (pdcMax > 0) pv.Pdc_max_W = pdcMax;
  else if (pdcNom > 0) { pv.Pdc_max_W = pdcNom; warnings.push(t('PMaxDC yok: en büyük DC güç PNomDC alındı')); }
  const pmax = kw(['PMaxOUT', 'PMaxAC']);
  if (pmax > 0) pv.Pac_max_W = pmax;
  const vac = pickNum(N, ['VOutConv', 'VNomAC']);
  if (vac > 0) pv.Vac_V = vac;
  const mt = String(pick(N, ['MonoTri']) || '').toLowerCase();
  if (mt) pv.phases = /tri|3/.test(mt) ? 3 : 1;
  const iac = pickNum(N, ['IMaxAC']);
  if (iac > 0) pv.Iac_max_A = iac;
  const f = pickNum(N, ['FResNorm', 'FNom']);
  if (f > 0) pv.f_Hz = f;
  const em = pickNum(N, ['EfficMax']), ee = pickNum(N, ['EfficEuro']);
  if (em > 0 && em <= 100) pv.eta_max_pct = em;
  if (ee > 0 && ee <= 100) pv.eta_euro_pct = ee;
  const tr = String(pick(N, ['Transfo']) || '').toLowerCase();
  if (tr) pv.transformer = !/without|none|no$|^no|yok/.test(tr);
  // verim eğrileri: ProfilPIOV1..3 (VNomEff gerilimlerinde) ya da tek ProfilPIO
  const vlist = pvList(pick(N, ['VNomEff']));
  const curves = [];
  for (let i = 1; i <= 3; i++) {
    const c = profileCurve(childOf(conv || root, `ProfilPIOV${i}`));
    if (c.length) curves.push({ V: vlist[i - 1] || null, points: c });
  }
  const single = profileCurve(childOf(conv || root, 'ProfilPIO'));
  if (curves.length) {
    const mid = curves[Math.floor((curves.length - 1) / 2)] || curves[0];
    pv.effCurve = mid.points;
    const withV = curves.filter((c) => c.V > 0);
    if (withV.length > 1) pv.effCurves = withV;
  } else if (single.length) pv.effCurve = single;
  for (const [k, l] of [['Vdc_max_V', 'VAbsMax'], ['Vmppt_min_V', 'VMppMin'], ['Vmppt_max_V', 'VMPPMax'], ['Pac_nom_W', 'PNomConv']]) if (!(pv[k] > 0)) errors.push(t('zorunlu evirici değeri eksik ya da geçersiz: {l}', { l }));
  if (!pv.Isc_max_mppt_A) warnings.push(t('MPPT başına en büyük kısa devre akımı dosyada yok — veri sayfasından elle girin (yoksa Isc denetimi giriş akımıyla yapılır)'));
  for (const k of Object.keys(pv)) if (pv[k] == null) delete pv[k];
  const com = commercial(root);
  const rec = baseRecord('PV_INVERTER', com, fileName, 'inv');
  rec.pv = pv;
  return { record: errors.length ? null : rec, errors, warnings, raw: { root, comment: com.comment, dataSource: com.source } };
}

/** Uzantıya ya da içeriğe göre okuyucu seçer ('.pan' / '.ond'; içerikte pvModule / pvGInverter) */
export function readPanOnd(data, { fileName = '' } = {}) {
  const ext = (/\.([a-z0-9]+)$/i.exec(fileName)?.[1] || '').toLowerCase();
  if (ext === 'pan') return { type: 'module', ...readPan(data, { fileName }) };
  if (ext === 'ond') return { type: 'inverter', ...readOnd(data, { fileName }) };
  const text = decodePvText(data);
  if (/PVObject_\s*=\s*pv\w*Inverter/i.test(text)) return { type: 'inverter', ...readOnd(text, { fileName }) };
  if (/PVObject_\s*=\s*pvModule/i.test(text)) return { type: 'module', ...readPan(text, { fileName }) };
  return { type: null, record: null, errors: [t('PAN / OND dosyası tanınmadı (PVObject_=pvModule ya da pvGInverter bekleniyordu)')], warnings: [], raw: null };
}
