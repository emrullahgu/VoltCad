// EN 50172 acil aydınlatma belgeleri (ACILBELGE) — saf mantık, DOM yok. Arayüz: src/ext/lightauto.js
// Belge: docs/features/lightauto.md · Veri: data/regs/emergency/en50172.json, data/regs/emergency/tr-yangin.json
// Şablonlar: forms/emergency/*.vform (rapor motoru src/reports.js; kaynaklar registerReportSource ile)
//
//   Gerekli özerklik süresi  t_gerekli = max(EN 1838 genel.sure_min_dk, EN 50172 kullanım süresi, TR profili sure_min_dk,
//                                           TR profili kullanım süresi)        (değeri null olan satır yok sayılır)
//   Merkezi akü (EN 50171)    C [Ah] = Σ P · t / (U · η · DoD) · k_yaşlanma       (η, DoD, k_yaşlanma proje kabulü)
//   Test çizelgesi (EN 50172 madde 7) günlük (yalnız merkezi sistem; tek satır "her gün"), aylık işlev, yıllık tam süre.
// Profil değerlerinin TAMAMI kullanıcı doğrulamalıdır ({surum, kaynak_madde, kullanici_dogruladi}); doğrulanmamış değerler
// raporda "doğrulanmadı" olarak yazılır. Standart ve yönetmelik metni kopyalanmamıştır.

import EN50172 from '../../data/regs/emergency/en50172.json' with { type: 'json' };
import TR_YANGIN from '../../data/regs/emergency/tr-yangin.json' with { type: 'json' };
import { t, tOut } from '../i18n.js';
import { kararMetni } from '../karar.js';

export const DEFAULT_EN50172 = EN50172;
export const DEFAULT_TR = TR_YANGIN;
export const PROFILE_KEYS = ['surum', 'kaynak_madde', 'kullanici_dogruladi'];
const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
const num = (v) => (v === '' || v == null ? NaN : +v);
const str = (v) => (v == null ? '' : String(v));
const clone = (o) => JSON.parse(JSON.stringify(o));

// ------------------------------------------------------------------ profil doğrulama

/**
 * Profili doğrular → hata iletileri (boş: geçerli). Her profil ve her değer satırı {kaynak_madde, kullanici_dogruladi}
 * taşımalıdır; profil ayrıca {surum}.
 */
export function validateProfile(p, kind = 'tr') {
  const errs = [];
  if (!isObj(p)) return [t('Profil nesne olmalı')];
  if (!str(p.surum).trim()) errs.push(t('surum gerekli'));
  if (!str(p.kaynak_madde).trim()) errs.push(t('kaynak_madde gerekli'));
  if (typeof p.kullanici_dogruladi !== 'boolean') errs.push(t('kullanici_dogruladi true/false olmalı'));
  const rowCheck = (r, path) => {
    if (!isObj(r)) { errs.push(t('{path} nesne olmalı', { path })); return; }
    if (!str(r.kaynak_madde).trim()) errs.push(t('{path}.kaynak_madde gerekli', { path }));
    if (typeof r.kullanici_dogruladi !== 'boolean') errs.push(t('{path}.kullanici_dogruladi true/false olmalı', { path }));
  };
  if (kind === 'tr') {
    if (!Array.isArray(p.degerler)) errs.push(t('degerler dizi olmalı'));
    else p.degerler.forEach((r, i) => {
      rowCheck(r, `degerler[${i}]`);
      if (!str(r?.anahtar).trim()) errs.push(t('degerler[{i}].anahtar gerekli', { i }));
      if (r?.anahtar === 'sure_min_dk' && r.deger != null && !(num(r.deger) > 0)) errs.push(t('sure_min_dk > 0 sayı ya da null olmalı'));
    });
  } else {
    const oz = p.ozerklik;
    if (!isObj(oz)) errs.push(t('ozerklik nesne olmalı'));
    else {
      if (!(num(oz.varsayilan_dk) > 0)) errs.push(t('ozerklik.varsayilan_dk > 0 olmalı'));
      (Array.isArray(oz.kullanimlar) ? oz.kullanimlar : []).forEach((r, i) => {
        rowCheck(r, `ozerklik.kullanimlar[${i}]`);
        if (!str(r?.id).trim()) errs.push(t('ozerklik.kullanimlar[{i}].id gerekli', { i }));
        if (r?.sure_dk != null && !(num(r.sure_dk) > 0)) errs.push(t('ozerklik.kullanimlar[{i}].sure_dk > 0 ya da null olmalı', { i }));
      });
    }
    if (!Array.isArray(p.testler) || !p.testler.length) errs.push(t('testler boş olmayan dizi olmalı'));
    else p.testler.forEach((ts, i) => {
      rowCheck(ts, `testler[${i}]`);
      if (!['gun', 'ay', 'yil'].includes(ts?.periyot)) errs.push(t('testler[{i}].periyot \'gun\' | \'ay\' | \'yil\' olmalı', { i }));
      if (!(num(ts?.aralik) >= 1)) errs.push(t('testler[{i}].aralik ≥ 1 olmalı', { i }));
    });
    const a = p.aku || {};
    for (const k of ['eta', 'DoD']) if (!(num(a[k]) > 0 && num(a[k]) <= 1)) errs.push(t('aku.{k} 0 < x ≤ 1 olmalı', { k }));
    if (!(num(a.yaslanma) >= 1)) errs.push(t('aku.yaslanma ≥ 1 olmalı'));
  }
  return errs;
}

/** JSON metninden profil → {profile, errors} */
export function parseProfileJson(text, kind = 'tr') {
  let o;
  try { o = JSON.parse(String(text ?? '').replace(/^﻿/, '')); } catch (err) { return { profile: null, errors: [t('JSON okunamadı: {message}', { message: err.message })] }; }
  const errors = validateProfile(o, kind);
  return errors.length ? { profile: null, errors } : { profile: o, errors: [] };
}

/** Kullanıcının "doğrulandı" işaretini uygular (profil ve tüm satırlar) → yeni nesne */
export function markVerified(p, ok = true) {
  const q = clone(p);
  q.kullanici_dogruladi = !!ok;
  for (const r of q.degerler || []) r.kullanici_dogruladi = !!ok;
  for (const r of q.kullanimlar || []) r.kullanici_dogruladi = !!ok;
  for (const r of q.ozerklik?.kullanimlar || []) r.kullanici_dogruladi = !!ok;
  if (q.ozerklik) q.ozerklik.kullanici_dogruladi = !!ok;
  for (const r of q.testler || []) r.kullanici_dogruladi = !!ok;
  if (q.kayit_defteri) q.kayit_defteri.kullanici_dogruladi = !!ok;
  if (q.aku) q.aku.kullanici_dogruladi = !!ok;
  return q;
}
/** Profil kimlik özeti {surum, kaynak_madde, kullanici_dogruladi} */
export const profileMeta = (p) => ({ surum: str(p?.surum), kaynak_madde: str(p?.kaynak_madde), kullanici_dogruladi: p?.kullanici_dogruladi === true });

/** TR profilinden değer (null / bilinmeyen: null) */
export function trValue(tr, key) {
  const r = (tr?.degerler || []).find((x) => x?.anahtar === key);
  return r ? { value: r.deger ?? null, row: r } : { value: null, row: null };
}

/** Kullanım seçenekleri (EN 50172 profili + TR profili kimlikleri birleşik) */
export function usageOptions(en = DEFAULT_EN50172, tr = DEFAULT_TR) {
  const out = new Map();
  for (const u of en?.ozerklik?.kullanimlar || []) out.set(u.id, u.ad);
  for (const u of tr?.kullanimlar || []) if (!out.has(u.id)) out.set(u.id, u.ad);
  return Object.fromEntries(out);
}

/**
 * Gerekli özerklik süresi [dk] = kaynakların en büyüğü (null değerler atlanır).
 * @param {{en?, tr?, use?:string, rules?: object}} o rules: EN 1838 tablosu (emergency.js rulesTable)
 * @returns {{min:number, parts: {src, value, madde, verified}[], governing: object}}
 */
export function requiredDuration({ en = DEFAULT_EN50172, tr = DEFAULT_TR, use = 'genel', rules = null } = {}) {
  const parts = [];
  const push = (src, value, madde, verified) => { const v = num(value); if (v > 0) parts.push({ src, value: v, madde: str(madde), verified: verified === true }); };
  if (rules?.genel) push(tOut('EN 1838 sınır tablosu'), rules.genel.sure_min_dk, `EN 1838 ${rules.genel.madde || '4.1'}`, rules.genel.kullanici_dogruladi);
  const oz = en?.ozerklik;
  if (oz) {
    push(tOut('EN 50172 profili (varsayılan)'), oz.varsayilan_dk, oz.kaynak_madde, oz.kullanici_dogruladi);
    const u = (oz.kullanimlar || []).find((x) => x.id === use);
    if (u) push(tOut('EN 50172 profili — {ad}', { ad: u.ad }), u.sure_dk, u.kaynak_madde, u.kullanici_dogruladi);
  }
  const t = trValue(tr, 'sure_min_dk');
  if (t.row) push(tOut('TR yangın yönetmeliği profili'), t.value, t.row.kaynak_madde, t.row.kullanici_dogruladi);
  const tu = (tr?.kullanimlar || []).find((x) => x.id === use);
  if (tu) push(tOut('TR profili — {ad}', { ad: tu.ad }), tu.sure_dk, tu.kaynak_madde, tu.kullanici_dogruladi);
  if (!parts.length) parts.push({ src: tOut('VoltCAD varsayılanı'), value: 60, madde: 'EN 1838 4.2 / 4.3', verified: false });
  const governing = parts.reduce((a, b) => (b.value > a.value ? b : a), parts[0]);
  return { min: governing.value, parts, governing };
}

// ------------------------------------------------------------------ akü

/**
 * Merkezi akü kapasitesi (EN 50171 merkezi güç kaynağı): C = Σ P · t / (U · η · DoD) · k_yaşlanma.
 * @param {{P?:number, loads?:{P:number, n?:number}[], tMin:number, U:number, eta?, DoD?, aging?}} o
 * @returns {{P, t_h, Wh, Ah, U, eta, DoD, aging}}
 */
export function batterySizing(o = {}, en = DEFAULT_EN50172) {
  const a = en?.aku || {};
  const P = Array.isArray(o.loads) ? o.loads.reduce((s, l) => s + (num(l?.P) > 0 ? +l.P : 0) * (num(l?.n) > 0 ? +l.n : 1), 0) : num(o.P);
  const tMin = num(o.tMin), U = num(o.U);
  const eta = num(o.eta) > 0 ? +o.eta : num(a.eta) || 0.9;
  const DoD = num(o.DoD) > 0 ? +o.DoD : num(a.DoD) || 0.8;
  const aging = num(o.aging) >= 1 ? +o.aging : num(a.yaslanma) || 1.25;
  if (!(P >= 0)) throw new Error(t('Acil yük gücü ≥ 0 olmalı'));
  if (!(tMin > 0)) throw new Error(t('Özerklik süresi > 0 olmalı'));
  if (!(U > 0)) throw new Error(t('Akü gerilimi > 0 olmalı'));
  if (!(eta > 0 && eta <= 1) || !(DoD > 0 && DoD <= 1)) throw new Error(t('η ve DoD 0 < x ≤ 1 olmalı'));
  const Wh = (P * tMin) / 60;
  return { P, t_h: tMin / 60, Wh, Ah: (Wh / (U * eta * DoD)) * aging, U, eta, DoD, aging };
}

// ------------------------------------------------------------------ test çizelgesi ve kayıt defteri

const pad = (n) => String(n).padStart(2, '0');
/** ISO tarih (yyyy-mm-dd) → Date (UTC öğlen; saat dilimi kayması yok) */
export function parseDate(s) {
  if (s instanceof Date && !Number.isNaN(+s)) return new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate(), 12));
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(str(s)) || /^(\d{1,2})[./](\d{1,2})[./](\d{4})/.exec(str(s));
  if (!m) return null;
  const [y, mo, d] = m[1].length === 4 ? [+m[1], +m[2], +m[3]] : [+m[3], +m[2], +m[1]];
  const D = new Date(Date.UTC(y, mo - 1, d, 12));
  return D.getUTCMonth() === mo - 1 ? D : null;
}
export const isoDate = (D) => `${D.getUTCFullYear()}-${pad(D.getUTCMonth() + 1)}-${pad(D.getUTCDate())}`;
export const trDate = (D) => `${pad(D.getUTCDate())}.${pad(D.getUTCMonth() + 1)}.${D.getUTCFullYear()}`;
/** Ay ekleme (ay sonu taşmasında ayın son günü) */
export function addMonths(D, n) {
  const y = D.getUTCFullYear(), m = D.getUTCMonth() + n, d = D.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0, 12)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, last), 12));
}

/**
 * Planlanan testler (EN 50172 profili 'testler'): başlangıçtan itibaren `years` yıl; yıllık test ayında aylık test yazılmaz.
 * @param {{start: string|Date, years?: number, central?: boolean, durationMin?: number, en?}} o
 * @returns {{no, date, dateText, kind, test, scope, duration, clause, verified, result, by, note, planned:true}[]}
 */
export function testPlan({ start, years = 1, central = false, durationMin = 60, en = DEFAULT_EN50172 } = {}) {
  const D0 = parseDate(start);
  if (!D0) throw new Error(t('Başlangıç tarihi geçersiz (yyyy-aa-gg ya da gg.aa.yyyy)'));
  const Y = Math.max(1, Math.min(10, Math.round(+years || 1)));
  const rows = [];
  const tests = (en?.testler || []).filter((t) => t && (t.kapsam !== 'merkezi' || central));
  const yearly = tests.filter((t) => t.periyot === 'yil');
  const yearlyMonths = new Set();
  for (const t of yearly) for (let k = 1; k * 12 * (+t.aralik || 1) <= Y * 12; k++) yearlyMonths.add(k * 12 * (+t.aralik || 1));
  const durText = (t) => (t.sure === 'anma' ? tOut('{n} dk (anma)', { n: Math.round(durationMin) }) : t.sure === 'kısa' ? tOut('kısa süreli') : str(t.sure) || '—');
  for (const t of tests) {
    const base = { kind: t.id, test: t.ad, scope: t.kapsam === 'merkezi' ? tOut('Merkezi sistem göstergeleri') : tOut('Tüm acil armatürler ve işaretler'), duration: durText(t), clause: str(t.kaynak_madde), verified: t.kullanici_dogruladi === true, result: '', by: '', note: '', planned: true };
    if (t.periyot === 'gun') { rows.push({ ...base, D: D0, dateText: tOut('{D0}\'den itibaren her gün', { D0: trDate(D0) }), every: true }); continue; }
    const step = (t.periyot === 'yil' ? 12 : 1) * Math.max(1, +t.aralik || 1);
    for (let m = step; m <= Y * 12; m += step) {
      if (t.periyot === 'ay' && yearlyMonths.has(m)) continue; // yıllık testin olduğu ay aylık testi kapsar
      const D = addMonths(D0, m);
      rows.push({ ...base, D, dateText: trDate(D) });
    }
  }
  rows.sort((a, b) => (a.every === b.every ? +a.D - +b.D : a.every ? -1 : 1));
  return rows.map(({ D, every, ...r }, i) => ({ no: i + 1, date: isoDate(D), ...r, ...(every ? { daily: true } : {}) }));
}

/** Kayıt (kullanıcının girdiği test sonucu) doğrulama: {date, kind, result, by, note} */
export function sanitizeRecord(o) {
  if (!isObj(o)) return null;
  const D = parseDate(o.date);
  if (!D) return null;
  const r = { date: isoDate(D), kind: str(o.kind).slice(0, 20) || 'diger', result: str(o.result).slice(0, 40), by: str(o.by).slice(0, 60), note: str(o.note).slice(0, 200) };
  return r;
}
export const RESULTS = { uygun: t('Uygun'), uygunsuz: t('Uygun değil'), duzeltildi: t('Arıza giderildi') };

/**
 * Test kayıt defteri satırları: planlanan testler + kayıtlar. Kayıt aynı türdeki planlı teste (tarihi ±15 gün içinde) yazılır;
 * eşleşmeyen kayıtlar ayrı satır olur. Sıra: tarih.
 */
export function testLogRows(plan, records = []) {
  const rows = plan.map((p) => ({ ...p }));
  const day = 86400000;
  for (const rec0 of records) {
    const rec = sanitizeRecord(rec0);
    if (!rec) continue;
    const t = +parseDate(rec.date);
    let best = null;
    for (const r of rows) {
      if (!r.planned || r.kind !== rec.kind || r.result || r.daily) continue;
      const d = Math.abs(+parseDate(r.date) - t);
      if (d <= 15 * day && (!best || d < best.d)) best = { r, d };
    }
    // RESULTS arayüz (seçim listesi) içindir; deftere çıktı dilinde yazılır
    const resText = { uygun: tOut('Uygun'), uygunsuz: tOut('Uygun değil'), duzeltildi: tOut('Arıza giderildi') }[rec.result] || rec.result;
    if (best) Object.assign(best.r, { result: resText, by: rec.by, note: rec.note, done: rec.date, doneText: trDate(parseDate(rec.date)) });
    else rows.push({ no: 0, date: rec.date, dateText: trDate(parseDate(rec.date)), kind: rec.kind, test: kindLabel(rec.kind, plan), scope: '', duration: '', clause: '', verified: false, result: resText, by: rec.by, note: rec.note, planned: false, done: rec.date, doneText: trDate(parseDate(rec.date)) });
  }
  rows.sort((a, b) => (a.daily ? -1 : b.daily ? 1 : a.date.localeCompare(b.date)));
  return rows.map((r, i) => ({ ...r, no: i + 1, status: r.result ? tOut('yapıldı') : r.planned ? tOut('planlı') : '' }));
}
function kindLabel(kind, plan) {
  const p = plan.find((x) => x.kind === kind);
  return p ? p.test : kind === 'devreye' ? tOut('Devreye alma') : kind === 'ariza' ? tOut('Arıza / onarım') : tOut('Diğer');
}

// ------------------------------------------------------------------ armatür listesi ve profil tablosu

// belgeye yazılır: çıktı dilinde, çağrı anında
const MODE_TR = () => ({ maintained: tOut('Sürekli'), 'non-maintained': tOut('Sürekli olmayan') });
const SUPPLY_TR = () => ({ self: tOut('Kendinden akülü'), central: tOut('Merkezi akü') });
const r2 = (v, d = 2) => (v != null && v !== '' && Number.isFinite(+v) ? +(+v).toFixed(d) : '');
/**
 * Acil armatür listesi satırları. inst: illum.js örnekleri (type.em: emergency.js emergencyData), reasons: Map(uid → gerekçe)
 * @returns {{no, tag, uid, type, typeName, mode, supply, emFlux, duration, x, y, z, reason, sample}[]}
 */
export function luminaireRows(instances = [], { reasons = null, requiredMin = null } = {}) {
  const rows = instances.map((L) => {
    const T = L.type || {};
    const em = T.em || {};
    const dur = num(em.durationMin);
    return {
      tag: str(L.tag || L.name || ''), uid: str(L.uid || ''), type: str(T.id ?? L.typeId), typeName: str(T.name || T.id || ''),
      mode: MODE_TR()[em.mode] || '', supply: SUPPLY_TR()[em.supply] || '', emFlux: r2(em.emFlux, 0), duration: dur > 0 ? dur : '',
      durationOk: requiredMin > 0 ? (dur > 0 ? (dur >= requiredMin ? tOut('uygun') : tOut('yetersiz')) : tOut('girilmedi')) : '',
      x: r2(L.x), y: r2(L.y), z: r2(L.z), reason: str(reasons?.get?.(L.uid) || L.reason || ''), sample: T.sample ? tOut('örnek') : '',
    };
  });
  rows.sort((a, b) => a.type.localeCompare(b.type, 'tr') || (+a.y - +b.y) || (+a.x - +b.x));
  return rows.map((r, i) => ({ no: i + 1, ...r, tag: r.tag || `A${i + 1}` }));
}

/** Özerklik ve profil tablosu satırları (parametre, değer, kaynak madde, doğrulandı) */
export function profileRows({ en = DEFAULT_EN50172, tr = DEFAULT_TR, use = 'genel', rules = null, battery = null, central = false } = {}) {
  const req = requiredDuration({ en, tr, use, rules });
  const yes = (b) => (b ? tOut('evet') : tOut('HAYIR — doğrulanmalı'));
  const rows = [];
  const push = (group, param, value, madde, verified) => rows.push({ group, param, value: str(value), madde: str(madde), verified: yes(verified) });
  push(tOut('Profiller'), tOut('EN 50172 profili'), en?.surum, en?.kaynak_madde, en?.kullanici_dogruladi);
  push(tOut('Profiller'), tOut('TR yangın yönetmeliği profili'), tr?.surum, tr?.kaynak_madde, tr?.kullanici_dogruladi);
  for (const p of req.parts) push(tOut('Özerklik süresi'), p.src, `${p.value} dk`, p.madde, p.verified);
  push(tOut('Özerklik süresi'), tOut('GEREKLİ (en büyük)'), `${req.min} dk`, req.governing.madde, req.governing.verified);
  for (const t of en?.testler || []) if (t.kapsam !== 'merkezi' || central) push(tOut('Periyodik testler'), t.ad, `${t.periyot === 'gun' ? tOut('her') : `${t.aralik || 1}`} ${t.periyot === 'gun' ? tOut('gün') : t.periyot === 'ay' ? tOut('ayda bir') : tOut('yılda bir')}`, t.kaynak_madde, t.kullanici_dogruladi);
  for (const d of tr?.degerler || []) push(tOut('TR profili'), d.ad, d.deger == null ? tOut('— (girilmedi)') : d.deger === true ? tOut('evet') : d.deger === false ? tOut('hayır') : `${d.deger}${d.birim ? ` ${d.birim}` : ''}`, d.kaynak_madde, d.kullanici_dogruladi);
  if (en?.kayit_defteri) push(tOut('Kayıt defteri'), tOut('Kayıt defteri alanları'), (en.kayit_defteri.alanlar || []).join(', '), en.kayit_defteri.kaynak_madde, en.kayit_defteri.kullanici_dogruladi);
  if (battery) {
    push(tOut('Merkezi akü'), tOut('Acil yük ΣP'), `${r2(battery.P, 1)} W`, en?.aku?.kaynak_madde, en?.aku?.kullanici_dogruladi);
    push(tOut('Merkezi akü'), 'C = ΣP·t/(U·η·DoD)·k', `${r2(battery.Ah, 1)} Ah (U ${battery.U} V, t ${r2(battery.t_h, 2)} h, η ${battery.eta}, DoD ${battery.DoD}, k ${battery.aging})`, en?.aku?.kaynak_madde, en?.aku?.kullanici_dogruladi);
  } else if (central) push(tOut('Merkezi akü'), 'C = ΣP·t/(U·η·DoD)·k', `${kararMetni(null, { out: true })} — ${tOut('acil armatür, armatür başına acil güç ve akü gerilimi gerekli')}`, en?.aku?.kaynak_madde, en?.aku?.kullanici_dogruladi);
  return rows.map((r, i) => ({ no: i + 1, ...r }));
}

// ------------------------------------------------------------------ rapor kaynakları (registerReportSource)

const F = (pairs) => pairs.map(([key, label]) => ({ key, label }));
/**
 * Rapor kaynakları. data(ctx) → {instances, reasons?, plan, records, en, tr, use, rules, battery, central, requiredMin}.
 * ctx.lightauto verilirse (test / dışa aktarma) o kullanılır.
 */
export function reportSources(data) {
  const get = (ctx) => (ctx?.lightauto ? ctx.lightauto : data(ctx)) || {};
  return {
    acil_armaturler: {
      get label() { return tOut('Acil armatür listesi (ACILBELGE)'); },
      get fields() { return F([['no', tOut('No')], ['tag', tOut('Tanım')], ['type', tOut('Tip kodu')], ['typeName', tOut('Tip')], ['mode', tOut('İşletme')], ['supply', tOut('Besleme')], ['emFlux', tOut('Φ acil lm')], ['duration', tOut('Süre dk')], ['durationOk', tOut('Süre denetimi')], ['x', tOut('x m')], ['y', tOut('y m')], ['z', tOut('z m')], ['reason', tOut('Gerekçe')], ['sample', tOut('Veri')]]); },
      rows: (ctx) => { const d = get(ctx); return luminaireRows(d.instances || [], { reasons: d.reasons, requiredMin: d.requiredMin }); },
      get note() { return tOut('Çizimde acil armatür yok (VC_ACIL_AYD ya da ACILYERLES).'); },
    },
    acil_test_defteri: {
      get label() { return tOut('Acil aydınlatma test kayıt defteri (EN 50172)'); },
      get fields() { return F([['no', tOut('No')], ['dateText', tOut('Planlanan tarih')], ['test', tOut('Test')], ['scope', tOut('Kapsam')], ['duration', tOut('Süre')], ['doneText', tOut('Yapıldığı tarih')], ['result', tOut('Sonuç')], ['by', tOut('Yapan')], ['note', tOut('Not')], ['clause', tOut('Kaynak madde')], ['status', tOut('Durum')]]); },
      rows: (ctx) => { const d = get(ctx); return d.plan ? testLogRows(d.plan, d.records || []) : []; },
      get note() { return tOut('Test çizelgesi için ACILBELGE ile başlangıç tarihi girin.'); },
    },
    acil_ozerklik: {
      get label() { return tOut('Acil aydınlatma özerklik ve test profili (EN 50172 / TR)'); },
      get fields() { return F([['no', tOut('No')], ['group', tOut('Grup')], ['param', tOut('Parametre')], ['value', tOut('Değer')], ['madde', tOut('Kaynak madde')], ['verified', tOut('Kullanıcı doğruladı')]]); },
      rows: (ctx) => { const d = get(ctx); return profileRows({ en: d.en, tr: d.tr, use: d.use, rules: d.rules, battery: d.battery, central: d.central }); },
    },
  };
}
