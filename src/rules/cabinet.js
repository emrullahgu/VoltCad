// Kural paketi "cabcheck" (Dalga 3C): pano 2,5B çakışma, tel güzergâhına dayalı kanal doluluğu ve cihaz yüksekliğine göre
// ısıl denetim bulgu kodları — saf veri + paket fabrikası, DOM yok. Bu dosya başka VoltCAD modülü içe aktarmaz
// (src/cabinet.js bu tablodan okur; döngü oluşmaz). Paket src/ext/cabcheck.js tarafından kaydedilir.
// Belge: docs/features/cabcheck.md · Testler: tests/cabcheck.test.js
//
// Kod dağılımı:
//   - PANO.CAKISMA / PANO.ACIKLIK (2,5B: kapı arkası derinliği, kapı cihazı ↔ plaka cihazı) → src/cabinet.js analyzeCabinet
//     bulgularına eklenir; "cabinet" paketindeki mevcut kurallarla raporlanır (kod yinelenmez).
//   - PANO.ISI.CIHAZ → analyzeCabinet bulgusu ("cabinet" paketine FINDING_CODES üzerinden girer).
//   - PANO.KANAL.TEL → şema bağlantılarının sanal kablolamasını (vwire) gerektirdiği için proje kapsamlı "cabcheck" paketinde.
import { t, numLocale } from '../i18n.js';

export const CABCHECK_PACK_ID = 'cabcheck';

/** Bulgu kodları (yalnız bu birimin yeni kodları) */
export const CABCHECK_CODES = {
  'PANO.KANAL.TEL': {
    severity: 'warning', title: t('Kablo kanalı doluluğu (tel güzergâhından) proje sınırını aşıyor'),
    clause: t('Kanal doluluğu = Σ π·d²/4 ÷ A_iç, en dolu kesit (sanal kablolama güzergâhı). Sınır proje girdisidir — yaygın uygulama %40–50, DOĞRULANMALI'),
    fix: t('Daha büyük kanal seçin, telleri başka kanala dağıtın ya da sınırı (doğrulanmış değerle) güncelleyin'), fixCmd: 'PANODENETIM',
  },
  'PANO.ISI.CIHAZ': {
    severity: 'warning', title: t('Cihazın bulunduğu yükseklikteki pano içi hava sıcaklığı sınırı aşıyor'),
    clause: t('IEC TR 60890:2014 Δt(h) profili (IEC 61439-1:2011 md. 10.10.4.2 / 10.10.4.3); cihaz çevre sıcaklığı sınırı üreticiden'),
    fix: t('Isı üreten cihazları aşağı alın, havalandırma / soğutma ekleyin ya da daha büyük muhafaza seçin (PANOISI)'), fixCmd: 'PANODENETIM',
  },
};

const fmt = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(), { maximumFractionDigits: d }));

/**
 * Tel güzergâhı doluluk satırlarından (src/cabinet/checks.js routeDuctFill) bulgular.
 * @param {string} panel pano adı · @param {object[]} rows routeDuctFill çıktısı
 * @returns {[{code, severity, key, message, data}]}
 */
export function routeFillFindings(panel, rows) {
  const out = [];
  for (const d of rows || []) {
    if (d.status !== 'over') continue;
    out.push({
      code: 'PANO.KANAL.TEL', severity: CABCHECK_CODES['PANO.KANAL.TEL'].severity, key: `${panel}|${d.id}`,
      message: t('{panel}: kanal {id} ({v1}) doluluğu %{v2} > sınır %{v3} (doğrulanmalı) — en dolu kesitte {n} tel{v4}', { panel, id: d.id, v1: d.orient === 'v' ? t('dikey') : t('yatay'), v2: fmt(d.fill * 100, 1), v3: fmt(d.limit * 100, 1), n: d.n, v4: d.at != null ? `, ${fmt(d.at, 0)} mm` : '' }),
      data: { duct: d.id, fill: d.fill, limit: d.limit, n: d.n, at: d.at },
    });
  }
  return out;
}

/**
 * Proje kapsamlı "cabcheck" paketi. getResults(ctx) → [{panel, fill: routeDuctFill satırları}] (arayüz katmanı sağlar).
 * Yalnız PANO.KANAL.TEL kuralını taşır; diğer kodlar "cabinet" paketindedir (yukarıdaki açıklama).
 */
export function cabcheckRulePack(getResults) {
  const run = (ctx) => {
    if (ctx && ctx._cabcheckF) return ctx._cabcheckF;
    let list = [];
    try { list = (getResults(ctx) || []).flatMap((x) => routeFillFindings(x.panel, x.fill)); } catch { list = []; }
    if (ctx && typeof ctx === 'object') ctx._cabcheckF = list;
    return list;
  };
  const C = CABCHECK_CODES['PANO.KANAL.TEL'];
  return {
    id: CABCHECK_PACK_ID, name: t('Pano denetimi (tel güzergâhı kanal doluluğu)'), version: '1', source: 'cabinet',
    desc: t('Sanal kablolama güzergâhından kanal doluluğu (PANO.KANAL.TEL); 2,5B çakışma ve cihaz ısıl denetimi "cabinet" paketinde'),
    rules: [{
      code: 'PANO.KANAL.TEL', scope: 'project', severity: C.severity, title: C.title, clause: C.clause, fix: C.fix, fixCmd: C.fixCmd,
      check: (t, ctx) => {
        const l = run(ctx).map((f) => ({ message: f.message, severity: f.severity, key: f.key, data: f.data }));
        return l.length ? l : null;
      },
    }],
  };
}
