// Ü2.7: proxy (ACAD_PROXY_ENTITY) ve başka uygulamaların özel nesneleri — arayüz. Mantık: src/proxy/*. Belge: docs/features/proxy-grafik.md
//   PROXYSHOW (sistem değişkeni)   0 gösterme, 1 kayıtlı grafiği göster (varsayılan), 2 yalnız sınır kutusu
//   PROXYBILGI / PROXYINFO         çizimdeki proxy ve özel nesneler: sınıf, uygulama, izinler
// Açılışta PROXYNOTICE = 1 ise (src/ext/lossreport.js) hangi uygulamadan kaç nesne olduğu komut satırında bildirilir (engellemez).
import { registerCommand, registerAction, registerSysvar, getSysvar, registerLoadHook, registerTxHook, registerExploder, getHost } from '../ext-api.js';
import './dxfpass.js'; // yükleme kancası sırası: ham varlıklar önce eklenir
import './lossreport.js'; // PROXYNOTICE
import { proxyDisplay } from '../proxy/display.js';
import { PF } from '../proxy/data.js';
import { customInfo, enforceProxyFlags, proxySummary } from '../proxy/custom.js';
import { explodeProxy, proxyNotify } from '../proxy/explode.js';
import { allEntities } from '../lossreport.js';
import { t, tn } from '../i18n.js';

const KEY = 'voltcad.proxyshow';
const norm = (v) => { const n = Math.round(Number(v)); if (![0, 1, 2].includes(n)) throw new Error(t('PROXYSHOW 0, 1 ya da 2 olmalı')); return n; };
try { const v = globalThis.localStorage?.getItem(KEY); if (v != null) proxyDisplay.show = norm(v); } catch { /* depolama yok / bozuk değer */ }

/** Ham (özel) varlık içeren blokların eklemeleriyle birlikte yeniden çizim; yalnız etkilenen öğeler */
export function rebuildProxies(doc) {
  if (!doc?.items) return 0;
  const hot = new Set();
  const isRaw = (e) => !!e?._pass?.raw;
  const refs = new Map(); // blok → onu kullanan bloklar
  for (const [name, b] of doc.blocks || []) for (const e of b?.entities || []) {
    if (isRaw(e)) hot.add(name);
    if (e?.name && (e.type === 'INSERT' || /DIMENSION$|^ACAD_TABLE$/.test(e.type))) { if (!refs.has(e.name)) refs.set(e.name, new Set()); refs.get(e.name).add(name); }
  }
  for (const q = [...hot]; q.length;) for (const u of refs.get(q.pop()) || []) if (!hot.has(u)) { hot.add(u); q.push(u); }
  let n = 0;
  for (const it of doc.items.values()) if (isRaw(it.e) || (it.e?.name && hot.has(it.e.name))) { try { doc._build(it); n++; } catch { /* çizilemedi */ } }
  return n;
}

registerSysvar('PROXYSHOW', {
  init: proxyDisplay.show, type: 'int',
  desc: t('Proxy (başka uygulama) nesnelerinin gösterimi: 0 gösterme, 1 kayıtlı grafik, 2 yalnız sınır kutusu'),
  normalize: norm,
  onChange: (v) => {
    proxyDisplay.show = v;
    try { globalThis.localStorage?.setItem(KEY, String(v)); } catch { /* yok say */ }
    const H = getHost(), docs = new Set([H?.doc, H?.modelDoc, H?.editor?.doc].filter(Boolean));
    for (const d of docs) if (rebuildProxies(d)) d.emit?.('change');
  },
});

registerLoadHook((db, doc) => {
  // DXF: ham varlıklar bloklara ana tarafta, eklemeler çizildikten sonra girer; işçi ilkelleri PROXYSHOW = 1 varsayar
  rebuildProxies(doc);
  const ent = db?.unreadProxies | 0, obj = db?.proxyObjects | 0;
  doc.proxyLoss = ent || obj ? { ent, obj } : null; // src/lossreport.js: DXF'e / R2000'e taşınamaz (yerinde DWG kaydında durur)
  setTimeout(() => {
    try {
      const H = getHost();
      if (!H?.app?.message || getSysvar('PROXYNOTICE', 1) !== 1) return;
      if (ent) H.app.message(tn('DWG içindeki {n} özel (proxy) varlık bu sürümde okunamadı: gösterilmiyor ve DXF kaydına geçmez', ent), true);
      const s = proxySummary(allEntities(doc));
      if (!s.total) return;
      const L = Object.entries(s.apps), apps = L.slice(0, 4).map(([a, n]) => `${t(a)}×${n}`).join(', ') + (L.length > 4 ? '…' : '');
      H.app.message(tn('Çizimde başka uygulamalara ait {n} özel (proxy) nesne var: {apps}. Gösterim: PROXYSHOW, ayrıntı: PROXYBILGI', s.total, { apps }));
    } catch (err) { console.warn('Proxy bildirimi', err); }
  }, 0);
});

const DENY = () => ({
  ERASE: t('silinemez'), TRANSFORM: t('taşınamaz / döndürülemez / ölçeklenemez'), CLONING: t('kopyalanamaz'), COLOR: t('rengi değiştirilemez'), LAYER: t('katmanı değiştirilemez'),
  LINETYPE: t('çizgi tipi değiştirilemez'), LTSCALE: t('çizgi tipi ölçeği değiştirilemez'), LINEWEIGHT: t('çizgi kalınlığı değiştirilemez'), VISIBILITY: t('görünürlüğü değiştirilemez'),
});
registerTxHook({
  before(doc, changes) {
    const d = enforceProxyFlags(doc, changes), k = Object.keys(d);
    if (!k.length) return;
    const names = DENY();
    getHost()?.app?.message?.(t('Proxy nesnesi, oluşturan uygulamanın izin bayrakları nedeniyle {list} — işlem bu nesnelere uygulanmadı', { list: k.map((x) => `${names[x]} (${d[x]})`).join(', ') }), true);
  },
});

registerExploder('ACAD_PROXY_ENTITY', (doc, e) => explodeProxy(doc, e));
proxyNotify.fn = ({ code }) => { if (code === 'explode') getHost()?.app?.message?.(t('Proxy nesnesi patlatılamaz: oluşturan uygulama silinmesine izin vermiyor'), true); };

function showInfo() {
  const H = getHost(), doc = H.modelDoc || H.doc, say = (m) => H.app?.message?.(m);
  const s = proxySummary(allEntities(doc));
  if (!s.total) { say(t('Çizimde başka uygulamalara ait özel (proxy) nesne yok')); return; }
  const names = { ERASE: t('sil'), TRANSFORM: t('taşı/döndür/ölçekle'), CLONING: t('kopyala'), COLOR: t('renk'), LAYER: t('katman') };
  for (const [k, c] of Object.entries(s.classes).slice(0, 40)) {
    const ok = c.unknown ? t('sınıf kaydı yok') : Object.entries(names).filter(([f]) => c.flags & PF[f]).map(([, v]) => v).join(', ') || t('yok');
    say(t('{cls} ({app}): {n} nesne, {g} tanesi grafikli; izinler: {perm}', { cls: k, app: t(c.app), n: c.n, g: c.graphics, perm: ok }));
  }
  const sel = [...(H.editor?.sel || [])].map((id) => H.editor.doc.items.get(id)?.e).filter((e) => e && customInfo(e));
  if (sel.length === 1) { const c = customInfo(sel[0]); say(t('Seçili nesne: {cls} — {cpp}, {app}', { cls: c.dxf || sel[0].type, cpp: c.cpp || '?', app: c.app || '?' })); }
}
registerCommand(['PROXYBILGI', 'PROXYBİLGİ', 'PROXYINFO'], 'proxyinfo');
registerAction('proxyinfo', () => showInfo());
