// Mobil bellek / başarım bütçesi ve büyük dosya koruması (Dalga 4C — mobil-bellek). Ayrıntı: docs/features/mobil.md
// Saf mantık: src/mobile/budget.js (karar tablosu) ve src/mobile/parserguard.js (işçi koruyucusu); test: tests/mobile-budget.test.js
//
// Bağlantı (src/main.js'e dokunmadan):
//   - Ayrıştırma işçisi (`new Worker(…parser.worker.js…)`) bu modülün kurduğu Worker sarmalayıcısıyla bir vekile bağlanır.
//     Vekil, ana belge açılışından ÖNCE dosya boyutu + uzantı + cihaz bilgisinden kademe kararını verir (bilgi / uyarı
//     bildirimi; kritik kademede onay sorar) ve ayrıştırma bitince işçiyi sonlandırır (WASM belleği geri verilir).
//     Diğer işçiler (perfworker dışı, ışık, ağ …) sarmalayıcıdan olduğu gibi geçer.
//   - Ayrıştırma sonrası (registerLoadHook) gerçek nesne sayısıyla karar yenilenir; kademe yükseldiyse bildirilir ve
//     düşük bellek profili uygulanır (tuval piksel oranı sınırı; 3B ve ağır hesaplar için öneri).
// Ağ: yok. Çizim verisi makineden çıkmaz; ölçüm satırı yalnız kullanıcı "Kopyala" derse panoya yazılır.
//
// Komut: BELLEKBUTCE / MEMBUDGET (cihaz bütçesi, son açılışın kararı, ölçüm satırı).
// Değişken: MOBILBELLEK (0 kapalı, 1 otomatik, 2 her zaman düşük bellek profili; kullanıcı tercihi, tarayıcıda saklanır).
import { registerCommand, registerAction, registerMenuItem, registerSysvar, getSysvar, registerLoadHook, getHost, registry } from '../ext-api.js';
import { t, N_, numLocale } from '../i18n.js';
import { platform } from '../platform.js';
import {
  readDevice, deviceBudget, decide, escalated, countEntities, shouldPreload, fmtMB, measurementRow, MEASUREMENT_HEADER, PREF,
} from '../mobile/budget.js';
import { createParserWorkerProxy, openKind, bufferBytes } from '../mobile/parserguard.js';
import { geomWorkerEnabled } from '../perfworker.js';

const HAS_DOM = typeof window !== 'undefined' && typeof document !== 'undefined' && typeof navigator !== 'undefined';
const H = () => getHost();
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Son açılış ve işçi durumu (BELLEKBUTCE iletişimi).
 *   pending: ana açılış adayları (istek kimliği → kayıt). Kayıt yükleme kancasında, ana belgeye yüklenen `db` işçi
 *     yanıtındaki `db` ile aynı nesneyse `last`e yükseltilir. XATTACH / XREF / COMPARE ayrıştırmaları `last`i değiştirmez.
 *   proxies: canlı ayrıştırıcı vekilleri (çöken ya da sonlandırılan vekil çıkarılır).
 */
const state = { last: null, pending: new Map(), proxies: new Set(), reclaimed: 0, maxDpr: null };
const PENDING_MAX = 4; // yükseltilmeyen (yan) adaylar birikmesin
let rendererPatched = null; // düşük bellek profili: sarılmış renderer örneği

registerSysvar('MOBILBELLEK', {
  type: 'int', init: PREF.AUTO, values: [PREF.OFF, PREF.AUTO, PREF.ALWAYS], scope: 'registry',
  desc: t('Büyük dosya koruması ve bellek bütçesi: 0 kapalı, 1 otomatik (cihaza ve dosyaya göre), 2 her zaman düşük bellek profili'),
  onChange: () => applyProfile(refreshDecision()),
});
const pref = () => { const v = Number(getSysvar('MOBILBELLEK', PREF.AUTO)); return v === PREF.OFF || v === PREF.ALWAYS ? v : PREF.AUTO; };

/** Tercih değişince son açılışın kararı YENİ tercihle yeniden hesaplanır (eski tercihin profili yeniden kullanılmaz). */
function refreshDecision() {
  const L = state.last;
  if (!L) return null;
  const known = L.after && !L.after.estimated;
  const dec = decide({ bytes: L.bytes, name: L.name, entities: known ? L.after.entities : null, device: L.device, pref: pref() });
  if (L.after) L.after = dec; else L.before = dec;
  return dec.profile;
}


function device() {
  if (!HAS_DOM) return readDevice({});
  let coarse = false;
  try { coarse = !!window.matchMedia?.('(pointer: coarse)').matches; } catch { /* yok say */ }
  const s = window.screen;
  return readDevice({
    nav: navigator, perf: typeof performance !== 'undefined' ? performance : {}, platform: platform(), desktop: !!window.desktop, coarse,
    screen: s ? { w: s.width, h: s.height, dpr: window.devicePixelRatio || 1 } : null,
  });
}

const tierLabel = (tier) => ({ ok: t('Sorun yok'), bilgi: t('Bilgi'), uyari: t('Uyarı'), kritik: t('Kritik') })[tier] || tier;
const mb = (v) => fmtMB(v, numLocale());

// ------------------------------------------------------------------ açılıştan önce (işçi vekili)

async function beforeParse(msg) {
  const dev = device();
  const p = pref();
  const kind = openKind(msg, geomWorkerEnabled());
  // yan ayrıştırma (XATTACH, XREF, COMPARE, disk karşılaştırma, standart şablonu): bildirim / onay yok, son açılış değişmez
  if (kind !== 'main' && kind !== 'maybe') return { proceed: true, reclaim: p !== PREF.OFF && (dev.mobile || p === PREF.ALWAYS) };
  const bytes = bufferBytes(msg.buffer);
  const dec = decide({ bytes, name: msg.name, device: dev, pref: p });
  // 'maybe' (GEOMWORKER=0): ana açılış olabilir; bellek riski iki durumda da aynı olduğundan bildirim/onay gösterilir,
  // ama kayıt yalnız yükleme kancası ana belgeyi doğrularsa son açılış olur.
  const host = H();
  const params = { name: msg.name, peak: mb(dec.peakMB), budget: mb(dec.budgetMB), n: dec.entities.toLocaleString(numLocale()) };
  if (dec.tier === 'bilgi') host?.toast?.(t('{name}: büyük dosya (≈ {n} nesne, tahmini {peak} / bütçe {budget}). Açılış biraz sürebilir.', params));
  else if (dec.tier === 'uyari') {
    host?.toast?.(dec.profile.suggestDesktop && !registry.viewerOpen
      ? t('{name}: bu cihaz için büyük dosya (tahmini {peak} / bütçe {budget}). Düşük bellek profiliyle açılıyor; düzenleme için masaüstü önerilir.', params)
      : t('{name}: büyük dosya (tahmini {peak} / bütçe {budget}). Düşük bellek profiliyle açılıyor.', params), true);
  } else if (dec.tier === 'kritik') {
    const body = [
      t('Tahmini bellek gereksinimi {peak}, bu cihazın bütçesi {budget} (≈ {n} nesne, dosya boyutundan tahmin).', params),
      registry.viewerOpen ? t('Bu çizim açılırken bellek yetersiz kalabilir ve sekme kapanabilir.')
        : dec.profile.suggestDesktop ? t('Telefon ya da tablette tarayıcı sekmesi kapanabilir ve kaydedilmemiş değişiklikler kaybolabilir. Bu çizim için masaüstü sürümü önerilir.') : t('Uygulama yanıt vermeyebilir ya da kapanabilir; açmadan önce diğer çizimleri kaydedin.'),
      t('Açarsanız düşük bellek profili uygulanır. Bu denetim MOBILBELLEK değişkeniyle kapatılabilir.'),
    ].join(' ');
    const ok = host?.confirm ? await host.confirm(t('Çok büyük dosya: {name}', params), body, t('Yine de aç')) : true;
    if (!ok) return { proceed: false, error: N_('Açılış iptal edildi: tahmini bellek gereksinimi cihaz bütçesini aşıyor') };
  }
  // süre ölçümü onaydan SONRA başlar (kullanıcının onayı okuma süresi açılış süresine katılmaz)
  state.pending.set(msg.id, { name: msg.name, bytes, t0: now(), before: dec, after: null, parseSec: null, loadSec: null, heapMB: null, device: dev, db: null });
  while (state.pending.size > PENDING_MAX) state.pending.delete(state.pending.keys().next().value);
  return { proceed: true, reclaim: dec.profile.reclaimParser };
}

/** Vekil: bir ayrıştırma isteğinin ilk yanıtı. Ana açılış adayına ayrıştırma süresi ve db kimliği yazılır. */
function onReply(d) {
  const P = state.pending.get(d.id);
  if (!P) return;
  if (!d.ok) { state.pending.delete(d.id); return; }
  if (d.pack) { state.pending.delete(d.id); return; } // .vcad: DWG/DXF yükleme kancası çalışmaz
  P.parseSec = (now() - P.t0) / 1000;
  // zayıf başvuru: yan ayrıştırmanın (yükseltilmeyen aday) çizimi bellekte tutulmaz
  P.db = d.db && typeof d.db === 'object' ? (typeof WeakRef === 'function' ? new WeakRef(d.db) : { deref: () => d.db }) : null;
}

function installWorkerGuard() {
  if (!HAS_DOM || typeof window.Worker !== 'function' || window.Worker.__vcParserGuard) return;
  const Native = window.Worker;
  function GuardedWorker(url, options) {
    const href = String((url && url.href) || url || '');
    if (!/parser\.worker/.test(href)) return new Native(url, options);
    const proxy = createParserWorkerProxy({
      spawn: () => new Native(url, options),
      beforeParse,
      onReply,
      shouldPreload: () => shouldPreload(device(), pref()),
      timeoutError: () => N_('Dosya bozuk olabilir: okuma çok uzun sürdüğü için durduruldu'), // Ü7: işçi bekçisi (main.js iletiyi t() ile gösterir)
      onReclaim: () => { state.reclaimed++; },
      onDecisionError: (err) => console.warn('mobil-bellek: karar hatası', err),
      onSpawn: () => { state.proxies.add(proxy); },   // çöktükten sonra yeniden kullanılırsa geri eklenir
      onDead: () => { state.proxies.delete(proxy); }, // çöken vekili src/main.js bırakır: listede kalıp sızmasın
    });
    state.proxies.add(proxy);
    const term = proxy.terminate;
    proxy.terminate = () => { state.proxies.delete(proxy); term(); };
    return proxy;
  }
  GuardedWorker.prototype = Native.prototype;
  Object.defineProperty(GuardedWorker, '__vcParserGuard', { value: true });
  window.Worker = GuardedWorker;
}
installWorkerGuard(); // main.js ext modüllerini (import.meta.glob, eager) kendi gövdesinden önce yükler: ilk işçi de korunur

// ------------------------------------------------------------------ açılıştan sonra (yükleme kancası)

registerLoadHook((db, doc) => {
  const host = H();
  if (!host || doc !== host.modelDoc) return; // yalnız ana belge (karşılaştırma belgesi vb. değil)
  // ana belgeye yüklenen db, işçinin bu açılış için döndürdüğü db ile aynı nesne mi? (XATTACH / XREF / COMPARE
  // ayrıştırmaları ana belgeye doc.load ile yüklenmez; .vcad ve "yeni çizim" açılışlarında aday yoktur)
  let id = null;
  for (const [k, P] of state.pending) if (P.db && P.db.deref() === db) id = k;
  if (id == null) return;
  const L = state.pending.get(id);
  state.pending.delete(id);
  for (const k of [...state.pending.keys()]) if (k < id) state.pending.delete(k); // daha eski adaylar artık ana açılış olamaz
  L.db = null;
  state.last = L;
  const entities = countEntities(db);
  const after = decide({ bytes: L.bytes, name: L.name, entities, device: L.device, pref: pref() });
  L.after = after;
  L.loadSec = (now() - L.t0) / 1000;
  const heap = typeof performance !== 'undefined' ? performance.memory?.usedJSHeapSize : null; // Chromium'a özgü
  L.heapMB = typeof heap === 'number' ? heap / 1048576 : null;
  if (escalated(L.before, after)) {
    const params = { name: L.name, n: entities.toLocaleString(numLocale()), peak: mb(after.steadyMB), budget: mb(after.budgetMB), tier: tierLabel(after.tier) };
    host.toast?.(after.profile.suggestDesktop && !registry.viewerOpen
      ? t('{name}: {n} nesne — tahminden büyük ({tier}; çalışma belleği ≈ {peak} / bütçe {budget}). Düşük bellek profili açıldı; düzenleme için masaüstü önerilir.', params)
      : t('{name}: {n} nesne — tahminden büyük ({tier}; çalışma belleği ≈ {peak} / bütçe {budget}). Düşük bellek profili açıldı.', params), true);
  }
  applyProfile(after.profile);
});

// ------------------------------------------------------------------ düşük bellek profili

/** Tuval piksel oranı sınırı: src/renderer.js resize() window.devicePixelRatio kullanır; örnek düzeyinde sarılır. */
function patchRenderer(r) {
  if (!r || rendererPatched === r || typeof r.resize !== 'function') return;
  const orig = r.resize;
  r.resize = function () {
    orig.apply(this, arguments);
    const cap = state.maxDpr;
    if (cap && this.dpr > cap && this.canvas) {
      const k = cap / this.dpr;
      this.dpr = cap;
      this.canvas.width = Math.max(1, Math.round(this.canvas.width * k));
      this.canvas.height = Math.max(1, Math.round(this.canvas.height * k));
      this.draw?.();
    }
  };
  rendererPatched = r;
}

function applyProfile(profile) {
  const host = H();
  const p = pref();
  const cap = p === PREF.OFF ? null : (profile?.maxDpr ?? (p === PREF.ALWAYS ? 2 : null));
  if (cap === state.maxDpr) return;
  state.maxDpr = cap;
  const r = host?.renderer;
  if (!r) return;
  patchRenderer(r);
  try { r.resize(); } catch (err) { console.warn('mobil-bellek: tuval yeniden boyutlandırılamadı', err); }
}

// ------------------------------------------------------------------ BELLEKBUTCE

registerCommand(['BELLEKBUTCE', 'MEMBUDGET'], 'membudget');
registerAction('membudget', () => showBudget());
registerMenuItem({ label: t('Bellek bütçesi…'), kbd: 'BELLEKBUTCE', run: () => showBudget() });

const sourceLabel = (s) => ({
  deviceMemory: t('Device Memory API'), 'default-ios': t('iOS varsayılanı (doğrulanmalı)'),
  'default-android': t('Android varsayılanı (doğrulanmalı)'), 'default-desktop': t('masaüstü varsayılanı'),
})[s] || s;

async function showBudget() {
  const host = H();
  if (!host?.openDlg) return;
  const h = host.h;
  const dev = device();
  const p = pref();
  const b = deviceBudget(dev);
  const L = state.last;
  const D = L?.after || L?.before || null;
  const prox = [...state.proxies].map((x) => x.stats);
  const alive = prox.some((s) => s.alive);
  const row = (k, v) => h('tr', {}, h('td', {}, k), h('td', {}, v == null || v === '' ? '—' : String(v)));
  const prefText = p === PREF.OFF ? t('kapalı') : p === PREF.ALWAYS ? t('her zaman düşük bellek') : t('otomatik');
  const rows = [
    row(t('Platform'), dev.platform + (dev.mobile ? ' · ' + t('telefon/tablet') : '')),
    row(t('Cihaz belleği'), dev.deviceMemoryGB != null ? dev.deviceMemoryGB + ' GiB' : t('bilinmiyor (tarayıcı bildirmiyor)')),
    row(t('Bütçe'), mb(b.budgetMB) + ' · ' + sourceLabel(b.source)),
    row(t('JS yığın sınırı (Chromium)'), b.heapCapMB != null ? t('{mb} (ana iş parçacığı payı; WASM işçisi hariç)', { mb: mb(b.heapCapMB) }) : null),
    row('MOBILBELLEK', p + ' · ' + prefText),
    row(t('Ayrıştırıcı işçisi'), (alive ? t('çalışıyor') : t('kapalı')) + ' · ' + t('ayrıştırma sonrası sonlandırma: {n}', { n: state.reclaimed })),
  ];
  if (D) {
    rows.push(
      row(t('Son dosya'), L.name + ' · ' + mb(L.bytes / 1048576)),
      row(t('Nesne'), D.entities.toLocaleString(numLocale()) + (D.estimated ? ' · ' + t('tahmin') : '')),
      row(t('Tahmini tepe bellek'), mb(D.peakMB) + ' · ' + t('çalışma belleği {mb}', { mb: mb(D.steadyMB) })),
      row(t('Kademe'), tierLabel(D.tier)),
      row(t('Düşük bellek profili'), D.profile.lowMemory ? t('açık') : t('kapalı')),
    );
    if (L.parseSec != null) rows.push(row(t('Ayrıştırma süresi'), L.parseSec.toLocaleString(numLocale(), { maximumFractionDigits: 2 }) + ' s'));
    if (L.loadSec != null) rows.push(row(t('Açılış süresi'), L.loadSec.toLocaleString(numLocale(), { maximumFractionDigits: 2 }) + ' s'));
  }
  const devName = h('input', { placeholder: t('ör. iPhone 13, Galaxy A54'), style: 'width:100%' });
  const out = h('textarea', { readonly: true, rows: 3, style: 'width:100%;font-family:var(--font-mono);font-size:11.5px' });
  const makeRow = () => MEASUREMENT_HEADER + '\n' + measurementRow({
    date: new Date().toISOString().slice(0, 10), device: devName.value.trim() || null, platform: dev.platform, deviceMemoryGB: dev.deviceMemoryGB,
    file: L?.name, bytes: L?.bytes, entities: D && !D.estimated ? D.entities : null, parseSec: L?.parseSec, loadSec: L?.loadSec, heapMB: L?.heapMB, tier: D?.tier,
  });
  out.value = makeRow();
  devName.addEventListener('input', () => { out.value = makeRow(); });
  const msg = h('div', { class: 'muted' });
  await host.openDlg((f, resolve, close) => {
    f.append(
      ...[
      h('h2', {}, t('Bellek bütçesi')),
      h('table', {}, ...rows),
      D?.profile?.suggestDesktop ? h('p', {}, t('Bu çizim bu cihaz için büyük: görüntüleme ve ölçme için uygundur, düzenleme ve ağır hesaplar için masaüstü sürümü önerilir.')) : null,
      D?.profile?.avoid3d ? h('p', { class: 'muted' }, t('Düşük bellek profilinde tuval çözünürlüğü sınırlanır; 3B görünüm ve ışık/ağ hesapları belleği hızla artırır.')) : null,
      h('p', { class: 'muted' }, t('Katsayılar ampiriktir; gerçek cihaz ölçümleri docs/features/mobil.md dosyasında toplanır. Ölçüm satırı yalnız siz kopyalarsanız panoya yazılır, hiçbir yere gönderilmez.')),
      h('label', {}, t('Cihaz modeli (isteğe bağlı, yalnız ölçüm satırı için)'), devName),
      out, msg,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: async () => {
          try { await navigator.clipboard.writeText(out.value); msg.textContent = t('Ölçüm satırı panoya kopyalandı'); } catch { out.select(); msg.textContent = t('Pano kullanılamadı; metni seçip kopyalayın'); }
        } }, t('Ölçüm satırını kopyala')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))),
      ].filter(Boolean), // host.h null çocukları metin olarak yazar
    );
  });
}

/** Testler ve tanılama için */
export const __mobilperf = { state, beforeParse, onReply, applyProfile, device };
