// Sürücülü motor (VFD) yük listesi (Dalga 3C vfdload) — saf mantık, DOM yok.
// Yük tipi tanımı: src/net/model.js (vfdOfRow, loadClass 'vfd') · Arayüz: src/ext/vfdload.js (SURUCUYUK)
// Belge: docs/features/vfdload.md · Testler: tests/vfdload*.test.js
//
// Pano cetveli satırlarından VFD yükü olan / olabilecek devreleri listeler ve satır alanlarını (start, loadType, pfIn, vfdSpec)
// düzenler. Kestirim (koruma modülünün açıklama sezgisi loadTypeOf) yalnız ÖNERİDİR; satıra kendiliğinden yazılmaz.
import { vfdOfRow, VFD_DEFAULTS } from './model.js';
import { loadTypeOf } from './protection.js';
import { kindOf } from '../panel.js';
import { t, tOut, numLocale, getOutLang } from '../i18n.js';
import { csvRow } from '../csvout.js';

const num = (v) => (v === '' || v == null || !Number.isFinite(+v) ? null : +v);
const nf = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '' : (+v).toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: 0, maximumFractionDigits: d, useGrouping: false }));

/** VFD atamasının kaynağı (okunur) */
export const VFD_FROM = { start: t('Kalkış yöntemi VFD'), loadType: t('Koruma yük türü: frekans çevirici') };
/** VFD_FROM — CSV'ye yazılan biçim (çıktı dili) */
const vfdFromOut = (k) => (k === 'start' ? tOut('Kalkış yöntemi VFD') : k === 'loadType' ? tOut('Koruma yük türü: frekans çevirici') : k || '');

/**
 * Pano listesinden VFD satırları: VFD yükleri + motor devreleri + açıklaması sürücüyü andıran devreler.
 * @param {object[]} list pano listesi (src/panel.js)
 * @returns {{pano, no, key, row, desc, P, phase, kind, vfd, suggested: boolean, conflict: boolean}[]}
 */
export function vfdRows(list = []) {
  const out = [];
  const seen = new Set();
  for (const pn of Array.isArray(list) ? list : []) {
    if (!pn || seen.has(pn)) continue;
    seen.add(pn);
    for (const c of pn.circuits || []) {
      if (!c || c.virtual) continue;
      const vfd = vfdOfRow(c);
      const kind = kindOf(c);
      const hint = loadTypeOf(c) === 'vfd';
      if (!vfd && kind !== 'motor' && !hint) continue;
      out.push({
        pano: pn.name, no: c.no, key: `${pn.name}/${c.no}`, row: c, desc: c.desc || '', P: num(c.P) ?? 0, phase: c.phase || '', kind, vfd,
        suggested: !vfd && hint && !c.loadType && !c.start, conflict: !vfd && c.loadType === 'vfd',
      });
    }
  }
  return out;
}

/** Sürücü kapatılınca geri gelebilen yöntemler (DOL alan silinerek gösterilir) */
const PREV = new Set(['SS', 'YD', 'AT']);
/**
 * Satırı VFD yükü yapar / VFD olmaktan çıkarır (yerinde). Açarken kalkış yöntemi 'VFD' yazılır; kapatırken start 'VFD' ve
 * loadType 'vfd' silinir (pfIn / vfdSpec korunur — yeniden açılınca geri gelir, VFD değilken etkisizdir).
 * Açarken satırdaki yöntem (SS / YD / AT) startPrev'e yazılır, kapatırken geri gelir; alan satırla birlikte saklanır.
 * @returns {boolean} değişti mi
 */
export function setVfd(row, on) {
  if (!row || typeof row !== 'object' || row.virtual) return false;
  const before = `${row.start ?? ''}|${row.loadType ?? ''}`;
  if (on) { if (row.start && row.start !== 'VFD') row.startPrev = row.start; row.start = 'VFD'; }
  else {
    if (row.start === 'VFD') { if (PREV.has(row.startPrev)) row.start = row.startPrev; else delete row.start; }
    delete row.startPrev;
    if (row.loadType === 'vfd') delete row.loadType;
  }
  return before !== `${row.start ?? ''}|${row.loadType ?? ''}`;
}

/**
 * Satırın ETKİN kalkış yöntemi (motor kalkışı etüdünün kullandığı): VFD yükü (vfdOfRow) → 'VFD', yoksa start ya da 'DOL'.
 * (loadType 'vfd' + start boş / DOL satırı VFD ile hesaplanır; arayüz de bunu göstermeli.)
 */
export function startMethodOf(row) {
  if (!row || typeof row !== 'object') return 'DOL';
  return vfdOfRow(row) ? 'VFD' : row.start || 'DOL';
}

/**
 * Kalkış yöntemi seçimini satıra yazar (yerinde; MOTORKALKIS motor tablosu). 'DOL' / boş → start silinir ve satır
 * loadType 'vfd' ile VFD sayılıyorsa o da silinir (aksi hâlde seçim etkisiz kalırdı). Diğer yöntemler start'a yazılır.
 * @returns {boolean} etkin yöntem ya da satır değişti mi
 */
export function setStartMethod(row, method) {
  if (!row || typeof row !== 'object') return false;
  const before = `${row.start ?? ''}|${row.loadType ?? ''}`;
  const m = method == null || method === '' ? 'DOL' : String(method);
  if (m === 'VFD') { if (row.start !== 'VFD') setVfd(row, true); } else delete row.startPrev; // açık seçim: eski yöntem unutulur
  if (m === 'DOL') { delete row.start; if (row.loadType === 'vfd') delete row.loadType; }
  else row.start = m;
  return before !== `${row.start ?? ''}|${row.loadType ?? ''}`;
}

/** Satır alanı yazımı: pfIn (0 < x ≤ 1) / vfdSpec (anahtar) — geçersiz ya da boş değer alanı siler */
export function setVfdField(row, key, value) {
  if (!row || typeof row !== 'object') return false;
  if (key === 'pfIn') {
    const x = num(value);
    if (x != null && x > 0 && x <= 1) { row.pfIn = x; return true; }
    delete row.pfIn; return true;
  }
  if (key === 'vfdSpec') {
    const s = String(value ?? '').trim();
    if (/^[\w.-]{1,40}$/.test(s) && s !== 'ext') { row.vfdSpec = s; return true; }
    delete row.vfdSpec; return true;
  }
  return false;
}

/** Özet: VFD yük sayısı / toplam kW, öneri ve çelişki sayısı */
export function vfdSummary(rows = []) {
  const v = rows.filter((r) => r.vfd);
  return { count: v.length, kW: v.reduce((s, r) => s + (r.P || 0), 0), suggested: rows.filter((r) => r.suggested).length, conflict: rows.filter((r) => r.conflict).length, motors: rows.length };
}

/** CSV (Excel, ; ayraç, BOM) */
export function vfdCsv(rows = []) {
  const out = [[tOut('Devre'), tOut('Açıklama'), 'P kW', tOut('Faz'), 'VFD', tOut('Kaynak'), tOut('Giriş cos φ'), tOut('Spektrum'), tOut('Not')]];
  for (const r of rows) {
    const v = r.vfd;
    out.push([r.key, r.desc, nf(r.P, 2), r.phase, v ? tOut('evet') : tOut('hayır'), v ? vfdFromOut(v.from) : '', v ? `${nf(v.pfIn, 3)}${v.pfInSet ? '' : tOut(' (varsayılan)')}` : '',
      v ? `${v.spec}${v.specSet ? '' : tOut(' (varsayılan, teori)')}` : '', r.conflict ? tOut('yük türü VFD ama kalkış yöntemi farklı') : r.suggested ? tOut('açıklamaya göre VFD olabilir (öneri)') : '']);
  }
  return '﻿' + out.map((r) => csvRow(r)).join('\r\n') + '\r\n';
}

export { VFD_DEFAULTS };
