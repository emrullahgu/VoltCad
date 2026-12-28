// Ü2.3 DXF "kaynak belge + yama" — yükleme bağlantısı ve arayüz. Mantık: src/dxf/sourcedoc.js, src/dxf/patchwriter.js.
//  - DXF açılışında kaynak metin (src/parsecore.js srcDxf) belgeye bağlanır; tüm yükleme kancalarından sonra durum görüntüsü alınır
//    (içerik özetleri) ve tutamaç tohumu kaynağın $HANDSEED değerine çekilir (yeni nesneler kaynak tutamaçlarıyla çakışmaz).
//  - DXF 2004 kaydı (writeDxf2004) kaynağa yama olarak yazılır; uygun değilse tam yeniden yazım (eski yol) kullanılır.
// Sistem değişkeni: DXFPATCH (1: kaynak yaması, 0: her zaman baştan yaz). .vcad'de kaynak metin saklanmaz.
import { registerLoadHook, registerNativeHook, registerDxfFinalizer, registerSysvar, getHost } from '../ext-api.js';
import { takeSnapshot, patchOptions, lastPatchReport } from '../dxf/patchwriter.js';
import { nextHandle, noteHandle, handleValue } from '../dxfident.js';
import { t, tn } from '../i18n.js';

const PREF = 'voltcad.dxfpatch';
try { if (globalThis.localStorage?.getItem(PREF) === '0') patchOptions.enabled = false; } catch { /* depolama yok */ }

registerSysvar('DXFPATCH', {
  init: patchOptions.enabled ? 1 : 0, type: 'int',
  desc: t('DXF\'ten açılan çizimi DXF olarak kaydederken: 1 kaynak dosyada yalnız değişenleri yaz (değişmeyen her şey aynen kalır), 0 dosyayı baştan yaz'),
  normalize: (v) => { const n = Math.round(Number(v)); if (n !== 0 && n !== 1) throw new Error(t('DXFPATCH 0 ya da 1 olmalı')); return n; },
  onChange: (v) => { patchOptions.enabled = !!v; try { globalThis.localStorage?.setItem(PREF, v ? '1' : '0'); } catch { /* yok say */ } },
});

/** Yükleme sonu: kaynak metin + durum görüntüsü (testler ve karşılaştırma yolu da çağırabilir) */
export function attachSource(doc, src) {
  doc._srcDxf = src?.text ? { text: src.text, acadver: src.acadver || '', handseed: src.handseed || null } : null;
  doc._srcSnap = null;
  doc._srcReject = src?.reject || null;
  if (!doc._srcDxf) return;
  doc._srcSnap = takeSnapshot(doc);
  const hs = handleValue(src.handseed);
  if (hs > 1) { nextHandle(doc); noteHandle(doc, (hs - 1).toString(16)); } // yeni tutamaçlar $HANDSEED'den başlar
}

registerLoadHook((db, doc) => {
  const src = db?.srcDxf || null;
  doc._srcDxf = null; doc._srcSnap = null; doc._srcReject = src?.reject || null; doc._tplDxf = null; // _tplDxf: DXF şablonunun metni (src/main.js newDrawing)
  if (!src?.text) return;
  // durum görüntüsü tüm yükleme kancalarından (ör. ham varlık kurma, katı yeniden kurma) ve yeniden dizinlemeden sonra: 'load' olayı
  const off = doc.on((kind) => { if (kind !== 'load') return; off(); try { attachSource(doc, src); } catch (err) { console.warn('DXF kaynak belgesi', err); doc._srcDxf = null; doc._srcSnap = null; } });
});
// .vcad açılışı: önceki DXF'in kaynağı kalmasın (kaynak metin .vcad'e yazılmaz)
registerNativeHook({ key: 'dxfpatch', save: () => undefined, load: (doc) => { doc._srcDxf = null; doc._srcSnap = null; doc._srcReject = null; doc._tplDxf = null; } });

const REASONS = () => ({
  parse: t('kaynak dosya yeniden okunamadı'), version: t('kaynak sürüm R2000 öncesi'), layouts: t('paftalar eklendi, silindi ya da yeniden adlandırıldı'),
  sections: t('kaynakta gerekli bölümler yok'), error: t('dosyadaki değişiklikler işlenirken hata oluştu'), fresh: t('yazılan içerik denetim için okunamadı'),
});

/** Son yama raporu → kullanıcı iletisi (yoksa null) */
export function patchMessage(r = lastPatchReport) {
  if (!r) return null;
  if (r.mode === 'fallback') {
    const why = REASONS()[r.reason];
    return why ? t('DXF baştan yazıldı: özgün dosya temel alınamadı ({why}). VoltCAD\'in tanımadığı veriler korunmamış olabilir; özgün dosyanın bir kopyasını saklayın.', { why }) : null;
  }
  const out = [];
  const n = (r.notWritten || 0) + (r.vpChanged || 0);
  if (n) out.push(tn('{n} nesnenin değişikliği dosyaya yazılamadı, dosyada eski hâlleri kaldı (pafta penceresi: {vp}). Çizimi .vcad olarak da kaydedin.', n, { n, vp: r.vpChanged || 0 }));
  const k = r.tabNotWritten || 0;
  if (k) out.push(tn('DXF kaydı: {n} tanımın (kullanılmayan çizgi tipi, katman durumu, ölçü stili, sayfa ayarı) değişikliği yazılamadı.', k, { n: k }));
  const s = r.keptSymbols || [];
  if (s.length) out.push(tn('DXF kaydı: {n} tanım silinmedi, çünkü kaynak dosyadan aynen korunan nesneler bunları kullanıyor: {list}.', s.length, { n: s.length, list: s.slice(0, 5).join(', ') + (s.length > 5 ? '…' : '') }));
  return out.length ? out.join(' ') : null;
}

let msgTimer = 0;
registerDxfFinalizer(() => {
  // yama, sonlandırıcılardan sonra aynı writeDxf2004 çağrısında yapılır: rapor bir sonraki görevde hazırdır (yeni rapor yoksa ileti yok)
  const prev = lastPatchReport;
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => { if (lastPatchReport === prev) return; const m = patchMessage(); const H = getHost(); if (m && H?.app?.message) H.app.message(m); }, 0);
});
