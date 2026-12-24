// Ü2.7: proxy ve başka uygulamaların özel nesneleri — izin denetimi, patlatma, sayım. Saf mantık (arayüz: src/ext/proxy.js).
import { proxyInfo, classInfo, appLabel, PF } from './data.js';
import { proxyEntities } from './display.js';
import { N_ } from '../i18n.js';

/** AutoCAD'in kendi sınıfları (proxy değil): bayrak ve bildirim uygulanmaz */
const CORE_APP = /^"?(ObjectDBX Classes|SCENEOE|ISM|WipeOut|ACDB_|AcDb|AutoCAD( \d{4})?"?$)/i;
export const isCore = (c) => CORE_APP.test(c.app);
/** AutoCAD ile gelen, uygulaması her zaman yüklü eklenti sınıfları (MPOLYGON, Express metinleri): AutoCAD'de proxy olmaz, bayrak ve bildirim uygulanmaz */
const isShipped = (c) => /^"?(AcMPolygonObj|RTEXT\||ATEXT\|)/i.test(c.app);

/** Başka uygulamanın nesnesi: {dxf, cpp, app, flags, unknown?} ya da null (AutoCAD'in kendi türü / ham değil) */
export function customInfo(e) {
  const p = e?._pass;
  if (!p?.raw) return null;
  if (e.type === 'ACAD_PROXY_ENTITY') return proxyInfo(e);
  const c = classInfo(p.cls?.[String(e.type).toUpperCase()]);
  return c && !isCore(c) ? c : null;
}

/** İşlem izni. what: PF anahtarı. Sınıf kaydı bilinmiyorsa izin verilir (kayıtta veri zaten değiştirilmez, blokla taşınır) */
export function proxyAllows(e, what) {
  const c = customInfo(e);
  return !c || !!c.unknown || isShipped(c) || (c.flags & PF[what]) !== 0;
}

const rawKeys = new WeakMap();
const rawKey = (raw) => { let k = rawKeys.get(raw); if (k === undefined) { k = JSON.stringify(raw); rawKeys.set(raw, k); } return k; };

/**
 * Proxy bayraklarının izin vermediği değişiklikleri işlem listesinden çıkarır / özelliği geri alır (yerinde).
 * Dönüş: {ERASE|TRANSFORM|…: adet} (reddedilen işlemler)
 */
export function enforceProxyFlags(doc, changes) {
  const denied = {};
  const deny = (k) => { denied[k] = (denied[k] || 0) + 1; };
  const J = (v) => JSON.stringify(v ?? null);
  let live = null;
  for (let i = changes.length - 1; i >= 0; i--) {
    const { before: b, after: a } = changes[i];
    const e = b || a;
    if (!e?._pass?.raw || !customInfo(e)) continue;
    if (!a) { if (!proxyAllows(e, 'ERASE')) { deny('ERASE'); changes.splice(i, 1); } continue; }
    if (!b) {
      if (proxyAllows(e, 'CLONING')) continue;
      // yalnız çizimde duran nesnenin kopyası reddedilir: patlatılan bloktan çıkan ya da kesilip yapıştırılan tek örnek kaybolmamalı
      if (!live) { live = new Set(); const gone = new Set(changes.filter((c) => c.after == null).map((c) => c.id)); for (const [id, it] of doc.items) if (it.e?._pass?.raw && !gone.has(id)) live.add(rawKey(it.e._pass.raw)); }
      if (live.has(rawKey(e._pass.raw))) { deny('CLONING'); changes.splice(i, 1); }
      continue;
    }
    const back = (keys) => { for (const k of keys) if (k in b) a[k] = structuredClone(b[k]); else delete a[k]; };
    if (J(a._xf) !== J(b._xf) && !proxyAllows(e, 'TRANSFORM')) { deny('TRANSFORM'); back(['_xf']); }
    if ((a.colorIndex !== b.colorIndex || a.color !== b.color) && !proxyAllows(e, 'COLOR')) { deny('COLOR'); back(['colorIndex', 'color']); }
    // katman yeniden adlandırma / silme: eski ad artık yoksa izinden bağımsızdır (nesne yetim kalmamalı)
    if (a.layer !== b.layer && doc.layers?.has?.(b.layer) && !proxyAllows(e, 'LAYER')) { deny('LAYER'); back(['layer']); }
    if ((a.lineType || '') !== (b.lineType || '') && !proxyAllows(e, 'LINETYPE')) { deny('LINETYPE'); back(['lineType']); }
    if (a.lineTypeScale !== b.lineTypeScale && !proxyAllows(e, 'LTSCALE')) { deny('LTSCALE'); back(['lineTypeScale']); }
    if (a.lineweight !== b.lineweight && !proxyAllows(e, 'LINEWEIGHT')) { deny('LINEWEIGHT'); back(['lineweight']); }
    if (a.isVisible !== b.isVisible && !proxyAllows(e, 'VISIBILITY')) { deny('VISIBILITY'); back(['isVisible']); }
    if (J(a) === J(b)) changes.splice(i, 1);
  }
  return denied;
}

/** Çizimdeki özel nesneler: {total, apps: {uygulama: adet}, classes: {sınıf: {n, app, flags, graphics}}} */
export function proxySummary(entities) {
  const s = { total: 0, noGraphics: 0, apps: {}, classes: {} };
  for (const e of entities) {
    const c = customInfo(e);
    if (!c || isShipped(c)) continue;
    s.total++;
    const app = appLabel(c.app) || N_('bilinmeyen uygulama');
    s.apps[app] = (s.apps[app] || 0) + 1;
    const k = c.dxf || c.cpp || e.type, o = (s.classes[k] ||= { n: 0, app, cpp: c.cpp, flags: c.flags, unknown: !!c.unknown, graphics: 0 });
    o.n++;
    if (proxyEntities(e)?.length) o.graphics++; else s.noGraphics++;
  }
  return s;
}
