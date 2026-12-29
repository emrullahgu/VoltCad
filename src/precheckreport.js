// Ön kontrol raporu (PDF) — saf mantık, DOM yok. Veri: src/precheck.js runPrecheck sonucu. Düzen motoru: src/pdfdoc.js.
// Birinci bölüm kontrol listesidir (her madde: durum + bulgu sayısı); ikinci bölüm kategori kategori bulgular ve öneriler.
import { PdfDoc } from './pdfdoc.js';
import { CATEGORIES, catLabel, statusText } from './precheck.js';
import { tOut, numLocale, getOutLang } from './i18n.js';
import { toOut, clauseOut, dateOut } from './i18nout.js';

const RGB = { error: '0.75 0.1 0.1', dimfail: '0.75 0.3 0.05', warning: '0.65 0.45 0', info: '0.4 0.4 0.45', unchecked: '0.45 0.35 0.75' };
const ST_RGB = { pass: '0.1 0.5 0.2', fail: '0.75 0.1 0.1', warn: '0.65 0.45 0', info: '0.4 0.4 0.45', skip: '0.55 0.55 0.6', off: '0.55 0.55 0.6', error: RGB.unchecked };
const stLabel = () => ({ pass: tOut('UYGUN'), fail: tOut('HATA'), warn: tOut('UYARI'), info: tOut('BİLGİ'), skip: tOut('UYGULANMADI'), off: tOut('KAPALI'), error: tOut('KONTROL EDİLEMEDİ') });
const sevLabel = () => ({ error: tOut('Hata'), dimfail: tOut('Boyutlandırma'), warning: tOut('Uyarı'), info: tOut('Bilgi'), unchecked: tOut('Kontrol edilemedi') });

/**
 * meta: {project, file, date, user, maxRows (varsayılan 600)}
 * Dönüş: PDF baytları (Uint8Array)
 */
export async function buildPrecheckPdf(res, meta = {}) {
  const ST = stLabel(), SV = sevLabel(), stOf = (c) => ST[c.status] || c.status;
  const max = meta.maxRows > 0 ? meta.maxRows : 600;
  const D = new PdfDoc({ header: tOut('VoltCAD — Ön kontrol raporu'), footer: `${meta.project || meta.file || ''} · ${res.profile.name}`.slice(0, 120), title: tOut('Ön kontrol raporu') });
  D.heading(tOut('Onaya göndermeden ön kontrol'), 1);
  D.kv([
    ...(meta.project ? [[tOut('Proje'), String(meta.project)]] : []),
    ...(meta.file ? [[tOut('Dosya'), String(meta.file)]] : []),
    [tOut('Kontrol profili'), res.profile.name],
    [tOut('Profil ayarları'), res.profile.changes?.length ? tOut('bu projede değiştirilmiş ({n} ayar)', { n: res.profile.changes.length }) : tOut('VoltCAD varsayılanı')],
    [tOut('Yok sayılan bulgular'), String(res.ignored?.length || 0)],
    [tOut('Tarih'), dateOut(meta.date) || new Date(res.at || Date.now()).toLocaleString(numLocale(getOutLang()))],
    ...(meta.user ? [[tOut('Kontrol eden'), String(meta.user)]] : []),
    [tOut('Sonuç'), tOut('{e} hata, {w} uyarı, {i} bilgi', { e: res.counts.error + (res.counts.dimfail || 0), w: res.counts.warning + (res.counts.unchecked || 0), i: res.counts.info })],
  ]);
  D.para(statusText(res), 10.5, { bold: true, color: res.status === 'blocked' ? RGB.error : res.status === 'ready' ? ST_RGB.pass : RGB.warning });

  if (res.profile.changes?.length) {
    D.heading(tOut('Değiştirilen profil ayarları'), 2);
    for (const x of res.profile.changes) D.para(`– ${x}`, 8.5, { indent: 3 });
  }
  // sayıma girmeyen bulgular listeden önce ve her zaman yazılır: sonucun hangi istisnalarla çıktığı belgede kalır
  const listed = (label, list, note) => {
    if (!list?.length) return;
    D.heading(`${label} (${list.length})`, 2);
    D.table([{ t: tOut('Şiddet'), w: 22 }, { t: tOut('Açıklama'), w: 96 }, { t: note, w: 56 }],
      list.slice(0, max).map((f) => ({ cells: [SV[f.severity] || f.severity, `${toOut(f.message)}${f.clause ? ` [${clauseOut(f.clause)}]` : ''}`, f.state === 'ignored' ? [f.note, dateOut(f.ignoredAt?.slice(0, 10))].filter(Boolean).join(' · ') : toOut(f.fix || '')], colors: [RGB[f.severity] || null] })), { pt: 7.5 });
    if (list.length > max) D.para(tOut('… {n} bulgu daha (tam liste CSV raporunda).', { n: list.length - max }), 8);
  };
  listed(tOut('Yok sayılan bulgular'), res.ignored, tOut('Yok sayma notu'));
  listed(tOut('Değiştirilen ayar yüzünden listelenmeyen bulgular'), res.suppressed, tOut('Öneri'));

  D.heading(tOut('Kontrol listesi'), 2);
  const nOf = (c) => [c.count ? String(c.count) : '', c.ignored ? tOut('+{n} yok sayılan', { n: c.ignored }) : ''].filter(Boolean).join(' ');
  const rows = [];
  for (const cat of CATEGORIES) {
    const list = res.checks.filter((c) => c.cat === cat.id);
    if (!list.length) continue;
    rows.push({ cells: [catLabel(cat.id), '', '', ''], colors: ['0.15 0.2 0.35'] });
    for (const c of list) rows.push({ cells: [`   ${c.title}`, c.code, stOf(c), nOf(c)], colors: [null, null, ST_RGB[c.status] || null] });
  }
  for (const c of res.checks.filter((x) => !CATEGORIES.some((k) => k.id === x.cat))) rows.push({ cells: [c.title, c.code, stOf(c), nOf(c)], colors: [null, null, ST_RGB[c.status] || null] });
  D.table([{ t: tOut('Madde'), w: 88 }, { t: tOut('Kod'), w: 34 }, { t: tOut('Durum'), w: 26 }, { t: tOut('Bulgu'), w: 26, align: 'right' }], rows, { pt: 8 });

  if (res.items.length) {
    D.heading(tOut('Bulgular'), 2);
    let shown = 0;
    for (const cat of CATEGORIES) {
      const list = res.items.filter((f) => f.cat === cat.id && f.state !== 'ignored');
      if (!list.length) continue;
      D.para(catLabel(cat.id), 9.5, { bold: true });
      const part = list.slice(0, Math.max(0, max - shown));
      shown += part.length;
      D.table([{ t: tOut('Şiddet'), w: 22 }, { t: tOut('Açıklama'), w: 96 }, { t: tOut('Öneri'), w: 56 }],
        part.map((f) => ({ cells: [SV[f.severity] || f.severity, `${toOut(f.message)}${f.clause ? ` [${clauseOut(f.clause)}]` : ''}`, toOut(f.fix || '')], colors: [RGB[f.severity] || null] })), { pt: 7.5 });
      if (part.length < list.length) { D.para(tOut('… {n} bulgu daha (tam liste CSV raporunda).', { n: list.length - part.length }), 8); }
    }
  } else D.para(res.status === 'ready' ? tOut('Bulgu yok.') : statusText(res), 9.5);
  for (const e of res.errors || []) D.para(tOut('{code} çalıştırılamadı: {msg}', { code: e.code, msg: e.message }), 8, { color: RGB.warning });
  D.para(tOut('Ön kontrol VoltCAD\'in önerdiği kural listesidir; dağıtım şirketinin ya da belediyenin resmî kontrol listesinin yerini tutmaz ve onay garantisi vermez. Hesap uygunluğu pano cetveli ve ağ kural paketleriyle (KURALDENETIM) denetlenir.'), 7.5, { color: '0.4 0.4 0.45' });
  return D.build();
}
