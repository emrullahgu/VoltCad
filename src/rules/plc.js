// Kural paketi "plc": PLC atama listesi denetimi (src/plc.js plcFindings) — saf mantık. src/ext/plc.js registerPack ile kaydeder.
// Tek "project" kapsamlı değerlendirme bağlam başına önbelleğe alınır; her kural kendi kodundaki bulguları döndürür.
// ctx.doc: model belgesi (doc.vcPlc PLC modeli; cihazlar çizimden). Belge: docs/features/plc.md
import { CODES, plcFindings, deviceIndex, isEmptyModel } from '../plc.js';
import { unassignedDevices } from '../plcsize.js';
import { pageTextOps } from '../plc/reconcile.js';
import { getTag } from '../devtag.js';
import { BN_TAG } from '../devices.js';
import { t, tn } from '../i18n.js';

const yazi = (e) => (e.type === 'INSERT' ? getTag(e, BN_TAG) : e.text) || '—';

const cache = new WeakMap();
/** Bağlam için tüm PLC bulguları (hata ctx.errors'a yazılır) */
export function findingsFor(ctx) {
  if (!ctx?.doc) return [];
  if (!cache.has(ctx)) {
    let r = [];
    try {
      const m = ctx.doc.vcPlc;
      if (m && !isEmptyModel(m)) {
        const devices = deviceIndex(ctx.doc);
        r = plcFindings(m, { devices, unassignedDevices: unassignedDevices(ctx.doc, m) });
        // üretilmiş sayfadaki sembol, adres, cihaz ve sayfa/sütun yazısı eski kalmasın (nokta düzenlendi, cihaz taşındı, araya sayfa girdi)
        const pg = pageTextOps(ctx.doc, m), names = [...new Set([...pg.docs.map((d) => d.L.name), ...pg.stale])];
        for (const name of names) {
          const n = pg.docs.find((d) => d.L.name === name)?.changes || [], eg = n.slice(0, 3).map((c) => `"${yazi(c.before)}" → "${yazi(c.after)}"`).join(', ');
          r.push({ code: CODES.PAGE.code, severity: CODES.PAGE.severity, key: name, message: eg ? tn('{name}: {n} yazı atama listesinden farklı ({list})', n.length, { name, list: eg }) : t('{name}: kanal düzeni atama listesinden farklı', { name }) });
        }
      }
    } catch (err) { ctx.errors?.push?.({ pack: 'plc', rule: null, message: String(err?.message || err) }); }
    cache.set(ctx, r);
  }
  return cache.get(ctx);
}

export const PLC_PACK = {
  id: 'plc', name: t('PLC atama listesi'), version: '1', source: 'plc',
  desc: t('PLC kanal adresleri (çift adres, aralık çakışması), veri tipi / yön uyuşmazlığı, sinyal türü, IEC 61131-3 tanımlayıcıları, yedek oranı, atanmamış kanal ve cihazlar'),
  rules: Object.values(CODES).map((C) => ({
    code: C.code, scope: 'project', severity: C.severity, title: C.title, clause: C.clause, fix: C.fix, fixCmd: C.fixCmd || null,
    check: (t, ctx) => findingsFor(ctx).filter((f) => f.code === C.code),
  })),
};
export default PLC_PACK;
